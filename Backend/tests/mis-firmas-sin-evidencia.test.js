process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');

const { docClient } = require('../lib/clients/dynamodb');
const { TenantService } = require('../lib/services/TenantService');
const documentos = require('../handlers/documents/handler');

let TENANT;
const PERSONA = 'p-trabajador';

const doc = (documentId, accion, extra = {}) => ({
    documentId,
    createdAt: '2026-12-01T12:00:00.000Z',
    tenantId: TENANT,
    tipo: documentId.toUpperCase(),
    titulo: documentId,
    estado: 'activo',
    s3Key: `tenants/${TENANT}/${documentId}.pdf`,
    accion,
    asignaciones: [{ personaId: PERSONA, estado: 'pendiente' }],
    ...extra,
});

const documentosDePrueba = () => [
    doc('reglamento-interno', 'DIFUSION_FIRMA'),
    doc('examen-altura-fisica', 'EVIDENCIA_EXTERNA', { titulo: 'Examen de altura física vigente' }),
    doc('ingreso-vigilancia', 'INGRESO_VIGILANCIA'),
    doc('capacitacion-sst', 'CAPACITACION_EVALUACION'),
    doc('sin-accion', null),
];

let doble;

beforeEach(async () => {
    require('../lib/llaveTenant')._olvidarCache();
    doble = crearDobleTablas(docClient, esquemas);
    TENANT = (await new TenantService().setup({ nombre: 'Constructora Prueba', rutEmpresa: '76.543.210-3' })).tenantId;
    for (const item of documentosDePrueba()) {
        await docClient.send(new PutCommand({ TableName: process.env.DOCUMENTS_TABLE, Item: item }));
    }
});

afterEach(() => doble.restaurar());

const listar = (query) => documentos.list({
    requestContext: {
        http: { method: 'GET', path: '/documents' },
        authorizer: { lambda: { sessionId: 's-1', personaId: PERSONA, tenantId: TENANT, rol: 'trabajador', permisos: '' } },
    },
    rawPath: '/documents',
    queryStringParameters: query,
});

test('Mis firmas no lista como pendiente de firma la evidencia externa ni el ingreso a vigilancia', async () => {
    const res = await listar({ pendienteDe: PERSONA });
    assert.equal(res.statusCode, 200, res.body);
    const ids = JSON.parse(res.body).data.documents.map((d) => d.documentId).sort();
    assert.deepEqual(ids, ['capacitacion-sst', 'reglamento-interno', 'sin-accion']);
});

test('el listado por asignación sigue trayendo la evidencia externa', async () => {
    const res = await listar({ asignadoA: PERSONA });
    assert.equal(res.statusCode, 200, res.body);
    const ids = JSON.parse(res.body).data.documents.map((d) => d.documentId);
    assert.ok(ids.includes('examen-altura-fisica'));
    assert.ok(ids.includes('ingreso-vigilancia'));
});
