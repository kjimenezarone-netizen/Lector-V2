const assert = require('node:assert/strict');
const { test } = require('node:test');
const parser = require('../file-parser.js');
const fs = require('node:fs');

const synthetic = parser.parse('TR6: reporte\r\nTipo|Número|Apellido paterno|Nombres|Fecha Inicio|Fecha Inicio\r\n01|00123| A  B |Ana||2026-01-01\r\n01|00123| A  B |Ana|||extra', 'sample.txt');
assert.equal(synthetic.records.length, 2);
assert.equal(synthetic.records[0].rawCells[2], ' A  B ');
assert.equal(synthetic.records[0].rawCells[4], '');
assert.equal(synthetic.records[1].rawCells[6], 'extra');
assert.equal(synthetic.columns.length, 7);
assert.equal(synthetic.diagnostics.length, 1);
assert.equal(new Set(synthetic.columns.map(c => c.label)).size, 7);
assert.equal(parser.table(synthetic).rows[0]['Nro Doc.'], '00123');
assert.ok(!parser.table(synthetic).cols.includes('Fecha de Ingreso'));
assert.throws(() => parser.parse('un formato desconocido'));
for (const path of process.argv.slice(2)) {
    const decoded = parser.decode(fs.readFileSync(path));
    const dataset = parser.parse(decoded.text, 'fixture');
    assert.equal(dataset.diagnostics.length, 0);
    const expected = dataset.type === 'TR5' ? [122, 25] : [121, 21];
    assert.deepEqual([dataset.records.length, dataset.columns.length], expected);
    assert.equal(decoded.encoding, 'windows-1252');
    for (const record of dataset.records) assert.equal(record.rawCells.join('|'), record.rawLine);
    console.log(`${dataset.type}: ${dataset.records.length} registros, ${dataset.columns.length} columnas, integridad verificada.`);
}
console.log('OK: vacíos, columnas adicionales, encabezados repetidos, ceros iniciales y rechazo de formato desconocido.');

test('TR6 omite encabezados repetidos y conserva la fila física de cada registro', () => {
    const groups = 'DATOS DE IDENTIDAD  |   REGIMEN DE SALUD';
    const header = 'Tipo|Número|Apellido paterno|Nombres|EPS';
    const first = '01|00000101|PRUEBA|ANA|X';
    const second = '01|00000102|EJEMPLO|BEA|';
    const dataset = parser.parse([
        'TR6: reporte sintético', groups, header, first, groups,
        '  tipo | numero | APELLIDO PATERNO | Nombres | EPS ', second
    ].join('\r\n'), 'tr6.txt', { maxRows: 2 });
    assert.deepEqual(dataset.records.map(row => row.sourceRow), [4, 7]);
    assert.deepEqual(dataset.records.map(row => row.rawLine), [first, second]);
    assert.deepEqual(dataset.diagnostics, []);
});

test('RUC omite la cabecera completa repetida y conserva los registros con celdas vacías', () => {
    const dataset = parser.parse([
        'RUC|Razón social', '20123456789|MUESTRA', ' ruc | RAZON SOCIAL ', '20987654321|'
    ].join('\n'), 'ruc.txt', { maxRows: 2, maxCells: 4 });
    assert.deepEqual(dataset.records.map(row => row.sourceRow), [2, 4]);
    assert.deepEqual(dataset.records[1].rawCells, ['20987654321', '']);
});

test('TR5 tabulado alinea las columnas si la cabecera contiene tabulaciones de relleno', () => {
    const header = 'Tipo\t  \tNúmero\tApellido paterno\tNombres\t\tOcupación\tSituación';
    const first = '01\t00000101\tPRUEBA\tANA\tOFICIO | MUESTRA\tACTIVO';
    const second = '01\t00000102\tEJEMPLO\tBEA\tOFICIO\t';
    const dataset = parser.parse(['TR5: ejemplo', header, '=========\t\t', first, header, second].join('\r\n'));

    assert.equal(dataset.delimiter, '\t');
    assert.equal(dataset.headerRow, 2);
    assert.deepEqual(dataset.records.map(record => record.sourceRow), [4, 6]);
    assert.deepEqual(dataset.records.map(record => record.rawCells.join('\t')), [first, second]);
    assert.deepEqual(dataset.diagnostics, []);
    assert.equal(dataset.columns.length, 6);
    const { rows } = parser.table(dataset);
    assert.equal(rows[0]['Nro Doc.'], '00000101');
    assert.equal(rows[0]['Ocupación'], 'OFICIO | MUESTRA');
    assert.equal(rows[1]['Situación'], '');
});

test('TR5 tabulado conserva una columna sin título si está presente en los registros', () => {
    const data = parser.parse('TR5: ejemplo\nTipo\t\tNúmero\tApellido paterno\tNombres\n01\tVALOR\t00000102\tPRUEBA\tANA');
    assert.equal(data.columns.length, 5);
    assert.equal(data.columns[1].label, 'Columna sin encabezado 2');
    assert.equal(data.records[0].rawCells[1], 'VALOR');
    assert.equal(parser.table(data).rows[0]['Nro Doc.'], '00000102');
});
