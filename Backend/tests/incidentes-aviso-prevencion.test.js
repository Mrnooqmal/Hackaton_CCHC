process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const { SNSClient } = require('@aws-sdk/client-sns');

const { PersonaService } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');
const { ObraService } = require('../lib/services/ObraService');
const { eventBus } = require('../lib/events/EventBus');
const incidentes = require('../handlers/incidents-module/handler');
const { IncidentsRepository } = require('../handlers/incidents-module/incidents.repository');
const { DEFAULT_ROLE_PRESETS } = require('../lib/permissions');

let doble; let emitir; let consola; let snsSend; let publicados; let errores;
let A; let B; let obraA; let trabajadora; let prevA; let prevInactiva; let prevB; let supervisora;

const activar = (personaId) => {
    const p = doble.items('PERSONAS_TABLE').find((x) => x.personaId === personaId);
    p.estado = 'activo';
};

beforeEach(async () => {
    doble = crearDobleTablas(DynamoDBDocumentClient.prototype, esquemas, { proyecciones: true });
    emitir = eventBus.emit;
    eventBus.emit = async () => {};
    errores = [];
    consola = { log: console.log, error: console.error, warn: console.warn };
    console.log = () => {}; console.warn = () => {};
    console.error = (...a) => { errores.push(a.map(String).join(' ')); };
    publicados = [];
    snsSend = SNSClient.prototype.send;
    SNSClient.prototype.send = async (cmd) => { publicados.push(cmd.input); return {}; };
    process.env.INCIDENT_NOTIFICATION_TOPIC_ARN = 'arn:aws:sns:us-east-1:000000000000:incidentes';

    A = (await new TenantService().setup({ nombre: 'Constructora A', rutEmpresa: '76.543.210-3' })).tenantId;
    B = (await new TenantService().setup({ nombre: 'Constructora B', rutEmpresa: '77.777.777-7' })).tenantId;
    obraA = (await new ObraService().crear(A, { nombre: 'Edificio Los Robles' })).obraId;
    const svc = new PersonaService();
    trabajadora = (await svc.crear(A, { obraIds: [obraA], rut: '11.111.111-1', nombre: 'Rosa', rol: 'trabajador' })).persona.personaId;
    supervisora = (await svc.crear(A, { rut: '9.876.543-3', nombre: 'Sara', rol: 'supervisor' })).persona.personaId;
    prevA = (await svc.crear(A, { obraIds: [obraA], rut: '12.345.678-5', nombre: 'Pedro', rol: 'prevencionista' })).persona.personaId;
    prevInactiva = (await svc.crear(A, { obraIds: [obraA], rut: '15.555.555-6', nombre: 'Inés', rol: 'prevencionista' })).persona.personaId;
    prevB = (await svc.crear(B, { obraIds: [obraA], rut: '22.222.222-2', nombre: 'Otro', rol: 'prevencionista' })).persona.personaId;
    activar(prevA); activar(prevB); activar(supervisora);
});
afterEach(() => {
    doble.restaurar();
    eventBus.emit = emitir;
    SNSClient.prototype.send = snsSend;
    delete process.env.INCIDENT_NOTIFICATION_TOPIC_ARN;
    Object.assign(console, consola);
});

const pedir = (personaId, permisos, metodo, ruta, body, tenantId = A) => incidentes.incidentsHandler({
    rawPath: ruta, rawQueryString: '', headers: { host: 'api.test' }, queryStringParameters: null,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: {
        http: { method: metodo, path: ruta },
        authorizer: { lambda: { sessionId: 's', personaId, tenantId, rol: 'x', permisos, credencialProvisional: 'false' } },
    },
});

const RELATO = 'Baranda suelta en losa 3, casi cae Juan Pérez';
const bandejaDe = (personaId) => doble.items('INBOX_TABLE').filter((m) => m.recipientId === personaId);

test('al reportar un hallazgo, el prevencionista de la empresa recibe el aviso en su bandeja', async () => {
    const res = await pedir(trabajadora, 'actividades.ver', 'POST', '/incidents', {
        clasificacion: 'hallazgo', tipo: 'condicion_subestandar', descripcion: RELATO, obraId: obraA,
    });
    assert.equal(res.statusCode, 201, res.body);
    const id = JSON.parse(res.body).data.incidentId;

    const avisos = bandejaDe(prevA);
    assert.equal(avisos.length, 1, `el prevencionista no recibió aviso. Errores: ${errores.join(' | ')}`);
    const aviso = avisos[0];
    assert.deepEqual(aviso.linkedEntity, { type: 'incident', id });
    assert.match(aviso.subject, /hallazgo/i);
    assert.match(aviso.content, /Edificio Los Robles/);
    assert.ok(!JSON.stringify(aviso).includes('Baranda'), 'el relato no va a la bandeja');
    assert.ok(!JSON.stringify(publicados).includes('Baranda'), 'ni a SNS');
    assert.ok(!errores.some((e) => e.includes('TypeError')), errores.join(' | '));
});

test('el aviso de un incidente no lleva el nombre ni el RUT del afectado ni el relato; sí tipo, obra, fecha y gravedad', async () => {
    const res = await pedir(trabajadora, 'incidentes.reportar', 'POST', '/incidents', {
        clasificacion: 'incidente', tipo: 'accidente', gravedad: 'grave', descripcion: RELATO, obraId: obraA,
        fecha: '2026-11-15', hora: '10:30:00',
        trabajador: { nombre: 'Juan Pérez', rut: '13.333.333-3', genero: 'M', cargo: 'Jornal' },
    });
    assert.equal(res.statusCode, 201, res.body);
    const id = JSON.parse(res.body).data.incidentId;

    const [aviso] = bandejaDe(prevA);
    assert.ok(aviso, `sin aviso. Errores: ${errores.join(' | ')}`);
    const texto = JSON.stringify(aviso);
    for (const prohibido of ['Juan', 'Pérez', '13.333.333', '13333333', 'Baranda', 'Jornal']) {
        assert.ok(!texto.includes(prohibido), `el aviso contiene "${prohibido}": ${texto}`);
    }
    assert.match(aviso.subject, /accidente/i);
    assert.match(aviso.content, /Edificio Los Robles/);
    assert.match(aviso.content, /15-11-2026|15\/11\/2026|2026-11-15/);
    assert.match(aviso.content, /grave/i);
    assert.equal(aviso.priority, 'high');

    assert.equal(publicados.length, 1);
    const sns = JSON.stringify(publicados[0]);
    for (const prohibido of ['Juan', 'Pérez', '13.333.333', '13333333', 'Baranda', 'Jornal']) {
        assert.ok(!sns.includes(prohibido), `SNS contiene "${prohibido}": ${sns}`);
    }
    assert.ok(sns.includes(id));
});

test('destinatariosDelAviso: solo los activos de la empresa pedida, nunca de otra', async () => {
    const repo = new IncidentsRepository();
    const deA = (await repo.destinatariosDelAviso(A, { obraId: obraA })).map((p) => p.personaId);
    assert.deepEqual(deA, [prevA]);
    assert.ok(!deA.includes(prevB) && !deA.includes(prevInactiva) && !deA.includes(supervisora));
    assert.deepEqual((await repo.destinatariosDelAviso(B, { obraId: obraA })).map((p) => p.personaId), [prevB]);
});

const rutCon = (n) => {
    let suma = 0; let mult = 2;
    for (const d of String(n).split('').reverse()) { suma += Number(d) * mult; mult = mult === 7 ? 2 : mult + 1; }
    const r = 11 - (suma % 11);
    return `${n}-${r === 11 ? '0' : r === 10 ? 'K' : r}`;
};
let siguienteRut = 17000000;
const crearActiva = async (tenantId, rol, nombre) => {
    const id = (await new PersonaService().crear(tenantId, { rut: rutCon(siguienteRut++), nombre, rol, obraIds: [obraA] })).persona.personaId;
    activar(id);
    return id;
};
const destinatarios = async (tenantId) => (await new IncidentsRepository().destinatariosDelAviso(tenantId, { obraId: obraA })).map((p) => p.personaId).sort();

const crearEnObras = async (tenantId, rol, nombre, obraIds) => {
    const id = (await new PersonaService().crear(tenantId, { rut: rutCon(siguienteRut++), nombre, rol, obraIds })).persona.personaId;
    activar(id);
    return id;
};
const reportarEn = (personaId, clasificacion, obraId, extra = {}) => pedir(personaId, 'incidentes.reportar', 'POST', '/incidents', {
    clasificacion, tipo: clasificacion === 'hallazgo' ? 'condicion_subestandar' : 'accidente',
    descripcion: RELATO, obraId, ...extra,
});

const equipoDeDosObras = async () => {
    const obraB = (await new ObraService().crear(A, { nombre: 'Torre Sur' })).obraId;
    return {
        obraB,
        prevObra: await crearEnObras(A, 'prevencionista', 'Pía', [obraA]),
        supObra: await crearEnObras(A, 'supervisor', 'Sergio', [obraA]),
        jefeObra: await crearEnObras(A, 'jefe_obra', 'Julia', [obraA]),
        supOtra: await crearEnObras(A, 'supervisor', 'Samuel', [obraB]),
        prevOtra: await crearEnObras(A, 'prevencionista', 'Paz', [obraB]),
        jefeOtra: await crearEnObras(A, 'jefe_obra', 'Jorge', [obraB]),
        admin: await crearEnObras(A, 'admin', 'Ana', [obraA]),
        trabObra: await crearEnObras(A, 'trabajador', 'Tomás', [obraA]),
    };
};

test('hallazgo: avisa al prevencionista y al supervisor de la obra; no al jefe de obra, al admin ni a otra obra', async () => {
    const e = await equipoDeDosObras();
    const res = await reportarEn(e.trabObra, 'hallazgo', obraA);
    assert.equal(res.statusCode, 201, res.body);
    for (const quien of [e.prevObra, e.supObra]) assert.equal(bandejaDe(quien).length, 1);
    for (const quien of [e.jefeObra, e.admin, e.supOtra, e.jefeOtra, e.prevOtra, e.trabObra, supervisora]) {
        assert.equal(bandejaDe(quien).length, 0);
    }
});

test('incidente: avisa al prevencionista, al supervisor y al jefe de la obra; no al admin ni a otra obra', async () => {
    const e = await equipoDeDosObras();
    const res = await reportarEn(e.trabObra, 'incidente', obraA, { gravedad: 'leve' });
    assert.equal(res.statusCode, 201, res.body);
    for (const quien of [e.prevObra, e.supObra, e.jefeObra]) assert.equal(bandejaDe(quien).length, 1);
    for (const quien of [e.admin, e.supOtra, e.jefeOtra, e.prevOtra, e.trabObra]) assert.equal(bandejaDe(quien).length, 0);
});

test('quien reporta no se avisa a sí mismo aunque le toque por la regla', async () => {
    const e = await equipoDeDosObras();
    assert.equal((await reportarEn(e.supObra, 'incidente', obraA)).statusCode, 201);
    assert.equal(bandejaDe(e.supObra).length, 0);
    for (const quien of [e.prevObra, e.jefeObra]) assert.equal(bandejaDe(quien).length, 1);
});

test('si la obra no tiene prevencionista asignado, el aviso va al administrador y no a prevención de otra obra', async () => {
    const sinPrevencion = (await new ObraService().crear(A, { nombre: 'Torre Norte' })).obraId;
    const sup = await crearEnObras(A, 'supervisor', 'Sergio', [sinPrevencion]);
    const admin = await crearEnObras(A, 'admin', 'Ana', []);
    const trab = await crearEnObras(A, 'trabajador', 'Tomás', [sinPrevencion]);
    assert.equal((await reportarEn(trab, 'hallazgo', sinPrevencion)).statusCode, 201);
    assert.equal(bandejaDe(prevA).length, 0);
    for (const quien of [sup, admin]) assert.equal(bandejaDe(quien).length, 1);
});

test('un rol renombrado cuenta por su tipo: el "Capataz" de tipo supervisor recibe el aviso', async () => {
    await new TenantService().updateConfig(A, { roles: [
        { id: 'supervisor', tipo: 'supervisor', nombre: 'Capataz', permisos: DEFAULT_ROLE_PRESETS.supervisor },
    ] });
    const capataz = await crearEnObras(A, 'Capataz', 'Carlos', [obraA]);
    const ids = (await new IncidentsRepository().destinatariosDelAviso(A, { obraId: obraA, clasificacion: 'hallazgo' })).map((p) => p.personaId);
    assert.ok(ids.includes(capataz), `el Capataz no está: ${ids}`);
});

test('un rol personalizado con incidentes.calificar_accidente recibe el aviso; uno sin ese permiso, no', async () => {
    await new TenantService().updateConfig(A, { roles: [
        { nombre: 'Encargado SST', permisos: ['incidentes.calificar_accidente', 'incidentes.historial'] },
        { nombre: 'Bodeguero', permisos: ['actividades.ver', 'incidentes.historial'] },
    ] });
    const encargado = await crearActiva(A, 'encargado_sst', 'Elena');
    const bodeguero = await crearActiva(A, 'bodeguero', 'Bruno');
    const ids = await destinatarios(A);
    assert.ok(ids.includes(encargado), `el Encargado SST no está: ${ids}`);
    assert.ok(!ids.includes(bodeguero));
});

const sinCalificar = DEFAULT_ROLE_PRESETS.prevencionista.filter((p) => p !== 'incidentes.calificar_accidente');
const quitarPermisoAlPrevencionista = (tenantId) => new TenantService().updateConfig(tenantId, { roles: [
    { id: 'prevencionista', tipo: 'prevencionista', nombre: 'Prevencionista', permisos: sinCalificar },
] });

test('una empresa que le quitó el permiso a su rol "prevencionista": ese prevencionista SÍ recibe el aviso', async () => {
    await quitarPermisoAlPrevencionista(A);
    assert.deepEqual(await destinatarios(A), [prevA]);
    assert.deepEqual(await destinatarios(B), [prevB]);
});

test('el prevencionista sin el permiso recibe un solo aviso; y con el permiso, también uno solo', async () => {
    await quitarPermisoAlPrevencionista(A);
    const reportar = () => pedir(trabajadora, 'actividades.ver', 'POST', '/incidents', {
        clasificacion: 'hallazgo', tipo: 'condicion_subestandar', descripcion: RELATO, obraId: obraA,
    });
    assert.equal((await reportar()).statusCode, 201);
    assert.equal(bandejaDe(prevA).length, 1);
    assert.equal((await destinatarios(A)).filter((id) => id === prevA).length, 1);

    await new TenantService().updateConfig(A, { roles: [
        { id: 'prevencionista', tipo: 'prevencionista', nombre: 'Prevencionista', permisos: DEFAULT_ROLE_PRESETS.prevencionista },
    ] });
    assert.equal((await destinatarios(A)).filter((id) => id === prevA).length, 1);
    assert.equal((await reportar()).statusCode, 201);
    assert.equal(bandejaDe(prevA).length, 2, 'un aviso por cada uno de los dos reportes');
});

test('el rol prevencionista escrito "Prevencionista" o con espacios también cuenta', async () => {
    await quitarPermisoAlPrevencionista(A);
    const conMayuscula = await crearActiva(A, 'prevencionista', 'Paula');
    doble.items('PERSONAS_TABLE').find((x) => x.personaId === conMayuscula).rol = '  Prevencionista ';
    assert.ok((await destinatarios(A)).includes(conMayuscula));
});

test('un prevencionista inactivo no recibe el aviso, aunque el rol lo traiga siempre', async () => {
    await quitarPermisoAlPrevencionista(A);
    const ids = await destinatarios(A);
    assert.ok(!ids.includes(prevInactiva));
    const res = await pedir(trabajadora, 'actividades.ver', 'POST', '/incidents', {
        clasificacion: 'hallazgo', tipo: 'condicion_subestandar', descripcion: RELATO, obraId: obraA,
    });
    assert.equal(res.statusCode, 201, res.body);
    assert.equal(bandejaDe(prevInactiva).length, 0);
});

test('el prevencionista sin el permiso que reporta no se avisa a sí mismo', async () => {
    await quitarPermisoAlPrevencionista(A);
    const res = await pedir(prevA, 'incidentes.reportar', 'POST', '/incidents', {
        clasificacion: 'hallazgo', tipo: 'condicion_subestandar', descripcion: RELATO, obraId: obraA,
    });
    assert.equal(res.statusCode, 201, res.body);
    assert.equal(bandejaDe(prevA).length, 0);
});

test('supervisor y trabajador siguen sin recibir el aviso aunque el prevencionista no tenga el permiso', async () => {
    await quitarPermisoAlPrevencionista(A);
    const trabajadorActivo = await crearActiva(A, 'trabajador', 'Tomás');
    const ids = await destinatarios(A);
    assert.ok(!ids.includes(supervisora) && !ids.includes(trabajadorActivo));
});

test('si la definición de roles no se puede leer, se avisa con los roles por defecto y queda constancia', async () => {
    await new TenantService().updateConfig(A, { roles: [
        { id: 'prevencionista', tipo: 'prevencionista', nombre: 'Prevencionista', permisos: [] },
    ] });
    const original = DynamoDBDocumentClient.prototype.send;
    DynamoDBDocumentClient.prototype.send = async function (cmd) {
        if (cmd.input?.TableName === 'TENANTS_TABLE') throw new Error('tenants caído');
        return original.call(this, cmd);
    };
    let ids;
    try {
        ids = await destinatarios(A);
    } finally {
        DynamoDBDocumentClient.prototype.send = original;
    }
    assert.deepEqual(ids, [prevA]);
    assert.ok(errores.some((e) => e.includes('FALLO_DEPENDENCIA') && e.includes('incidente.aviso.roles')), errores.join(' | '));
});

test('ni a otra empresa ni a quien reportó: el prevencionista que reporta no se avisa a sí mismo', async () => {
    await pedir(trabajadora, 'actividades.ver', 'POST', '/incidents', {
        clasificacion: 'hallazgo', tipo: 'accion_subestandar', descripcion: RELATO, obraId: obraA,
    });
    assert.equal(bandejaDe(prevB).length, 0);

    const res = await pedir(prevA, 'incidentes.reportar', 'POST', '/incidents', {
        clasificacion: 'hallazgo', tipo: 'condicion_subestandar', descripcion: RELATO, obraId: obraA,
    });
    assert.equal(res.statusCode, 201, res.body);
    assert.equal(bandejaDe(prevA).length, 1, 'solo el aviso del primer reporte, el de la trabajadora');
});

test('si avisar falla, el reporte se crea igual y queda constancia medible (FALLO_DEPENDENCIA)', async () => {
    const original = DynamoDBDocumentClient.prototype.send;
    DynamoDBDocumentClient.prototype.send = async function (cmd) {
        if (cmd.input?.TableName === 'INBOX_TABLE') throw new Error('bandeja caída');
        return original.call(this, cmd);
    };
    try {
        const res = await pedir(trabajadora, 'actividades.ver', 'POST', '/incidents', {
            clasificacion: 'hallazgo', tipo: 'condicion_subestandar', descripcion: RELATO, obraId: obraA,
        });
        assert.equal(res.statusCode, 201, res.body);
    } finally {
        DynamoDBDocumentClient.prototype.send = original;
    }
    assert.ok(errores.some((e) => e.includes('FALLO_DEPENDENCIA') && e.includes('incidente.aviso')), errores.join(' | '));
    assert.ok(!errores.some((e) => e.includes('Baranda')), 'el relato no va al log');
});

test('quien tiene el tratamiento bloqueado no recibe el aviso, tenga el rol o el permiso', async () => {
    const jefe = await crearEnObras(A, 'jefe_obra', 'Julia', [obraA]);
    const bloquear = (personaId) => {
        doble.items('PERSONAS_TABLE').find((x) => x.personaId === personaId).solicitudesBloqueo = new Set(['sol-1']);
    };
    const deLaObra = async () => (await new IncidentsRepository().destinatariosDelAviso(A, { obraId: obraA, clasificacion: 'incidente' })).map((p) => p.personaId);
    bloquear(prevA);
    assert.deepEqual(await deLaObra(), [jefe]);
    bloquear(jefe);
    assert.deepEqual(await deLaObra(), []);
});
