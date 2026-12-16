const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { pbkdf2Sync } = require('node:crypto');
const { test } = require('node:test');

const source = fs.readFileSync(
    path.join(__dirname, 'Seguridad.gs'),
    'utf8'
);

const context = vm.createContext({});

vm.runInContext(source, context);

const salt = '0123456789abcdef0123456789abcdef';

const cases = [
    {
        name: 'PBKDF2 real: contraseña ASCII',
        password: 'Password-Sintetico-2026'
    },
    {
        name: 'PBKDF2 real: contraseña Unicode',
        password: 'Contraseña-Ñ-2026'
    },
    {
        name: 'PBKDF2 real: contraseña de 128 caracteres',
        password: 'A'.repeat(128)
    }
];

for (const item of cases) {
    test(item.name, () => {
        const bytes = Buffer.from(item.password, 'utf8');

        const signedBytes = Array.from(
            bytes,
            byte => byte > 127 ? byte - 256 : byte
        );

        const actual =
            context.LectorSeguridad.derivarPassword(
                signedBytes,
                salt
            );

        const expected = pbkdf2Sync(
            bytes,
            Buffer.from(salt, 'hex'),
            600000,
            32,
            'sha256'
        ).toString('hex');

        assert.match(actual, /^[a-f0-9]{64}$/);
        assert.equal(actual, expected);
    });
}
