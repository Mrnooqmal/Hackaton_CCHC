// El reporte de datos dañados por los errores de cargos: qué señala y qué no.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');
const { _interno: { analizarEmpresa, clienteDeLectura } } = require('../scripts/reporte-cargos');

const item = (key, archivo) => ({ key, tipo: key, titulo: key, alcancePlantilla: 'tenant', accion: 'DIFUSION_FIRMA', plantilla: archivo ? { fileKey: archivo } : null });
const tenant = { tenantId: 't', nombre: 'Empresa', reglas: { cargos: [
    { codigo: 'JORNAL_ASEO', label: 'Enfierrador', kit: [item('IRL', 'irl-enf')] },
    { codigo: 'GASFITER', label: 'Gásfiter', kit: [item('IRL', 'irl-gas'), item('PTS_AGUA', 'agua')] },
    { codigo: 'CARPINTERO', label: 'Carpintero', kit: [item('IRL', 'irl-carp')] },
    { codigo: 'MOLDAJE', label: 'Carpintero de moldaje', kit: [item('IRL', 'irl-mol')] },
    { codigo: 'OTRO', label: 'Otro', kit: [item('IRL', 'irl-otro'), item('PTS_OTRO', 'otro')] },
] } };
const A_MANO = '00000000-0000-4000-8000-00000000000'; const EXCEL = '00000000-0000-5000-8000-00000000000';
const persona = (personaId, cargo) => ({ personaId, nombre: 'Ana', cargo, asignaciones: [{ obraId: 'o', cargos: cargo ? [cargo] : [] }] });
const doc = (personaId, key, cargo, s3Key, extra = {}) => ({ documentId: `${key}-${cargo}`, obraId: 'o', clasificacion: 'diario', estado: 'activo', tipo: key, kitItemKey: key, titulo: key, cargosOrigen: [cargo], s3Key, asignaciones: [{ personaId, estado: 'pendiente' }], ...extra });
const analizar = (p, documentos) => analizarEmpresa({ tenant, personas: [p], obras: [{ obraId: 'o', nombre: 'Norte' }], documentos });
const corto = (r) => [r.documentos.map((d) => [d.documento, d.problema, d.certeza, d.cargoDelDocumento, d.firmado]), r.faltantes.map((f) => [f.documento, f.detalle])];

test('un cargo propio que recibió el kit de «Otro»: lo que sobra y lo que falta', () => {
    const p = persona(`${A_MANO}1`, 'GASFITER');
    assert.deepEqual(corto(analizar(p, [doc(p.personaId, 'IRL', 'OTRO', 'irl-otro'), doc(p.personaId, 'PTS_OTRO', 'OTRO', 'otro')])), [
        [['IRL', 'Es de otro cargo', 'Seguro', 'Otro', 'No'], ['PTS_OTRO', 'No forma parte del kit de su cargo', 'Seguro', 'Otro', 'No']],
        [['IRL', 'En su lugar tiene el de otro cargo'], ['PTS_AGUA', 'No se le creó']],
    ]);
});

test('el IRL del cargo anterior que siguió activo, y si estaba firmado', () => {
    const p = persona(`${A_MANO}2`, 'JORNAL_ASEO');
    const viejo = doc(p.personaId, 'IRL', 'CARPINTERO', 'irl-carp', { asignaciones: [{ personaId: p.personaId, fechaFirma: '2026-11-01' }] });
    assert.deepEqual(corto(analizar(p, [viejo])), [[['IRL', 'Es de otro cargo', 'Seguro', 'Carpintero', 'Sí']], [['IRL', 'En su lugar tiene el de otro cargo']]]);
});

test('no señala lo que está bien: su documento, el mal anotado con el archivo correcto, ni los archivados', () => {
    const p = persona(`${A_MANO}3`, 'GASFITER');
    const bien = [doc(p.personaId, 'IRL', 'GASFITER', 'irl-gas'), doc(p.personaId, 'PTS_AGUA', 'OTRO', 'agua'), doc(p.personaId, 'PTS_OTRO', 'OTRO', 'otro', { estado: 'archivado' })];
    const r = analizar(p, bien);
    assert.deepEqual([r.personas, ...corto(r)], [[], [], []]);
    const sinAfectar = analizar(persona(`${A_MANO}4`, 'CARPINTERO'), []);
    assert.deepEqual([sinAfectar.faltantes, sinAfectar.otrosFaltantes], [[], 1]);
});

test('personas: cargo inexistente es seguro; lo que entró por Excel se marca para revisar', () => {
    const de = (id, cargo) => analizar(persona(id, cargo), []).personas.map((x) => [x.certeza, x.causa]);
    assert.deepEqual(de(`${A_MANO}5`, 'GRUERO_X'), [['Seguro', 'Cargo inexistente']]);
    assert.deepEqual(de(`${EXCEL}6`, 'OTRO'), [['Por revisar', 'Error corregido']], 'pudo decir «Enfierrador» o «Gásfiter»');
    assert.deepEqual(de(`${EXCEL}7`, 'CARPINTERO'), [['Por revisar', 'Error corregido']], 'pudo decir «Carpintero de moldaje»');
    assert.deepEqual([de(`${A_MANO}8`, 'OTRO'), de(`${EXCEL}9`, 'GASFITER')], [[], []]);
    const deFabrica = analizarEmpresa({ tenant: { tenantId: 't' }, personas: [persona(`${EXCEL}1`, 'OTRO')] });
    assert.equal(deFabrica.personas[0].causa, 'Cargo no reconocido');
});

test('si en la obra se corrigió el cargo, se sugiere ese; y lo creado con un cargo en duda se marca', () => {
    const p = { ...persona(`${EXCEL}2`, 'OTRO'), asignaciones: [{ obraId: 'o', cargos: ['JORNAL_ASEO'] }] };
    const r = analizar(p, [doc(p.personaId, 'IRL', 'JORNAL_ASEO', 'irl-enf')]);
    assert.deepEqual([r.personas.map((x) => x.sugerido), ...corto(r)], [['Enfierrador'], [], []]);

    const q = persona(`${EXCEL}3`, 'OTRO');
    const [d] = analizar(q, [doc(q.personaId, 'IRL', 'OTRO', 'irl-otro')]).documentos;
    assert.deepEqual([d.certeza, d.problema.slice(0, 33)], ['Por revisar', 'Se creó con un cargo por revisar:']);
});

test('el cliente del reporte rechaza cualquier escritura', async () => {
    await assert.rejects(clienteDeLectura().todo(PutCommand, {}), /solo lee/);
});
