process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';
process.env.FRONTEND_URL = 'https://app.ejemplo.cl';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const { ScanCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');

const { docClient } = require('../lib/clients/dynamodb');
const { PersonaService } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');
const credenciales = require('../lib/credenciales');
const auth = require('../handlers/auth/handler');
const { planear, renovar } = require('../lib/renovarAccesoInicial');

const PLAZO = credenciales.DIAS_INICIAL * 24 * 3600e3;
const OPERADOR = { id: 'arn:aws:iam::000000000000:user/prueba', tipo: 'operador', nombre: 'Soporte de Build & Serve' };
const SCRIPT = path.join(__dirname, '..', 'scripts', 'renovar-acceso-inicial.js');

let doble;
let tenantA;
let tenantB;
let ids;

const alta = async (tenantId, rut, extra = {}) => (await new PersonaService().crear(tenantId, {
    rut, nombre: 'Prueba', apellidoPaterno: 'Paz', rol: 'trabajador', tieneAccesoWeb: true, obraIds: ['obra-1'], ...extra,
})).persona.personaId;

const fijar = (tenantId, personaId, expresion, valores = {}, nombres) => docClient.send(new UpdateCommand({
    TableName: 'PERSONAS_TABLE', Key: { PK: `TENANT#${tenantId}`, SK: `PERSONA#${personaId}` },
    UpdateExpression: expresion,
    ...(Object.keys(valores).length ? { ExpressionAttributeValues: valores } : {}),
    ...(nombres ? { ExpressionAttributeNames: nombres } : {}),
}));
const conEstado = (tenantId, personaId, estado) => fijar(tenantId, personaId, 'SET #e = :e, updatedAt = :u', { ':e': estado, ':u': new Date().toISOString() }, { '#e': 'estado' });
const hace = (ms) => new Date(Date.now() - ms).toISOString();
const en = (ms) => new Date(Date.now() + ms).toISOString();
const filas = async (tabla) => (await docClient.send(new ScanCommand({ TableName: tabla }))).Items || [];
const item = (personaId) => new PersonaService().getItemById(personaId);
const ingresar = async (rut, password) => (await auth.login({ body: JSON.stringify({ rut, password }), requestContext: { http: { sourceIp: '10.0.0.1' } }, headers: {} })).statusCode;
const cercaDe = (iso, ms) => Math.abs(Date.parse(iso) - ms) < 60e3;
const deEmpresa = (plan, tenantId) => plan.find((r) => r.tenantId === tenantId);

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas, { proyecciones: true });
    tenantA = (await new TenantService().setup({ nombre: 'Constructora A', rutEmpresa: '76.543.210-3' })).tenantId;
    tenantB = (await new TenantService().setup({ nombre: 'Constructora B', rutEmpresa: '77.777.777-7' })).tenantId;
    ids = {
        vigente: await alta(tenantA, '12.345.678-5'),
        vencida: await alta(tenantA, '17.171.717-5'),
        terrenoVencida: await alta(tenantA, '18.181.818-2'),
        vieja: await alta(tenantA, '16.161.616-8'),
        sinContrasena: await alta(tenantA, '21.212.121-5'),
        terrenoVigente: await alta(tenantA, '22.222.222-2'),
        eligio: await alta(tenantA, '19.191.919-K', { password: 'Propia-1' }),
        desvinculada: await alta(tenantA, '23.232.323-K'),
        suspendida: await alta(tenantA, '24.242.424-7'),
        inactiva: await alta(tenantA, '25.252.525-4'),
        sinAccesoWeb: await alta(tenantA, '26.262.626-1', { tieneAccesoWeb: false }),
        deOtraEmpresa: await alta(tenantB, '15.151.515-0'),
    };
    await fijar(tenantA, ids.vigente, 'SET passwordTemporalVence = :v', { ':v': en(3 * 24 * 3600e3) });
    await fijar(tenantA, ids.vencida, 'SET passwordTemporalVence = :v', { ':v': hace(1000) });
    await fijar(tenantA, ids.terrenoVencida, 'SET passwordTemporalVence = :v REMOVE credencialInicial', { ':v': hace(1000) });
    await fijar(tenantA, ids.vieja, 'REMOVE passwordTemporalVence, credencialInicial, activacionPendiente');
    await fijar(tenantA, ids.sinContrasena, 'SET passwordTemporal = :no REMOVE passwordHash, passwordTemporalVence, credencialInicial', { ':no': false });
    await fijar(tenantA, ids.terrenoVigente, 'SET passwordTemporalVence = :v REMOVE credencialInicial', { ':v': en(3600e3) });
    await conEstado(tenantA, ids.desvinculada, 'desvinculado');
    await conEstado(tenantA, ids.suspendida, 'suspendido');
    await conEstado(tenantA, ids.inactiva, 'inactivo');
    await fijar(tenantB, ids.deOtraEmpresa, 'SET passwordTemporalVence = :v', { ':v': hace(1000) });
});
afterEach(() => doble.restaurar());

test('el ensayo cuenta por empresa a quienes nunca eligieron su contraseña, vigentes y vencidas, y no escribe nada', async () => {
    const antes = await filas('PERSONAS_TABLE');
    const plan = await planear();

    const a = deEmpresa(plan, tenantA);
    assert.equal(a.nombre, 'Constructora A');
    assert.equal(a.vigentes, 1);
    assert.equal(a.vencidas, 4, 'inicial vencida, temporal de terreno vencida, ficha vieja sin vencimiento y pendiente sin contraseña');
    assert.equal(a.temporalVigente, 1);
    assert.equal(a.yaRenovadas, 0);
    assert.deepEqual(new Set(a.renovar.map((p) => p.personaId)), new Set([ids.vigente, ids.vencida, ids.terrenoVencida, ids.vieja, ids.sinContrasena]));
    assert.equal(deEmpresa(plan, tenantB).vencidas, 1);

    assert.deepEqual(await filas('PERSONAS_TABLE'), antes);
    assert.equal((await filas('AUDITORIA_ACCESOS_TABLE')).length, 0);
    assert.equal(await ingresar('17.171.717-5', '1717'), 401);
});

test('--empresa limita el ensayo a esa empresa', async () => {
    const plan = await planear({ tenantId: tenantB });
    assert.deepEqual(plan.map((r) => r.tenantId), [tenantB]);
    assert.equal(plan[0].renovar.length, 1);
});

test(`renovar deja la inicial vigente ${credenciales.DIAS_INICIAL} días desde ahora, con aviso y registro en la auditoría, y no toca al resto`, async () => {
    const intactas = {};
    for (const k of ['terrenoVigente', 'eligio', 'desvinculada', 'suspendida', 'inactiva', 'sinAccesoWeb']) intactas[k] = await item(ids[k]);

    const plan = await planear();
    const hecho = await renovar(plan, { actor: OPERADOR });
    assert.equal(deEmpresa(hecho, tenantA).renovadas, 5);
    assert.equal(deEmpresa(hecho, tenantB).renovadas, 1);

    for (const k of ['vigente', 'vencida', 'terrenoVencida', 'vieja', 'sinContrasena', 'deOtraEmpresa']) {
        const p = await item(ids[k]);
        assert.ok(cercaDe(p.passwordTemporalVence, Date.now() + PLAZO), k);
        assert.equal(p.credencialInicial, true, k);
        assert.equal(p.activacionPendiente, true, k);
    }
    for (const [rut, inicial] of [['12.345.678-5', '1234'], ['17.171.717-5', '1717'], ['18.181.818-2', '1818'], ['16.161.616-8', '1616'], ['21.212.121-5', '2121'], ['15.151.515-0', '1515']]) {
        assert.equal(await ingresar(rut, inicial), 200, rut);
    }
    for (const [k, antes] of Object.entries(intactas)) assert.deepEqual(await item(ids[k]), antes, k);

    const registros = (await filas('AUDITORIA_ACCESOS_TABLE')).filter((x) => x.operacion === 'credencial.inicial_reactivada');
    assert.equal(registros.length, 6);
    assert.ok(registros.every((x) => x.actorId === OPERADOR.id));
    const avisos = (await filas('INBOX_TABLE')).filter((m) => m.subject === 'Tu acceso inicial a Build & Serve fue reactivado');
    assert.equal(avisos.length, 6);
    assert.ok(avisos.every((m) => m.content.includes(`durante ${credenciales.DIAS_INICIAL} días`)));
});

test('una segunda corrida no renueva de nuevo a quien ya tiene el plazo completo', async () => {
    await renovar(await planear(), { actor: OPERADOR });
    const segunda = await planear();
    assert.equal(segunda.reduce((t, r) => t + r.renovar.length, 0), 0);
    assert.equal(deEmpresa(segunda, tenantA).yaRenovadas, 5);
    assert.equal((await filas('AUDITORIA_ACCESOS_TABLE')).length, 6);
});

test('solo escribe si la persona sigue como la vio el ensayo', async () => {
    const plan = await planear({ tenantId: tenantA });
    await conEstado(tenantA, ids.vencida, 'desvinculado');
    await fijar(tenantA, ids.vigente, 'SET passwordHash = :h, passwordTemporal = :no, updatedAt = :u REMOVE passwordTemporalVence, activacionPendiente, credencialInicial', { ':h': 'otra', ':no': false, ':u': new Date().toISOString() });

    const hecho = await renovar(plan, { actor: OPERADOR });
    assert.equal(deEmpresa(hecho, tenantA).renovadas, 3);
    assert.equal(deEmpresa(hecho, tenantA).cambiaronEntretanto, 2);
    assert.ok(Date.parse((await item(ids.vencida)).passwordTemporalVence) < Date.now(), 'la desvinculada después del ensayo no se renueva');
    assert.equal((await item(ids.vigente)).passwordTemporalVence, undefined, 'quien eligió su contraseña después del ensayo no se toca');
});

test('la escritura misma exige que el registro no haya cambiado desde el ensayo', async () => {
    const plan = await planear({ tenantId: tenantA });
    const svc = new PersonaService();
    const fotos = new Map();
    for (const p of plan[0].renovar) fotos.set(p.personaId, await svc.getItemById(p.personaId));
    await conEstado(tenantA, ids.vencida, 'desvinculado');
    svc.getItemById = async (personaId) => fotos.get(personaId);

    const hecho = await renovar(plan, { actor: OPERADOR, servicio: svc });
    assert.equal(deEmpresa(hecho, tenantA).renovadas, 4);
    assert.equal(deEmpresa(hecho, tenantA).cambiaronEntretanto, 1);
    assert.ok(Date.parse((await item(ids.vencida)).passwordTemporalVence) < Date.now());
});

test('un error inesperado detiene la renovación y deja ver lo que alcanzó a hacer', async () => {
    const plan = await planear({ tenantId: tenantA });
    const svc = new PersonaService();
    let llamadas = 0;
    const original = svc.reactivarInicial.bind(svc);
    svc.reactivarInicial = async (...a) => {
        llamadas += 1;
        if (llamadas === 3) throw Object.assign(new Error('ProvisionedThroughputExceededException'), { name: 'ProvisionedThroughputExceededException' });
        return original(...a);
    };
    await assert.rejects(renovar(plan, { actor: OPERADOR, servicio: svc }), (err) => {
        assert.equal(err.parcial[0].renovadas, 2);
        return true;
    });
    assert.equal(llamadas, 3);
});

test('el script exige --stage, rechaza opciones desconocidas y no ejecuta sin terminal', () => {
    const correr = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], { encoding: 'utf8', input: '', env: { ...process.env, AWS_PROFILE: 'ninguno' } });
    for (const a of [[], ['--stage', 'qa'], ['--stage', 'prod', '--aplicar'], ['--stage', 'prod', '--empresa']]) {
        const r = correr(...a);
        assert.equal(r.status, 1, a.join(' '));
        assert.match(r.stderr, /Uso: AWS_PROFILE=<perfil> node scripts\/renovar-acceso-inicial\.js --stage <dev\|prod>/, a.join(' '));
    }
    const sinTerminal = correr('--stage', 'prod', '--ejecutar');
    assert.equal(sinTerminal.status, 1);
    assert.match(sinTerminal.stderr, /córrela en una terminal/);
});
