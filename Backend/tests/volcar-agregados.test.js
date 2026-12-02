// El volcado toma la corrida mas reciente de cada empresa.
//
// La tabla guarda una fila por empresa y por corrida (`tenantId` +
// `calculadoEl`). Si el volcado no eligiera, el documento mezclaria corridas de
// dias distintos: la consola mostraria el cumplimiento de ayer de una empresa
// al lado del de la semana pasada de otra, sin que nada lo dijera.

const test = require('node:test');
const assert = require('node:assert');
const { _interno } = require('../scripts/volcar-agregados');
const { ultimaPorEmpresa } = _interno;

const fila = (tenantId, calculadoEl, extra = {}) => ({ tenantId, calculadoEl, ...extra });

test('de varias corridas de una empresa queda la ultima', () => {
    const r = ultimaPorEmpresa([
        fila('t-1', '2026-11-27T06:10:00Z', { personas: 10 }),
        fila('t-1', '2026-11-29T06:10:00Z', { personas: 12 }),
        fila('t-1', '2026-11-28T06:10:00Z', { personas: 11 }),
    ]);
    assert.equal(r.size, 1);
    assert.equal(r.get('t-1').personas, 12, 'no quedó la corrida más reciente');
});

test('el orden en que vienen las filas no cambia el resultado', () => {
    // Un Scan no garantiza ningún orden, y menos paginado.
    const unas = [fila('t-1', '2026-11-29T06:10:00Z'), fila('t-1', '2026-11-27T06:10:00Z')];
    assert.equal(ultimaPorEmpresa(unas).get('t-1').calculadoEl, '2026-11-29T06:10:00Z');
    assert.equal(ultimaPorEmpresa([...unas].reverse()).get('t-1').calculadoEl, '2026-11-29T06:10:00Z');
});

test('cada empresa se elige por separado', () => {
    const r = ultimaPorEmpresa([
        fila('t-1', '2026-11-29T06:10:00Z'), fila('t-2', '2026-11-20T06:10:00Z'),
        fila('t-1', '2026-11-28T06:10:00Z'), fila('t-2', '2026-11-21T06:10:00Z'),
    ]);
    assert.equal(r.get('t-1').calculadoEl, '2026-11-29T06:10:00Z');
    assert.equal(r.get('t-2').calculadoEl, '2026-11-21T06:10:00Z',
        'una empresa con corridas más viejas no toma la fecha de otra');
});

test('la fila global entra en la misma eleccion', () => {
    const r = ultimaPorEmpresa([
        fila('#GLOBAL', '2026-11-27T06:10:00Z', { empresas: 1 }),
        fila('#GLOBAL', '2026-11-29T06:10:00Z', { empresas: 2 }),
    ]);
    assert.equal(r.get('#GLOBAL').empresas, 2);
});

test('el volcado pagina el Scan y no se queda con la primera pagina', () => {
    // Un Scan devuelve 1 MB por vez. Sin paginar, el documento saldría
    // incompleto y plausible, que es la peor combinación.
    const fuente = require('fs').readFileSync(require('path').join(__dirname, '..', 'scripts', 'volcar-agregados.js'), 'utf8');
    assert.match(fuente, /LastEvaluatedKey/);
    assert.match(fuente, /ExclusiveStartKey/);
    assert.match(fuente, /} while \(desde\);/);
});

test('el volcado no escribe en el repositorio ni promete que se commitee', () => {
    const fuente = require('fs').readFileSync(require('path').join(__dirname, '..', 'scripts', 'volcar-agregados.js'), 'utf8');
    const codigo = fuente.split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
    assert.ok(!/Consola\/public\/datos/.test(codigo),
        'el volcado apunta a la carpeta del repositorio');
    assert.match(fuente, /NO va al repositorio/);
});
