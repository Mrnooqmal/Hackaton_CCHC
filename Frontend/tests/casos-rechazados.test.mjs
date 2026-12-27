import test from 'node:test';
import assert from 'node:assert/strict';
import { esRechazado, papelesRequeridos, tieneHistoriaDeIncidente } from '../src/utils/casos.ts';

test('un hallazgo rechazado no exige papeles ', () => {
    const caso = { clasificacion: 'hallazgo', rechazado: true, estado: 'cerrado' };

    assert.equal(esRechazado(caso), true);
    assert.deepEqual(papelesRequeridos(caso), []);
});

test('un caso que fue accidente tiene historia de incidente', () => {
    assert.equal(tieneHistoriaDeIncidente({ triaje: { anteriores: [{ tipo: 'accidente' }] } }), true);
    assert.equal(tieneHistoriaDeIncidente({ triaje: { anteriores: [{ tipo: 'condicion_subestandar' }] } }), false);
});
