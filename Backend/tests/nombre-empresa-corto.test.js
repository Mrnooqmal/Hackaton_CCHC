process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { docClient } = require('../lib/clients/dynamodb');
const { TenantService } = require('../lib/services/TenantService');
const { AltaEmpresaService } = require('../lib/services/AltaEmpresaService');
const { MIN_NOMBRE_EMPRESA, problemaNombreEmpresa } = require('../lib/utils/nombreEmpresa');
const empresas = require('../handlers/tenants-module/handler');
const { cargarTs } = require('./cargar-ts');

let doble;

beforeEach(() => {
    require('../lib/llaveTenant')._olvidarCache();
    doble = crearDobleTablas(docClient, esquemas);
});

afterEach(() => doble.restaurar());

const CASOS = [
    ['LD', true],
    ['L D', true],
    ['  LD  ', true],
    ['L', false],
    ['  L  ', false],
    ['L ', false],
    ['', false],
    ['   ', false],
];

test('el mínimo son 2 caracteres sin contar espacios, igual en backend y frontend', () => {
    const { MIN_NOMBRE_EMPRESA: minFrontend, nombreEmpresaValido } = cargarTs('nombreEmpresa.ts');
    assert.equal(MIN_NOMBRE_EMPRESA, 2);
    assert.equal(minFrontend, MIN_NOMBRE_EMPRESA);
    for (const [nombre, valido] of CASOS) {
        assert.equal(problemaNombreEmpresa(nombre) === null, valido, `backend: ${JSON.stringify(nombre)}`);
        assert.equal(nombreEmpresaValido(nombre), valido, `frontend: ${JSON.stringify(nombre)}`);
    }
});

const DATOS_ALTA = {
    rutEmpresa: '76.543.210-3',
    admin: { rut: '12.345.678-5', nombre: 'Ana', email: 'ana@ejemplo.cl' },
};

test('el alta acepta una empresa llamada "LD" y rechaza una de un carácter', async () => {
    const ld = await AltaEmpresaService.revisar({ ...DATOS_ALTA, nombre: 'LD' });
    assert.equal(ld.valido, true, ld.errores.join('; '));

    const corto = await AltaEmpresaService.revisar({ ...DATOS_ALTA, nombre: ' L ' });
    assert.equal(corto.valido, false);
    assert.match(corto.errores[0], /al menos 2 caracteres/);
});

test('la disponibilidad del onboarding consulta el nombre "LD"', async () => {
    await new TenantService().setup({ nombre: 'LD', rutEmpresa: '76.543.210-3' });
    const res = await AltaEmpresaService.disponibilidadEmpresa({ nombre: 'LD', rutEmpresa: '' });
    assert.match(res.nombre, /Ya existe una empresa con el nombre "LD"/);
});

const sesion = (tenantId) => ({
    requestContext: {
        authorizer: { lambda: { sessionId: 's-1', personaId: 'p-admin', tenantId, rol: 'admin', permisos: 'empresa.identidad,empresa.roles' } },
    },
});

const put = (tenantId, body) => {
    const s = sesion(tenantId);
    const ruta = `/tenants/${tenantId}`;
    return empresas.tenantsHandler({
        ...s,
        requestContext: { ...s.requestContext, http: { method: 'PUT', path: ruta } },
        rawPath: ruta,
        queryStringParameters: null,
        body: JSON.stringify(body),
    });
};

test('Mi empresa guarda la razón social "LD" y rechaza una de un carácter', async () => {
    const { tenantId } = await new TenantService().setup({ nombre: 'Constructora Prueba', rutEmpresa: '76.543.210-3' });

    const corto = await put(tenantId, { nombre: 'L ' });
    assert.equal(corto.statusCode, 400);
    assert.match(JSON.parse(corto.body).error, /al menos 2 caracteres/);
    assert.equal((await new TenantService().getById(tenantId)).nombre, 'Constructora Prueba');

    const ld = await put(tenantId, { nombre: 'LD' });
    assert.equal(ld.statusCode, 200, ld.body);
    assert.equal((await new TenantService().getById(tenantId)).nombre, 'LD');
});
