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

const { TenantService } = require('../lib/services/TenantService');
let doble; let consola; let A;

beforeEach(async () => {
    doble = crearDobleTablas(DynamoDBDocumentClient.prototype, esquemas, { proyecciones: true });
    consola = { log: console.log, error: console.error, warn: console.warn };
    console.log = () => {}; console.error = () => {}; console.warn = () => {};
    A = (await new TenantService().setup({ nombre: 'Constructora A', rutEmpresa: '76.543.210-3' })).tenantId;
});
afterEach(() => { doble.restaurar(); Object.assign(console, consola); });

const poner = (tabla, Item) => DynamoDBDocumentClient.from(new DynamoDBClient({})).send(new PutCommand({ TableName: process.env[tabla], Item }));
const eliminar = async (id, version) => {
    const res = await documentos.remove({
        headers: {}, queryStringParameters: version ? { version: String(version) } : null, pathParameters: { id },
        requestContext: { authorizer: { lambda: { personaId: 'p-1', tenantId: A, rol: 'x', permisos: 'repositorio.subir', credencialProvisional: 'false' } } },
    });
    return { estado: res.statusCode, ...JSON.parse(res.body) };
};
const documento = () => doble.items('DOCUMENTS_TABLE')[0];
const conDosVersiones = () => poner('DOCUMENTS_TABLE', {
    documentId: 'doc-1', tenantId: A, tipo: 'MIPER', titulo: 'Matriz', estado: 'activo',
    version: 2, s3Key: 'v2.pdf', firmas: [], asignaciones: [{ personaId: 'p-2', estado: 'pendiente' }],
    versiones: [{
        version: 1, s3Key: 'v1.pdf', archivoNombre: 'uno.pdf', publicadaEn: '2026-01-01T00:00:00.000Z',
        firmasArchivadas: [{ personaId: 'p-2', token: 't-1' }], asignacionesArchivadas: [{ personaId: 'p-2', estado: 'firmado' }],
    }],
});
const solicitud = (extra) => poner('SIGNATURE_REQUESTS_TABLE', { requestId: 's-1', tenantId: A, estado: 'pendiente', totalFirmados: 0, documentos: [{ url: 'v2.pdf' }], ...extra });

test('eliminar quita solo la versión actual y devuelve la anterior con sus firmas', async () => {
    await conDosVersiones();
    await poner('SIGNATURES_TABLE', { signatureId: 'f-1', personaId: 'p-2', referenciaId: 'doc-1', token: 't-1', estado: 'superada' });
    await solicitud();

    const res = await eliminar('doc-1', 2);

    assert.equal(res.estado, 200);
    assert.equal(res.data.versionVigente, 1);
    assert.equal(documento().tenantId, A);
    assert.equal(documento().s3Key, 'v1.pdf');
    assert.equal(documento().version, 1);
    assert.deepEqual(documento().versiones, []);
    assert.equal(documento().firmas[0].token, 't-1');
    assert.equal(documento().versionesQuitadas[0].s3Key, 'v2.pdf');
    assert.equal(doble.items('SIGNATURES_TABLE')[0].estado, 'valida');
    assert.equal(doble.items('SIGNATURE_REQUESTS_TABLE')[0].estado, 'cancelada');
    assert.equal((await eliminar('doc-1', 1)).estado, 409);
});

test('una firma recogida por solicitud también impide eliminar', async () => {
    await conDosVersiones();
    await solicitud({ totalFirmados: 1, estado: 'completada' });

    assert.equal((await eliminar('doc-1', 2)).estado, 409);
    assert.equal(documento().s3Key, 'v2.pdf');
});

test('repetir el pedido no se lleva además la versión anterior', async () => {
    await conDosVersiones();
    await poner('DOCUMENTS_TABLE', { ...documento(), versiones: [{ version: 1, s3Key: 'v1.pdf' }] });

    assert.equal((await eliminar('doc-1')).estado, 409);
    assert.equal((await eliminar('doc-1', 2)).estado, 200);
    assert.equal((await eliminar('doc-1', 2)).estado, 409);
    assert.equal(documento().tenantId, A);
    assert.equal(documento().s3Key, 'v1.pdf');
});

test('las firmas archivadas por la publicación corporativa vuelven con la versión', async () => {
    await conDosVersiones();
    await poner('DOCUMENTS_TABLE', {
        ...documento(), versiones: [{ version: 1, s3Key: 'v1.pdf', firmas: [{ personaId: 'p-2', token: 't-1' }] }],
    });

    assert.equal((await eliminar('doc-1', 2)).estado, 200);
    assert.equal(documento().firmas[0].token, 't-1');
    assert.equal(documento().asignaciones[0].estado, 'firmado');
});

test('la solicitud firmada de otra copia con el mismo archivo no impide eliminar', async () => {
    await conDosVersiones();
    await solicitud({ totalFirmados: 1, estado: 'completada', referenciaId: 'doc-otro' });

    assert.equal((await eliminar('doc-1', 2)).estado, 200);
});

test('la versión quitada no sale en la consulta del documento', async () => {
    await conDosVersiones();
    await eliminar('doc-1', 2);

    const res = await documentos.get({
        headers: {}, queryStringParameters: null, pathParameters: { id: 'doc-1' },
        requestContext: { authorizer: { lambda: { personaId: 'p-1', tenantId: A, rol: 'x', permisos: 'repositorio.ver', credencialProvisional: 'false' } } },
    });
    assert.equal(res.statusCode, 200);
    assert.ok(!res.body.includes('versionesQuitadas'));
});
