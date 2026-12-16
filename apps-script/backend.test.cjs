
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { test } = require('node:test');

// ============================================================
// CONFIGURACIÓN DE PRUEBAS
// ============================================================

const ADMIN_USER = 'admin-prueba';
const ADMIN_PASSWORD = 'Password-Sintetico-2026';
const ADMIN_SALT = 'a'.repeat(32);

const HEADERS = [
    'Fecha',
    'IdEvento',
    'Intendencia',
    'Modulo',
    'Accion',
    'Registros',
    'Archivos'
];

function derivePassword(bytes, salt) {
    return createHash('sha256')
        .update(Buffer.from(bytes))
        .update(salt)
        .digest('hex');
}

const ADMIN_HASH = derivePassword(
    Buffer.from(ADMIN_PASSWORD),
    ADMIN_SALT
);

// ============================================================
// SIMULACIÓN DE GOOGLE APPS SCRIPT
// ============================================================

function setup() {

    const props = new Map([
        ['ADMIN_USER', ADMIN_USER],
        ['ADMIN_PASSWORD_SALT', ADMIN_SALT],
        ['ADMIN_PASSWORD_HASH', ADMIN_HASH],
        ['INSTITUTIONAL_DOMAIN', 'example.test'],
        ['OFFICES_BY_USER', JSON.stringify({
            'reader@example.test': 'IRE-LIMA'
        })],
        ['TELEMETRY_MODE', 'ANONYMOUS'],
        ['SPREADSHEET_ID', 'spreadsheet-test']
    ]);

    const cache = new Map();
    const ranges = [];

    let email = '';
    let locked = false;

    let now = new Date(
        '2026-11-23T12:00:00Z'
    ).getTime();

    class Clock extends Date {
        constructor(...args) {
            super(...(args.length ? args : [now]));
        }

        static now() {
            return now;
        }
    }

    const propertyApi = {
        getProperty: key => props.get(key) ?? null,

        setProperty: (key, value) => {
            props.set(key, String(value));
        },

        deleteProperty: key => {
            props.delete(key);
        }
    };

    // ========================================================
    // SIMULACIÓN DE HOJAS INDEPENDIENTES
    // ========================================================

    function createSheet(name) {

        const rows = [];

        return {
            rows,

            getName: () => name,

            getLastRow: () => rows.length,

            getLastColumn: () =>
                rows.reduce(
                    (max, row) => Math.max(max, row.length),
                    0
                ),

            appendRow: row => {
                rows.push(Array.from(row));
            },

            setFrozenRows() {},

            getRange(first, column, count = 1, width = 1) {

                ranges.push({
                    sheet: name,
                    first,
                    column,
                    count,
                    width
                });

                return {
                    getValues() {
                        return Array.from(
                            { length: count },
                            (_, index) => {

                                const row =
                                    rows[first - 1 + index] || [];

                                return Array.from(
                                    { length: width },
                                    (_, offset) =>
                                        row[column - 1 + offset] ?? ''
                                );
                            }
                        );
                    },

                    getValue() {
                        return rows[first - 1]?.[column - 1] ?? '';
                    },

                    setFontWeight() {
                        return this;
                    },

                    setBackground() {
                        return this;
                    },

                    setFontColor() {
                        return this;
                    },

                    createTextFinder(id) {
                        return {
                            matchEntireCell() {
                                return this;
                            },

                            findNext() {
                                const index = rows
                                    .slice(
                                        first - 1,
                                        first - 1 + count
                                    )
                                    .findIndex(row =>
                                        row[column - 1] === id
                                    );

                                return index < 0
                                    ? null
                                    : {
                                        getRow: () => first + index
                                    };
                            }
                        };
                    }
                };
            }
        };
    }

    const anonymousSheet = createSheet('Eventos_v3');

    const institutionalSheet = createSheet(
        'Eventos_v3_Institucional'
    );

    anonymousSheet.appendRow(HEADERS);
    institutionalSheet.appendRow(HEADERS);

    const sheets = new Map([
        ['Eventos_v3', anonymousSheet],
        ['Eventos_v3_Institucional', institutionalSheet]
    ]);

    const spreadsheet = {
        getId: () => 'spreadsheet-test',

        getSheetByName: name => sheets.get(name) || null,

        insertSheet: name => {
            const sheet = createSheet(name);
            sheets.set(name, sheet);
            return sheet;
        }
    };

    // ========================================================
    // ENTORNO AISLADO
    // ========================================================

    const context = vm.createContext({

        Date: Clock,

        console: {
            log() {},
            error() {},
            warn() {}
        },

        Session: {
            getActiveUser: () => ({
                getEmail: () => email
            })
        },

        PropertiesService: {
            getScriptProperties: () => propertyApi
        },

        CacheService: {
            getScriptCache: () => ({

                put(key, value, seconds) {
                    cache.set(key, {
                        value: String(value),
                        expires:
                            now + Number(seconds) * 1000
                    });
                },

                get(key) {
                    const entry = cache.get(key);

                    if (!entry) return null;

                    if (entry.expires <= now) {
                        cache.delete(key);
                        return null;
                    }

                    return entry.value;
                },

                remove(key) {
                    cache.delete(key);
                }
            })
        },

        LockService: {
            getScriptLock: () => ({

                tryLock() {
                    if (locked) return false;

                    locked = true;
                    return true;
                },

                releaseLock() {
                    locked = false;
                }
            })
        },

        SpreadsheetApp: {
            getActiveSpreadsheet: () => spreadsheet,

            openById: id => {
                if (id !== 'spreadsheet-test') {
                    throw new Error('Spreadsheet inexistente.');
                }

                return spreadsheet;
            }
        },

        Utilities: {

            DigestAlgorithm: {
                SHA_256: 'sha256'
            },

            Charset: {
                UTF_8: 'utf-8'
            },

            computeDigest: (algorithm, value) =>
                [
                    ...createHash(algorithm)
                        .update(value)
                        .digest()
                ],

            getUuid: randomUUID,

            newBlob: value => ({
                getBytes: () => Array.from(
                    Buffer.from(value, 'utf8')
                )
            }),

            formatDate(value, timezone, format) {

                const formatter = new Intl.DateTimeFormat(
                    'en-GB',
                    {
                        timeZone: timezone,
                        year: 'numeric',
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                        hourCycle: 'h23'
                    }
                );

                const parts = Object.fromEntries(
                    formatter.formatToParts(value)
                        .filter(part => part.type !== 'literal')
                        .map(part => [
                            part.type,
                            part.value
                        ])
                );

                if (format === 'yyyy-MM') {
                    return `${parts.year}-${parts.month}`;
                }

                return (
                    `${parts.day}/${parts.month}/${parts.year} ` +
                    `${parts.hour}:${parts.minute}:${parts.second}`
                );
            }
        },

        ContentService: {
            createTextOutput: text => ({
                setMimeType: () => JSON.parse(text)
            }),

            MimeType: {
                JSON: 'json'
            }
        },

        // Simulación de la derivación de contraseñas.
        // No ejecuta ni certifica el algoritmo criptográfico real.

        LectorSeguridad: {
            derivarPassword: derivePassword
        }
    });

    const source = fs.readFileSync(
        path.join(__dirname, 'Code.gs'),
        'utf8'
    );

    vm.runInContext(source, context);

    const post = data => context.doPost({
        postData: {
            contents: JSON.stringify(data)
        }
    });

    function login(password = ADMIN_PASSWORD) {
        return post({
            accion: 'LOGIN',
            usuario: ADMIN_USER,
            password
        });
    }

    function dashboard() {
        const session = login();

        assert.equal(session.status, 'ok');

        return post({
            accion: 'DASHBOARD',
            token: session.token
        });
    }

    return {
        context,
        props,
        cache,
        ranges,
        sheets,
        anonymousSheet,
        institutionalSheet,
        post,
        login,
        dashboard,

        setEmail(value) {
            email = value;
        },

        advance(ms) {
            now += ms;
        },

        setDate(value) {
            now = new Date(value).getTime();
        }
    };
}

// ============================================================
// EVENTOS SINTÉTICOS
// ============================================================

function event(overrides = {}) {
    return {
        eventId: randomUUID(),
        intendencia: 'IRE-LIMA',
        modulo: 'RUC',
        accion: 'VISUALIZACIÓN',
        registros: 100,
        archivos: 1,
        ...overrides
    };
}

// ============================================================
// 1. ESTRUCTURA DE GOOGLE SHEETS
// ============================================================

test('La hoja de estadísticas conserva exactamente siete columnas', () => {

    const env = setup();

    assert.equal(
        env.post(event()).status,
        'ok'
    );

    const rows = env.anonymousSheet.rows;

    assert.deepEqual(rows[0], HEADERS);
    assert.equal(rows[1].length, 7);

    assert.equal(rows[1][2], 'IRE-LIMA');
    assert.equal(rows[1][3], 'RUC');
    assert.equal(rows[1][4], 'VISUALIZACIÓN');
    assert.equal(rows[1][5], 100);
    assert.equal(rows[1][6], 1);

    assert.equal(
        env.anonymousSheet.getLastColumn(),
        7
    );
});

// ============================================================
// 2. COMPATIBILIDAD CON CLIENTES ANTERIORES
// ============================================================

test('Los campos antiguos se reciben pero no se almacenan', () => {

    const env = setup();

    const result = env.post(event({
        duracionMs: 250,
        bytes: 2048,
        version: '3.3.2'
    }));

    assert.equal(result.status, 'ok');

    const row = env.anonymousSheet.rows[1];

    assert.equal(row.length, 7);
    assert.ok(!row.includes('3.3.2'));
    assert.ok(!row.includes(2048));
    assert.ok(!row.includes(250));
    assert.ok(!row.includes('ANONYMOUS'));
});

// ============================================================
// 3. AUTENTICACIÓN ADMINISTRATIVA
// ============================================================

test('El administrador puede iniciar sesión con credenciales válidas', () => {

    const env = setup();
    const result = env.login();

    assert.equal(result.status, 'ok');

    assert.match(
        result.token,
        /^[a-f0-9]{64}$/i
    );

    assert.ok(
        Number.isFinite(result.expires)
    );
});

test('El administrador no puede iniciar sesión con contraseña incorrecta', () => {

    const env = setup();

    assert.equal(
        env.login('Password-Incorrecto-2026').status,
        'unauthorized'
    );
});

test('Se rechazan usuarios administrativos incorrectos', () => {

    const env = setup();

    assert.equal(
        env.post({
            accion: 'LOGIN',
            usuario: 'usuario-no-autorizado',
            password: ADMIN_PASSWORD
        }).status,
        'unauthorized'
    );
});

test('El Dashboard exige una sesión administrativa válida', () => {

    const env = setup();

    assert.equal(
        env.post({
            accion: 'DASHBOARD'
        }).status,
        'unauthorized'
    );

    assert.equal(
        env.post({
            accion: 'DASHBOARD',
            token: 'token-invalido'
        }).status,
        'unauthorized'
    );

    assert.equal(
        env.dashboard().status,
        'ok'
    );
});

test('Cerrar sesión revoca el token administrativo', () => {

    const env = setup();
    const session = env.login();

    assert.equal(session.status, 'ok');

    assert.equal(
        env.post({
            accion: 'LOGOUT',
            token: session.token
        }).status,
        'ok'
    );

    assert.equal(
        env.post({
            accion: 'DASHBOARD',
            token: session.token
        }).status,
        'unauthorized'
    );
});

test('La sesión administrativa expira después de treinta minutos', () => {

    const env = setup();
    const session = env.login();

    assert.equal(session.status, 'ok');

    env.advance(30 * 60 * 1000 + 1);

    assert.equal(
        env.post({
            accion: 'DASHBOARD',
            token: session.token
        }).status,
        'unauthorized'
    );
});

test('Cambiar el hash administrativo invalida las sesiones existentes', () => {

    const env = setup();
    const session = env.login();

    assert.equal(session.status, 'ok');

    env.props.set(
        'ADMIN_PASSWORD_HASH',
        'b'.repeat(64)
    );

    assert.equal(
        env.post({
            accion: 'DASHBOARD',
            token: session.token
        }).status,
        'unauthorized'
    );
});

// ============================================================
// 4. CONTROL DE INTENTOS DE AUTENTICACIÓN
// ============================================================

test('El backend limita los intentos fallidos de autenticación', () => {

    const env = setup();

    for (let index = 0; index < 10; index++) {

        assert.equal(
            env.login('Password-Incorrecto-2026').status,
            'unauthorized'
        );
    }

    assert.equal(
        env.login().status,
        'rate_limited'
    );

    env.advance(10 * 60 * 1000 + 1);

    assert.equal(
        env.login().status,
        'ok'
    );
});

// ============================================================
// 5. VALIDACIÓN DE METADATOS
// ============================================================

test('Se rechazan campos adicionales no autorizados', () => {

    const env = setup();

    assert.equal(
        env.post(event({
            nombres: 'Dato personal no permitido'
        })).status,
        'invalid_event'
    );

    assert.equal(
        env.anonymousSheet.rows.length,
        1
    );
});

test('Se rechazan intendencias, módulos y acciones desconocidos', () => {

    const env = setup();

    const invalid = [
        { intendencia: 'IRE-INEXISTENTE' },
        { intendencia: '=FORMULA()' },
        { modulo: 'DESCONOCIDO' },
        { accion: 'ACCION_INVALIDA' },
        { eventId: 'id-invalido' }
    ];

    for (const fields of invalid) {

        assert.equal(
            env.post(event(fields)).status,
            'invalid_event'
        );
    }
});

test('Se validan los límites de registros y archivos', () => {

    const env = setup();

    const invalid = [
        { registros: -1 },
        { registros: 60001 },
        { registros: 1.5 },
        { registros: '100' },
        { archivos: -1 },
        { archivos: 21 },
        { archivos: 1.5 }
    ];

    for (const fields of invalid) {

        assert.equal(
            env.post(event(fields)).status,
            'invalid_event'
        );
    }

    assert.equal(
        env.post(event({
            registros: 60000,
            archivos: 20
        })).status,
        'ok'
    );
});

// ============================================================
// 6. REGISTRO DE TODOS LOS MÓDULOS
// ============================================================

test('TR5, TR6, TR5_TR6 y RUC registran visualizaciones y descargas', () => {

    const env = setup();

    const modules = [
        'TR5',
        'TR6',
        'TR5_TR6',
        'RUC'
    ];

    for (const modulo of modules) {

        assert.equal(
            env.post(event({
                modulo,
                accion: 'VISUALIZACIÓN'
            })).status,
            'ok'
        );

        assert.equal(
            env.post(event({
                modulo,
                accion: 'DESCARGAR_EXCEL'
            })).status,
            'ok'
        );
    }

    assert.equal(
        env.anonymousSheet.rows.length,
        9
    );

    const result = env.dashboard();

    assert.equal(
        result.visualizaciones['IRE-LIMA'],
        4
    );

    assert.equal(
        result.descargas['IRE-LIMA'],
        4
    );

    for (const modulo of modules) {

        assert.equal(
            result.porModulo[modulo].procesamientos,
            1
        );

        assert.equal(
            result.porModulo[modulo].exportaciones,
            1
        );
    }
});

// ============================================================
// 7. DEDUPLICACIÓN
// ============================================================

test('El mismo evento no se registra dos veces', () => {

    const env = setup();
    const input = event();

    assert.equal(
        env.post(input).status,
        'ok'
    );

    assert.equal(
        env.post(input).duplicate,
        true
    );

    assert.equal(
        env.anonymousSheet.rows.length,
        2
    );
});

test('La deduplicación funciona incluso sin la caché del evento', () => {

    const env = setup();
    const input = event();

    assert.equal(
        env.post(input).status,
        'ok'
    );

    env.cache.delete(
        'event:ANONYMOUS:' + input.eventId
    );

    const repeated = env.post(input);

    assert.equal(repeated.status, 'ok');
    assert.equal(repeated.duplicate, true);

    assert.equal(
        env.anonymousSheet.rows.length,
        2
    );
});

// ============================================================
// 8. MODALIDADES DE TELEMETRÍA
// ============================================================

test('El modo OFF impide registrar eventos', () => {

    const env = setup();

    env.props.set(
        'TELEMETRY_MODE',
        'OFF'
    );

    assert.equal(
        env.post(event()).status,
        'disabled'
    );

    assert.equal(
        env.anonymousSheet.rows.length,
        1
    );
});

test('El modo institucional exige sesión y oficina autorizada', () => {

    const env = setup();

    env.props.set(
        'TELEMETRY_MODE',
        'INSTITUTIONAL'
    );

    assert.equal(
        env.post(event()).status,
        'unauthorized'
    );

    env.setEmail('reader@example.test');

    const session = env.post({
        accion: 'TELEMETRY_SESSION'
    });

    assert.equal(session.status, 'ok');

    assert.equal(
        env.post(event({
            token: session.token,
            intendencia: 'IRE-ICA'
        })).status,
        'unauthorized'
    );

    assert.equal(
        env.post(event({
            token: session.token
        })).status,
        'ok'
    );

    assert.equal(
        env.institutionalSheet.rows.length,
        2
    );

    assert.equal(
        env.institutionalSheet.rows[1].length,
        7
    );
});

test('Las estadísticas anónimas e institucionales permanecen separadas', () => {

    const env = setup();

    assert.equal(
        env.post(event()).status,
        'ok'
    );

    env.props.set(
        'TELEMETRY_MODE',
        'INSTITUTIONAL'
    );

    env.setEmail('reader@example.test');

    const session = env.post({
        accion: 'TELEMETRY_SESSION'
    });

    assert.equal(session.status, 'ok');

    assert.equal(
        env.post(event({
            token: session.token,
            accion: 'DESCARGAR_EXCEL'
        })).status,
        'ok'
    );

    const institutional = env.dashboard();

    assert.equal(institutional.mode, 'INSTITUTIONAL');

    assert.equal(
        institutional.visualizaciones['IRE-LIMA'],
        undefined
    );

    assert.equal(
        institutional.descargas['IRE-LIMA'],
        1
    );

    env.props.set(
        'TELEMETRY_MODE',
        'ANONYMOUS'
    );

    const anonymous = env.dashboard();

    assert.equal(anonymous.mode, 'ANONYMOUS');

    assert.equal(
        anonymous.visualizaciones['IRE-LIMA'],
        1
    );

    assert.equal(
        anonymous.descargas['IRE-LIMA'],
        undefined
    );
});

// ============================================================
// 9. CRECIMIENTO MENSUAL
// ============================================================

test('El crecimiento mensual excluye errores y formatos desconocidos', () => {

    const env = setup();

    env.setDate('2026-10-23T12:00:00Z');

    const previousActions = [
        'VISUALIZACIÓN',
        'DESCARGAR_EXCEL',
        'ERROR'
    ];

    for (const accion of previousActions) {

        assert.equal(
            env.post(event({ accion })).status,
            'ok'
        );
    }

    env.setDate('2026-11-23T12:00:00Z');

    const currentActions = [
        'VISUALIZACIÓN',
        'VISUALIZACIÓN',
        'DESCARGAR_EXCEL',
        'ERROR',
        'FORMATO_DESCONOCIDO'
    ];

    for (const accion of currentActions) {

        assert.equal(
            env.post(event({ accion })).status,
            'ok'
        );
    }

    const result = env.dashboard();

    assert.equal(result.mesAnterior, 2);
    assert.equal(result.mesActual, 3);

    const growth =
        (
            (result.mesActual - result.mesAnterior) /
            result.mesAnterior
        ) * 100;

    assert.equal(growth, 50);

    assert.equal(
        result.porModulo.RUC.errores,
        3
    );

    assert.equal(
        result.ultimosRegistros.length,
        8
    );
});

test('El crecimiento mensual reconoce el cambio de año', () => {

    const env = setup();

    env.setDate('2026-12-20T12:00:00Z');

    assert.equal(
        env.post(event()).status,
        'ok'
    );

    env.setDate('2027-01-10T12:00:00Z');

    assert.equal(
        env.post(event()).status,
        'ok'
    );

    const result = env.dashboard();

    assert.equal(result.mesAnterior, 1);
    assert.equal(result.mesActual, 1);
});

test('El cálculo mensual utiliza la zona horaria de Lima', () => {

    const env = setup();

    // 30 de noviembre, 11:59 p. m. en Lima.
    env.setDate('2026-12-01T04:59:00Z');

    assert.equal(
        env.post(event()).status,
        'ok'
    );

    // 1 de diciembre, 12:01 a. m. en Lima.
    env.setDate('2026-12-01T05:01:00Z');

    assert.equal(
        env.post(event()).status,
        'ok'
    );

    const result = env.dashboard();

    assert.equal(result.mesAnterior, 1);
    assert.equal(result.mesActual, 1);
});

// ============================================================
// 10. DASHBOARD SIN DATOS
// ============================================================

test('El Dashboard funciona correctamente cuando no existen eventos', () => {

    const env = setup();
    const result = env.dashboard();

    assert.equal(result.status, 'ok');
    assert.deepEqual(result.visualizaciones, {});
    assert.deepEqual(result.descargas, {});
    assert.deepEqual(result.porModulo, {});
    assert.equal(result.mesActual, 0);
    assert.equal(result.mesAnterior, 0);
    assert.equal(result.ultimosRegistros.length, 0);
    assert.equal(result.limited, false);
});

// ============================================================
// 11. CACHÉ DEL DASHBOARD
// ============================================================

test('Un evento nuevo invalida la caché del Dashboard', () => {

    const env = setup();

    const session = env.login();

    assert.equal(session.status, 'ok');

    const request = {
        accion: 'DASHBOARD',
        token: session.token
    };

    const before = env.post(request);

    assert.equal(
        before.visualizaciones['IRE-LIMA'],
        undefined
    );

    assert.equal(
        env.cache.has('dashboard:ANONYMOUS'),
        true
    );

    assert.equal(
        env.post(event()).status,
        'ok'
    );

    assert.equal(
        env.cache.has('dashboard:ANONYMOUS'),
        false
    );

    const after = env.post(request);

    assert.equal(
        after.visualizaciones['IRE-LIMA'],
        1
    );
});

// ============================================================
// 12. LÍMITE DE CONSULTA E HISTORIAL
// ============================================================

test('El Dashboard limita la lectura a 5000 eventos y muestra los últimos 50', () => {

    const env = setup();

    assert.equal(
        env.post(event()).status,
        'ok'
    );

    const template =
        env.anonymousSheet.rows[1];

    for (let index = 0; index < 5000; index++) {

        const row = [...template];

        row[1] = randomUUID();

        env.anonymousSheet.appendRow(row);
    }

    const result = env.dashboard();

    assert.equal(result.status, 'ok');
    assert.equal(result.limited, true);
    assert.equal(result.windowLimit, 5000);

    assert.equal(
        result.visualizaciones['IRE-LIMA'],
        5000
    );

    assert.equal(
        result.ultimosRegistros.length,
        50
    );

    const lastRead = env.ranges.at(-1);

    assert.equal(lastRead.first, 3);
    assert.equal(lastRead.column, 1);
    assert.equal(lastRead.count, 5000);
    assert.equal(lastRead.width, 7);
});

// ============================================================
// 13. LÍMITE DE SOLICITUDES
// ============================================================

test('El modo anónimo limita el registro a 90 eventos por minuto', () => {

    const env = setup();

    for (let index = 0; index < 90; index++) {

        assert.equal(
            env.post(event()).status,
            'ok'
        );
    }

    assert.equal(
        env.post(event()).status,
        'rate_limited'
    );

    assert.equal(
        env.anonymousSheet.rows.length,
        91
    );

    env.advance(60 * 1000);

    assert.equal(
        env.post(event()).status,
        'ok'
    );
});

// ============================================================
// 14. INTEGRIDAD DE CABECERAS
// ============================================================

test('El backend detecta una cabecera incompatible', () => {

    const env = setup();

    env.anonymousSheet.rows[0][0] =
        'CABECERA_INCORRECTA';

    const result = env.post(event());

    assert.equal(result.status, 'error');

    assert.equal(
        env.anonymousSheet.rows.length,
        1
    );
});

// ============================================================
// 15. SOLICITUDES INCORRECTAS
// ============================================================

test('El backend rechaza solicitudes JSON incorrectas', () => {

    const env = setup();

    const malformed = env.context.doPost({
        postData: {
            contents: '{JSON INVALIDO'
        }
    });

    assert.equal(
        malformed.status,
        'invalid_request'
    );

    const empty = env.context.doPost({
        postData: {
            contents: ''
        }
    });

    assert.equal(
        empty.status,
        'invalid_request'
    );

    const oversized = env.context.doPost({
        postData: {
            contents: 'x'.repeat(4097)
        }
    });

    assert.equal(
        oversized.status,
        'invalid_request'
    );
});

// ============================================================
// 16. ENDURECIMIENTO DE SEGURIDAD
// ============================================================

test('El Dashboard ignora cantidades históricas inválidas', () => {
    const env = setup();

    assert.equal(env.post(event()).status, 'ok');

    const template = env.anonymousSheet.rows[1];

    for (const value of [-100, 60001, 1.5, '200']) {
        const row = [...template];
        row[1] = randomUUID();
        row[5] = value;
        env.anonymousSheet.appendRow(row);
    }

    const result = env.dashboard();

    assert.equal(result.status, 'ok');
    assert.equal(result.porModulo.RUC.registros, 100);
    assert.equal(result.porModulo.RUC.procesamientos, 5);
});

test('Las solicitudes administrativas rechazan campos adicionales', () => {
    const env = setup();
    const session = env.login();

    const requests = [
        {
            accion: 'LOGIN',
            usuario: ADMIN_USER,
            password: ADMIN_PASSWORD
        },
        {
            accion: 'DASHBOARD',
            token: session.token
        },
        {
            accion: 'LOGOUT',
            token: session.token
        },
        {
            accion: 'TELEMETRY_SESSION'
        }
    ];

    for (const request of requests) {
        assert.equal(
            env.post({
                ...request,
                adicional: 'No permitido'
            }).status,
            'invalid_request'
        );
    }
});

test('El Dashboard deshabilitado no consulta Google Sheets', () => {
    const env = setup();
    const session = env.login();

    env.props.set('TELEMETRY_MODE', 'OFF');

    const before = env.ranges.length;

    const result = env.post({
        accion: 'DASHBOARD',
        token: session.token
    });

    assert.equal(result.status, 'disabled');
    assert.equal(env.ranges.length, before);
});

test('El Dashboard respeta el bloqueo de operaciones concurrentes', () => {
    const env = setup();
    const session = env.login();

    const lock = env.context.LockService.getScriptLock();

    assert.equal(lock.tryLock(2500), true);

    try {
        const result = env.post({
            accion: 'DASHBOARD',
            token: session.token
        });

        assert.equal(result.status, 'busy');
    } finally {
        lock.releaseLock();
    }

    assert.equal(
        env.post({
            accion: 'DASHBOARD',
            token: session.token
        }).status,
        'ok'
    );
});
