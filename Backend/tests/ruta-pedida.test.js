const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cargarTs } = require('./cargar-ts');

test('la ruta a la que se vuelve conserva los parámetros y el ancla', () => {
    const { rutaPedida } = cargarTs('rutaPedida.ts');
    assert.equal(rutaPedida({ pathname: '/personas/carga-masiva', search: '?carga=c-1', hash: '' }), '/personas/carga-masiva?carga=c-1');
    assert.equal(rutaPedida({ pathname: '/manual/empezar/ingresar', search: '', hash: '#preguntas-frecuentes' }), '/manual/empezar/ingresar#preguntas-frecuentes');
    assert.equal(rutaPedida({ pathname: '/personas' }), '/personas');
    assert.equal(rutaPedida({ search: '?carga=c-1' }), undefined);
    assert.equal(rutaPedida(null), undefined);
    assert.equal(rutaPedida(undefined), undefined);
});
