// El techo de CloudFormation tiene que avisar antes del despliegue, no durante.
//
// Un stack no puede pasar de 500 recursos. Pasado ese punto CloudFormation no
// rechaza el recurso nuevo: aborta el cambio entero y lo revierte, a mitad de
// camino y en el peor momento. Hoy prod va en ~454 y dev en ~466, así que el
// margen es el tipo de cosa que hay que ver todos los días y no descubrir.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { _interno } = require('../scripts/salud-sistema.js');
const { margenDelTecho } = _interno;
const FUENTE = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'salud-sistema.js'), 'utf8');

test('el margen se clasifica por lo que todavía cabe, no por un porcentaje', () => {
    // 60 de margen = entran unas ocho funcionalidades; 20 = no entra ninguna,
    // porque una función con su ruta y su tabla cuesta del orden de 7.
    assert.equal(margenDelTecho(439).estado, 'bien');
    assert.equal(margenDelTecho(440).estado, 'aviso');
    assert.equal(margenDelTecho(479).estado, 'aviso');
    assert.equal(margenDelTecho(480).estado, 'mal', 'con 20 de margen ya no cabe una funcionalidad');
    assert.equal(margenDelTecho(500).estado, 'mal');
});

test('el margen informa el número contado, para poder desmentirlo', () => {
    const m = margenDelTecho(466);
    assert.deepEqual([m.usados, m.limite, m.margen], [466, 500, 34]);
});

test('la realidad de hoy no se informaría como «bien»', () => {
    // prod 454, dev 466 medidos el 29-11-2026. Si un cambio en los umbrales
    // dejara esto en «bien», el panel estaría tapando justo lo que mide.
    for (const usados of [454, 466]) {
        assert.notEqual(margenDelTecho(usados).estado, 'bien',
            `${usados} de 500 no es un estado sano`);
    }
});

test('el conteo no se hace con length() de jmespath', () => {
    // No es cosmético: `--query 'length(...)'` se aplica POR PÁGINA, así que con
    // 454 recursos devuelve 100 y la cuenta queda plausible y falsa. Es una
    // comprobación sobre el texto porque el error no se puede ver en el
    // resultado: hay que mirar cómo se preguntó.
    const consulta = FUENTE.slice(FUENTE.indexOf('list-stack-resources'));
    const corte = consulta.slice(0, consulta.indexOf('intentar') > 0 ? consulta.indexOf('margenDelTecho') : 400);
    assert.ok(!/length\s*\(/.test(corte), 'el conteo volvió a usar length(), que cuenta por página');
    assert.ok(/StackResourceSummaries\[\]\.ResourceType/.test(corte),
        'se pide la lista completa de tipos y se cuenta en el script');
});

test('el techo entra en el informe, no solo se mide', () => {
    // Medirlo y no mostrarlo es el modo de falla de las alarmas sin suscriptor.
    assert.match(FUENTE, /techo: techo\(stage\)/, 'el bloque no está en los bloques del informe');
    const bloques = FUENTE.slice(FUENTE.indexOf('const bloques = {'));
    assert.ok(bloques.indexOf('techo:') < bloques.indexOf('};'), 'el bloque quedó fuera del objeto');
});

test('el script no corre al requerirlo', () => {
    // Si `main()` corriera al importar, esta prueba hablaría con AWS.
    assert.match(FUENTE, /if \(require\.main === module\) main\(\);/);
});
