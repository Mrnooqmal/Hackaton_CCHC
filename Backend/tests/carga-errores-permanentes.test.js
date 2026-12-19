process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { docClient } = require('../lib/clients/dynamodb');
const { TenantService } = require('../lib/services/TenantService');
const { PersonaService } = require('../lib/services/PersonaService');
const { crearDobleCola } = require('./doble-cola');
const cargas = require('../lib/cargas');

let doble;
let cola;
let T;

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    cola = crearDobleCola();
    T = (await new TenantService().setup({ nombre: 'Constructora Errores', rutEmpresa: '76.543.210-3' })).tenantId;
});
afterEach(() => { cola.restaurar(); doble.restaurar(); });

const RUT = '11.111.111-1';
const OTRO_RUT = '12.345.678-5';
const hace = (anios) => {
    const d = new Date();
    d.setUTCFullYear(d.getUTCFullYear() - anios);
    return d.toISOString().slice(0, 10);
};
const datos = (extra = {}) => ({ filaExcel: 2, rut: RUT, nombre: 'Pedro', apellidoPaterno: 'Prueba', rol: 'Persona trabajadora', ...extra });
const encolarFila = async (fila) => (await cargas.crearCarga({
    tenantId: T, iniciadaPor: { personaId: 'p-admin', nombre: 'Ana' },
    filas: [{ fila, valida: true, rutKey: String(fila.rut || 'sin-rut').replace(/[^0-9kK]/g, '').toUpperCase(), obraIds: [], supervisorRutKey: null }],
})).cargaId;
const filaDe = (cargaId) => doble.items('CARGAS_TABLE').find((i) => i.cargaId === cargaId && i.sk.startsWith('FILA#'));
const metaDe = (cargaId) => doble.items('CARGAS_TABLE').find((i) => i.cargaId === cargaId && i.sk === 'CARGA');
const fallarEscrituras = (n, si, error) => {
    const enviar = docClient.send;
    let quedan = n;
    docClient.send = async (cmd) => {
        if (quedan > 0 && si(cmd)) { quedan--; throw error(); }
        return enviar.call(docClient, cmd);
    };
    return () => { docClient.send = enviar; };
};
const esFicha = (c) => c.constructor.name === 'PutCommand' && c.input.TableName === 'PERSONAS_TABLE';

const CASOS = [
    { nombre: 'fecha de nacimiento que no es fecha', fila: datos({ fechaNacimiento: '1989-13-45' }), motivo: 'La fecha de nacimiento no es válida' },
    { nombre: 'fecha de nacimiento de hace más de cien años', fila: datos({ fechaNacimiento: '1900-01-01' }), motivo: 'La fecha de nacimiento no es válida' },
    { nombre: 'fecha de nacimiento futura', fila: datos({ fechaNacimiento: `${new Date().getUTCFullYear() + 1}-01-01` }), motivo: 'La fecha de nacimiento no puede ser futura' },
    { nombre: 'menor de 18 años', fila: datos({ fechaNacimiento: hace(16) }), motivo: /menor de 18 años/ },
    { nombre: 'RUT inválido', fila: datos({ rut: '12.345.678-9' }), motivo: 'RUT invalido' },
    { nombre: 'sin nombre', fila: datos({ nombre: '' }), motivo: 'Campos requeridos faltantes: nombre' },
    { nombre: 'sin rol', fila: datos({ rol: '' }), motivo: 'Campos requeridos faltantes: rol' },
    { nombre: 'rol en blanco', fila: datos({ rol: '   ' }), motivo: 'El campo rol es requerido' },
];

for (const caso of CASOS) {
    test(`el servicio marca como permanente: ${caso.nombre}`, async () => {
        const { filaExcel, ...data } = caso.fila;
        await assert.rejects(new PersonaService().crear(T, data), (err) => {
            assert.equal(err.permanente, true);
            if (caso.motivo instanceof RegExp) assert.match(err.message, caso.motivo);
            else assert.equal(err.message, caso.motivo);
            return true;
        });
    });

    test(`la fila queda fallida al primer intento: ${caso.nombre}`, async () => {
        const id = await encolarFila(caso.fila);
        await cola.drenar();
        const f = filaDe(id);
        assert.equal(f.estado, 'fallida');
        assert.equal(f.intentos, 1, 'no se reintentó');
        assert.equal(f.reintentable, false);
        assert.equal(f.tipoFallo, 'error');
        if (caso.motivo instanceof RegExp) assert.match(f.motivo, caso.motivo);
        else assert.equal(f.motivo, caso.motivo);
        assert.equal(metaDe(id).estado, cargas.ESTADOS_CARGA.CON_ERRORES);
        assert.equal(cola.colas.fallidos.length, 0);
    });
}

test('el servicio marca como permanente a la persona que ya existe, como duplicado', async () => {
    await new PersonaService().crear(T, { rut: RUT, nombre: 'Ya estaba', rol: 'Persona trabajadora' });
    const { filaExcel, ...data } = datos();
    await assert.rejects(new PersonaService().crear(T, data), (err) => err.permanente === true && err.tipoFallo === 'duplicado');
});

test('la persona que ya existe deja la fila omitida al primer intento, sin contarla como fallida', async () => {
    await new PersonaService().crear(T, { rut: RUT, nombre: 'Ya estaba', rol: 'Persona trabajadora' });
    const id = await encolarFila(datos());
    await cola.drenar();
    const f = filaDe(id);
    assert.deepEqual([f.estado, f.intentos, f.motivo, f.datos], ['omitida', 1, 'Ya existe en la empresa: se omite', undefined]);
    assert.deepEqual([metaDe(id).fallidas, metaDe(id).omitidas, metaDe(id).estado], [0, 1, cargas.ESTADOS_CARGA.COMPLETADA]);
});

test('un error de AWS se sigue reintentando y la fila se crea en el intento siguiente', async () => {
    const id = await encolarFila(datos({ rut: OTRO_RUT }));
    const restaurar = fallarEscrituras(1, esFicha, () => Object.assign(new Error('DynamoDB no disponible'), { name: 'InternalServerError' }));
    await cola.drenar();
    restaurar();
    const f = filaDe(id);
    assert.deepEqual([f.estado, f.intentos], ['creada', 2]);
});

test('un error de red se sigue reintentando aunque su texto diga inválido o requerido', async () => {
    const id = await encolarFila(datos({ rut: OTRO_RUT }));
    const restaurar = fallarEscrituras(2, esFicha, () => Object.assign(new Error('socket hang up: token inválido, reintento requerido'), { code: 'ECONNRESET' }));
    await cola.drenar();
    restaurar();
    const f = filaDe(id);
    assert.deepEqual([f.estado, f.intentos], ['creada', 3]);
});

test('un error de AWS que no cesa deja la fila fallida y reintentable al agotar los intentos', async () => {
    const id = await encolarFila(datos({ rut: OTRO_RUT }));
    const restaurar = fallarEscrituras(cargas.MAX_INTENTOS, esFicha, () => Object.assign(new Error('Rate exceeded'), { name: 'ThrottlingException' }));
    await cola.drenar();
    restaurar();
    const f = filaDe(id);
    assert.deepEqual([f.estado, f.intentos, f.reintentable], ['fallida', cargas.MAX_INTENTOS, true]);
    assert.match(f.motivo, /tras 4 intentos: Rate exceeded/);
});
