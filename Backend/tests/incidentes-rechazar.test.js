process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';
process.env.EVIDENCIA_BUCKET = process.env.EVIDENCIA_BUCKET || 'evidencia-de-prueba';
process.env.AWS_REGION = process.env.AWS_REGION || 'us-east-1';
process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'PRUEBA_SIN_AWS';
process.env.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY || 'PRUEBA_SIN_AWS';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const { crearDobleS3 } = require('./doble-s3');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');

const { PersonaService } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');
const { ObraService } = require('../lib/services/ObraService');
const { eventBus } = require('../lib/events/EventBus');
const incidentes = require('../handlers/incidents-module/handler');

let doble; let emitir; let consola; let s3;
let A; let obraA;
let gestora; let prevencionista; let trabajadora;

const activar = (personaId, estado = 'activo') => {
    doble.items('PERSONAS_TABLE').find((x) => x.personaId === personaId).estado = estado;
};

beforeEach(async () => {
    doble = crearDobleTablas(DynamoDBDocumentClient.prototype, esquemas, { proyecciones: true });
    s3 = crearDobleS3();
    emitir = eventBus.emit;
    eventBus.emit = async () => {};
    consola = { log: console.log, error: console.error, warn: console.warn };
    console.log = () => {}; console.error = () => {}; console.warn = () => {};

    A = (await new TenantService().setup({ nombre: 'Constructora A', rutEmpresa: '76.543.210-3' })).tenantId;
    obraA = (await new ObraService().crear(A, { nombre: 'Edificio Los Robles' })).obraId;
    const svc = new PersonaService();
    gestora = (await svc.crear(A, { rut: '12.345.678-5', nombre: 'Sara', rol: 'supervisor' })).persona.personaId;
    prevencionista = (await svc.crear(A, { rut: '9.876.543-3', nombre: 'Pedro', rol: 'prevencionista' })).persona.personaId;
    trabajadora = (await svc.crear(A, { rut: '11.111.111-1', nombre: 'Rosa', rol: 'trabajador' })).persona.personaId;
    for (const p of [gestora, prevencionista, trabajadora]) activar(p);
});
afterEach(() => {
    doble.restaurar();
    s3.restaurar();
    eventBus.emit = emitir;
    Object.assign(console, consola);
});

const GESTION = 'incidentes.reportar,incidentes.historial';
const PREVENCION = 'incidentes.reportar,incidentes.historial,incidentes.calificar_accidente';
const TRABAJADOR = 'actividades.ver';

const pedir = (quien, metodo, ruta, body) => incidentes.incidentsHandler({
    rawPath: ruta, rawQueryString: '', headers: { host: 'api.test' }, queryStringParameters: null,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: {
        http: { method: metodo, path: ruta, sourceIp: '200.1.2.3' },
        authorizer: { lambda: { sessionId: 's', personaId: quien.personaId, tenantId: quien.tenantId, rol: quien.rol || 'x', permisos: quien.permisos, credencialProvisional: 'false' } },
    },
});
const como = (personaId, permisos, tenantId = A, rol = 'x') => ({ personaId, permisos, tenantId, rol });
const gest = () => como(gestora, GESTION);
const prev = () => como(prevencionista, PREVENCION);
const datos = (res) => JSON.parse(res.body).data;
const guardado = (id) => doble.items('INCIDENTS_TABLE').find((i) => i.incidentId === id);
const bandejaDe = (personaId) => doble.items('INBOX_TABLE').filter((m) => m.recipientId === personaId);

const RELATO = 'Se cayó Juan Pérez desde el andamio del piso 4';
const crear = async (extra = {}) => {
    const res = await pedir(gest(), 'POST', '/incidents', {
        tipo: 'accidente', gravedad: 'grave', descripcion: RELATO, obraId: obraA, centroTrabajo: 'Torre A',
        trabajador: { nombre: 'Juan Pérez', rut: '17.777.777-3' }, ...extra,
    });
    assert.equal(res.statusCode, 201, res.body);
    return datos(res).incidentId;
};
const crearHallazgo = async (quien = como(trabajadora, TRABAJADOR), extra = {}) => {
    const res = await pedir(quien, 'POST', '/incidents', {
        clasificacion: 'hallazgo', tipo: 'condicion_subestandar', descripcion: 'Baranda suelta', obraId: obraA, ...extra,
    });
    assert.equal(res.statusCode, 201, res.body);
    return datos(res).incidentId;
};
const triaje = (id, body, quien = prev()) => pedir(quien, 'PUT', `/incidents/${id}/triaje`, body);

const MOTIVO = 'La baranda ya estaba fijada: no hay condición que corregir';
const rechazar = (id, motivo = MOTIVO, quien = prev()) => pedir(quien, 'PUT', `/incidents/${id}/cerrar`, { rechazar: true, motivo });
const avisosDeRechazo = (personaId) => bandejaDe(personaId).filter((m) => m.subject === 'Tu reporte fue rechazado');

test('rechazar: cierra el hallazgo sin clasificar ni foto, lo audita y avisa a quien lo reportó', async () => {
    const id = await crearHallazgo();

    const res = await rechazar(id, `  ${MOTIVO}  `);

    assert.equal(res.statusCode, 200, res.body);
    assert.equal(guardado(id).gobernanza.estadoCierre, 'cerrado');
    assert.equal(guardado(id).rechazado, true);
    assert.equal(guardado(id).cierre.comentario, MOTIVO);
    assert.equal(datos(res).siguientePaso.paso, 'cerrado');
    assert.equal(doble.items('AUDITORIA_ACCESOS_TABLE').filter((e) => e.operacion === 'caso.rechazo').length, 1);
    assert.equal(avisosDeRechazo(trabajadora).length, 1);
    assert.match(avisosDeRechazo(trabajadora)[0].content, /baranda ya estaba fijada/);
});

test('rechazar: sin motivo suficiente, sin permiso o sobre un incidente no cambia nada', async () => {
    const id = await crearHallazgo();
    const incidente = await crear({ tipo: 'incidente', gravedad: 'leve' });

    assert.equal((await rechazar(id, 'no')).statusCode, 400);
    assert.equal((await rechazar(id, MOTIVO, gest())).statusCode, 403);
    assert.equal((await rechazar(incidente)).statusCode, 400);

    assert.equal(guardado(id).cierre ?? null, null);
    assert.equal(guardado(incidente).cierre ?? null, null);
    assert.equal(avisosDeRechazo(trabajadora).length, 0);
});

test('rechazar: un caso cerrado no se rechaza otra vez, y reabrirlo quita el rechazo', async () => {
    const id = await crearHallazgo();
    await rechazar(id);

    assert.equal((await rechazar(id)).statusCode, 200);
    assert.equal((await rechazar(id, 'Otro motivo distinto')).statusCode, 409);
    assert.equal(guardado(id).cierre.causa, 'rechazo');
    const res = await pedir(prev(), 'PUT', `/incidents/${id}/reabrir`, { motivo: 'Se volvió a soltar' });

    assert.equal(res.statusCode, 200, res.body);
    assert.equal(guardado(id).cierre ?? null, null);
    assert.equal(avisosDeRechazo(trabajadora).length, 1);
});

test('rechazar: un hallazgo rechazado no cuenta en las estadísticas', async () => {
    const id = await crearHallazgo();
    const total = async () => datos(await pedir(prev(), 'GET', '/incidents/analytics')).totalIncidentes;
    assert.equal(await total(), 1);

    await rechazar(id);

    assert.equal(await total(), 0);
});

test('rechazar: un accidente pasado a hallazgo por la clasificación no se puede rechazar', async () => {
    const id = await crear();
    assert.equal((await triaje(id, { tipo: 'condicion_subestandar' })).statusCode, 200);

    assert.equal((await rechazar(id)).statusCode, 409);

    assert.equal(guardado(id).rechazado, undefined);
});

test('rechazar: la marca sobrevive a la anonimización y se quita al reabrir', async () => {
    const id = await crearHallazgo();
    await rechazar(id);
    const { camposPersonales } = require('../lib/gobernanza/inventario').fuente('INCIDENTS_TABLE');
    assert.equal(camposPersonales.includes('rechazado'), false);

    await pedir(prev(), 'PUT', `/incidents/${id}/reabrir`, { motivo: 'Se volvió a soltar' });

    assert.equal(guardado(id).rechazado, false);
    assert.equal(datos(await pedir(prev(), 'GET', '/incidents/analytics')).totalIncidentes, 1);
});

test('rechazar: tampoco cuenta en las estadísticas del mes ni en el registro', async () => {
    const id = await crearHallazgo();
    await rechazar(id);
    const { RegistroService } = require('../lib/services/RegistroService');

    assert.equal(datos(await pedir(prev(), 'GET', '/incidents/stats')).totalIncidentes, 0);
    assert.equal((await new RegistroService().consolidarIncidentes({ tenantId: A })).length, 0);
});

test('rechazar: a quien reportó y está inactivo, o se rechaza a sí mismo, no le llega aviso', async () => {
    const ajeno = await crearHallazgo();
    activar(trabajadora, 'inactivo');
    await rechazar(ajeno);
    const propio = await crearHallazgo(prev());
    await rechazar(propio);

    assert.equal(avisosDeRechazo(trabajadora).length, 0);
    assert.equal(avisosDeRechazo(prevencionista).length, 0);
});

test('rechazar: un caso que fue incidente queda marcado aunque se pierda el historial', async () => {
    const id = await crear();
    await triaje(id, { tipo: 'condicion_subestandar' });
    guardado(id).triaje.anteriores = [];

    assert.equal((await rechazar(id)).statusCode, 409);
});

test('rechazar: un motivo invisible o un cuerpo vacío no cierran el caso', async () => {
    const id = await crearHallazgo();

    assert.equal((await rechazar(id, '\u200b'.repeat(12))).statusCode, 400);
    assert.equal((await pedir(prev(), 'PUT', `/incidents/${id}/cerrar`, null)).statusCode, 400);

    assert.equal(guardado(id).rechazado, undefined);
});
