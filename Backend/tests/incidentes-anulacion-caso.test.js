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
    prevencion = (await svc.crear(A, { obraIds: ['o-1', 'o-2'], rut: '12.345.678-5', nombre: 'Sara', rol: 'prevencionista' })).persona.personaId;
    supervisora = (await svc.crear(A, { obraIds: ['o-1', 'o-2'], rut: '9.876.543-3', nombre: 'Hugo', rol: 'supervisor' })).persona.personaId;
    ajena = (await svc.crear(B, { obraIds: ['o-1', 'o-2'], rut: '22.222.222-2', nombre: 'Otra', rol: 'prevencionista' })).persona.personaId;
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

    const sinAnular = como(supervisora, SIN_ANULAR);
    assert.equal((await pedir(sinAnular, 'GET', `/incidents/${id}`)).statusCode, 404);
    assert.equal((await pedir(sinAnular, 'GET', `/incidents/${id}/documents`)).statusCode, 404);
    assert.equal((await anular(quien, id)).statusCode, 404);
});

test('la lista de anulados trae motivo y autor, y solo la ve quien puede anular', async () => {
    const id = await reportar();
    await reportar();
    await anular(como(prevencion, ANULA), id);

    const res = await pedir(como(prevencion, ANULA), 'GET', '/incidents/anulados', undefined, { obraId: 'o-1' });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(datos(res).map((c) => [c.incidentId, c.motivo, c.anuladoPorNombre]), [[id, 'Creado en una demostración', 'Sara']]);
    assert.deepEqual(datos(await pedir(como(prevencion, ANULA), 'GET', '/incidents/anulados', undefined, { obraId: 'o-2' })), []);
    assert.deepEqual(datos(await pedir(como(ajena, ANULA, B), 'GET', '/incidents/anulados')), []);
    assert.equal((await pedir(como(supervisora, SIN_ANULAR), 'GET', '/incidents/anulados')).statusCode, 403);
});

test('quien puede anular abre el reporte anulado, sin poder cambiarlo', async () => {
    const id = await reportar();
    const quien = como(prevencion, `${ANULA},incidentes.calificar_accidente`);
    await anular(quien, id);

    const res = await pedir(quien, 'GET', `/incidents/${id}`);
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(datos(res).anulacion, { motivo: 'Creado en una demostración', anuladoPorNombre: 'Sara' });
    assert.equal((await pedir(quien, 'GET', `/incidents/${id}/documents`)).statusCode, 200);

    assert.equal((await pedir(quien, 'PUT', `/incidents/${id}/cerrar`, { comentarioCierre: 'x' })).statusCode, 404);
    assert.equal((await pedir(quien, 'PUT', `/incidents/${id}/triaje`, { tipo: 'accidente' })).statusCode, 404);
    assert.equal((await pedir(quien, 'POST', `/incidents/${id}/documents`, { tipo: 'diat' })).statusCode, 404);
    assert.equal((await pedir(como(ajena, ANULA, B), 'GET', `/incidents/${id}`)).statusCode, 404);
});

const CLASIFICA = `${ANULA},incidentes.calificar_accidente`;
const descartar = (quien, id, motivo = 'No había riesgo') => pedir(quien, 'PUT', `/incidents/${id}/no-corresponde`, { motivo });

test('un caso que no corresponde sigue en el listado, cerrado, y sale de los indicadores', async () => {
    const id = await reportar();
    const quien = como(prevencion, CLASIFICA);
    const accidentes = async () => {
        const body = JSON.parse((await pedir(quien, 'GET', '/incidents/analytics', undefined, { obraId: 'o-1', fechaFin: '2026-12-31' })).body);
        return (body.data || body).distribucionPorTipo.accidentes;
    };
    assert.equal(await accidentes(), 1);

    const res = await descartar(quien, id);
    assert.equal(res.statusCode, 200, res.body);

    const lista = datos(await pedir(quien, 'GET', '/incidents', undefined, { obraId: 'o-1' }));
    assert.ok(lista.find((c) => c.incidentId === id)?.noCorrespondeEl);
    assert.equal(await accidentes(), 0);
    assert.equal((await descartar(quien, id)).statusCode, 409);
});

test('el historial guarda quién lo descartó y quién lo reabrió', async () => {
    const id = await reportar();
    const quien = como(prevencion, CLASIFICA);
    await descartar(quien, id);
    assert.equal((await pedir(quien, 'PUT', `/incidents/${id}/reabrir`, { motivo: 'Sí correspondía' })).statusCode, 200);

    const caso = datos(await pedir(quien, 'GET', `/incidents/${id}`));
    assert.equal(caso.noCorrespondeEl, undefined);
    assert.deepEqual(caso.historial.map((h) => [h.accion, h.detalle, h.porNombre]).slice(1), [
        ['no_corresponde', 'No había riesgo', 'Sara'],
        ['reabierto', 'Sí correspondía', 'Sara'],
    ]);
});

test('marcar que no corresponde exige comentario y permiso para clasificar', async () => {
    const id = await reportar();
    assert.equal((await descartar(como(prevencion, CLASIFICA), id, '  ')).statusCode, 400);
    assert.equal((await descartar(como(supervisora, 'incidentes.reportar,incidentes.historial'), id)).statusCode, 403);
    assert.equal((await descartar(como(ajena, CLASIFICA, B), id)).statusCode, 404);
});

test('fuera de sus obras no se ve ni se gestiona un caso; el administrador sí', async () => {
    const id = await reportar();
    const svc = new PersonaService();
    const lejana = (await svc.crear(A, { obraIds: ['o-9'], rut: '13.333.333-9', nombre: 'Nora', rol: 'prevencionista' })).persona.personaId;
    const jefa = (await svc.crear(A, { rut: '14.444.444-2', nombre: 'Ines', rol: 'admin' })).persona.personaId;
    const quien = como(lejana, CLASIFICA);
    const ids = async (q, ruta = '/incidents') => datos(await pedir(q, 'GET', ruta, undefined, { obraId: 'o-1' })).map((c) => c.incidentId);

    assert.deepEqual(await ids(quien), []);
    assert.equal((await pedir(quien, 'GET', `/incidents/${id}`)).statusCode, 404);
    assert.equal((await pedir(quien, 'GET', `/incidents/${id}/documents`)).statusCode, 404);
    assert.equal((await descartar(quien, id)).statusCode, 404);
    assert.equal((await anular(quien, id)).statusCode, 404);

    assert.deepEqual(await ids(como(jefa, CLASIFICA)), [id]);
    assert.equal((await anular(como(jefa, CLASIFICA), id)).statusCode, 200);
    assert.deepEqual(await ids(quien, '/incidents/anulados'), []);
});

test('fuera de sus obras no se reporta, y lo propio deja de verse al salir de la obra', async () => {
    const svc = new PersonaService();
    const nora = (await svc.crear(A, { obraIds: ['o-9'], rut: '13.333.333-9', nombre: 'Nora', rol: 'supervisor' })).persona.personaId;
    const quien = como(nora, CLASIFICA);
    const hallazgo = (obraId) => pedir(quien, 'POST', '/incidents', { tipo: 'condicion_subestandar', descripcion: 'Baranda suelta', obraId });

    assert.equal((await hallazgo('o-1')).statusCode, 403);
    const propio = await hallazgo('o-9');
    assert.equal(propio.statusCode, 201, propio.body);
    const id = datos(propio).incidentId;

    await svc.actualizar(A, nora, { obraIds: [], asignaciones: [] });
    assert.equal((await pedir(quien, 'GET', `/incidents/${id}`)).statusCode, 404);
    assert.deepEqual(datos(await pedir(quien, 'GET', '/incidents')), []);
});
