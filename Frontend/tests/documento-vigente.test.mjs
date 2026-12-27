import test from 'node:test';
import assert from 'node:assert/strict';
import { porVigencia } from '../src/utils/documentoVigente.ts';

const ids = (docs) => porVigencia(docs).map((d) => d.documentId);

test('manda la mayor versión y, a igual versión, el más reciente', () => {
    assert.deepEqual(ids([
        { documentId: 'viejo', version: 1, createdAt: '2026-01-01' },
        { documentId: 'v2', version: 2, createdAt: '2025-01-01' },
        { documentId: 'nuevo', version: 1, createdAt: '2026-06-01' },
    ]), ['v2', 'nuevo', 'viejo']);
});

test('el informe de un caso no le quita el lugar al procedimiento cargado', () => {
    assert.deepEqual(ids([
        { documentId: 'informe', tipo: 'INVESTIGACION_ACCIDENTE', version: 3 },
        { documentId: 'procedimiento', tipo: 'PROCEDIMIENTO_INVESTIGACION', version: 1 },
    ]), ['procedimiento', 'informe']);
});
