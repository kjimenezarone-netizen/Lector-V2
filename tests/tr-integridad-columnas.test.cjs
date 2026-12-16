
const assert = require('node:assert/strict');
const parser = require('../file-parser.js');
const tr = require('../tr-analysis.js');

// Verificar que el procesamiento conserva todas las
// columnas originales, incluyendo campos adicionales.
const dataset = parser.parse(
    'TR5: reporte\nTipo|Número|Apellido paterno|Nombres|Extra\n01|00123|A|B|original',
    'test'
);

const analysis = tr.build([dataset]);

const sheets = tr.sheets(
    analysis,
    analysis.people,
    {}
);

const original = sheets.find(
    sheet => sheet.name === 'TR5 Original'
);

assert.ok(original, 'Debe existir la hoja TR5 Original');

assert.equal(original.rows[0].length, 5);

assert.equal(original.rows[0][4], 'Extra');

assert.equal(original.rows[1][1], '00123');

assert.equal(original.rows[1][4], 'original');

assert.equal(dataset.records[0].rawCells.length, 5);

assert.deepEqual(
    original.rows[1],
    dataset.records[0].rawCells
);

console.log(
    'OK: integridad de columnas originales, campos adicionales y ceros iniciales.'
);
