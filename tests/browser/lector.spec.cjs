const { test, expect } = require('@playwright/test');
const path = require('node:path');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const fixtures = path.resolve(__dirname, '../../muestras');
const rucTxt = 'NumeroRuc|Razon social|Estado\n20123456789|EMPRESA NORTE|ACTIVO\n20987654321|EMPRESA SUR|ACTIVO\n20123456789|EMPRESA NORTE|BAJA\n|SIN RUC|ACTIVO';


const TEST_ORIGIN = 'http://127.0.0.1:8312';

    test.beforeEach(async ({ page, context }) => {
        await context.route('**/*', async route => {
            const url = new URL(route.request().url());

            if (url.origin === TEST_ORIGIN) {
                return route.continue();
            }

            return route.abort('blockedbyclient');
        });

        await page.goto('/');

        const config = await page.evaluate(() => ({
            apiUrl: ReaderConfig.apiUrl,
            apiOrigin: ReaderConfig.apiOrigin,
            telemetryMode: ReaderConfig.telemetryMode,
            withCredentials: ReaderConfig.withCredentials
        }));

        expect(config).toEqual({
            apiUrl: '',
            apiOrigin: null,
            telemetryMode: 'OFF',
            withCredentials: false
        });

        await page.locator('#intendencia')
            .selectOption('IRE-LAMBAYEQUE');
    });


async function loadTR(page) {
    await page.locator('#nav_procesador').click();
    await page.locator('#file_input').setInputFiles([
        path.join(fixtures, 'TR5_sintetico.txt'), path.join(fixtures, 'TR6_sintetico.txt')
    ]);
    await page.locator('#btn_process_data').click();
    await expect(page.locator('#tr-processing-status')).toContainText('Carga finalizada');
}

async function loadRUC(page, file) {
    await page.locator('#nav_ruc').click();
    await page.locator('#ruc-files').setInputFiles(file);
    await page.locator('#ruc-load').click();
    await expect(page.locator('#ruc-status')).toContainText('Carga finalizada');
}

async function workbook(page, click) {
    const [download] = await Promise.all([page.waitForEvent('download'), click()]);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(await download.path());
    return book;
}

test('Cruce TR5/TR6 filtra una persona y conserva todas sus filas originales en Excel', async ({ page }) => {
    const errors = [];
    const external = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
        if (!request.url().startsWith('http://127.0.0.1:8312/') && !request.url().startsWith('blob:')) external.push(request.url());
    });
    await loadTR(page);
    await expect(page.locator('#tr-person-summary')).toContainText('Cruce validado por RUC');
    await page.locator('#tr-person-search').fill('EJEMPLO');
    await expect(page.locator('#tr-cross-filter-summary')).toContainText('3 registros TR5/TR6 asociados');
    await page.locator('#tr-export-current-filter').click();
    await expect(page.locator('#tr-export-scope')).toHaveValue('filtered');
    await expect(page.locator('#tr-export-details')).toHaveJSProperty('open', true);
    await expect(page.locator('#tr-export-download')).toBeEnabled();
    await expect(page.locator('#tr-export-download')).toHaveText('Descargar 1 trabajador');
    const book = await workbook(page, () => page.locator('#tr-export-download').click());
    expect(book.getWorksheet('Trabajadores').rowCount).toBe(2);
    const tr5 = book.getWorksheet('TR5 Original');
    expect(tr5.rowCount).toBe(3);
    expect(tr5.getCell('B2').value.trim()).toBe('00000001');
    expect(tr5.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(book.getWorksheet('TR6 Original').rowCount).toBe(2);
    expect(book.getWorksheet('Fuentes').rowCount).toBe(4);
    expect(book.getWorksheet('Resumen').getCell('B9').value).toBe(3);
    await expect.poll(async () => {
        return page.evaluate(() => ({
            snapshot: TRExport.snapshot,
            busy: TRExport.busy
        }));
    }).toEqual({
        snapshot: null,
        busy: false
    });
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
});

test('Seleccionar o arrastrar nuevos TXT limpia la consulta anterior y sus exportaciones', async ({ page }) => {
    await loadTR(page);
    await page.locator('#tr-person-search').fill('EJEMPLO');
    await expect(page.locator('#tr-cross-filter-summary')).toContainText('3 registros TR5/TR6 asociados');
    await page.locator('#tr-export-current-filter').click();
    await expect(page.locator('#tr-export-scope')).toHaveValue('filtered');
    await expect(page.locator('#tr-export-download')).toBeEnabled();
    await expect(page.locator('#tr-export-details')).toHaveJSProperty('open', true);
    await page.locator('#intendencia').selectOption('IRE-AMAZONAS');
    await page.locator('#file_input').setInputFiles({ name: 'sin-cabecera.txt', mimeType: 'text/plain', buffer: Buffer.from('Formato sintético incorrecto') });
    await expect(page.locator('#preview_section')).toBeHidden();
    await expect(page.locator('#table_body')).toBeEmpty();
    await expect(page.locator('#tr-person-search')).toHaveValue('');
    await expect(page.locator('#tr-export-preview')).toHaveCount(0);
    await expect(page.locator('#tr-export-download')).toBeDisabled();
    expect(await page.evaluate(() => ({
        rows: AppState.globalRows.length, sources: AppState.trDatasets.length, snapshot: TRExport.snapshot
    }))).toEqual({ rows: 0, sources: 0, snapshot: null });

    await page.locator('#btn_process_data').click();
    await expect(page.locator('#tr-processing-status')).toContainText('Formato no reconocido');
    await expect(page.locator('#preview_section')).toBeHidden();
    await loadTR(page);

    const newReport = [
        'TR5: reporte de prueba', 'RUC: 20123456789',
        'Tipo\t\tNúmero\tApellido paterno\tNombres',
        '01\t00000111\tREEMPLAZO\tANA', '01\t00000222\tMUESTRA\tBEA'
    ].join('\n');
    const dataTransfer = await page.evaluateHandle(text => {
        const drop = new DataTransfer();
        drop.items.add(new File([text], 'muestra_TRA_2023.txt', { type: 'text/plain' }));
        return drop;
    }, newReport);
    let releaseWorker;
    const pendingWorker = new Promise(resolve => { releaseWorker = resolve; });
    await page.route('**/processing-worker.js', async route => {
        await pendingWorker;
        await route.continue().catch(() => {});
    });
    try {
        await page.locator('#upload-zone').dispatchEvent('drop', { dataTransfer });
        await expect(page.locator('#file_status')).toContainText('muestra_TRA_2023.txt');
        await expect(page.locator('#preview_section')).toBeHidden();
        await page.locator('#btn_process_data').click();
        await page.locator('#tr-cancel').click();
        await expect(page.locator('#tr-processing-status')).toHaveText('Operación cancelada.');
        await expect(page.locator('#preview_section')).toBeHidden();
    } finally {
        releaseWorker();
        await dataTransfer.dispose();
        await page.unroute('**/processing-worker.js');
    }

    await page.locator('#btn_process_data').click();
    await expect(page.locator('#tr-processing-status')).toContainText('Carga finalizada');
    await expect(page.locator('#tr-person-summary')).toContainText('2 registros originales');
    await page.locator('#intendencia').selectOption('IRE-LAMBAYEQUE');
    await page.locator('#tr-person-search').fill('REEMPLAZO');
    await page.locator('#tr-direct-download-excel').click();
    await expect(page.locator('#tr-export-scope')).toHaveValue('filtered');
    await expect(page.locator('#tr-export-scope')).toBeFocused();
    await expect(page.locator('#tr-export-preview')).toHaveCount(0);
    await expect(page.locator('#tr-export-download')).toHaveText('Descargar 1 trabajador');
    const book = await workbook(page, () => page.locator('#tr-export-download').click());
    expect(book.getWorksheet('Trabajadores').rowCount).toBe(2);
    expect(book.getWorksheet('TR5 Original').getCell('B2').value).toBe('00000111');
    expect(book.getWorksheet('Resumen').getCell('B2').value).toBe('IRE-AMAZONAS');
});

test('RUC lee ZIP y descarga el conjunto completo o filtrado', async ({ page }) => {
    const zip = await new JSZip().file('muestra-ruc.txt', rucTxt).generateAsync({ type: 'nodebuffer' });
    await loadRUC(page, { name: 'muestra-ruc.zip', mimeType: 'application/zip', buffer: zip });
    const all = await workbook(page, () => page.locator('#ruc-download').click());
    expect(all.getWorksheet('Original_1').rowCount).toBe(5);
    expect(all.getWorksheet('Original_1').getCell('A5').value).toBe('');
    expect(all.getWorksheet('Fuentes').getCell('C2').value).toBe('muestra-ruc.txt');
    await page.locator('#ruc-search').fill('EMPRESA SUR');
    const filtered = await workbook(page, () => page.locator('#ruc-download').click());
    expect(filtered.getWorksheet('Original_1').rowCount).toBe(2);
    expect(filtered.getWorksheet('Original_1').getCell('A2').value).toBe('20987654321');
});

test('RUC conserva el filtro y la intendencia después de rechazar otro archivo', async ({ page }) => {
    const buffer = Buffer.from(rucTxt.replace('EMPRESA SUR', 'EMPRESA PERÚ'));
    await loadRUC(page, { name: 'ruc-sintetico.txt', mimeType: 'text/plain', buffer });
    await page.locator('#ruc-search').fill('PERU');
    await expect(page.locator('#ruc-export-hint')).toContainText('1 registro de la sección 2');
    await page.locator('#intendencia').selectOption('IRE-AMAZONAS');
    await page.locator('#ruc-files').setInputFiles({ name: 'formato-incorrecto.txt', mimeType: 'text/plain', buffer: Buffer.from('Formato sintético incorrecto') });
    await page.locator('#ruc-load').click();
    await expect(page.locator('#ruc-status')).toContainText('Se conserva la consulta anterior');
    await expect(page.locator('#ruc-metrics')).toContainText('IRE-LAMBAYEQUE');
    await expect(page.locator('#ruc-search')).toHaveValue('PERU');
    const book = await workbook(page, () => page.locator('#ruc-download').click());
    expect(book.getWorksheet('Resumen').getCell('B2').value).toBe('IRE-LAMBAYEQUE');
    expect(book.getWorksheet('Original_1').rowCount).toBe(2);
    expect(book.getWorksheet('Original_1').getCell('B2').value).toBe('EMPRESA PERÚ');
});

test('Cancelar una exportación permite solicitar el Excel de nuevo', async ({ page }) => {
    await loadRUC(page, { name: 'muestra.txt', mimeType: 'text/plain', buffer: Buffer.from(rucTxt) });
    let hold = true;
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route('**/export-worker.js', async route => {
        if (hold) await pending;
        await route.continue().catch(() => {});
    });
    await page.locator('#ruc-download').click();
    await page.locator('#ruc-export-cancel').click();
    await expect(page.locator('#ruc-export-status')).toHaveText('Operación cancelada.');
    hold = false;
    release();
    const book = await workbook(page, () => page.locator('#ruc-download').click());
    expect(book.getWorksheet('Original_1').rowCount).toBe(5);
});

test('El cierre del panel limpia consultas TR y RUC y muestra los tipos de evento correctos', async ({ page }) => {

    await loadTR(page);

    await loadRUC(page, {
        name: 'muestra.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(rucTxt)
    });

    await page.evaluate(() => {

        const testUser = 'usuario-pruebas';
        const testPassword = 'ClaveSintetica2026!';
        const testToken = 'a'.repeat(64);



        SheetsAPI.request = async (payload) => {

            const { accion, usuario, password, token } = payload;

            if (accion === 'LOGIN') {

                if (
                    usuario !== testUser ||
                    password !== testPassword
                ) {
                    return { status: 'unauthorized' };
                }

                return {
                    status: 'ok',
                    token: testToken,
                    expires: Date.now() + 300000
                };
            }

            if (accion === 'DASHBOARD') {

                if (token !== testToken) {
                    return { status: 'unauthorized' };
                }

                return {
                    status: 'ok',
                    mode: 'ANONYMOUS',
                    visualizaciones: {},
                    descargas: {
                        'IRE-LAMBAYEQUE': 1
                    },
                    ultimosRegistros: [
                        {
                            fecha: '23/11/2026',
                            intendencia: 'IRE-LAMBAYEQUE',
                            accion: 'ERROR'
                        }
                    ]
                };
            }

            if (accion === 'LOGOUT') {

                if (token !== testToken) {
                    return { status: 'unauthorized' };
                }

                return { status: 'ok' };
            }

            throw new Error(
                'Acción no simulada: ' + accion
            );
        };
    });

    // Abrir el formulario de autenticación.
    await page.evaluate(() => {
        window.history.pushState(null, '', '/login/');
        window.dispatchEvent(new PopStateEvent('popstate'));
    });

    await expect(
        page.locator('#login-modal')
    ).toBeVisible();

    // Utilizar exclusivamente credenciales sintéticas.
    await page.locator('#login-user')
        .fill('usuario-pruebas');

    await page.locator('#login-password')
        .fill('ClaveSintetica2026!');

    await page.locator('#btn_login_submit').click();

    // Verificar el inicio de sesión.
    await expect(
        page.locator('#login-modal')
    ).toBeHidden();

    await expect(
        page.locator('#audit-tbody')
    ).toContainText('Error de procesamiento');

    expect(await page.evaluate(() => ({
        loggedIn: AppState.isLoggedIn,
        validToken: /^[a-f0-9]{64}$/i.test(
            AppState.sessionToken
        ),
        validExpiration: AppState.sessionExpires > Date.now()
    }))).toEqual({
        loggedIn: true,
        validToken: true,
        validExpiration: true
    });

    await expect(
        page.locator('#login-password')
    ).toHaveValue('');

    // Generar y descargar el reporte PDF.
    const [report] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#btn_report_pdf').click()
    ]);

    expect(report.suggestedFilename()).toMatch(/\.pdf$/);
    expect(await report.failure()).toBeNull();

    // Cerrar la sesión administrativa.
    await page.locator('#btn_logout').click();

    await expect(
        page.locator('#page-inicio')
    ).toBeVisible();

    await expect(
        page.locator('#ruc-page')
    ).toHaveText('Sin resultados');

    // Comprobar la limpieza de datos y sesión.
    expect(await page.evaluate(() => ({
        resultsTR: AppState.trDatasets.length,
        model: TRView.analysis,
        snapshot: TRExport.snapshot,
        session: AppState.sessionToken,
        expires: AppState.sessionExpires,
        loggedIn: AppState.isLoggedIn
    }))).toEqual({
        resultsTR: 0,
        model: null,
        snapshot: null,
        session: null,
        expires: 0,
        loggedIn: false
    });
});

test('TR5/TR6 exporta el conjunto completo sin perder registros originales', async ({ page }) => {
    await loadTR(page);

    await page.locator('#tr-direct-download-excel').click();

    await page.locator('#tr-export-scope').selectOption('all');

    await expect(
        page.locator('#tr-export-download')
    ).toBeEnabled();

    const book = await workbook(
        page,
        () => page.locator('#tr-export-download').click()
    );

    // Seis registros TR5 más encabezado.
    expect(
        book.getWorksheet('TR5 Original').rowCount
    ).toBe(7);

    // Cuatro registros TR6 más encabezado.
    expect(
        book.getWorksheet('TR6 Original').rowCount
    ).toBe(5);

    // Diez registros originales más encabezado.
    expect(
        book.getWorksheet('Fuentes').rowCount
    ).toBe(11);

    expect(
        book.getWorksheet('Resumen').getCell('B9').value
    ).toBe(10);

    await expect.poll(() =>
        page.evaluate(() => ({
            snapshot: TRExport.snapshot,
            busy: TRExport.busy
        }))
    ).toEqual({
        snapshot: null,
        busy: false
    });
});

test('TR5/TR6 exporta únicamente los trabajadores seleccionados mediante casillas', async ({ page }) => {
    await loadTR(page);

    await page.locator('#tr-person-search').fill('EJEMPLO');

    await expect(
        page.locator('#tr-cross-filter-summary')
    ).toContainText('3 registros TR5/TR6 asociados');

    const checkbox = page.locator('#tr-person-body')
        .getByRole('checkbox');

    await expect(checkbox).toHaveCount(1);

    await checkbox.check();

    await expect(
        page.locator('#tr-selection-count')
    ).toContainText('1 trabajadores seleccionados');

    // Retirar la búsqueda para comprobar que la selección
    // es independiente de los resultados filtrados.
    await page.locator('#tr-person-search').fill('');

    await page.locator('#tr-direct-download-excel').click();

    await page.locator('#tr-export-scope')
        .selectOption('selected');

    await expect(
        page.locator('#tr-export-scope')
    ).toHaveValue('selected');

    await expect(
        page.locator('#tr-export-download')
    ).toHaveText('Descargar 1 trabajador');

    const book = await workbook(
        page,
        () => page.locator('#tr-export-download').click()
    );

    expect(
        book.getWorksheet('Trabajadores').rowCount
    ).toBe(2);

    expect(
        book.getWorksheet('TR5 Original').rowCount
    ).toBe(3);

    expect(
        book.getWorksheet('TR6 Original').rowCount
    ).toBe(2);

    expect(
        book.getWorksheet('TR5 Original')
            .getCell('B2').value.trim()
    ).toBe('00000001');

    expect(
        book.getWorksheet('Fuentes').rowCount
    ).toBe(4);

    expect(
        book.getWorksheet('Resumen').getCell('B9').value
    ).toBe(3);
});

test('TR5/TR6 exporta un trabajador individual desde su ficha', async ({ page }) => {
    const errors = [];

    page.on('pageerror', error => {
        errors.push(error.message);
    });

    await loadTR(page);

    await page.locator('#tr-person-search').fill('EJEMPLO');

    await expect(
        page.locator('#tr-cross-filter-summary')
    ).toContainText('3 registros TR5/TR6 asociados');

    await page.locator('#tr-person-body')
        .getByRole('button', { name: 'Ver ficha' })
        .click();

    const detail = page.locator('#tr-person-detail');

    await expect(detail).toContainText('00000001');

    await detail.getByRole('button', {
        name: 'Exportar este trabajador'
    }).click();

    await expect(
        page.locator('#tr-export-scope')
    ).toHaveValue('individual');

    await expect(
        page.locator('#tr-export-details')
    ).toHaveJSProperty('open', true);

    await expect(
        page.locator('#tr-export-download')
    ).toBeEnabled();

    await expect(
        page.locator('#tr-export-download')
    ).toHaveText('Descargar 1 trabajador');

    const book = await workbook(
        page,
        () => page.locator('#tr-export-download').click()
    );

    expect(
        book.getWorksheet('Trabajadores').rowCount
    ).toBe(2);

    expect(
        book.getWorksheet('TR5 Original').rowCount
    ).toBe(3);

    expect(
        book.getWorksheet('TR6 Original').rowCount
    ).toBe(2);

    expect(
        book.getWorksheet('Fuentes').rowCount
    ).toBe(4);

    expect(
        book.getWorksheet('TR5 Original')
            .getCell('B2').value.trim()
    ).toBe('00000001');

    expect(
        book.getWorksheet('Resumen').getCell('B9').value
    ).toBe(3);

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
});

test('TR5/TR6 genera una instantánea nueva en cada exportación consecutiva', async ({ page }) => {
    const errors = [];

    page.on('pageerror', error => {
        errors.push(error.message);
    });

    await loadTR(page);

    // Primera exportación: trabajador filtrado.
    await page.locator('#tr-person-search').fill('EJEMPLO');

    await expect(
        page.locator('#tr-cross-filter-summary')
    ).toContainText('3 registros TR5/TR6 asociados');

    await page.locator('#tr-export-current-filter').click();

    await expect(
        page.locator('#tr-export-scope')
    ).toHaveValue('filtered');

    const firstBook = await workbook(
        page,
        () => page.locator('#tr-export-download').click()
    );

    expect(
        firstBook.getWorksheet('TR5 Original').rowCount
    ).toBe(3);

    expect(
        firstBook.getWorksheet('TR6 Original').rowCount
    ).toBe(2);

    expect(
        firstBook.getWorksheet('Resumen').getCell('B9').value
    ).toBe(3);

    await expect.poll(() =>
        page.evaluate(() => ({
            snapshot: TRExport.snapshot,
            busy: TRExport.busy
        }))
    ).toEqual({
        snapshot: null,
        busy: false
    });

    // Segunda exportación: conjunto completo.
    await page.locator('#tr-person-search').fill('');

    await page.locator('#tr-direct-download-excel').click();

    await page.locator('#tr-export-scope').selectOption('all');

    await expect(
        page.locator('#tr-export-download')
    ).toBeEnabled();

    const secondBook = await workbook(
        page,
        () => page.locator('#tr-export-download').click()
    );

    expect(
        secondBook.getWorksheet('TR5 Original').rowCount
    ).toBe(7);

    expect(
        secondBook.getWorksheet('TR6 Original').rowCount
    ).toBe(5);

    expect(
        secondBook.getWorksheet('Fuentes').rowCount
    ).toBe(11);

    expect(
        secondBook.getWorksheet('Resumen').getCell('B9').value
    ).toBe(10);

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
});


test('TR5/TR6 invalida una exportación en curso sin descargar datos anteriores', async ({ page }) => {

    const downloads = [];
    const errors = [];

    page.on('download', download => {
        downloads.push(download.suggestedFilename());
    });

    page.on('pageerror', error => {
        errors.push(error.message);
    });

    await loadTR(page);

    // Preparar una exportación filtrada.
    await page.locator('#tr-person-search').fill('EJEMPLO');

    await expect(
        page.locator('#tr-cross-filter-summary')
    ).toContainText('3 registros TR5/TR6 asociados');

    await page.locator('#tr-export-current-filter').click();

    await expect(
        page.locator('#tr-export-scope')
    ).toHaveValue('filtered');

    // Registrar las solicitudes de estadísticas de descarga
    // sin utilizar el backend institucional.
    await page.evaluate(() => {
        window.__testExportEvents = [];

        const original = Dashboard.registrarEnDrive.bind(Dashboard);

        Dashboard.registrarEnDrive = (accion, metadata) => {
            if (accion === 'DESCARGAR_EXCEL') {
                window.__testExportEvents.push({
                    accion,
                    registros: metadata.registros,
                    modulo: metadata.modulo
                });
            }

            return original(accion, metadata);
        };
    });

    // Retener la carga del Worker para controlar la cancelación.
    let releaseWorker;

    const pendingWorker = new Promise(resolve => {
        releaseWorker = resolve;
    });

    let workerIntercepted = false;

    const workerRoute = async route => {
        workerIntercepted = true;

        await pendingWorker;

        await route.continue().catch(() => {});
    };

    await page.route('**/export-worker.js', workerRoute);

    try {

        await page.locator('#tr-export-download').click();

        await expect.poll(() => workerIntercepted)
            .toBe(true);

        // Confirmar que la exportación sigue en curso.
        await expect.poll(() =>
            page.evaluate(() => ({
                busy: TRExport.busy,
                hasSnapshot: TRExport.snapshot !== null,
                activeJob: Processing.jobs.has('EXPORT_TR')
            }))
        ).toEqual({
            busy: true,
            hasSnapshot: true,
            activeJob: true
        });

        await expect(
            page.locator('#tr-export-download')
        ).toBeDisabled();

        // El cambio de búsqueda debe invalidar la operación.
        await page.locator('#tr-person-search').fill('');

        await expect.poll(() =>
            page.evaluate(() => ({
                busy: TRExport.busy,
                snapshot: TRExport.snapshot,
                activeJob: Processing.jobs.has('EXPORT_TR')
            }))
        ).toEqual({
            busy: false,
            snapshot: null,
            activeJob: false
        });

        // No debe registrarse una exportación cancelada.
        expect(downloads).toEqual([]);

        expect(await page.evaluate(() =>
            window.__testExportEvents
        )).toEqual([]);

    } finally {

        releaseWorker();

        await page.unroute(
            '**/export-worker.js',
            workerRoute
        );
    }

    // Solicitar nuevamente el Excel, ahora con todos los registros.
    await page.locator('#tr-direct-download-excel').click();

    await page.locator('#tr-export-scope')
        .selectOption('all');

    await expect(
        page.locator('#tr-export-download')
    ).toBeEnabled();

    const book = await workbook(
        page,
        () => page.locator('#tr-export-download').click()
    );

    // El nuevo archivo debe contener todos los registros.
    expect(
        book.getWorksheet('TR5 Original').rowCount
    ).toBe(7);

    expect(
        book.getWorksheet('TR6 Original').rowCount
    ).toBe(5);

    expect(
        book.getWorksheet('Fuentes').rowCount
    ).toBe(11);

    expect(
        book.getWorksheet('Resumen').getCell('B9').value
    ).toBe(10);

    // Verificar que todos los recursos quedaron liberados.
    await expect.poll(() =>
        page.evaluate(() => ({
            busy: TRExport.busy,
            snapshot: TRExport.snapshot,
            activeJob: Processing.jobs.has('EXPORT_TR')
        }))
    ).toEqual({
        busy: false,
        snapshot: null,
        activeJob: false
    });

    // Solo debe existir una descarga válida.
    expect(downloads).toHaveLength(1);

    // Solo debe existir un evento de exportación válida.
    expect(await page.evaluate(() =>
        window.__testExportEvents
    )).toEqual([
        {
            accion: 'DESCARGAR_EXCEL',
            registros: 10,
            modulo: 'TR5_TR6'
        }
    ]);

    expect(errors).toEqual([]);
});

test('TR5/TR6 reconoce encabezados alternativos y actualiza correctamente los gráficos', async ({ page }) => {
    const errors = [];

    page.on('pageerror', error => {
        errors.push(error.message);
    });

    const tr5 = [
        'TR5: reporte',
        'NRO DE RUC: 20123456789',
        'Tipo de Documento|Número|Apellido paterno|Apellido materno|Nombres|Oficio',
        '01|00000001|Garcia|Perez|Maria|Operario',
        '01|00000002|Lopez|Rojas|Ana|Operario',
        '04|00000003|Torres|Diaz|Pedro|Supervisor'
    ].join('\n');

    const tr6 = [
        'TR6: reporte',
        'NRO DE RUC: 20123456789',
        'Tipo Doc.|Número|Apellido paterno|Apellido materno|Nombres|Cargo',
        '01|00000001|Garcia|Perez|Maria|Auxiliar',
        '04|00000003|Torres|Diaz|Pedro|'
    ].join('\n');

    await page.locator('#nav_procesador').click();

    await page.locator('#file_input').setInputFiles([
        {
            name: 'TR5_graficos.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from(tr5, 'utf8')
        },
        {
            name: 'TR6_graficos.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from(tr6, 'utf8')
        }
    ]);

    await page.locator('#btn_process_data').click();

    await expect(
        page.locator('#tr-processing-status')
    ).toContainText('Carga finalizada');

    const readCharts = () => page.evaluate(() => {
        const counts = chart => Object.fromEntries(
            chart.data.labels.map((label, index) => [
                label,
                chart.data.datasets[0].data[index]
            ])
        );

        return {
            tipos: counts(window.chartFileTipo),
            ocupaciones: counts(window.chartFileOcup),
            registros: AppState.globalRows.length
        };
    });

    const selectSource = async type => {
        const index = await page.evaluate(
            type => AppState.trDatasets.findIndex(
                dataset => dataset.type === type
            ),
            type
        );

        expect(index).toBeGreaterThanOrEqual(0);

        await page.locator('#tr-source-select')
            .selectOption(String(index));
    };

    // Validar gráficos del TR5.
    await selectSource('TR5');

    await expect.poll(readCharts).toEqual({
        tipos: {
            '01': 2,
            '04': 1
        },
        ocupaciones: {
            Operario: 2,
            Supervisor: 1
        },
        registros: 3
    });

    // Validar actualización de gráficos al cambiar al TR6.
    await selectSource('TR6');

    await expect.poll(readCharts).toEqual({
        tipos: {
            '01': 1,
            '04': 1
        },
        ocupaciones: {
            Auxiliar: 1,
            'No Reportado': 1
        },
        registros: 2
    });

    // Verificar que volver al TR5 conserva sus datos.
    await selectSource('TR5');

    await expect.poll(readCharts).toEqual({
        tipos: {
            '01': 2,
            '04': 1
        },
        ocupaciones: {
            Operario: 2,
            Supervisor: 1
        },
        registros: 3
    });

    expect(errors).toEqual([]);
});

test('Dashboard valida indicadores, empates, ausencia de datos y errores de consulta', async ({ page }) => {

    const errors = [];

    page.on('pageerror', error => {
        errors.push(error.message);
    });

    await page.evaluate(() => {

        AppState.isLoggedIn = true;
        AppState.sessionToken = 'b'.repeat(64);
        AppState.sessionExpires = Date.now() + 300000;

        window.dashboardTestData = {
            status: 'ok',
            mode: 'ANONYMOUS',
            visualizaciones: {
                'IRE-LAMBAYEQUE': 20,
                'IRE-PIURA': 15
            },
            descargas: {
                'IRE-LAMBAYEQUE': 5,
                'IRE-PIURA': 10
            },
            mesActual: 50,
            mesAnterior: 40,
            limited: false,
            ultimosRegistros: [
                {
                    fecha: '14/12/2026',
                    intendencia: 'IRE-LAMBAYEQUE',
                    accion: 'VISUALIZACIÓN'
                }
            ]
        };

        SheetsAPI.request = async ({ accion }) => {
            if (accion !== 'DASHBOARD') {
                throw new Error('Acción inesperada');
            }

            if (window.dashboardTestData === null) {
                throw new Error('Error simulado de conexión');
            }

            return window.dashboardTestData;
        };

        UI.showPage('dashboard');

        return Dashboard.renderDashboard();
    });

    // 1. Totales e intendencias empatadas.

    await expect(
        page.locator('#stat-total-vis')
    ).toHaveText('35');

    await expect(
        page.locator('#stat-total-desc')
    ).toHaveText('15');

    await expect(
        page.locator('#stat-top-sede')
    ).toHaveText('IRE-LAMBAYEQUE / IRE-PIURA');

    await expect(
        page.locator('#stat-growth')
    ).toHaveText('25.0%');

    await expect(
        page.locator('#btn_report_pdf')
    ).toBeEnabled();

    // 2. Crecimiento de cero por ciento.

    await page.evaluate(() => {
        window.dashboardTestData.mesActual = 40;
        return Dashboard.renderDashboard();
    });

    await expect(
        page.locator('#stat-growth')
    ).toHaveText('0.0%');

    await expect(
        page.locator('#stat-growth')
    ).toHaveClass(/text-gray-500/);

    // 3. Crecimiento negativo.

    await page.evaluate(() => {
        window.dashboardTestData.mesActual = 30;
        return Dashboard.renderDashboard();
    });

    await expect(
        page.locator('#stat-growth')
    ).toHaveText('25.0%');

    await expect(
        page.locator('#stat-growth')
    ).toHaveClass(/text-red-600/);

    // 4. Ventana de estadísticas limitada.

    await page.evaluate(() => {
        window.dashboardTestData.limited = true;
        window.dashboardTestData.windowLimit = 5000;
        return Dashboard.renderDashboard();
    });

    await expect(
        page.locator('#stat-growth')
    ).toHaveText('N/A');

    await expect(
        page.locator('#dashboard-scope')
    ).toContainText('5000 eventos');

    // 5. Error después de una consulta exitosa.

    await page.evaluate(() => {
        window.dashboardTestData = null;
        return Dashboard.renderDashboard();
    });

    await expect(
        page.locator('#stat-total-vis')
    ).toHaveText('Sin datos');

    await expect(
        page.locator('#stat-total-desc')
    ).toHaveText('Sin datos');

    await expect(
        page.locator('#stat-top-sede')
    ).toHaveText('NINGUNA');

    await expect(
        page.locator('#stat-growth')
    ).toHaveText('N/A');

    await expect(
        page.locator('#audit-tbody')
    ).toContainText('Sin actividad registrada');

    await expect(
        page.locator('#btn_report_pdf')
    ).toBeDisabled();

    expect(await page.evaluate(() => ({
        vistas: AppState.vistasPorInt,
        descargas: AppState.descargasPorInt,
        chartVis: window['chart-visChart'],
        chartDesc: window['chart-descChart']
    }))).toEqual({
        vistas: {},
        descargas: {},
        chartVis: null,
        chartDesc: null
    });

    // 6. Recuperación del Dashboard sin registros.

    await page.evaluate(() => {

        window.dashboardTestData = {
            status: 'ok',
            mode: 'ANONYMOUS',
            visualizaciones: {},
            descargas: {},
            mesActual: 0,
            mesAnterior: 0,
            limited: false,
            ultimosRegistros: []
        };

        return Dashboard.renderDashboard();
    });

    await expect(
        page.locator('#stat-total-vis')
    ).toHaveText('0');

    await expect(
        page.locator('#stat-total-desc')
    ).toHaveText('0');

    await expect(
        page.locator('#stat-top-sede')
    ).toHaveText('NINGUNA');

    await expect(
        page.locator('#stat-growth')
    ).toHaveText('N/A');

    await expect(
        page.locator('#btn_report_pdf')
    ).toBeEnabled();

    expect(errors).toEqual([]);
});

test('Dashboard muestra como máximo las 20 actividades recientes', async ({ page }) => {

    await page.evaluate(() => {
        const registros = Array.from(
            { length: 44 },
            (_, i) => ({
                fecha: '22/12/2026 11:00:00',
                intendencia: 'IRE-ANCASH',
                accion: 'VISUALIZACIÓN'
            })
        );

        Dashboard.renderAuditLog(registros);
    });

    const filas = page.locator('#audit-tbody tr.audit-row');

    await expect(filas).toHaveCount(20);

    await expect(
        filas.first().locator('td').first()
    ).toHaveText('1');

    await expect(
        filas.last().locator('td').first()
    ).toHaveText('20');
});


test('Acceso administrativo exclusivo mediante URL', async ({ page }) => {

    await page.goto('/');

    await expect(
        page.locator('#nav_dashboard')
    ).toHaveCount(0);

    await expect(
        page.locator('#login-modal')
    ).toBeHidden();

    await page.goto('/login');

    await expect(page).toHaveURL(/\/login\/$/);

    await expect(
        page.locator('#login-modal')
    ).toBeVisible();

    await expect(
        page.locator('#page-dashboard')
    ).toBeHidden();

    await expect(
        page.locator('#login-user')
    ).toBeFocused();

    await page.locator('#btn_login_cancel').click();

    await expect(page).toHaveURL(
        new URL('/', page.url()).href
    );

    await expect(
        page.locator('#login-modal')
    ).toBeHidden();

    await expect(
        page.locator('#page-inicio')
    ).toBeVisible();
});
