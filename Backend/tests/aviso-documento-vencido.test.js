const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cargarTs, FRONTEND } = require('./cargar-ts');

const { estadoDocumentoEnlazado, AVISO_DOCUMENTO_ENLAZADO } = cargarTs('documentoEnlazado.ts');

const YO = 'p-yo';
const doc = (extra = {}) => ({ documentId: 'd-1', estado: 'activo', asignaciones: [], ...extra });

test('un documento archivado se avisa como retirado, aunque la asignación siga pendiente', () => {
    const d = doc({ estado: 'archivado', asignaciones: [{ personaId: YO, estado: 'pendiente' }] });
    assert.equal(estadoDocumentoEnlazado(d, YO), 'archivado');
    assert.match(AVISO_DOCUMENTO_ENLAZADO.archivado, /retirado/);
});

test('un documento que ya firmé se avisa como firmado', () => {
    const d = doc({ asignaciones: [{ personaId: YO, estado: 'firmado' }, { personaId: 'p-otra', estado: 'pendiente' }] });
    assert.equal(estadoDocumentoEnlazado(d, YO), 'firmado');
    assert.match(AVISO_DOCUMENTO_ENLAZADO.firmado, /Ya firmaste/);
});

test('una versión nueva que volvió mi asignación a pendiente sigue pendiente', () => {
    const d = doc({ asignaciones: [{ personaId: YO, estado: 'pendiente' }] });
    assert.equal(estadoDocumentoEnlazado(d, YO), 'pendiente');
});

test('una solicitud de firma pendiente sobre el documento manda sobre la asignación ya firmada', () => {
    const d = doc({ asignaciones: [{ personaId: YO, estado: 'firmado' }] });
    assert.equal(estadoDocumentoEnlazado(d, YO, ['d-1']), 'pendiente');
});

test('quien recibe el aviso sin tener asignación (mando, representantes) lo abre como hoy', () => {
    const d = doc({ asignaciones: [{ personaId: 'p-otra', estado: 'firmado' }] });
    assert.equal(estadoDocumentoEnlazado(d, YO), 'sin_asignacion');
    assert.equal(AVISO_DOCUMENTO_ENLAZADO.sin_asignacion, undefined);
    assert.equal(AVISO_DOCUMENTO_ENLAZADO.pendiente, undefined);
});

test('Mis firmas revisa el documento del enlace antes de abrirlo y muestra el aviso', () => {
    const fuente = fs.readFileSync(path.join(FRONTEND, 'src', 'pages', 'MySignatures.tsx'), 'utf8');
    const enlace = fuente.slice(fuente.indexOf('const docDeEnlace'), fuente.indexOf('abrirVistaPrevia(\n', fuente.indexOf('const docDeEnlace')));
    assert.match(enlace, /estadoDocumentoEnlazado\(d, user\.personaId\)/);
    assert.match(enlace, /getPendingByWorker/);
    assert.match(enlace, /setAvisoEnlace\(aviso\)/);
    assert.match(fuente, /<AlertBanner variant="info" message=\{avisoEnlace\}/);
});
