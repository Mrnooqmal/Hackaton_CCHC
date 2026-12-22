// Trazabilidad de cargo y rol: cada cambio real queda en la persona, con quién
// lo hizo; el primero arrastra el estado con que la persona fue creada.

process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { docClient } = require('../lib/clients/dynamodb');
const { PersonaService } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');

let doble;
let T;
let svc;
let juan;

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    const tenant = await new TenantService().setup({ nombre: 'Constructora Prueba', rutEmpresa: '76.543.210-3' });
    T = tenant.tenantId;
    svc = new PersonaService();
    juan = (await svc.crear(T, { rut: '12.345.678-5', nombre: 'Juan', rol: 'trabajador', cargo: 'JORNAL' })).persona;
});
afterEach(() => { doble.restaurar(); });

test('sin cambios de cargo ni rol, el historial queda vacío', async () => {
    const p = await svc.actualizar(T, juan.personaId, { nombre: 'Juan Pablo', cargo: 'JORNAL' });
    assert.deepEqual(p.historialCargoRol, []);
});

test('el primer cambio guarda el estado inicial (fecha de creación) y el cambio, con quién lo hizo', async () => {
    const p = await svc.actualizar(T, juan.personaId, { cargo: 'MAESTRO' }, { actor: { personaId: 'adm-1', nombre: 'Ana Admin' } });
    assert.equal(p.historialCargoRol.length, 2);
    const [inicial, cambio] = p.historialCargoRol;
    assert.equal(inicial.inicial, true);
    assert.equal(inicial.en, juan.createdAt);
    assert.equal(inicial.cargo, 'JORNAL');
    assert.equal(inicial.rol, juan.rol);
    assert.equal(cambio.cargo, 'MAESTRO');
    assert.equal(cambio.rol, juan.rol);
    assert.deepEqual(cambio.cambios, ['cargo']);
    assert.deepEqual(cambio.por, { personaId: 'adm-1', nombre: 'Ana Admin' });
});

test('los cambios siguientes se agregan sin repetir el estado inicial', async () => {
    await svc.actualizar(T, juan.personaId, { cargo: 'MAESTRO' });
    const p = await svc.actualizar(T, juan.personaId, { cargo: null });
    assert.equal(p.historialCargoRol.length, 3);
    assert.equal(p.historialCargoRol.filter((e) => e.inicial).length, 1);
    assert.equal(p.historialCargoRol[2].cargo, null);
    assert.equal(p.historialCargoRol[2].por, undefined);
});

test('el cliente no puede escribir el historial directamente', async () => {
    const p = await svc.actualizar(T, juan.personaId, { nombre: 'Juan', historialCargoRol: [{ en: '2000-01-01', cargo: 'X' }] });
    assert.deepEqual(p.historialCargoRol, []);
});
