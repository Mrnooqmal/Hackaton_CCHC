import test from 'node:test';
import assert from 'node:assert/strict';
import { agrupar, filtrar, periodoDe, valoresDe, SIN_FILTROS } from '../src/utils/papelera.ts';

const e = (id, tipo, eliminadoEn, extra = {}) => ({ id, tipo, eliminadoEn, titulo: id, detalle: '', obra: '', eliminadoPor: '', ...extra });
const ahora = new Date('2026-12-22T18:00:00Z');
const items = [
    e('a', 'documento', '2026-12-01T12:00:00Z', { titulo: 'Plan de evacuación' }),
    e('b', 'encuesta', '2026-12-22T12:00:00Z', { eliminadoPor: 'María Soto' }),
    e('c', 'incidente', '2026-10-01T12:00:00Z', { obra: 'Edificio Las Lilas' }),
];

const ids = (filtros, antiguos) => filtrar(items, { ...SIN_FILTROS, ...filtros }, antiguos, ahora).map((x) => x.id);

test('filtra por tipo y por texto sin tildes ni mayúsculas, con todas las palabras', () => {
    assert.deepEqual(ids({}), ['b', 'a', 'c']);
    assert.deepEqual(ids({}, true), ['c', 'a', 'b']);
    assert.deepEqual(ids({ tipo: 'documento', texto: 'EVACUACION plan' }), ['a']);
    assert.deepEqual(ids({ texto: 'maria' }), ['b']);
    assert.deepEqual(ids({ tipo: 'encuesta', texto: 'lilas' }), []);
});

test('filtra por obra, por quién eliminó y por fecha, y ofrece solo lo que existe', () => {
    assert.deepEqual(ids({ obra: 'Edificio Las Lilas' }), ['c']);
    assert.deepEqual(ids({ por: 'María Soto' }), ['b']);
    assert.deepEqual(ids({ dias: 30 }), ['b', 'a']);
    assert.deepEqual(valoresDe(items, 'eliminadoPor'), ['María Soto']);
});

test('agrupa por antigüedad', () => {
    assert.equal(periodoDe('2026-12-18T12:00:00Z', ahora), 'Últimos 7 días');
    assert.deepEqual(agrupar(filtrar(items, SIN_FILTROS), ahora).map((g) => g.periodo), ['Hoy', 'Últimos 30 días', 'Más antiguos']);
});
