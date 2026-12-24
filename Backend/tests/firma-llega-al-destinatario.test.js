// La firma pedida al subir un documento llega a quien tiene que firmar.
//
// Recorre lo que hace «Subir documento» con firmantes: crear, asignar, y lo que
// ve el destinatario: el aviso en su bandeja y el documento en Mis firmas, que
// puede abrir y firmar con su PIN.
//
// El listado que alimenta Mis firmas leía una sola página de DynamoDB (1 MB de
// documentos de la empresa, antes de filtrar): en una empresa con muchos
// documentos, los que quedaban más allá no aparecían y nadie recibía un error.
// El doble devuelve siempre todo junto, así que aquí se lo hace responder por páginas.

process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();   // antes de cargar servicios: leen el nombre de la tabla al importarse

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');

const { docClient } = require('../lib/clients/dynamodb');
const { PersonaService } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');
const { InboxRepository } = require('../handlers/inbox-module/inbox.repository');
const documentos = require('../handlers/documents/handler');
const solicitudes = require('../handlers/signature-requests/handler');
const uploads = require('../handlers/uploads/handler');
const { crearDobleS3 } = require('./doble-s3');

const PIN = '4826';
const PERMISOS_DE_QUIEN_SUBE = 'repositorio.ver,repositorio.subir';

let doble;
let s3;
let tenantId;
let ana;
let juan;
let luis;

beforeEach(async () => {
    require('../lib/llaveTenant')._olvidarCache();
    doble = crearDobleTablas(docClient, esquemas);
    s3 = crearDobleS3();
    tenantId = (await new TenantService().setup({ nombre: 'Constructora Prueba', rutEmpresa: '76.543.210-3' })).tenantId;
    const personas = new PersonaService();
    const crear = async (datos) => (await personas.crear(tenantId, datos)).persona;
    ana = await crear({ rut: '24.681.357-4', nombre: 'Ana', rol: 'admin', cargo: 'ADMINISTRATIVO', email: 'ana@ejemplo.cl', password: 'una-clave-larga' });
    juan = await crear({ rut: '12.345.678-5', nombre: 'Juan', rol: 'trabajador', cargo: 'CARPINTERO' });
    luis = await crear({ rut: '11.111.111-1', nombre: 'Luis', rol: 'trabajador', cargo: 'CARPINTERO' });
    await personas.setPin(tenantId, juan.personaId, PIN, null, { personaId: juan.personaId, nombre: 'Juan' });
    await personas.completarEnrolamiento(tenantId, juan.personaId, PIN, {});
});
afterEach(() => { s3.restaurar(); doble.restaurar(); });

const ev = (persona, { permisos = '', id, query = null, body } = {}) => ({
    pathParameters: id ? { id, workerId: id } : {},
    queryStringParameters: query,
    headers: { 'user-agent': 'prueba' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    requestContext: {
        http: { method: 'GET', sourceIp: '127.0.0.1' },
        authorizer: { lambda: { sessionId: 's-1', personaId: persona.personaId, tenantId, rol: persona.rol, permisos } },
    },
});
const datos = (res, esperado = 200) => {
    assert.equal(res.statusCode, esperado, res.body);
    return JSON.parse(res.body).data;
};

const subir = async () => datos(await documentos.create(ev(ana, {
    permisos: PERMISOS_DE_QUIEN_SUBE,
    body: {
        tipo: 'OTRO', titulo: 'Protocolo de izaje', descripcion: 'Léelo antes de operar la grúa.',
        obraId: 'o-1', clasificacion: 'repositorio',
        archivoUrl: `tenants/${tenantId}/documentos/izaje.pdf`, archivoNombre: 'izaje.pdf',
    },
})), 201);
const asignar = async (documentId, personas) => datos(await documentos.assign(ev(ana, {
    permisos: PERMISOS_DE_QUIEN_SUBE, id: documentId,
    body: { personaIds: personas.map((p) => p.personaId), notificar: true },
})));
/** Lo que pide Mis firmas al abrirse, sin importar la obra elegida. */
const pendientesDe = async (persona) => datos(await documentos.list(ev(persona, { query: { pendienteDe: persona.personaId } }))).documents;
const avisosDe = async (persona) => {
    const bandeja = await new InboxRepository(docClient).getInbox({ userId: persona.personaId });
    return bandeja.messages.filter((m) => m.linkedEntity?.type === 'document');
};

/**
 * Las consultas a `tabla` responden de a `porPagina` ítems. Como DynamoDB, corta
 * ANTES de filtrar: una página puede venir vacía y aun así haber más.
 */
const paginar = (tabla, porPagina) => {
    const enviar = docClient.send;
    let paginas = 0;
    docClient.send = async (cmd) => {
        if (cmd.constructor.name !== 'QueryCommand' || cmd.input.TableName !== tabla) return enviar.call(docClient, cmd);
        paginas += 1;
        const { FilterExpression, ExclusiveStartKey, ...sinFiltro } = cmd.input;
        const { QueryCommand } = require('@aws-sdk/lib-dynamodb');
        const todos = (await enviar.call(docClient, new QueryCommand(sinFiltro))).Items;
        const pasan = (await enviar.call(docClient, new QueryCommand({ ...sinFiltro, ...(FilterExpression ? { FilterExpression } : {}) }))).Items.map((i) => JSON.stringify(i));
        const desde = ExclusiveStartKey?.n || 0;
        const hasta = desde + porPagina;
        return {
            Items: todos.slice(desde, hasta).filter((i) => pasan.includes(JSON.stringify(i))),
            ...(hasta < todos.length ? { LastEvaluatedKey: { n: hasta } } : {}),
        };
    };
    return () => { docClient.send = enviar; return paginas; };
};

test('al subir con firmantes, a cada uno le llega el aviso y el documento a Mis firmas, y a nadie más', async () => {
    const { documentId } = await subir();
    assert.deepEqual(await pendientesDe(juan), []);
    const { asignaciones } = await asignar(documentId, [juan]);
    assert.deepEqual(asignaciones.map((a) => [a.personaId, a.estado]), [[juan.personaId, 'pendiente']]);

    const [pendiente, ...otros] = await pendientesDe(juan);
    assert.equal(otros.length, 0);
    assert.equal(pendiente.documentId, documentId);
    assert.equal(pendiente.titulo, 'Protocolo de izaje');
    assert.equal(pendiente.descripcion, 'Léelo antes de operar la grúa.');
    // El aviso de la bandeja lleva a ese documento.
    assert.deepEqual((await avisosDe(juan)).map((m) => m.linkedEntity.id), [documentId]);

    assert.deepEqual(await pendientesDe(luis), []);
    assert.deepEqual(await avisosDe(luis), []);
});

test('el destinatario abre el archivo y lo firma con su PIN; deja de estar pendiente', async () => {
    const { documentId, archivoUrl } = await subir();
    await asignar(documentId, [juan, luis]);

    assert.ok(datos(await uploads.getDownloadUrl(ev(juan, { body: { fileKey: archivoUrl } }))).downloadUrl);
    const firmar = (pin) => documentos.sign(ev(juan, { id: documentId, body: { personaId: juan.personaId, tipoFirma: 'trabajador', pin } }));
    const rechazada = await firmar('9999');
    assert.equal(rechazada.statusCode, 400);
    assert.match(rechazada.body, /PIN/);
    assert.equal((await pendientesDe(juan)).length, 1);
    datos(await firmar(PIN));

    assert.deepEqual(await pendientesDe(juan), []);
    // A la otra persona le sigue pendiente, y quien subió ve quién va firmando.
    assert.equal((await pendientesDe(luis)).length, 1);
    const [doc] = datos(await documentos.list(ev(ana, { permisos: PERMISOS_DE_QUIEN_SUBE, query: { obraId: 'o-1' } }))).documents;
    assert.deepEqual(Object.fromEntries(doc.asignaciones.map((a) => [a.personaId, a.estado])), {
        [juan.personaId]: 'firmado', [luis.personaId]: 'pendiente',
    });
});

test('con más documentos de los que caben en una página, la firma pedida igual aparece', async () => {
    for (let i = 0; i < 7; i++) await subir();
    const { documentId } = await subir();
    await asignar(documentId, [juan]);
    const restaurar = paginar('DOCUMENTS_TABLE', 3);
    try {
        assert.deepEqual((await pendientesDe(juan)).map((d) => d.documentId), [documentId]);
        assert.equal(datos(await documentos.list(ev(ana, { permisos: PERMISOS_DE_QUIEN_SUBE, query: { obraId: 'o-1' } }))).documents.length, 8);
    } finally {
        assert.ok(restaurar() > 2, 'la prueba no llegó a pedir más de una página');
    }
});

test('las solicitudes de firma pendientes también se leen completas', async () => {
    const poner = (n, extra) => docClient.send(new PutCommand({
        TableName: 'SIGNATURE_REQUESTS_TABLE',
        Item: { requestId: `r-${n}`, tenantId, titulo: `Solicitud ${n}`, estado: 'completada', solicitanteId: ana.personaId, trabajadores: [], createdAt: '2026-12-01T12:00:00Z', ...extra },
    }));
    for (let i = 0; i < 6; i++) await poner(i);
    await poner(6, { estado: 'pendiente', trabajadores: [{ personaId: juan.personaId, workerId: juan.personaId, firmado: false }] });
    const restaurar = paginar('SIGNATURE_REQUESTS_TABLE', 2);
    try {
        const { pendientes } = datos(await solicitudes.getPendingByWorker(ev(juan, { id: juan.personaId })));
        assert.deepEqual(pendientes.map((r) => r.requestId), ['r-6']);
    } finally { restaurar(); }
});

test('asignar lee el documento al día: se asigna justo después de crearlo', async () => {
    const { documentId } = await subir();
    const enviar = docClient.send;
    const lecturas = [];
    docClient.send = (cmd) => {
        if (cmd.constructor.name === 'GetCommand' && cmd.input.Key?.documentId === documentId) lecturas.push(cmd.input.ConsistentRead);
        return enviar.call(docClient, cmd);
    };
    try { await asignar(documentId, [juan]); } finally { docClient.send = enviar; }
    assert.equal(lecturas[0], true);
});
