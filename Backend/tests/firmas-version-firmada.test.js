// "Ver lo que firmé" abre el archivo que la persona firmó, no el vigente.
//
// Al publicar una versión nueva el documento cambia de archivo y archiva la
// anterior con sus firmas. `GET /signature-requests/history/{id}` dice con qué
// versión archivada quedó cada firma, buscándola por su token.

process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');

const { docClient } = require('../lib/clients/dynamodb');
const solicitudes = require('../handlers/signature-requests/handler');

let doble;
const poner = (tabla, Item) => docClient.send(new PutCommand({ TableName: process.env[tabla], Item }));
const firma = (signatureId, extra) => poner('SIGNATURES_TABLE', {
    signatureId, token: `tk-${signatureId}`, tenantId: 't-A', personaId: 'p-1', estado: 'valida',
    timestamp: '2026-10-04T10:00:00.000Z', referenciaId: 'd-1', referenciaTipo: 'document', ...extra,
});

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    await poner('PERSONAS_TABLE', { PK: 'TENANT#t-A', SK: 'PERSONA#p-1', personaId: 'p-1', tenantId: 't-A', nombre: 'Ana', apellido: 'Rojas', estado: 'activo' });
    await poner('DOCUMENTS_TABLE', {
        documentId: 'd-1', tenantId: 't-A', titulo: 'Reglamento interno', version: 4, s3Key: 'tenants/t-A/v4.pdf',
        firmas: [{ token: 'tk-vigente' }],
        versiones: [
            { version: 1, s3Key: 'tenants/t-A/v1.pdf', archivoNombre: 'v1.pdf', firmasArchivadas: [{ token: 'tk-vieja' }] },
            { version: 2, s3Key: 'tenants/t-A/v2.pdf', firmas: [{ token: 'tk-corporativa' }] },
            { version: 3, s3Key: 'tenants/t-A/v3.pdf', firmaRelator: { token: 'tk-relator' } },
        ],
    });
});
afterEach(() => doble.restaurar());

const historial = async () => {
    const res = await solicitudes.getHistoryByWorker({
        pathParameters: { workerId: 'p-1' },
        requestContext: {
            http: { method: 'GET', path: '/signature-requests/history/p-1' },
            authorizer: { lambda: { sessionId: 's', personaId: 'p-1', tenantId: 't-A', rol: 'trabajador', permisos: '' } },
        },
        headers: {},
    });
    assert.equal(res.statusCode, 200, res.body);
    return Object.fromEntries(JSON.parse(res.body).data.historial.map((h) => [h.firma.signatureId, h.firma]));
};

test('cada firma dice qué versión archivada firmó; la vigente, ninguna', async () => {
    await firma('vieja', { estado: 'superada' });
    await firma('corporativa', { estado: 'superada' });
    await firma('relator', { estado: 'superada' });
    await firma('vigente');
    const f = await historial();
    assert.deepEqual(f.vieja.versionFirmada, { version: 1, s3Key: 'tenants/t-A/v1.pdf', archivoNombre: 'v1.pdf' });
    assert.equal(f.corporativa.versionFirmada.version, 2);
    assert.equal(f.relator.versionFirmada.version, 3);
    assert.equal(f.vigente.versionFirmada, null);
});

test('una solicitud sin adjuntos que apunta a un documento también dice su versión', async () => {
    await poner('SIGNATURE_REQUESTS_TABLE', { requestId: 'r-1', tenantId: 't-A', titulo: 'Re-firma', referenciaTipo: 'document', referenciaId: 'd-1' });
    await firma('vieja', { requestId: 'r-1', referenciaId: undefined, referenciaTipo: undefined, documentosFirmados: [] });
    assert.equal((await historial()).vieja.versionFirmada.s3Key, 'tenants/t-A/v1.pdf');
});

test('de un documento de otra empresa no sale ninguna versión', async () => {
    await poner('DOCUMENTS_TABLE', { documentId: 'd-2', tenantId: 't-B', versiones: [{ version: 1, s3Key: 'tenants/t-B/x.pdf', firmasArchivadas: [{ token: 'tk-ajena' }] }] });
    await firma('ajena', { referenciaId: 'd-2' });
    assert.equal((await historial()).ajena.versionFirmada, null);
});
