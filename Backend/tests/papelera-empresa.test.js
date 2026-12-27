process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';
process.env.AWS_REGION = process.env.AWS_REGION || 'us-east-1';
process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'PRUEBA_SIN_AWS';
process.env.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY || 'PRUEBA_SIN_AWS';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');

const documentos = require('../handlers/documents/handler');
const { tenantsHandler } = require('../handlers/tenants-module/handler');
const { TenantService } = require('../lib/services/TenantService');
const solicitudes = require('../handlers/signature-requests/handler');

const TODO = 'empresa.ver,repositorio.ver,repositorio.subir,encuestas.eliminar';
let doble; let consola; let A;

beforeEach(async () => {
    doble = crearDobleTablas(DynamoDBDocumentClient.prototype, esquemas, { proyecciones: true });
    consola = { log: console.log, error: console.error, warn: console.warn };
    console.log = () => {}; console.error = () => {}; console.warn = () => {};
    A = (await new TenantService().setup({ nombre: 'Constructora A', rutEmpresa: '76.543.210-3' })).tenantId;
});
afterEach(() => { doble.restaurar(); Object.assign(console, consola); });

const poner = (tabla, Item) => DynamoDBDocumentClient.from(new DynamoDBClient({})).send(new PutCommand({ TableName: process.env[tabla], Item }));
const evento = (permisos, extra = {}, tenantId = A) => ({
    headers: {}, queryStringParameters: null, ...extra,
    requestContext: { authorizer: { lambda: { personaId: 'p-1', tenantId, rol: 'x', permisos, credencialProvisional: 'false' } } },
});
const pedir = async (ruta, params, permisos = TODO, tenantId = A) => {
    const [metodo, plantilla] = ruta.split(' ');
    const rawPath = plantilla.replace('/papelera', '/tenants/papelera').replace(/\{(\w+)\}/g, (_, n) => params[n]);
    const base = evento(permisos, { rawPath }, tenantId);
    base.requestContext.http = { method: metodo };
    const res = await tenantsHandler(base);
    return { estado: res.statusCode, ...JSON.parse(res.body) };
};
const listar = async (permisos, tenantId) => (await pedir('GET /papelera', null, permisos, tenantId)).data?.items || [];
const restaurar = (tipo, id, permisos, tenantId) => pedir('PUT /papelera/{tipo}/{id}/restaurar', { tipo, id }, permisos, tenantId);
const eliminarDocumento = (id) => documentos.remove(evento(TODO, { pathParameters: { id } }));
const enRepositorio = async (id) => (await documentos.list(evento(TODO))).body.includes(id);
const documento = (id) => doble.items('DOCUMENTS_TABLE').find((d) => d.documentId === id);
const nuevoDocumento = (id, extra = {}) => poner('DOCUMENTS_TABLE', { documentId: id, tenantId: A, tipo: 'MIPER', titulo: 'Matriz', estado: 'activo', firmas: [], ...extra });

test('eliminar un documento lo manda a la papelera sin borrarlo, y restaurar lo devuelve', async () => {
    await nuevoDocumento('doc-1');
    assert.equal((await eliminarDocumento('doc-1')).statusCode, 200);
    assert.equal(documento('doc-1').eliminado.por, 'p-1');
    assert.equal(await enRepositorio('doc-1'), false);
    assert.equal((await documentos.get(evento(TODO, { pathParameters: { id: 'doc-1' } }))).statusCode, 404);
    assert.deepEqual((await listar()).map((i) => [i.tipo, i.id]), [['documento', 'doc-1']]);

    assert.equal((await restaurar('documento', 'doc-1')).estado, 200);
    assert.equal(documento('doc-1').tenantId, A);
    assert.equal(documento('doc-1').eliminado, undefined);
    assert.equal(await enRepositorio('doc-1'), true);
    assert.equal((await restaurar('documento', 'doc-1')).estado, 404);
});

test('un documento firmado sigue sin poder eliminarse', async () => {
    await nuevoDocumento('doc-f', { firmas: [{ personaId: 'p-2' }] });
    assert.equal((await eliminarDocumento('doc-f')).statusCode, 409);
    assert.equal(documento('doc-f').tenantId, A);
});

test('la firma del relator o de una persona asignada también impide eliminar', async () => {
    await nuevoDocumento('doc-r', { firmaRelator: { personaId: 'p-2', estado: 'firmado' } });
    await nuevoDocumento('doc-a', { asignaciones: [{ personaId: 'p-2', estado: 'firmado' }] });
    for (const id of ['doc-r', 'doc-a']) {
        assert.equal((await eliminarDocumento(id)).statusCode, 409);
        assert.equal(documento(id).tenantId, A);
    }
});

test('una encuesta eliminada aparece en la papelera y se restaura', async () => {
    await poner('SURVEYS_TABLE', { surveyId: 'enc-1', tenantId: A, titulo: 'Clima', recipients: [], eliminadaEn: '2026-12-22T10:00:00.000Z', eliminadaPor: 'p-1' });
    assert.deepEqual((await listar()).map((i) => [i.tipo, i.id, i.titulo]), [['encuesta', 'enc-1', 'Clima']]);
    assert.equal((await restaurar('encuesta', 'enc-1')).estado, 200);
    assert.equal(doble.items('SURVEYS_TABLE')[0].eliminadaEn, undefined);
    assert.deepEqual(await listar(), []);
});

test('sin Ver Mi Empresa no hay papelera, y otra empresa no ve ni restaura', async () => {
    await nuevoDocumento('doc-1');
    await eliminarDocumento('doc-1');
    assert.equal((await pedir('GET /papelera', null, 'repositorio.subir,encuestas.eliminar')).estado, 403);
    assert.deepEqual(await listar('empresa.ver,encuestas.eliminar'), []);
    assert.equal((await restaurar('documento', 'doc-1', 'empresa.ver,encuestas.eliminar')).estado, 403);
    assert.deepEqual(await listar(TODO, 'empresa-b'), []);
    assert.equal((await restaurar('documento', 'doc-1', TODO, 'empresa-b')).estado, 404);
    assert.equal((await restaurar('otro', 'doc-1')).estado, 404);
});

const ver = (tipo, id, permisos) => pedir('GET /papelera/{tipo}/{id}', { tipo, id }, permisos);

test('el contenido de un documento eliminado se ve sin restaurarlo', async () => {
    await nuevoDocumento('doc-1', { descripcion: 'Riesgos de la obra' });
    assert.equal((await ver('documento', 'doc-1')).estado, 404);
    await eliminarDocumento('doc-1');
    const r = await ver('documento', 'doc-1');
    assert.equal(r.data.descripcion, 'Riesgos de la obra');
    assert.equal(r.data.tieneArchivo, false);
    assert.equal((await ver('documento', 'doc-1', 'empresa.ver,encuestas.eliminar')).estado, 403);
});

test('de una encuesta eliminada se ven las preguntas, y los resultados sin nombres solo a quien la gestiona', async () => {
    await poner('SURVEYS_TABLE', {
        surveyId: 'enc-1', tenantId: A, titulo: 'Clima', createdBy: 'otra', eliminadaEn: '2026-12-22T10:00:00.000Z', eliminadaPor: 'p-1',
        preguntas: [{ questionId: 'q1', titulo: '¿Cómo estás?', tipo: 'multiple', opciones: ['Bien', 'Mal'] }],
        recipients: [{ personaId: 'p-9', nombre: 'Ana', responses: [{ questionId: 'q1', value: 'Bien' }] }],
    });
    const sinGestion = await ver('encuesta', 'enc-1');
    assert.equal(sinGestion.data.preguntas[0].titulo, '¿Cómo estás?');
    assert.equal(sinGestion.data.respuestas, null);
    const conGestion = await ver('encuesta', 'enc-1', TODO + ',encuestas.crear');
    assert.deepEqual(conGestion.data.respuestas, { q1: ['Bien'] });
    assert.doesNotMatch(JSON.stringify(conGestion.data), /Ana|p-9/);
});

test('no se restaura un documento de onboarding que ya se volvió a generar', async () => {
    const copia = { kitItemKey: 'irl', clasificacion: 'diario', obraId: 'o-1', asignaciones: [{ personaId: 'p-2' }] };
    await nuevoDocumento('doc-viejo', copia);
    await eliminarDocumento('doc-viejo');
    await nuevoDocumento('doc-nuevo', copia);
    assert.equal((await restaurar('documento', 'doc-viejo')).estado, 409);
    assert.notEqual(documento('doc-viejo').tenantId, A);
});

test('el informe de un caso eliminado no aparece ni en la papelera', async () => {
    await nuevoDocumento('doc-i', { tipo: 'INVESTIGACION_ACCIDENTE' });
    await eliminarDocumento('doc-i');
    await poner('DOCUMENTS_TABLE', { ...documento('doc-i'), casoEliminado: true });
    assert.deepEqual(await listar(), []);
    assert.equal((await pedir('GET /papelera/{tipo}/{id}', { tipo: 'documento', id: 'doc-i' })).estado, 404);
    assert.equal((await restaurar('documento', 'doc-i')).estado, 404);
});

test('las solicitudes abiertas de un documento eliminado no se listan, y vuelven al restaurarlo', async () => {
    await nuevoDocumento('doc-1');
    await poner('PERSONAS_TABLE', { PK: `TENANT#${A}`, SK: 'PERSONA#p-1', personaId: 'p-1', tenantId: A, nombre: 'Ana' });
    await poner('SIGNATURE_REQUESTS_TABLE', {
        requestId: 'r-1', tenantId: A, tipo: 'DOCUMENTO', estado: 'pendiente', referenciaTipo: 'document', referenciaId: 'doc-1',
        solicitanteId: 'p-1', trabajadores: [{ personaId: 'p-1', firmado: false }], totalRequeridos: 1, totalFirmados: 0,
    });
    const pedirA = async (handler, extra) => {
        const r = await handler(evento(TODO + ',firmas.crear', extra));
        assert.equal(r.statusCode, 200, r.body);
        return JSON.parse(r.body).data;
    };
    const contar = async () => [
        (await pedirA(solicitudes.list)).total,
        (await pedirA(solicitudes.getPendingByWorker, { pathParameters: { workerId: 'p-1' } })).total,
        (await pedirA(solicitudes.getStats)).pendientes,
    ];
    assert.deepEqual(await contar(), [1, 1, 1]);
    await eliminarDocumento('doc-1');
    assert.deepEqual(await contar(), [0, 0, 0]);
    await restaurar('documento', 'doc-1');
    assert.deepEqual(await contar(), [1, 1, 1]);
});

test('quien elimina figura en los datos, pero no fija el plazo de conservación', () => {
    const { FUENTES } = require('../lib/gobernanza/inventario');
    const fuente = (tabla) => FUENTES.find((f) => f.tabla === tabla);
    const doc = { asignaciones: [{ personaId: 'p-2' }], eliminado: { por: 'p-1' } };
    assert.deepEqual(fuente('DOCUMENTS_TABLE').personasDe(doc), ['p-2', 'p-1']);
    assert.deepEqual(fuente('DOCUMENTS_TABLE').personasDePlazo(doc), ['p-2']);
    const encuesta = { recipients: [{ personaId: 'p-2' }], eliminadaPor: 'p-1' };
    assert.deepEqual(fuente('SURVEYS_TABLE').personasDePlazo(encuesta), ['p-2']);
});
