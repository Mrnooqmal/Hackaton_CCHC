process.env.ACTIVITIES_TABLE = process.env.ACTIVITIES_TABLE || 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
    generarFechasRecurrencia: recurrenceDates,
    _calcularAtraso: lateness,
    _registroTieneContenido: hasContent,
} = require('../handlers/activities/handler');

test('daily recurrence without exclusion keeps every calendar day', () => {
    const dates = recurrenceDates('2026-07-20', '2026-07-26', 'diaria');
    assert.equal(dates.length, 7);
    assert.ok(dates.includes('2026-07-25') && dates.includes('2026-07-26'));
});

test('daily recurrence excluding weekends keeps Monday to Friday', () => {
    const dates = recurrenceDates('2026-07-20', '2026-07-26', 'diaria', true);
    assert.deepEqual(dates, ['2026-07-20', '2026-07-21', '2026-07-22', '2026-07-23', '2026-07-24']);
});

test('a full month excluding weekends has only business days', () => {
    const dates = recurrenceDates('2026-07-01', '2026-07-31', 'diaria', true);
    assert.equal(dates.length, 23);
    for (const d of dates) {
        const day = new Date(`${d}T00:00:00`).getDay();
        assert.ok(day !== 0 && day !== 6, d);
    }
});

test('weekly recurrence starting on Saturday skips every occurrence when weekends are excluded', () => {
    const dates = recurrenceDates('2026-07-25', '2026-08-15', 'semanal', true);
    assert.equal(dates.length, 0);
});

test('weekly recurrence starting on Wednesday keeps every occurrence', () => {
    const dates = recurrenceDates('2026-07-22', '2026-08-12', 'semanal', true);
    assert.equal(dates.length, 4);
});

test('an inverted range returns only the start date', () => {
    assert.deepEqual(recurrenceDates('2026-07-20', '2026-07-10', 'diaria', true), ['2026-07-20']);
});

test('signature lateness in minutes', () => {
    assert.deepEqual(lateness('09:15', '09:00'), { atraso: true, minutosAtraso: 15 });
    assert.deepEqual(lateness('09:00', '09:00'), { atraso: false, minutosAtraso: 0 });
    assert.deepEqual(lateness('08:50', '09:00'), { atraso: false, minutosAtraso: 0 });
    assert.deepEqual(lateness('09:05:30', '09:00'), { atraso: true, minutosAtraso: 5 });
    assert.deepEqual(lateness(undefined, '09:00'), { atraso: false, minutosAtraso: 0 });
    assert.deepEqual(lateness('09:10', null), { atraso: false, minutosAtraso: 0 });
});

test('a record has content when any planning field is filled', () => {
    assert.equal(hasContent({ tipo: 'CHARLA_5MIN', descripcion: 'Charla de andamios' }), true);
    assert.equal(hasContent({ tipo: 'CHARLA_5MIN', planificacion: { tema: { codigo: 'ANDAMIOS' } } }), true);
    assert.equal(hasContent({ tipo: 'CHARLA_5MIN', planificacion: { tema: { otro: 'Tema libre' } } }), true);
    assert.equal(hasContent({ tipo: 'INSPECCION', asistentesRequeridos: ['p1'] }), true);
    assert.equal(hasContent({ tipo: 'CHARLA_5MIN', permisosTrabajo: [{ tipo: 'ALTURA' }] }), true);
});

test('a record without data or with only blanks is empty', () => {
    assert.equal(hasContent({ tipo: 'CHARLA_5MIN' }), false);
    assert.equal(hasContent({ tipo: 'CHARLA_5MIN', descripcion: '   ', planificacion: { tema: { otro: '  ' } } }), false);
});
