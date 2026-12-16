'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');

const ExcelJS = require('exceljs');
const Parser = require('../file-parser.js');
const TRAnalysis = require('../tr-analysis.js');
const RucModel = require('../ruc.js');
const Workbook = require('../workbook.js');

const volumes = [1000, 5000, 10000, 30000, 60000];
const results = [];
const MiB = 1024 * 1024;

function collect() {
    if (typeof global.gc === 'function') {
        global.gc();
    }
}

function memory() {
    const usage = process.memoryUsage();

    return {
        heap: Number(
            (usage.heapUsed / MiB).toFixed(2)
        ),
        rss: Number(
            (usage.rss / MiB).toFixed(2)
        )
    };
}

function makeTR(type, count) {
    const rows = [
        `${type}: reporte sintetico`,
        'RUC: 20123456789',
        'Tipo|Número|Apellido paterno|Nombres'
    ];

    for (let i = 0; i < count; i++) {
        const dni = String(i + 1).padStart(8, '0');

        rows.push(
            `01|${dni}|PRUEBA|PERSONA ${i}`
        );
    }

    return Parser.parse(
        rows.join('\n'),
        type + '.txt'
    );
}

function makeRUC(count) {
    const rows = ['NumeroRuc|Razon social'];

    for (let i = 0; i < count; i++) {
        rows.push(
            `${20000000000 + i}|EMPRESA SINTETICA ${i}`
        );
    }

    return Parser.parse(
        rows.join('\n'),
        'ruc.txt'
    );
}

const context = {
    intendencia: 'IRE-LIMA',
    scope: 'Todos',
    query: '',
    filter: 'Todos'
};

function prepareTR(count, filtered) {
    const tr5 = makeTR(
        'TR5',
        Math.ceil(count / 2)
    );

    const tr6 = makeTR(
        'TR6',
        Math.floor(count / 2)
    );

    const analysis = TRAnalysis.build([tr5, tr6]);

    const start = performance.now();

    const people = filtered
        ? analysis.people.filter(
            (_, index) => index % 10 === 0
        )
        : analysis.people;

    const selected = TRAnalysis.scope(
        analysis,
        filtered ? 'filtered' : 'all',
        new Set(),
        people,
        null
    );

    const filterMs = performance.now() - start;

    const prepareStart = performance.now();

    const sheets = TRAnalysis.sheets(
        analysis,
        selected,
        {
            ...context,
            scope: filtered ? 'Filtrados' : 'Todos'
        }
    );

    const prepareMs = performance.now() - prepareStart;

    const expected = filtered
        ? selected.reduce(
            (sum, person) =>
                sum +
                person.TR5.length +
                person.TR6.length,
            0
        )
        : count;

    const sheet5 = sheets.find(
        sheet => sheet.name === 'TR5 Original'
    );

    const sheet6 = sheets.find(
        sheet => sheet.name === 'TR6 Original'
    );

    const exported =
        (sheet5 ? sheet5.rows.length - 1 : 0) +
        (sheet6 ? sheet6.rows.length - 1 : 0);

    assert.equal(exported, expected);

    return {
        sheets,
        filterMs,
        prepareMs,
        exported
    };
}

function prepareRUC(count, filtered) {
    const dataset = makeRUC(count);

    const model = RucModel.consolidate([
        {
            zipId: 0,
            zipName: 'ruc.txt',
            entryName: 'ruc.txt',
            encoding: 'utf-8',
            dataset
        }
    ]);

    assert.equal(model.records.length, count);

    const start = performance.now();

    const visible = filtered
        ? model.records.filter(
            (_, index) => index % 10 === 0
        )
        : model.records;

    const filterMs = performance.now() - start;

    const prepareStart = performance.now();

    const sheets = RucModel.exportSheets(
        visible,
        {
            ...context,
            scope: filtered ? 'Filtrados' : 'Todos'
        }
    );

    const prepareMs = performance.now() - prepareStart;

    const originals = sheets.filter(
        sheet => /^Original_/.test(sheet.name)
    );

    const exported = originals.reduce(
        (sum, sheet) => sum + sheet.rows.length - 1,
        0
    );

    assert.equal(exported, visible.length);

    return {
        sheets,
        filterMs,
        prepareMs,
        exported
    };
}

async function scenario(mode, count, filtered) {
    collect();

    const before = memory();

    let prepared;
    let buffer;
    let cells = 0;
    let size = 0;
    let elapsed = 0;
    let filterMs = 0;
    let prepareMs = 0;
    let exported = 0;
    let status = 'OK';
    let detail = '';

    try {
        prepared = mode === 'TR'
            ? prepareTR(count, filtered)
            : prepareRUC(count, filtered);

        filterMs = prepared.filterMs;
        prepareMs = prepared.prepareMs;
        exported = prepared.exported;

        cells = prepared.sheets.reduce(
            (total, sheet) =>
                total + sheet.rows.reduce(
                    (sum, row) => sum + row.length,
                    0
                ),
            0
        );

        const start = performance.now();

        try {
            buffer = await Workbook.write(
                prepared.sheets,
                ExcelJS
            );

            size = buffer.byteLength;

            assert.ok(size > 0);
            assert.ok(cells <= 1500000);

        } catch (error) {
            if (
                cells > 1500000 &&
                error.message.includes(
                    'límite de celdas'
                )
            ) {
                status = 'RECHAZO_OK';
                detail = error.message;
            } else {
                throw error;
            }
        } finally {
            elapsed = performance.now() - start;
        }

    } catch (error) {
        status = 'ERROR';
        detail = error.message;
    }

    const after = memory();

    prepared = null;
    buffer = null;

    await new Promise(
        resolve => setImmediate(resolve)
    );

    collect();

    const released = memory();

    const row = {
        modo: mode,
        alcance: filtered ? 'FILTRADO' : 'COMPLETO',
        registros: count,
        exportados: exported,
        celdas: cells,
        filtroMs: Number(filterMs.toFixed(2)),
        prepararMs: Number(prepareMs.toFixed(2)),
        excelMs: Math.round(elapsed),
        excelMiB: Number((size / MiB).toFixed(3)),
        heapAntesMiB: before.heap,
        heapDespuesMiB: after.heap,
        heapTrasGCMiB: released.heap,
        rssDespuesMiB: after.rss,
        estado: status,
        detalle: detail
    };

    results.push(row);

    console.log(
        `${mode} | ${row.alcance} | ` +
        `${count} registros | ` +
        `${cells} celdas | ` +
        `${row.excelMs} ms | ${status}`
    );

    if (detail) {
        console.log('  ' + detail);
    }
}

async function validateExcel() {
    const sheets = [{
        name: 'Integridad',
        rows: [
            ['Documento', 'Texto', 'Numero'],
            ['00000123', '=1+1', 100],
            ['00000456', '+123', 200],
            ['00000789', '@SUM(A1)', 300]
        ]
    }];

    const bytes = await Workbook.write(
        sheets,
        ExcelJS
    );

    const book = new ExcelJS.Workbook();

    await book.xlsx.load(
        Buffer.from(bytes)
    );

    const sheet = book.getWorksheet('Integridad');

    assert.equal(
        sheet.getCell('A2').value,
        '00000123'
    );

    assert.equal(
        sheet.getCell('B2').value,
        '=1+1'
    );

    assert.equal(
        sheet.getCell('B3').value,
        '+123'
    );

    assert.equal(
        sheet.getCell('B4').value,
        '@SUM(A1)'
    );

    assert.equal(
        sheet.getCell('C2').value,
        100
    );

    assert.equal(
        sheet.getCell('B2').type,
        ExcelJS.ValueType.String
    );

    await assert.rejects(
        Workbook.write([{
            name: 'Formula',
            rows: [
                ['Dato'],
                [{ formula: '1+1', result: 2 }]
            ]
        }], ExcelJS),
        /tipo de dato no permitido/
    );

    await assert.rejects(
        Workbook.write([{
            name: 'NumeroInvalido',
            rows: [
                ['Dato'],
                [Infinity]
            ]
        }], ExcelJS),
        /número no válido/
    );

    console.log(
        'OK: integridad XLSX, ceros iniciales, ' +
        'texto literal y rechazo de valores inseguros.'
    );
}

async function main() {
    console.log('===== INTEGRIDAD EXCEL =====');

    await validateExcel();

    console.log('\n===== RENDIMIENTO EXCEL =====');

    for (const mode of ['RUC', 'TR']) {
        for (const count of volumes) {
            await scenario(mode, count, false);
            await scenario(mode, count, true);
        }
    }

    console.log('\n===== RESULTADOS =====');
    console.table(results);

    const destination = path.resolve(
        __dirname,
        '..',
        'benchmark-excel-resultados.json'
    );

    fs.writeFileSync(
        destination,
        JSON.stringify({
            node: process.version,
            results
        }, null, 2)
    );

    const failed = results.filter(
        item => item.estado === 'ERROR'
    );

    console.log('\nEscenarios:', results.length);
    console.log('Aprobados:', results.length - failed.length);
    console.log('Fallidos:', failed.length);
    console.log('Reporte:', destination);

    if (failed.length) {
        process.exitCode = 1;
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
