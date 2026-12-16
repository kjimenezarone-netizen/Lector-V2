'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const JSZip = require('jszip');

const root = path.resolve(__dirname, '..');
const volumes = [1000, 5000, 10000, 30000, 60000, 60001];
const results = [];
const MiB = 1024 * 1024;

function memory() {
    const usage = process.memoryUsage();

    return {
        heap: usage.heapUsed / MiB,
        rss: usage.rss / MiB
    };
}

function collect() {
    if (typeof global.gc === 'function') {
        global.gc();
    }
}

function round(value) {
    return Number(value.toFixed(2));
}

function createEngine() {
    const context = vm.createContext({
        TextDecoder,
        Uint8Array,
        ArrayBuffer,
        Blob,
        AbortController,
        DOMException,
        setTimeout,
        clearTimeout,
        console,
        postMessage() {}
    });

    context.self = context;

    context.importScripts = (...files) => {
        for (const file of files) {
            const source = file === 'jszip.min.js'
                ? require.resolve('jszip/dist/jszip.min.js')
                : path.join(root, file);

            vm.runInContext(
                fs.readFileSync(source, 'utf8'),
                context
            );
        }
    };

    vm.runInContext(
        fs.readFileSync(
            path.join(root, 'processing-worker.js'),
            'utf8'
        ),
        context
    );

    vm.runInContext(
        'globalThis.engine = ProcessingEngine;',
        context
    );

    return context.engine;
}

function file(name, bytes) {
    return Object.assign(
        new Blob([bytes]),
        { name }
    );
}

function makeRuc(count) {
    const rows = ['NumeroRuc|Razon social'];

    for (let i = 0; i < count; i++) {
        const ruc = String(20000000000 + i);

        rows.push(
            `${ruc}|EMPRESA SINTETICA ${i}`
        );
    }

    return rows.join('\n');
}

function makeTR(type, count) {
    const rows = [
        `${type}: sintetico`,
        'RUC: 20123456789',
        'Tipo|Número|Apellido paterno|Nombres'
    ];

    for (let i = 0; i < count; i++) {
        const dni = String(i + 1).padStart(8, '0');

        rows.push(
            `01|${dni}|PRUEBA|PERSONA ${i}`
        );
    }

    return rows.join('\n');
}

async function prepare(mode, count) {
    if (mode === 'RUC_TXT') {
        return {
            kind: 'RUC',
            files: [
                file('ruc.txt', makeRuc(count))
            ]
        };
    }

    if (mode === 'RUC_ZIP') {
        const zip = new JSZip();

        zip.file(
            'ruc.txt',
            makeRuc(count)
        );

        const bytes = await zip.generateAsync({
            type: 'uint8array',
            compression: 'DEFLATE'
        });

        return {
            kind: 'RUC',
            files: [
                file('ruc.zip', bytes)
            ]
        };
    }

    const tr5Count = Math.ceil(count / 2);
    const tr6Count = Math.floor(count / 2);

    return {
        kind: 'TR',
        files: [
            file('TR5.txt', makeTR('TR5', tr5Count)),
            file('TR6.txt', makeTR('TR6', tr6Count))
        ]
    };
}

function countRecords(mode, result) {
    if (mode === 'TR_CRUCE') {
        return result.datasets.reduce(
            (sum, dataset) =>
                sum + dataset.records.length,
            0
        );
    }

    return result.model.records.length;
}

function validate(mode, result, expected) {
    assert.equal(
        countRecords(mode, result),
        expected,
        'Cantidad de registros incorrecta'
    );

    if (mode === 'TR_CRUCE') {
        assert.equal(
            result.analysis.people.length,
            Math.ceil(expected / 2)
        );

        for (const dataset of result.datasets) {
            assert.equal(dataset.diagnostics.length, 0);

            for (const record of dataset.records) {
                assert.equal(
                    record.rawCells.join('|'),
                    record.rawLine
                );
            }
        }
    } else {
        assert.equal(result.rejectedSources, 0);

        assert.equal(
            result.model.groups.size,
            expected
        );

        for (const record of result.model.records) {
            assert.equal(
                record.rawCells.join('|'),
                record.rawLine
            );
        }
    }
}

async function scenario(engine, mode, count) {
    collect();

    let input = await prepare(mode, count);
    const inputBytes = input.files.reduce(
        (sum, item) => sum + item.size,
        0
    );

    collect();

    const before = memory();
    const start = performance.now();

    let result;
    let error;
    let received = 0;
    let status = 'ERROR';
    let detail = '';

    try {
        result = await engine.run(
            input.kind,
            input.files
        );

        received = countRecords(mode, result);
    } catch (err) {
        error = err;
    }

    const elapsed = performance.now() - start;
    const after = memory();

    try {
        if (count > engine.limits.rows) {
            if (error) {
                assert.equal(error.code, 'BATCH_LIMIT');
                status = 'RECHAZO_OK';
                detail = error.message;
            } else {
                assert.equal(received, 0);
                assert.ok(result.rejectedSources > 0);
                status = 'RECHAZO_OK';
                detail = 'Fuente rechazada por el motor';
            }
        } else {
            if (error) throw error;

            validate(mode, result, count);
            status = 'OK';
        }
    } catch (err) {
        detail = err.message;
    }

    result = null;
    input = null;
    error = null;

    collect();

    const released = memory();

    const row = {
        modo: mode,
        solicitados: count,
        recibidos: received,
        entradaMiB: round(inputBytes / MiB),
        tiempoMs: Math.round(elapsed),
        heapAntesMiB: round(before.heap),
        heapDespuesMiB: round(after.heap),
        heapTrasGCMiB: round(released.heap),
        rssDespuesMiB: round(after.rss),
        estado: status,
        detalle: detail
    };

    results.push(row);

    console.log(
        `${mode} | ${count} registros | ` +
        `${row.tiempoMs} ms | ${status}`
    );

    if (detail) console.log('  ' + detail);
}

async function main() {
    const engine = createEngine();

    console.log('===== LIMITES REALES =====');
    console.log(JSON.stringify(engine.limits, null, 2));

    console.log('\n===== PRUEBAS DE CARGA =====');

    for (const mode of [
        'RUC_TXT',
        'RUC_ZIP',
        'TR_CRUCE'
    ]) {
        for (const count of volumes) {
            await scenario(engine, mode, count);
        }
    }

    console.log('\n===== RESULTADOS =====');
    console.table(results);

    const destination = path.join(
        root,
        'benchmark-resultados.json'
    );

    fs.writeFileSync(
        destination,
        JSON.stringify({
            node: process.version,
            limits: engine.limits,
            results
        }, null, 2)
    );

    const failed = results.filter(
        row => row.estado === 'ERROR'
    );

    console.log('\nEscenarios:', results.length);
    console.log('Aprobados:', results.length - failed.length);
    console.log('Fallidos:', failed.length);
    console.log('Reporte:', destination);

    if (failed.length) process.exitCode = 1;
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
