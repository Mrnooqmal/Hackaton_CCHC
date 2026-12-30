const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');

const archivosJs = (dir) => fs.readdirSync(path.join(RAIZ, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : archivosJs(rel);
    return e.name.endsWith('.js') ? [rel] : [];
});

const FUENTES = [...archivosJs('lib'), ...archivosJs('handlers')];
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

const DOMINIO = path.join('lib', 'estructura-preventiva.js');

test('solo el módulo de dominio cuenta personas por obra o por empresa', () => {
    const fuera = FUENTES.filter((f) => f !== DOMINIO && /\bdotacionDe(Obra|Empresa)\s*\(/.test(leer(f)));
    assert.deepEqual(fuera, [], `cuentan la dotación por su cuenta: ${fuera.join(', ')}`);
});

test('las obligaciones por dotación se piden al dominio desde un solo servicio y las alertas', () => {
    const permitidos = new Set([
        DOMINIO,
        path.join('lib', 'services', 'EstructuraPreventivaService.js'),
        path.join('handlers', 'scheduler', 'estructura-alertas.js'),
    ]);
    const fuera = FUENTES.filter((f) => !permitidos.has(f) && /\bobligacionesDeAmbito\s*\(/.test(leer(f)));
    assert.deepEqual(fuera, [], `evalúan obligaciones por su cuenta: ${fuera.join(', ')}`);
});

test('ningún archivo fuera del dominio compara contra los umbrales de 25, 26, 10 o 100 personas', () => {
    const patron = /(dotaci[oó]n|trabajadores|personas|\bn)\s*(>=?|<=?)\s*(9|10|25|26|100|101)\b/i;
    const fuera = FUENTES.filter((f) => f !== DOMINIO && patron.test(leer(f)));
    assert.deepEqual(fuera, [], `umbral suelto en: ${fuera.join(', ')}`);
});

test('el contador cantidadTrabajadores no se usa como dotación en las reglas', () => {
    const reglas = [
        path.join('handlers', 'estructura-module', 'handler.js'),
        path.join('handlers', 'scheduler', 'estructura-alertas.js'),
        path.join('lib', 'services', 'EstructuraPreventivaService.js'),
        DOMINIO,
        ...FUENTES.filter((f) => /^lib[\\/]completitud/.test(f)),
    ];
    const usan = reglas.filter((f) => /cantidadTrabajadores/.test(leer(f)));
    assert.deepEqual(usan, [], `usan el contador como dotación: ${usan.join(', ')}`);

    const consola = leer(path.join('handlers', 'consola', 'agregados.js'));
    const cumplimiento = consola.slice(consola.indexOf('async function cumplimientoDe'), consola.indexOf('async function agregadoDe'));
    assert.ok(cumplimiento.length > 0);
    assert.doesNotMatch(cumplimiento, /cantidadTrabajadores/);
});
