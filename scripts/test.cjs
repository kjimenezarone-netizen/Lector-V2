
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const testsDir = path.join(root, 'tests');

const testFiles = fs.readdirSync(testsDir, {
    withFileTypes: true
})
    .filter(file => file.isFile() && file.name.endsWith('.test.cjs'))
    .map(file => path.join(testsDir, file.name))
    .sort();

if (testFiles.length === 0) {
    console.error('No se encontraron archivos de pruebas.');
    process.exit(1);
}

testFiles.push(
    path.join(root, 'apps-script', 'backend.test.cjs'),
    path.join(root, 'apps-script', 'seguridad.test.cjs')
);

console.log(`Ejecutando ${testFiles.length} archivos de pruebas...\n`);

const result = spawnSync(
    process.execPath,
    ['--test', ...testFiles],
    {
        cwd: root,
        stdio: 'inherit',
        shell: false
    }
);

if (result.error) {
    console.error(result.error.message);
    process.exit(1);
}

process.exit(result.status ?? 1);
