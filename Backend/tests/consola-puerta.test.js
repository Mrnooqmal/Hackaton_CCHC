// La puerta de la consola, corrida de verdad.
//
// No comprueba que el YAML "diga" algo: saca el codigo de la funcion de
// CloudFront de la plantilla, lo ejecuta en Node con eventos armados a mano y
// mira lo que responde. El runtime del borde tiene `crypto` y `Buffer`, que es
// lo que esta funcion usa, asi que Node la corre igual.
//
// Lo que se protege: que `datos/agregados.json` no se baje sin credenciales.
// Una pantalla de ingreso dentro de la aplicacion no lo lograria, porque el
// archivo se pide igual y el bucket lo entrega.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PLANTILLA = fs.readFileSync(path.join(__dirname, '..', '..', 'infra', 'consola.yml'), 'utf8');

/** Saca el `FunctionCode` de la plantilla y resuelve los `${...}` del !Sub. */
function puerta({ hashes = [], dominio = 'consola.buildandserve.cl', conDominio = false } = {}) {
    const desde = PLANTILLA.indexOf('      FunctionCode: !Sub');
    assert.ok(desde > 0, 'no encontré el código de la función en infra/consola.yml');
    const hasta = PLANTILLA.indexOf('        - ConDominioJs:', desde);
    assert.ok(hasta > desde, 'no encontré el mapa de variables del !Sub');

    const js = PLANTILLA.slice(desde, hasta)
        .split('\n').slice(2).map((l) => l.replace(/^ {10}/, '')).join('\n')
        .replace(/\$\{Dominio\}/g, dominio)
        .replace(/\$\{ConDominioJs\}/g, String(conDominio))
        .replace(/\$\{HashesUsuarios\}/g, hashes.join(','));

    assert.ok(!/\$\{/.test(js), 'quedó una variable del !Sub sin resolver');
    // eslint-disable-next-line no-new-func
    return new Function('require', 'Buffer', `${js}\nreturn handler;`)(require, Buffer);
}

/** La comparación de hashes, sola, para poder probarla posición por posición. */
function comparacion() {
    const desde = PLANTILLA.indexOf('      FunctionCode: !Sub');
    const hasta = PLANTILLA.indexOf('        - ConDominioJs:', desde);
    const js = PLANTILLA.slice(desde, hasta)
        .split('\n').slice(2).map((l) => l.replace(/^ {10}/, '')).join('\n')
        .replace(/\$\{Dominio\}/g, 'x').replace(/\$\{ConDominioJs\}/g, 'false')
        .replace(/\$\{HashesUsuarios\}/g, '');
    // eslint-disable-next-line no-new-func
    return new Function('require', 'Buffer', `${js}\nreturn igual;`)(require, Buffer);
}

const hashDe = (u, c) => crypto.createHash('sha256').update(`${u}:${c}`).digest('hex');
const basic = (u, c) => `Basic ${Buffer.from(`${u}:${c}`, 'utf8').toString('base64')}`;

const pedido = (uri = '/', cabeceras = {}, host = 'consola.buildandserve.cl') => ({
    request: {
        uri,
        querystring: {},
        headers: Object.fromEntries(
            Object.entries({ host, ...cabeceras }).map(([k, v]) => [k.toLowerCase(), { value: v }]),
        ),
    },
});

const HASH_OK = hashDe('adrean', 'clave-larga-de-prueba');
const esReto = (r) => r.statusCode === 401 && Boolean(r.headers['www-authenticate']);

/* ─── Sin credenciales no sale nada ──────────────────────────────────────── */

test('sin cabecera de autorización responde 401 y pide clave', () => {
    const r = puerta({ hashes: [HASH_OK] })(pedido('/'));
    assert.ok(esReto(r), `esperaba un reto 401, vino ${JSON.stringify(r.statusCode)}`);
    assert.match(r.headers['www-authenticate'].value, /^Basic realm=/);
});

test('el archivo de datos también queda detrás de la puerta', () => {
    // Es el punto entero del diseño: el JSON se pide directo, sin pasar por la
    // aplicación. Si esto pasara, la puerta no serviría para nada.
    for (const uri of ['/datos/agregados.json', '/datos/salud.json', '/assets/index-abc123.js']) {
        assert.ok(esReto(puerta({ hashes: [HASH_OK] })(pedido(uri))), `${uri} salió sin clave`);
    }
});

test('una clave equivocada no entra, y tampoco un usuario equivocado', () => {
    const h = puerta({ hashes: [HASH_OK] });
    assert.ok(esReto(h(pedido('/', { authorization: basic('adrean', 'otra-clave') }))));
    assert.ok(esReto(h(pedido('/', { authorization: basic('otro', 'clave-larga-de-prueba') }))));
});

test('cabeceras mal formadas no se cuelan', () => {
    const h = puerta({ hashes: [HASH_OK] });
    for (const valor of ['', 'Basic', 'Basic ', 'Bearer abc', 'Basic !!!no-base64!!!',
        `Basic ${Buffer.from('sin-dos-puntos').toString('base64')}`,
        `Basic ${Buffer.from(':solo-clave').toString('base64')}`]) {
        assert.ok(esReto(h(pedido('/', { authorization: valor }))), `pasó con ${JSON.stringify(valor)}`);
    }
});

/* ─── Con las credenciales correctas, pasa ───────────────────────────────── */

test('la clave correcta deja pasar el pedido tal cual', () => {
    const r = puerta({ hashes: [HASH_OK] })(pedido('/datos/agregados.json', { authorization: basic('adrean', 'clave-larga-de-prueba') }));
    assert.equal(r.statusCode, undefined, 'devolvió una respuesta en vez de dejar seguir el pedido');
    assert.equal(r.uri, '/datos/agregados.json');
});

test('los dos usuarios entran, cada uno con la suya', () => {
    const hashes = [hashDe('adrean', 'clave-de-adrean'), hashDe('benjamin', 'clave-de-benjamin')];
    const h = puerta({ hashes });
    assert.equal(h(pedido('/', { authorization: basic('adrean', 'clave-de-adrean') })).uri, '/');
    assert.equal(h(pedido('/', { authorization: basic('benjamin', 'clave-de-benjamin') })).uri, '/');
    // Cruzadas, no.
    assert.ok(esReto(h(pedido('/', { authorization: basic('adrean', 'clave-de-benjamin') }))));
});

test('la clave se compara con el hash: la plantilla no lleva contraseñas', () => {
    // Lo que queda en el código de la función son hashes. Quien pueda leerlo
    // (cloudfront:GetFunction) no ve claves.
    assert.ok(!/contrase|password|clave\s*=\s*'/i.test(PLANTILLA.slice(PLANTILLA.indexOf('FunctionCode'))),
        'apareció algo que parece una clave en el código de la función');
    assert.match(PLANTILLA, /createHash\('sha256'\)/);
});

/* ─── La comparacion tiene que mirar el hash entero ─────────────────────── */

test('una clave cuyo hash coincide en el comienzo no entra', () => {
    // Sin esta prueba, debilitar la comparación (mirar solo los primeros
    // caracteres del hash) no hace fallar nada: las claves de las otras pruebas
    // difieren desde el primer carácter. `x76407920` se buscó a propósito: su
    // hash comparte los primeros 6 hex con el de la clave válida.
    //
    //   válida:  477e738e9ce5db32...
    //   esta:    477e7358721df72a...
    const h = puerta({ hashes: [HASH_OK] });
    const casi = h(pedido('/', { authorization: basic('adrean', 'x76407920') }));
    assert.ok(esReto(casi), 'entró una clave que solo coincide en el comienzo del hash');

    assert.equal(hashDe('adrean', 'x76407920').slice(0, 6), HASH_OK.slice(0, 6),
        'la casi-colisión dejó de serlo: hay que buscar otra clave');
    assert.notEqual(hashDe('adrean', 'x76407920'), HASH_OK);
});

test('la comparación mira las 64 posiciones del hash, no un prefijo', () => {
    // Una casi-colisión solo alcanza para descartar prefijos cortos: buscar una
    // que comparta 8 hex ya es inviable. Así que la comparación se prueba sola,
    // cambiando UN carácter en cada una de las 64 posiciones. Cualquier
    // comparación parcial —por prefijo, por sufijo, por `indexOf`— deja pasar
    // al menos una de estas, y una sola que pase es una clave que entra.
    const igual = comparacion();
    assert.equal(igual(HASH_OK, HASH_OK), true, 'no reconoce el hash correcto');

    for (let i = 0; i < HASH_OK.length; i++) {
        const otro = HASH_OK.slice(0, i) + (HASH_OK[i] === '0' ? '1' : '0') + HASH_OK.slice(i + 1);
        assert.equal(igual(HASH_OK, otro), false, `acepta un hash que difiere en la posición ${i}`);
        assert.equal(igual(otro, HASH_OK), false, `acepta, al revés, uno que difiere en la posición ${i}`);
    }

    // Y nada de largos distintos: ni truncado ni con cola.
    assert.equal(igual(HASH_OK, HASH_OK.slice(0, 32)), false);
    assert.equal(igual(HASH_OK.slice(0, 32), HASH_OK), false);
    assert.equal(igual(HASH_OK, `${HASH_OK}00`), false);
    assert.equal(igual(HASH_OK, ''), false);
});

/* ─── Sin hashes configurados: abierto, y vacío ──────────────────────────── */

test('sin hashes la consola queda abierta, que es el estado en que va vacía', () => {
    const r = puerta({ hashes: [] })(pedido('/'));
    assert.equal(r.uri, '/', 'sin credenciales configuradas no debería retar');
});

test('un hash mal copiado no se toma por válido ni abre la puerta', () => {
    // Si un hash truncado se aceptara como "lista vacía", el sitio quedaría
    // abierto por un error de copiado. Se descarta el inválido y la puerta sigue.
    const h = puerta({ hashes: [HASH_OK.slice(0, 40), HASH_OK] });
    assert.ok(esReto(h(pedido('/'))), 'quedó abierta por un hash inválido en la lista');
    assert.equal(h(pedido('/', { authorization: basic('adrean', 'clave-larga-de-prueba') })).uri, '/');
});

/* ─── La redirección va antes, para no pedir la clave dos veces ──────────── */

test('con dominio propio, otro host se redirige antes de pedir clave', () => {
    const r = puerta({ hashes: [HASH_OK], conDominio: true })(pedido('/x', {}, 'd111.cloudfront.net'));
    assert.equal(r.statusCode, 301);
    assert.equal(r.headers.location.value, 'https://consola.buildandserve.cl/x');
});

test('en el dominio propio sí pide clave', () => {
    assert.ok(esReto(puerta({ hashes: [HASH_OK], conDominio: true })(pedido('/'))));
});

test('sin dominio propio la puerta igual rige en la URL de cloudfront.net', () => {
    // Es el estado de esta semana: sin certificado todavía.
    assert.ok(esReto(puerta({ hashes: [HASH_OK], conDominio: false })(pedido('/', {}, 'd111.cloudfront.net'))));
});

/* ─── Está asociada donde corresponde ───────────────────────────────────── */

test('la función corre en viewer-request y siempre, no solo con dominio', () => {
    // En origin-request, un archivo ya en caché se entregaría sin clave.
    const assoc = PLANTILLA.slice(PLANTILLA.indexOf('FunctionAssociations'), PLANTILLA.indexOf('CustomErrorResponses'));
    assert.match(assoc, /EventType: viewer-request/);
    assert.ok(!/!If/.test(assoc), 'la asociación volvió a ser condicional: sin dominio no habría puerta');
    assert.match(assoc, /Borde\.FunctionMetadata\.FunctionARN/);
});
