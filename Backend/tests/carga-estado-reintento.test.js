process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { docClient } = require('../lib/clients/dynamodb');
const { TenantService } = require('../lib/services/TenantService');
const { PersonaService } = require('../lib/services/PersonaService');
const { crearDobleCola } = require('./doble-cola');
const { cargarTs } = require('./cargar-ts');
const cargas = require('../lib/cargas');
const personas = require('../handlers/personas-module/handler');

let doble;
let cola;
let T;
let adminId;

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    cola = crearDobleCola();
    T = (await new TenantService().setup({ nombre: 'Constructora Reintento', rutEmpresa: '76.543.210-3' })).tenantId;
    adminId = (await new PersonaService().crear(T, { rut: '9.876.543-3', nombre: 'Ana', rol: 'admin', email: 'ana@ejemplo.cl', password: 'clave-larga-1' })).persona.personaId;
});
afterEach(() => { cola.restaurar(); doble.restaurar(); });

const pedir = async (metodo, ruta, cuerpo) => {
    const r = await personas.personasHandler({
        requestContext: { http: { method: metodo }, authorizer: { lambda: { sessionId: 's', personaId: adminId, tenantId: T, rol: 'admin', permisos: 'personas.crear,personas.ver' } } },
        rawPath: ruta, body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    return { status: r.statusCode, data: JSON.parse(r.body).data, cuerpo: r.body };
};
const fila = (n, rut, extra = {}) => ({ filaExcel: n, rut, nombre: `Persona ${n}`, apellidoPaterno: 'Prueba', rol: 'Persona trabajadora', ...extra });
const confirmar = async (filas) => {
    const r = await pedir('POST', '/personas/carga-masiva/confirmar', { filas });
    assert.equal(r.status, 202, r.cuerpo);
    return r.data.cargaId;
};
const estado = async (id) => {
    const r = await pedir('GET', `/personas/cargas/${id}`);
    assert.equal(r.status, 200, r.cuerpo);
    return r.data;
};
const unaRonda = () => cola.drenar({ maxRondas: 1 }).catch(() => null);
const fallarFicha = (n, error) => {
    const enviar = docClient.send;
    let quedan = n;
    docClient.send = async (cmd) => {
        if (quedan > 0 && cmd.constructor.name === 'PutCommand' && cmd.input.TableName === 'PERSONAS_TABLE' && String(cmd.input.Item?.nombre).endsWith(' 3')) {
            quedan--;
            throw error();
        }
        return enviar.call(docClient, cmd);
    };
    return () => { docClient.send = enviar; };
};
const errorAws = () => Object.assign(new Error('We encountered an internal error. Please try again.'), { name: 'InternalServerError' });

test('una fila que espera reintento aparece en el estado con su error en lenguaje simple y la hora del próximo intento', async () => {
    const id = await confirmar([fila(2, '11.111.111-1'), fila(3, '12.345.678-5')]);
    const restaurar = fallarFicha(1, errorAws);
    const antes = Date.now();
    await unaRonda();
    const despues = Date.now();
    restaurar();

    const e = await estado(id);
    assert.equal(e.estado, 'en_proceso');
    assert.deepEqual([e.creadas, e.fallidas, e.filasFallidas.length], [1, 0, 0]);
    assert.equal(e.filasEnReintento.length, 1);
    const f = e.filasEnReintento[0];
    assert.deepEqual(
        { fila: f.fila, rut: f.rut, intentos: f.intentos, maxIntentos: f.maxIntentos, explicacion: f.explicacion, detalle: f.detalle, reintentandoAhora: f.reintentandoAhora },
        { fila: 3, rut: '12.345.678-5', intentos: 1, maxIntentos: cargas.MAX_INTENTOS, explicacion: 'Un servicio interno no respondió.', detalle: null, reintentandoAhora: false },
    );
    const prox = new Date(f.proximoIntentoEn).getTime();
    assert.ok(prox >= antes + cargas.ESPERA_REINTENTO_S * 1000 && prox <= despues + cargas.ESPERA_REINTENTO_S * 1000, f.proximoIntentoEn);

    await cola.drenar();
    const fin = await estado(id);
    assert.deepEqual([fin.estado, fin.creadas, fin.filasEnReintento.length], ['completada', 2, 0]);
});

test('un error sin explicación conocida se muestra con su texto como detalle', async () => {
    const id = await confirmar([fila(3, '12.345.678-5')]);
    const restaurar = fallarFicha(1, () => new Error('Algo inesperado al guardar la ficha'));
    await unaRonda();
    restaurar();
    const [f] = (await estado(id)).filasEnReintento;
    assert.equal(f.explicacion, 'Hubo un problema al crear a esta persona.');
    assert.equal(f.detalle, 'Algo inesperado al guardar la ficha');
});

test('las filas en reintento y las fallidas aparecen juntas, cada una en su lista', async () => {
    const id = await confirmar([fila(2, '12.345.678-9'), fila(3, '12.345.678-5')]);
    const restaurar = fallarFicha(2, errorAws);
    await unaRonda();
    await unaRonda();
    restaurar();
    const e = await estado(id);
    assert.deepEqual(e.filasFallidas.map((x) => x.fila), [2]);
    assert.deepEqual(e.filasEnReintento.map((x) => [x.fila, x.intentos]), [[3, 2]]);
});

test('al agotar los intentos la fila pasa de "en reintento" a fallida, y reintentar la saca de ambas listas', async () => {
    const id = await confirmar([fila(3, '12.345.678-5')]);
    const restaurar = fallarFicha(cargas.MAX_INTENTOS, errorAws);
    for (let i = 1; i < cargas.MAX_INTENTOS; i++) await unaRonda();
    assert.equal((await estado(id)).filasEnReintento[0].intentos, cargas.MAX_INTENTOS - 1);
    await unaRonda();
    restaurar();
    let e = await estado(id);
    assert.deepEqual([e.filasEnReintento.length, e.filasFallidas.length], [0, 1]);

    await pedir('POST', `/personas/cargas/${id}/reintentar`);
    e = await estado(id);
    assert.deepEqual([e.filasEnReintento.length, e.filasFallidas.length], [0, 0]);
    const item = doble.items('CARGAS_TABLE').find((i) => i.cargaId === id && i.sk.startsWith('FILA#'));
    assert.deepEqual([item.ultimoError, item.ultimoErrorTipo, item.proximoIntentoEn], [undefined, undefined, undefined]);
});

test('una fila de antes de este cambio, sin hora guardada, también aparece', async () => {
    const id = await confirmar([fila(3, '12.345.678-5')]);
    const item = doble.items('CARGAS_TABLE').find((i) => i.cargaId === id && i.sk.startsWith('FILA#'));
    const { UpdateCommand } = require('@aws-sdk/lib-dynamodb');
    await docClient.send(new UpdateCommand({
        TableName: 'CARGAS_TABLE', Key: { cargaId: id, sk: item.sk },
        UpdateExpression: 'SET ultimoError = :e, intentos = :n', ExpressionAttributeValues: { ':e': 'La fecha de nacimiento no es válida', ':n': 2 },
    }));
    const [f] = (await estado(id)).filasEnReintento;
    assert.deepEqual([f.intentos, f.proximoIntentoEn, f.detalle], [2, null, 'La fecha de nacimiento no es válida']);
});

test('la espera entre intentos es la visibilidad de la cola de cargas en serverless.yml', () => {
    const yml = fs.readFileSync(path.join(__dirname, '..', 'serverless.yml'), 'utf8');
    const bloque = yml.slice(yml.indexOf('    CargasQueue:'), yml.indexOf('    ColaFallidos:'));
    assert.equal(Number(/VisibilityTimeout: (\d+)/.exec(bloque)[1]), cargas.ESPERA_REINTENTO_S);
});

test('explicaciones simples de los errores pasajeros comunes', () => {
    const casos = [
        ['Rate exceeded', 'ThrottlingException', 'El sistema estaba con demasiado trabajo en ese momento.'],
        ['The level of configured provisioned throughput for the table was exceeded', 'ProvisionedThroughputExceededException', 'El sistema estaba con demasiado trabajo en ese momento.'],
        ['socket hang up', 'ECONNRESET', 'Se cortó la conexión con un servicio interno.'],
        ['connect ETIMEDOUT 10.0.0.1:443', 'Error', 'Se cortó la conexión con un servicio interno.'],
        ['DynamoDB no disponible', 'InternalServerError', 'Un servicio interno no respondió.'],
        ['The security token included in the request is expired', 'ExpiredTokenException', 'Un servicio interno rechazó la operación.'],
    ];
    for (const [mensaje, tipo, esperado] of casos) {
        assert.deepEqual(cargas.explicarError(mensaje, tipo), { explicacion: esperado, detalle: null }, mensaje);
    }
});

test('pantalla: el texto del próximo intento dice la hora de Chile, cuánto falta y qué intento es', () => {
    const { textoProximoIntento, tituloEnReintento } = cargarTs('cargaMasivaReintento.ts');
    const ahora = new Date('2026-12-15T15:00:00Z');
    const base = { fila: 3, rut: null, intentos: 1, maxIntentos: 4, explicacion: '', detalle: null, reintentandoAhora: false };
    assert.equal(textoProximoIntento({ ...base, proximoIntentoEn: '2026-12-15T15:06:00Z' }, ahora), 'Intento 2 de 4 a las 12:06 (en 6 minutos)');
    assert.equal(textoProximoIntento({ ...base, intentos: 3, proximoIntentoEn: '2026-12-15T15:00:30Z' }, ahora), 'Intento 4 de 4 a las 12:00 (en 1 minuto)');
    assert.equal(textoProximoIntento({ ...base, proximoIntentoEn: '2026-12-15T14:59:00Z' }, ahora), 'Intento 2 de 4 a las 11:59 (en cualquier momento)');
    assert.equal(textoProximoIntento({ ...base, proximoIntentoEn: null }, ahora), 'Intento 2 de 4, en unos minutos');
    assert.equal(textoProximoIntento({ ...base, intentos: 2, reintentandoAhora: true, proximoIntentoEn: null }, ahora), 'Reintentando ahora (intento 2 de 4)');
    assert.equal(tituloEnReintento(1), '1 fila espera un nuevo intento');
    assert.equal(tituloEnReintento(3), '3 filas esperan un nuevo intento');
});
