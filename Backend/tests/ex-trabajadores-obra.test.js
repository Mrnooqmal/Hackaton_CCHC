// Ex trabajadores de una obra: quien salió de ella (quitada de la obra o
// desvinculada de la empresa) conserva su ficha, y la obra la sigue listando
// como ex trabajadora para poder abrir sus historiales.

process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { docClient } = require('../lib/clients/dynamodb');
const { PersonaService, salidaDeObra } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');
const personas = require('../handlers/personas-module/handler');

let doble;
let tenantId;
let svc;
let admin;
const OBRA = 'obra-1';
const OTRA = 'obra-2';

const crear = async (rut, nombre) => (await svc.crear(tenantId, {
    rut, nombre, apellidoPaterno: 'Prueba', rol: 'trabajador', cargo: 'Jornal',
})).persona.personaId;

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas, { proyecciones: true });
    tenantId = (await new TenantService().setup({ nombre: 'Constructora A', rutEmpresa: '76.543.210-3' })).tenantId;
    svc = new PersonaService();
    admin = await crear('21.535.758-9', 'Ana');
});
afterEach(() => doble.restaurar());

const listarEx = (permisos, obraId = OBRA) => personas.personasHandler({
    requestContext: {
        http: { method: 'GET', path: '/personas' },
        authorizer: { lambda: { sessionId: 's', personaId: admin, tenantId, rol: 'admin', permisos, credencialProvisional: 'false' } },
    },
    rawPath: '/personas',
    queryStringParameters: { exDeObra: obraId },
    headers: {},
});

test('quitada de la obra y desvinculada de la empresa aparecen como ex; quien sigue, no', async () => {
    const sigue = await crear('11.111.111-1', 'Sigue');
    const quitada = await crear('12.345.678-5', 'Quitada');
    const desvinculada = await crear('13.131.313-6', 'Desvinculada');
    const deOtraObra = await crear('14.141.414-3', 'Otra');
    for (const id of [sigue, quitada, desvinculada]) await svc.setAsignacionObra(tenantId, id, OBRA, ['JORNAL'], undefined, admin);
    await svc.setAsignacionObra(tenantId, deOtraObra, OTRA, ['JORNAL'], undefined, admin);
    await svc.quitarDeObra(tenantId, quitada, OBRA, { finalizadaPor: admin, motivo: 'término de faena' });
    await svc.eliminar(tenantId, desvinculada, admin);

    const res = await listarEx('personas.ver');
    assert.equal(res.statusCode, 200, res.body);
    const lista = JSON.parse(res.body).data.personas;
    const porId = Object.fromEntries(lista.map((p) => [p.personaId, p]));
    assert.deepEqual(new Set(Object.keys(porId)), new Set([quitada, desvinculada]));
    assert.equal(porId[quitada].salida.tipo, 'obra');
    assert.equal(porId[quitada].salida.motivo, 'término de faena');
    assert.equal(porId[desvinculada].salida.tipo, 'empresa');
    assert.ok(porId[desvinculada].salida.fecha);
    assert.equal(porId[desvinculada].vigilanciaSalud, undefined, 'el listado de ex no trae salud');
});

test('quien volvió a la obra deja de ser ex', async () => {
    const id = await crear('11.111.111-1', 'Vuelve');
    await svc.setAsignacionObra(tenantId, id, OBRA, ['JORNAL'], undefined, admin);
    await svc.quitarDeObra(tenantId, id, OBRA, { finalizadaPor: admin });
    await svc.setAsignacionObra(tenantId, id, OBRA, ['JORNAL'], undefined, admin);
    const persona = await svc.getById(id);
    assert.equal(salidaDeObra(persona, OBRA), null);
});

test('sin personas.ver, el listado de ex se rechaza', async () => {
    const res = await listarEx('actividades.ver');
    assert.equal(res.statusCode, 403);
});

test('la ficha de una persona desvinculada se conserva y se sigue encontrando', async () => {
    const id = await crear('11.111.111-1', 'Conservada');
    await svc.eliminar(tenantId, id, admin);
    const persona = await svc.getByRut(tenantId, '11.111.111-1');
    assert.equal(persona.personaId, id);
    assert.equal(persona.estado, 'desvinculado');
});
