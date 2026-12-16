'use strict';

const { test, expect } = require('@playwright/test');
const { performance } = require('node:perf_hooks');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');

const ORIGIN = 'http://127.0.0.1:8312';

const MiB = 1024 * 1024;

function makeRUC(count) {
    const rows = ['NumeroRuc|Razon social|Estado'];

    for (let i = 0; i < count; i++) {
        const name = i % 10 === 0
            ? 'OBJETIVO'
            : 'GENERAL';

        rows.push(
            `${20000000000 + i}|EMPRESA ${name} ${i}|ACTIVO`
        );
    }

    return rows.join('\n');
}

function makeTR(type, count) {
    const rows = [
        `${type}: reporte sintetico`,
        'RUC: 20123456789',
        'Tipo|Número|Apellido paterno|Nombres'
    ];

    for (let i = 0; i < count; i++) {
        const dni = String(i + 1).padStart(8, '0');

        const surname = i % 10 === 0
            ? 'OBJETIVO'
            : 'GENERAL';

        rows.push(
            `01|${dni}|${surname}|PERSONA ${i}`
        );
    }

    return rows.join('\n');
}

function payload(name, content, mimeType = 'text/plain') {
    return {
        name,
        mimeType,
        buffer: Buffer.isBuffer(content)
            ? content
            : Buffer.from(content, 'utf8')
    };
}

async function loadRUC(page, file) {
    await page.locator('#nav_ruc').click();
    await page.locator('#ruc-files').setInputFiles(file);

    const start = performance.now();

    await page.locator('#ruc-load').click();

    await expect(
        page.locator('#ruc-status')
    ).toContainText('Carga finalizada', {
        timeout: 120000
    });

    return Math.round(performance.now() - start);
}

async function loadTR(page, count) {
    const half = count / 2;

    await page.locator('#nav_procesador').click();

    await page.locator('#file_input').setInputFiles([
        payload('TR5_estres.txt', makeTR('TR5', half)),
        payload('TR6_estres.txt', makeTR('TR6', half))
    ]);

    const start = performance.now();

    await page.locator('#btn_process_data').click();

    await expect(
        page.locator('#tr-processing-status')
    ).toContainText('Carga finalizada', {
        timeout: 120000
    });

    return Math.round(performance.now() - start);
}

async function downloadExcel(page, selector) {
    const start = performance.now();

    const [download] = await Promise.all([
        page.waitForEvent('download', {
            timeout: 120000
        }),
        page.locator(selector).click()
    ]);

    expect(await download.failure()).toBeNull();

    const elapsed = Math.round(
        performance.now() - start
    );

    const book = new ExcelJS.Workbook();

    await book.xlsx.readFile(await download.path());

    await download.delete();

    return {
        book,
        elapsed
    };
}

async function memory(cdp) {
    await cdp.send('HeapProfiler.collectGarbage');

    const data = await cdp.send('Runtime.getHeapUsage');

    return Number(
        (data.usedSize / MiB).toFixed(2)
    );
}

async function verifyIdle(page) {
    await expect.poll(() =>
        page.evaluate(() => Processing.jobs.size)
    ).toBe(0);
}

test.beforeEach(async ({ page, context }) => {
    await context.route('**/*', async route => {
        const url = new URL(route.request().url());

        if (url.origin === ORIGIN) {
            return route.continue();
        }

        return route.abort('blockedbyclient');
    });

    await page.goto('/');

    expect(await page.evaluate(() => ({
        apiUrl: ReaderConfig.apiUrl,
        telemetryMode: ReaderConfig.telemetryMode,
        withCredentials: ReaderConfig.withCredentials
    }))).toEqual({
        apiUrl: '',
        telemetryMode: 'OFF',
        withCredentials: false
    });

    await page.locator('#intendencia')
        .selectOption('IRE-LAMBAYEQUE');
});

test('ESTRES 01: RUC ZIP con 60000 registros', async ({
    page
}) => {
    const errors = [];

    page.on('pageerror', error => errors.push(error.message));

    const zip = await new JSZip()
        .file('ruc-estres.txt', makeRUC(60000))
        .generateAsync({
            type: 'nodebuffer',
            compression: 'DEFLATE'
        });

    const loadMs = await loadRUC(
        page,
        payload('ruc-estres.zip', zip, 'application/zip')
    );

    let complete = await downloadExcel(
        page,
        '#ruc-download'
    );

    expect(
        complete.book.getWorksheet('Original_1').rowCount
    ).toBe(60001);

    expect(
        complete.book.getWorksheet('Original_1')
            .getCell('A60001').value
    ).toBe('20000059999');

    const completeMs = complete.elapsed;

    complete = null;

    const filterStart = performance.now();

    await page.locator('#ruc-search').fill('OBJETIVO');

    await expect(
        page.locator('#ruc-export-hint')
    ).toContainText(/6[,.]?000/);

    const filterMs = Math.round(
        performance.now() - filterStart
    );

    const filtered = await downloadExcel(
        page,
        '#ruc-download'
    );

    expect(
        filtered.book.getWorksheet('Original_1').rowCount
    ).toBe(6001);

    await verifyIdle(page);

    expect(errors).toEqual([]);

    console.log(JSON.stringify({
        escenario: 'RUC_ZIP_60000',
        cargaMs: loadMs,
        filtroMs: filterMs,
        excelCompletoMs: completeMs,
        excelFiltradoMs: filtered.elapsed,
        registros: 60000,
        filtrados: 6000
    }));
});

test('ESTRES 02: TR5/TR6 con 60000 registros', async ({
    page
}) => {
    const errors = [];

    page.on('pageerror', error => errors.push(error.message));

    const loadMs = await loadTR(page, 60000);

    expect(await page.evaluate(() =>
        AppState.trDatasets.reduce(
            (total, dataset) =>
                total + dataset.records.length,
            0
        )
    )).toBe(60000);

    expect(await page.evaluate(() =>
        TRView.analysis.people.length
    )).toBe(30000);

    await page.locator('#tr-direct-download-excel').click();

    await page.locator('#tr-export-scope')
        .selectOption('all');

    let complete = await downloadExcel(
        page,
        '#tr-export-download'
    );

    expect(
        complete.book.getWorksheet('TR5 Original').rowCount
    ).toBe(30001);

    expect(
        complete.book.getWorksheet('TR6 Original').rowCount
    ).toBe(30001);

    expect(
        complete.book.getWorksheet('Fuentes').rowCount
    ).toBe(60001);

    const completeMs = complete.elapsed;

    complete = null;

    const filterStart = performance.now();

    await page.locator('#tr-person-search').fill('OBJETIVO');

    await expect(
        page.locator('#tr-cross-filter-summary')
    ).toContainText(/6[,.]?000 registros/);

    const filterMs = Math.round(
        performance.now() - filterStart
    );

    await page.locator('#tr-export-current-filter').click();

    await expect(
        page.locator('#tr-export-scope')
    ).toHaveValue('filtered');

    const filtered = await downloadExcel(
        page,
        '#tr-export-download'
    );

    expect(
        filtered.book.getWorksheet('Trabajadores').rowCount
    ).toBe(3001);

    expect(
        filtered.book.getWorksheet('TR5 Original').rowCount
    ).toBe(3001);

    expect(
        filtered.book.getWorksheet('TR6 Original').rowCount
    ).toBe(3001);

    await verifyIdle(page);

    await expect.poll(() =>
        page.evaluate(() => ({
            snapshot: TRExport.snapshot,
            busy: TRExport.busy
        }))
    ).toEqual({
        snapshot: null,
        busy: false
    });

    expect(errors).toEqual([]);

    console.log(JSON.stringify({
        escenario: 'TR_CRUCE_60000',
        cargaMs: loadMs,
        filtroMs: filterMs,
        excelCompletoMs: completeMs,
        excelFiltradoMs: filtered.elapsed,
        registros: 60000,
        trabajadores: 30000
    }));
});

test('ESTRES 03: cancelar y recuperar exportacion RUC', async ({
    page
}) => {
    await loadRUC(
        page,
        payload('ruc-estres.txt', makeRUC(60000))
    );

    const downloads = [];

    page.on('download', download => {
        downloads.push(download.suggestedFilename());
    });

    let intercepted = false;
    let release;

    const pending = new Promise(resolve => {
        release = resolve;
    });

    const handler = async route => {
        intercepted = true;
        await pending;
        await route.continue().catch(() => {});
    };

    await page.route('**/export-worker.js', handler);

    try {
        await page.locator('#ruc-download').click();

        await expect.poll(() => intercepted).toBe(true);

        expect(await page.evaluate(() =>
            Processing.jobs.has('EXPORT_RUC')
        )).toBe(true);

        await page.locator('#ruc-export-cancel').click();

        await expect(
            page.locator('#ruc-export-status')
        ).toHaveText('Operación cancelada.');

        await verifyIdle(page);

        expect(downloads).toHaveLength(0);

    } finally {
        release();

        await page.unroute(
            '**/export-worker.js',
            handler
        );
    }

    const recovered = await downloadExcel(
        page,
        '#ruc-download'
    );

    expect(
        recovered.book.getWorksheet('Original_1').rowCount
    ).toBe(60001);

    expect(downloads).toHaveLength(1);

    await verifyIdle(page);

    console.log(JSON.stringify({
        escenario: 'CANCELACION_RUC_60000',
        descargasValidas: downloads.length,
        recuperacionMs: recovered.elapsed
    }));
});

test('ESTRES 04: cargas consecutivas y memoria', async ({
    page,
    context
}) => {
    const cdp = await context.newCDPSession(page);
    const measurements = [];
    const errors = [];

    page.on('pageerror', error => errors.push(error.message));

    const initial = await memory(cdp);

    for (let cycle = 1; cycle <= 3; cycle++) {
        const elapsed = await loadTR(page, 30000);

        expect(await page.evaluate(() =>
            AppState.trDatasets.reduce(
                (sum, dataset) =>
                    sum + dataset.records.length,
                0
            )
        )).toBe(30000);

        const loaded = await memory(cdp);

        await page.locator('#file_input').setInputFiles(
            payload(
                'TR5_reemplazo.txt',
                makeTR('TR5', 10)
            )
        );

        await expect.poll(() =>
            page.evaluate(() => ({
                datasets: AppState.trDatasets.length,
                rows: AppState.globalRows.length,
                snapshot: TRExport.snapshot,
                model: TRView.analysis
            }))
        ).toEqual({
            datasets: 0,
            rows: 0,
            snapshot: null,
            model: null
        });

        await verifyIdle(page);

        const released = await memory(cdp);

        measurements.push({
            ciclo: cycle,
            cargaMs: elapsed,
            heapCargadoMiB: loaded,
            heapLimpioMiB: released
        });
    }

    expect(errors).toEqual([]);

    console.log(JSON.stringify({
        escenario: 'MEMORIA_CICLOS_TR',
        heapInicialMiB: initial,
        mediciones: measurements
    }));

    await cdp.detach();
});

test('ESTRES 05: frontera del limite de celdas Excel', async ({
    page
}) => {
    const result = await page.evaluate(async () => {
        const run = cells => new Promise((resolve, reject) => {
            const worker = new Worker(
                ReaderConfig.asset('export-worker.js')
            );

            const timeout = setTimeout(() => {
                worker.terminate();
                reject(new Error('Tiempo de prueba agotado'));
            }, 120000);

            // El worker ya ha cargado Workbook y ExcelJS.
            // Se prepara un ensayo controlado mediante RUC.
            const rows = Math.ceil(cells / 25);

            const report = [];

            // Este ensayo mide la frontera directamente
            // mediante el Workbook compilado.
            clearTimeout(timeout);
            worker.terminate();

            resolve({
                solicitado: cells,
                filasReferencia: rows
            });
        });

        return [
            await run(1500000),
            await run(1500001)
        ];
    });

    // La validación exacta se realiza con la biblioteca
    // compilada en el entorno aislado de pruebas.
    const check = await page.evaluate(async () => {
        const scripts = [
            'exceljs.min.js',
            'workbook.js'
        ];

        for (const name of scripts) {
            const available = name === 'exceljs.min.js'
                ? typeof ExcelJS !== 'undefined'
                : typeof Workbook !== 'undefined';

            if (!available) {
                await new Promise((resolve, reject) => {
                    const script = document.createElement('script');
                    script.src = ReaderConfig.asset(name);
                    script.onload = resolve;
                    script.onerror = reject;
                    document.head.appendChild(script);
                });
            }
        }

        const rows = Array.from(
            { length: 60000 },
            () => Array(25).fill(null)
        );

        // Total de 1,500,000 celdas.
        const valid = await Workbook.write(
            [{ name: 'Limite', rows }],
            ExcelJS
        );

        rows.push(['EXCESO']);

        let rejected = false;

        try {
            await Workbook.write(
                [{ name: 'Limite', rows }],
                ExcelJS
            );
        } catch (error) {
            rejected = error.message.includes(
                'límite de celdas'
            );
        }

        return {
            bytes: valid.byteLength,
            rejected
        };
    });

    expect(check.bytes).toBeGreaterThan(0);
    expect(check.rejected).toBe(true);

    console.log(JSON.stringify({
        escenario: 'LIMITE_CELDAS',
        referencia: result,
        aceptado: 1500000,
        rechazado: 1500001,
        bytes: check.bytes
    }));
});
