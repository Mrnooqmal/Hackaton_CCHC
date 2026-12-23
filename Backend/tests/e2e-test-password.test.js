const { test } = require('node:test');
const assert = require('node:assert/strict');

const { testPassword } = require('../scripts/e2e/test-password');
const { problemaPassword } = require('../lib/utils/politicaPassword');

test('every generated end-to-end password meets the password policy', () => {
    for (let i = 0; i < 5000; i++) {
        const password = testPassword(i % 2 ? 'Prueba' : 'Propia');
        assert.equal(problemaPassword(password), null, password);
    }
});

test('generated passwords are not repeated', () => {
    const seen = new Set(Array.from({ length: 1000 }, () => testPassword('Prueba')));
    assert.equal(seen.size, 1000);
});

test('the end-to-end script uses the generator for every password it chooses', () => {
    const script = require('fs').readFileSync(require('path').join(__dirname, '..', 'scripts', 'prueba-punta-a-punta.js'), 'utf8');
    assert.ok(!/Math\.random\(\)\.toString\(36\)/.test(script));
    assert.equal((script.match(/testPassword\('/g) || []).length, 2);
});
