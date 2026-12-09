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
let A; let B; let obraA;
let gestora; let prevencionista; let responsable; let pendiente; let inactiva; let trabajadora; let ajena;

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
    B = (await new TenantService().setup({ nombre: 'Constructora B', rutEmpresa: '77.777.777-7' })).tenantId;
    obraA = (await new ObraService().crear(A, { nombre: 'Edificio Los Robles' })).obraId;
    const svc = new PersonaService();
    gestora = (await svc.crear(A, { rut: '12.345.678-5', nombre: 'Sara', rol: 'supervisor' })).persona.personaId;
    prevencionista = (await svc.crear(A, { rut: '9.876.543-3', nombre: 'Pedro', rol: 'prevencionista' })).persona.personaId;
    responsable = (await svc.crear(A, { rut: '15.555.555-6', nombre: 'Ana', apellido: 'Rojas', rol: 'supervisor' })).persona.personaId;
    pendiente = (await svc.crear(A, { rut: '13.333.333-9', nombre: 'Nora', rol: 'supervisor' })).persona.personaId;
    inactiva = (await svc.crear(A, { rut: '14.444.444-2', nombre: 'Ines', rol: 'supervisor' })).persona.personaId;
    trabajadora = (await svc.crear(A, { rut: '11.111.111-1', nombre: 'Rosa', rol: 'trabajador' })).persona.personaId;
    ajena = (await svc.crear(B, { rut: '22.222.222-2', nombre: 'Otra', rol: 'supervisor' })).persona.personaId;
    for (const p of [gestora, prevencionista, responsable, ajena]) activar(p);
    activar(inactiva, 'inactivo');
});
afterEach(() => {
    doble.restaurar();
    s3.restaurar();
    eventBus.emit = emitir;
    Object.assign(console, consola);
});

const GESTION = 'incidentes.reportar,incidentes.historial';
const PREVENCION = 'incidentes.reportar,incidentes.historial,incidentes.calificar_accidente';
const SOLO_CALIFICAR = 'incidentes.calificar_accidente';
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
const cuerpo = (res) => JSON.parse(res.body);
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
const hoyMas = (dias) => new Date(Date.now() + dias * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const cerrar = (id, body = { comentarioCierre: 'Se corrigió y se verificó en terreno' }, quien = prev()) => pedir(quien, 'PUT', `/incidents/${id}/cerrar`, body);
const papel = (tipo) => ({ papelId: `p-${tipo}`, tipo, nombreArchivo: `${tipo}.pdf`, s3Key: `tenants/${A}/incidentes/x/papeles/${tipo}-x.pdf` });


const MOTIVO = 'Se ingresó como incidente por error: era una prueba del equipo';
const reclasificar = (id, body = { tipo: 'condicion_subestandar', motivo: MOTIVO }, quien = prev()) =>
    pedir(quien, 'PUT', `/incidents/${id}/reclasificar-hallazgo`, body);
const admin = () => como(prevencionista, PREVENCION, A, 'admin');
const auditados = () => doble.items('AUDITORIA_ACCESOS_TABLE').filter((e) => e.operacion === 'caso.reclasificacion');

test('reclasificar: un incidente mal ingresado pasa a hallazgo y queda cerrado en la misma acción, sin foto ni responsable', async () => {
    const id = await crear({ tipo: 'incidente', gravedad: 'leve' });
    assert.equal((guardado(id).evidencias || []).length, 0);
    const res = await reclasificar(id);
    assert.equal(res.statusCode, 200, res.body);
    const g = guardado(id);
    assert.deepEqual([g.tipo, g.clasificacion, g.estado, g.altoPotencial], ['condicion_subestandar', 'hallazgo', 'cerrado', false]);
    assert.equal(g.gravedad, undefined);
    assert.equal(g.gobernanza.estadoCierre, 'cerrado');
    assert.equal(g.gobernanza.comentarioCierre, MOTIVO);
    assert.deepEqual([g.cierre.comentario, g.cierre.cerradoPor, g.cierre.causa], [MOTIVO, prevencionista, 'reclasificacion']);
    assert.equal(datos(res).siguientePaso.paso, 'cerrado');
});

test('reclasificar: queda el tipo original, quién lo cambió, cuándo y el motivo', async () => {
    const id = await crear({ tipo: 'incidente', gravedad: 'leve' });
    await triaje(id, { tipo: 'incidente', gravedad: 'leve', danoMayor: false, granSusto: true });
    const antes = Date.now();
    assert.equal((await reclasificar(id, { tipo: 'accion_subestandar', motivo: MOTIVO })).statusCode, 200);
    const g = guardado(id);
    assert.equal(g.reclasificacion.tipoOriginal, 'incidente');
    assert.equal(g.reclasificacion.clasificacionOriginal, 'incidente');
    assert.equal(g.reclasificacion.gravedadOriginal, 'leve');
    assert.equal(g.reclasificacion.por, prevencionista);
    assert.equal(g.reclasificacion.motivo, MOTIVO);
    assert.ok(Date.parse(g.reclasificacion.en) >= antes - 1000);
    assert.deepEqual([g.triaje.tipo, g.triaje.origen, g.triaje.motivo, g.triaje.clasificadoPor], ['accion_subestandar', 'reclasificacion', MOTIVO, prevencionista]);
    const previo = g.triaje.anteriores.at(-1);
    assert.deepEqual([previo.tipo, previo.gravedad, previo.granSusto], ['incidente', 'leve', true]);
    assert.equal(g.triaje.anteriores.length, 2);
});

test('reclasificar: se registra en la auditoría con el caso, quién y el cambio, sin el texto del motivo', async () => {
    const id = await crear({ tipo: 'incidente', gravedad: 'leve' });
    await reclasificar(id);
    const [evento] = auditados();
    assert.ok(evento, 'no quedó registro de auditoría');
    assert.equal(auditados().length, 1);
    assert.equal(evento.actorId, prevencionista);
    assert.deepEqual(evento.recurso, { tipo: 'incidente', id });
    assert.deepEqual([evento.detalle.tipoAnterior, evento.detalle.tipoNuevo, evento.detalle.cerrado], ['incidente', 'condicion_subestandar', true]);
    assert.ok(!JSON.stringify(evento).includes(MOTIVO));
});

test('reclasificar: el motivo es obligatorio y el tipo tiene que ser de hallazgo; si falta algo no cambia nada', async () => {
    const id = await crear({ tipo: 'incidente', gravedad: 'leve' });
    const invalidos = [
        { tipo: 'condicion_subestandar' },
        { tipo: 'condicion_subestandar', motivo: '   ' },
        { tipo: 'condicion_subestandar', motivo: 'error' },
        { tipo: 'condicion_subestandar', motivo: 'x'.repeat(501) },
        { tipo: 'accidente', motivo: MOTIVO },
        { motivo: MOTIVO },
    ];
    for (const body of invalidos) assert.equal((await reclasificar(id, body)).statusCode, 400, JSON.stringify(body).slice(0, 80));
    const g = guardado(id);
    assert.deepEqual([g.tipo, g.estado, g.reclasificacion], ['incidente', 'reportado', undefined]);
    assert.equal(auditados().length, 0);
});

test('reclasificar: solo quien puede calificar incidentes; el supervisor que gestiona y quien reportó no pueden', async () => {
    const id = await crear({ tipo: 'incidente', gravedad: 'leve' });
    assert.equal((await reclasificar(id, undefined, gest())).statusCode, 403);
    assert.equal((await reclasificar(id, undefined, como(trabajadora, TRABAJADOR))).statusCode, 404);
    assert.equal((await reclasificar(id, undefined, como(ajena, PREVENCION, B))).statusCode, 404);
    assert.equal(guardado(id).tipo, 'incidente');
    assert.equal(auditados().length, 0);
});

test('reclasificar: un accidente grave o fatal queda reservado al administrador', async () => {
    for (const gravedad of ['grave', 'fatal']) {
        const id = await crear({ tipo: 'accidente', gravedad });
        const res = await reclasificar(id);
        assert.equal(res.statusCode, 403, gravedad);
        assert.match(cuerpo(res).error, /solo lo puede reclasificar el administrador/);
        assert.equal(guardado(id).tipo, 'accidente');
        assert.equal((await reclasificar(id, undefined, admin())).statusCode, 200, gravedad);
        assert.equal(guardado(id).reclasificacion.gravedadOriginal, gravedad);
    }
});

test('reclasificar: un caso con DIAT subida queda reservado al administrador; con la DIAT anulada, no', async () => {
    const id = await crear({ tipo: 'accidente', gravedad: 'leve' });
    guardado(id).papeles = [papel('diat')];
    const res = await reclasificar(id);
    assert.equal(res.statusCode, 403);
    assert.match(cuerpo(res).error, /DIAT/);
    guardado(id).papeles = [{ ...papel('diat'), anulado: { motivo: 'Se subió al caso equivocado', por: prevencionista, en: new Date().toISOString() } }];
    assert.equal((await reclasificar(id)).statusCode, 200);

    const otro = await crear({ tipo: 'accidente', gravedad: 'leve' });
    guardado(otro).papeles = [papel('diat')];
    assert.equal((await reclasificar(otro, undefined, admin())).statusCode, 200);
    assert.equal(guardado(otro).papeles.length, 1, 'los papeles del caso no se borran');
});

test('reclasificar: un accidente leve sin DIAT lo reclasifica quien califica, y los datos del afectado quedan como estaban', async () => {
    const id = await crear({ tipo: 'accidente', gravedad: 'leve' });
    const antes = guardado(id);
    const afectado = [antes.trabajadorNombre, antes.afectadoRutHmac];
    assert.equal((await reclasificar(id)).statusCode, 200);
    const g = guardado(id);
    assert.deepEqual([g.trabajadorNombre, g.afectadoRutHmac], afectado);
    assert.equal(g.reclasificacion.tipoOriginal, 'accidente');
});

test('reclasificar: no aplica a un hallazgo ni a un caso cerrado', async () => {
    const hallazgo = await crearHallazgo();
    assert.equal((await reclasificar(hallazgo)).statusCode, 409);
    const id = await crear({ tipo: 'incidente', gravedad: 'leve' });
    assert.equal((await reclasificar(id)).statusCode, 200);
    assert.equal((await reclasificar(id)).statusCode, 409);
    assert.equal(auditados().length, 1);
});

test('reclasificar: el caso deja de contar como incidente o accidente en las estadísticas del mes', async () => {
    const stats = async () => datos(await pedir(prev(), 'GET', '/incidents/stats'));
    const id = await crear({ tipo: 'accidente', gravedad: 'leve', fecha: new Date().toISOString().slice(0, 10) });
    const antes = await stats();
    assert.equal(antes.numeroAccidentes, 1);
    assert.equal((await reclasificar(id)).statusCode, 200);
    const despues = await stats();
    assert.deepEqual([despues.numeroAccidentes, despues.porTipo.accidentes, despues.porTipo.condicionesSubestandar], [0, 0, 1]);
});

test('reclasificar: reabrir un caso reclasificado conserva el registro de la reclasificación', async () => {
    const id = await crear({ tipo: 'incidente', gravedad: 'leve' });
    await reclasificar(id);
    const res = await pedir(prev(), 'PUT', `/incidents/${id}/reabrir`, { motivo: 'Se cerró por error' });
    assert.equal(res.statusCode, 200, res.body);
    const g = guardado(id);
    assert.equal(g.gobernanza.estadoCierre, 'en_proceso');
    assert.equal(g.reclasificacion.tipoOriginal, 'incidente');
    assert.equal(g.reaperturas.at(-1).cierreAnterior.causa, 'reclasificacion');
});

test('reclasificar: un incidente ya cerrado no se reclasifica sin reabrirlo antes', async () => {
    const id = await crear({ tipo: 'incidente', gravedad: 'leve' });
    assert.equal((await triaje(id, { tipo: 'incidente', gravedad: 'leve', danoMayor: false, granSusto: false })).statusCode, 200);
    assert.equal((await cerrar(id)).statusCode, 200);
    const res = await reclasificar(id);
    assert.equal(res.statusCode, 409, res.body);
    assert.match(cuerpo(res).error, /cerrado/);
    const g = guardado(id);
    assert.deepEqual([g.tipo, g.reclasificacion], ['incidente', undefined]);
    assert.equal(auditados().length, 0);
});
