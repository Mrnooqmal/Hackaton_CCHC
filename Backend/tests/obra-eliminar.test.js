// Eliminar una obra: permiso propio, frase con el nombre y PIN de quien tiene la
// sesión, todo comprobado en el servidor. Es una baja lógica: el registro queda.

process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { docClient } = require('../lib/clients/dynamodb');
const { TenantService } = require('../lib/services/TenantService');
const { ObraService } = require('../lib/services/ObraService');
const { PersonaService } = require('../lib/services/PersonaService');
const { ALL_PERMISSION_KEYS, DEFAULT_ROLE_PRESETS } = require('../lib/permissions');
const { hashPin } = require('../lib/utils/validation');
const obras = require('../handlers/obras-module/handler');

const PIN = '4827';
const FRASE = 'Confirmo que deseo eliminar la obra Torre Norte';
let doble, T, admin, trabajador, obra;
const servicio = new PersonaService();

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    T = (await new TenantService().setup({ nombre: 'Constructora', rutEmpresa: '76.543.210-3' })).tenantId;
    admin = (await servicio.crear(T, { rut: '11.111.111-1', nombre: 'Ana', apellidoPaterno: 'Rojas', rol: 'admin' })).persona.personaId;
    trabajador = (await servicio.crear(T, { rut: '12.345.678-5', nombre: 'Juan', apellidoPaterno: 'Soto', rol: 'trabajador' })).persona.personaId;
    doble.items('PERSONAS_TABLE').find((p) => p.personaId === admin).pinHash = await hashPin(PIN, admin);
    obra = await new ObraService().crear(T, { nombre: 'Torre Norte', codigo: 'TN-1', trabajadoresAprobados: [trabajador] });
});
afterEach(() => doble.restaurar());

const pedir = async (metodo, ruta, cuerpo, { permisos = ALL_PERMISSION_KEYS.join(','), tenantId = T } = {}) => {
    const r = await obras.obrasHandler({
        requestContext: { http: { method: metodo }, authorizer: { lambda: { sessionId: 's', personaId: admin, tenantId, rol: 'admin', permisos } } },
        rawPath: ruta, body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    const json = JSON.parse(r.body);
    return { status: r.statusCode, data: json.data, error: json.error };
};
const eliminar = (cuerpo, opciones) => pedir('POST', `/obras/${obra.obraId}/eliminar`, cuerpo, opciones);
const fila = () => doble.items('OBRAS_TABLE').find((o) => o.obraId === obra.obraId);
const sigueViva = async () => {
    assert.equal(fila().eliminadaEn, undefined);
    assert.deepEqual((await servicio.getById(trabajador)).obraIds, [obra.obraId]);
};

test('por defecto solo el administrador tiene el permiso', () => {
    const con = Object.keys(DEFAULT_ROLE_PRESETS).filter((r) => DEFAULT_ROLE_PRESETS[r].includes('obras.eliminar'));
    assert.deepEqual(con, ['admin']);
});

test('sin el permiso responde 403, aunque pueda crear obras', async () => {
    const r = await eliminar({ confirmacion: FRASE, pin: PIN }, { permisos: 'obras.ver,obras.crear,obras.detalle' });
    assert.equal(r.status, 403);
    await sigueViva();
});

test('la obra de otra empresa responde 404', async () => {
    assert.equal((await eliminar({ confirmacion: FRASE, pin: PIN }, { tenantId: 'otra' })).status, 404);
    await sigueViva();
});

test('la frase tiene que ser exacta, con el nombre de la obra', async () => {
    for (const confirmacion of [undefined, '', 'Confirmo', 'Confirmo que deseo eliminar la obra', `${FRASE} 2`]) {
        assert.equal((await eliminar({ confirmacion, pin: PIN })).status, 400, String(confirmacion));
    }
    await sigueViva();
});

test('sin PIN, con PIN incorrecto o sin PIN configurado no se elimina', async () => {
    assert.equal((await eliminar({ confirmacion: FRASE })).status, 400);
    const malo = await eliminar({ confirmacion: FRASE, pin: '1111' });
    assert.deepEqual([malo.status, malo.error], [400, 'PIN incorrecto']);
    doble.items('PERSONAS_TABLE').find((p) => p.personaId === admin).pinHash = null;
    assert.equal((await eliminar({ confirmacion: FRASE, pin: PIN })).status, 409);
    await sigueViva();
});

test('con frase y PIN desaparece, retira al equipo, conserva el registro y queda auditada', async () => {
    const r = await eliminar({ confirmacion: FRASE, pin: PIN });
    assert.equal(r.status, 200, r.error);
    assert.equal(r.data.personasRetiradas, 1);

    assert.equal((await pedir('GET', '/obras')).data.total, 0);
    assert.equal((await pedir('GET', `/obras/${obra.obraId}`)).status, 404);
    assert.equal((await pedir('PUT', `/obras/${obra.obraId}`, { nombre: 'X' })).status, 404);
    assert.equal((await eliminar({ confirmacion: FRASE, pin: PIN })).status, 404);

    assert.equal(fila().eliminadaPor, admin);
    assert.equal(fila().nombre, 'Torre Norte');
    assert.equal(await new ObraService().estaEliminada(T, obra.obraId), true);

    const p = await servicio.getById(trabajador);
    assert.deepEqual(p.obraIds, []);
    assert.equal(p.historialAsignaciones[0].motivo, 'obra_eliminada');
    assert.equal(p.historialAsignaciones[0].finalizadaPor, admin);

    const evento = doble.items('AUDITORIA_ACCESOS_TABLE').find((e) => e.operacion === 'admin.obra_eliminada');
    assert.deepEqual([evento.actorId, evento.recurso.id, evento.detalle.personas], [admin, obra.obraId, 1]);
});

test('el código de una obra eliminada se puede volver a usar', async () => {
    await eliminar({ confirmacion: FRASE, pin: PIN });
    const r = await pedir('POST', '/obras', { nombre: 'Torre Norte', codigo: 'TN-1', fechaInicio: '2026-01-05' });
    assert.equal(r.status, 201, r.error);
});
