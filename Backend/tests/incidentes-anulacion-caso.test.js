process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';
process.env.EVIDENCIA_BUCKET = process.env.EVIDENCIA_BUCKET || 'evidencia-de-prueba';
process.env.AWS_REGION = process.env.AWS_REGION || 'us-east-1';
process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'PRUEBA_SIN_AWS';
process.env.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY || 'PRUEBA_SIN_AWS';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const { DEFAULT_ROLE_PRESETS, PERMISSIONS } = require('../lib/permissions');
const { PersonaService } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');
const { RegistroService } = require('../lib/services/RegistroService');
const { eventBus } = require('../lib/events/EventBus');
const incidentes = require('../handlers/incidents-module/handler');

let doble; let emitir; let consola;
let A; let B; let prevencion; let supervisora; let ajena;

beforeEach(async () => {
    doble = crearDobleTablas(DynamoDBDocumentClient.prototype, esquemas, { proyecciones: true });
    emitir = eventBus.emit;
    eventBus.emit = async () => {};
    consola = { log: console.log, error: console.error, warn: console.warn };
    console.log = () => {}; console.error = () => {}; console.warn = () => {};

    A = (await new TenantService().setup({ nombre: 'Constructora A', rutEmpresa: '76.543.210-3' })).tenantId;
    B = (await new TenantService().setup({ nombre: 'Constructora B', rutEmpresa: '77.777.777-7' })).tenantId;
    const svc = new PersonaService();
    prevencion = (await svc.crear(A, { rut: '12.345.678-5', nombre: 'Sara', rol: 'prevencionista' })).persona.personaId;
    supervisora = (await svc.crear(A, { rut: '9.876.543-3', nombre: 'Hugo', rol: 'supervisor' })).persona.personaId;
    ajena = (await svc.crear(B, { rut: '22.222.222-2', nombre: 'Otra', rol: 'prevencionista' })).persona.personaId;
});
afterEach(() => {
    doble.restaurar();
    eventBus.emit = emitir;
    Object.assign(console, consola);
});

const ANULA = 'incidentes.reportar,incidentes.historial,incidentes.anular';
const SIN_ANULAR = 'incidentes.reportar,incidentes.historial,incidentes.calificar_accidente';

const pedir = (quien, metodo, ruta, body, query = null) => incidentes.incidentsHandler({
    rawPath: ruta, rawQueryString: query ? new URLSearchParams(query).toString() : '', headers: { host: 'api.test' }, queryStringParameters: query,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: {
        http: { method: metodo, path: ruta, sourceIp: '200.1.2.3' },
        authorizer: { lambda: { sessionId: 's', personaId: quien.personaId, tenantId: quien.tenantId, rol: 'x', permisos: quien.permisos, credencialProvisional: 'false' } },
    },
});
const como = (personaId, permisos, tenantId = A) => ({ personaId, permisos, tenantId });
const datos = (res) => JSON.parse(res.body).data;
const guardado = (id) => doble.items('INCIDENTS_TABLE').find((i) => i.incidentId === id);

const reportar = async () => {
    const res = await pedir(como(prevencion, ANULA), 'POST', '/incidents', {
        tipo: 'accidente', gravedad: 'grave', descripcion: 'Demostración', obraId: 'o-1', fecha: '2026-12-03',
    });
    assert.equal(res.statusCode, 201, res.body);
    return datos(res).incidentId;
};
const anular = (quien, id, motivo = 'Creado en una demostración') => pedir(quien, 'PUT', `/incidents/${id}/anular`, { motivo });

test('solo el administrador y prevención traen el permiso de anular', () => {
    const conPermiso = Object.keys(DEFAULT_ROLE_PRESETS).filter((r) => DEFAULT_ROLE_PRESETS[r].includes(PERMISSIONS.INCIDENTES_ANULAR));
    assert.deepEqual(conPermiso.sort(), ['admin', 'prevencionista']);
});

test('sin el permiso, sin motivo o desde otra empresa no se anula', async () => {
    const id = await reportar();
    assert.equal((await anular(como(supervisora, SIN_ANULAR), id)).statusCode, 403);
    assert.equal((await anular(como(prevencion, ANULA), id, '   ')).statusCode, 400);
    assert.equal((await anular(como(prevencion, ANULA), id, 'x'.repeat(501))).statusCode, 400);
    assert.equal((await anular(como(ajena, ANULA, B), id)).statusCode, 404);
    assert.equal(guardado(id).anuladoEl, undefined);
});

test('el reporte anulado se conserva con el motivo y quién lo anuló', async () => {
    const id = await reportar();
    const res = await anular(como(prevencion, ANULA), id);
    assert.equal(res.statusCode, 200, res.body);
    assert.ok(guardado(id).anuladoEl);
    assert.deepEqual(guardado(id).anulacion, { motivo: 'Creado en una demostración', anuladoPor: prevencion });
});

test('el reporte anulado sale del listado, las estadísticas, los registros y su página', async () => {
    const id = await reportar();
    const vigente = await reportar();
    await anular(como(prevencion, ANULA), id);
    const quien = como(prevencion, ANULA);

    assert.deepEqual(datos(await pedir(quien, 'GET', '/incidents')).map((i) => i.incidentId), [vigente]);
    assert.equal(datos(await pedir(quien, 'GET', '/incidents/stats', undefined, { mes: '2026-12' })).totalIncidentes, 1);
    assert.equal(datos(await pedir(quien, 'GET', '/incidents/analytics', undefined, { fechaFin: '2026-12-31' })).totalIncidentes, 1);
    const registros = await new RegistroService().consolidarIncidentes({ tenantId: A, obraId: 'o-1' });
    assert.deepEqual(registros.map((i) => i.incidentId), [vigente]);

    assert.equal((await pedir(quien, 'GET', `/incidents/${id}`)).statusCode, 404);
    assert.equal((await pedir(quien, 'GET', `/incidents/${id}/documents`)).statusCode, 404);
    assert.equal((await anular(quien, id)).statusCode, 404);
});
