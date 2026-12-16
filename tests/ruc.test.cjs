const assert = require('node:assert/strict');
const fs = require('node:fs');
const JSZip = require('jszip');
const parser = require('../file-parser.js');
const model = require('../ruc.js');
async function readZip(bytes, zipName) {
    const zip = await JSZip.loadAsync(bytes);
    const sources = [];
    for (const entry of Object.values(zip.files).filter(e => !e.dir && /\.txt$/i.test(e.name))) {
        const decoded = parser.decode(await entry.async('uint8array'));
        sources.push({ zipName, entryName: entry.name, dataset: parser.parse(decoded.text, entry.name) });
    }
    return sources;
}
(async () => {
    const a = new JSZip().file('same.txt', 'NumeroRuc|Nombre|\n20123456789|Empresa A|\n|Sin RUC|');
    const b = new JSZip().file('same.txt', 'NumeroRuc|Nombre|Extra|\n20123456789|Empresa B|valor|');
    const sources = [...await readZip(await a.generateAsync({type:'nodebuffer'}), 'a.zip'), ...await readZip(await b.generateAsync({type:'nodebuffer'}), 'b.zip')];
    const result = model.consolidate(sources);
    assert.equal(result.records.length, 3);
    assert.equal(result.groups.size, 1);
    assert.equal(result.repeated.size, 1);
    assert.equal(result.differences.size, 1);
    assert.equal(new Set(result.records.map(r => r.id)).size, 3);
    assert.equal(result.records[2].rawCells[2], 'valor');
    assert.equal(result.records[0].rawCells[2], '');
    // Validar la agrupación empresarial vigente.
    assert.equal(
        result.groups.size,
        1,
        'No agrupar filas sin RUC válido'
    );

    const companyRecords = result.groups.get('20123456789');

    assert.equal(companyRecords.length, 2);

    // Validar diferencias y trazabilidad empresarial.
    const fields = model.companyFields(companyRecords);

    const nameField = fields.find(f => f.label === 'Nombre');

    assert.equal(nameField.different, true);

    assert.deepEqual(
        [...nameField.variants.keys()],
        ['Empresa A', 'Empresa B']
    );

    assert.equal(
        nameField.variants.get('Empresa B')[0].source.zipName,
        'b.zip'
    );

    const extraField = fields.find(f => f.label === 'Extra');

    assert.deepEqual(
        [...extraField.variants.keys()],
        [null, 'valor']
    );

    // Identificación de archivos originales.
    sources[0].zipId = 0;
    sources[1].zipId = 1;

    // Exportación completa sin filtros.
    const allRows = model.exportForView(result, [], '', 'all');

    assert.equal(allRows.length, 3);
    assert.deepEqual(allRows, result.records);
    assert.notStrictEqual(allRows, result.records);

    // Exportación de registros repetidos.
    const repeatedRows = result.records.filter(
        r => result.repeated.has(r.ruc)
    );

    assert.equal(
        model.exportForView(result, repeatedRows, '', 'repeated').length,
        2
    );

    // Exportación de registros con diferencias.
    const differentRows = result.records.filter(
        r => result.differences.has(r.ruc)
    );

    assert.deepEqual(
        model.exportForView(result, differentRows, '', 'differences'),
        differentRows
    );

    // Conservar registros que no tienen RUC válido.
    assert.ok(
        allRows.some(record => record.ruc === ''),
        'Los registros sin RUC deben conservarse'
    );

    // Conservar la información original.
    assert.equal(result.records.length, 3);
    const sheets = model.exportSheets(result.records, {intendencia:'PRUEBA',scope:'Todos',query:'',filter:'Todos'});
    assert.deepEqual(sheets.map(sheet => sheet.name),['Resumen', 'Original_1', 'Original_2', 'Fuentes'],'El Excel debe contener únicamentelas hojas vigentes');
    assert.deepEqual(sheets[1].rows[1], result.records[0].rawCells);
    assert.equal(sheets[1].rows[0][2], '', 'Encabezado vacío intacto');
    assert.equal(sheets[2].rows[1][2], 'valor');
    assert.equal(sheets[3].rows.length, 4);
    assert.equal(sheets[3].rows[3][0], 'Original_2');
    result.records[0].rawCells[1] = 'Cambio posterior';
    assert.equal(sheets[1].rows[1][1], 'Empresa A', 'Instantánea independiente del dato vivo');
    result.records[0].rawCells[1] = 'Empresa A';
    const identical = model.consolidate([sources[0], sources[0]]);
    assert.equal(identical.records.length, 4);
    assert.equal(identical.differences.size, 0);
    // Test: TXT directo sin comprimir
    const directTxtParsed = parser.parse('NumeroRuc|Nombre|Estado|\n20987654321|Empresa Directa TXT|ACTIVO|\n', 'directo.txt');
    const directSource = { zipId: 2, zipName: 'directo.txt', entryName: 'directo.txt', encoding: 'utf-8', dataset: directTxtParsed };
    const mixed = model.consolidate([...sources, directSource]);
    assert.equal(mixed.records.length, 4, 'El TXT directo se consolida sin perder registros ni columnas');
    assert.equal(mixed.records[3].rawCells[1], 'Empresa Directa TXT');
    assert.equal(mixed.records[3].rawCells[2], 'ACTIVO');
    assert.equal(mixed.records[3].rawCells.join('|'), mixed.records[3].rawLine, 'Línea e integridad intactas');
    await assert.rejects(JSZip.loadAsync(Buffer.from('not a ZIP')));
    if (process.argv[2]) {
        const actual = model.consolidate(await readZip(fs.readFileSync(process.argv[2]), 'muestra.zip'));
        assert.equal(actual.records.length, 100);
        assert.equal(actual.groups.size, 99);
        assert.equal(model.exportForView(actual, [], '', 'all').length,100);
        assert.equal(actual.sources[0].dataset.columns.length, 25);
        assert.equal(actual.sources[0].dataset.diagnostics.length, 0);
        actual.records.forEach(r => assert.equal(r.rawCells.join('|'), r.rawLine));
        console.log(`ZIP real: ${actual.records.length} registros y ${actual.groups.size} RUC únicos; líneas originales verificadas.`);
    }
    console.log('OK: multi-ZIP, TXT directo, TXT homónimos, repetidos, diferencias, campos adicionales, vacíos y ZIP inválido.');
})().catch(error => { console.error(error); process.exitCode = 1; });
