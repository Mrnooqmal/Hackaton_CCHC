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
const { validarFechaInicio } = require('../lib/models/Obra');
const { construirExport, renderHtml } = require('../lib/completitud-export');
const obras = require('../handlers/obras-module/handler');

let doble;
let T;

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    T = (await new TenantService().setup({ nombre: 'Constructora Inicio', rutEmpresa: '76.543.210-3' })).tenantId;
});
afterEach(() => doble.restaurar());

const pedir = async (metodo, ruta, cuerpo, permisos = 'obras.ver,obras.crear,obras.detalle') => {
    const r = await obras.obrasHandler({
        requestContext: { http: { method: metodo }, authorizer: { lambda: { sessionId: 's', personaId: 'p-admin', tenantId: T, rol: 'admin', permisos } } },
        rawPath: ruta, body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    const json = JSON.parse(r.body);
    return { status: r.statusCode, data: json.data, error: json.error };
};
const obraGuardada = (obraId) => doble.items('OBRAS_TABLE').find((o) => o.obraId === obraId);

test('crear una obra sin fecha de inicio se rechaza y no guarda nada', async () => {
    for (const cuerpo of [{ nombre: 'Torre' }, { nombre: 'Torre', fechaInicio: '' }, { nombre: 'Torre', fechaInicio: null }, { nombre: 'Torre', fechaInicio: '   ' }]) {
        const r = await pedir('POST', '/obras', cuerpo);
        assert.equal(r.status, 400, JSON.stringify(cuerpo));
        assert.match(r.error, /fecha de inicio de la obra es obligatoria/);
    }
    assert.equal(doble.items('OBRAS_TABLE').length, 0);
});

test('la fecha de inicio puede ser anterior a la creación en el sistema, y se guarda y se devuelve tal cual', async () => {
    const r = await pedir('POST', '/obras', { nombre: 'Torre', fechaInicio: '2024-03-18' });
    assert.equal(r.status, 201, r.error);
    assert.equal(r.data.obra.fechaInicio, '2024-03-18');
    const guardada = obraGuardada(r.data.obra.obraId);
    assert.equal(guardada.fechaInicio, '2024-03-18');
    assert.ok(guardada.createdAt.slice(0, 10) > '2024-03-18');
    assert.equal((await pedir('GET', `/obras/${r.data.obra.obraId}`)).data.fechaInicio, '2024-03-18');
});

test('una fecha mal escrita o imposible se rechaza con 400 al crear', async () => {
    for (const fechaInicio of ['18-03-2024', '2024-02-30', '2024-13-01', 'ayer', '1889-01-01', '2206-01-01', 20240318]) {
        const r = await pedir('POST', '/obras', { nombre: `Obra ${fechaInicio}`, fechaInicio });
        assert.equal(r.status, 400, String(fechaInicio));
    }
    assert.equal(doble.items('OBRAS_TABLE').length, 0);
});

test('la fecha de inicio se puede corregir después, sin tocar la fecha de creación', async () => {
    const { obra } = (await pedir('POST', '/obras', { nombre: 'Torre', fechaInicio: '2024-03-18' })).data;
    const r = await pedir('PUT', `/obras/${obra.obraId}`, { fechaInicio: '2023-11-02' });
    assert.equal(r.status, 200, r.error);
    const guardada = obraGuardada(obra.obraId);
    assert.equal(guardada.fechaInicio, '2023-11-02');
    assert.equal(guardada.createdAt, obra.createdAt);
});

test('al editar, una fecha inválida o vacía se rechaza y queda la anterior', async () => {
    const { obra } = (await pedir('POST', '/obras', { nombre: 'Torre', fechaInicio: '2024-03-18' })).data;
    for (const fechaInicio of ['2024-02-30', '', null]) {
        assert.equal((await pedir('PUT', `/obras/${obra.obraId}`, { fechaInicio })).status, 400, String(fechaInicio));
    }
    assert.equal(obraGuardada(obra.obraId).fechaInicio, '2024-03-18');
});

test('editar otros datos no exige ni borra la fecha de inicio', async () => {
    const { obra } = (await pedir('POST', '/obras', { nombre: 'Torre', fechaInicio: '2024-03-18' })).data;
    assert.equal((await pedir('PUT', `/obras/${obra.obraId}`, { nombre: 'Torre Norte' })).status, 200);
    const guardada = obraGuardada(obra.obraId);
    assert.deepEqual([guardada.nombre, guardada.fechaInicio], ['Torre Norte', '2024-03-18']);
});

test('una obra anterior al campo se lee sin fecha de inicio y se puede seguir editando', async () => {
    const antigua = await new ObraService().crear(T, { nombre: 'Obra antigua' });
    const leida = (await pedir('GET', `/obras/${antigua.obraId}`)).data;
    assert.equal(leida.fechaInicio, null);
    assert.equal((await pedir('PUT', `/obras/${antigua.obraId}`, { nombre: 'Obra antigua 2' })).status, 200);
    assert.equal((await pedir('PUT', `/obras/${antigua.obraId}`, { fechaInicio: '2022-05-09' })).status, 200);
    assert.equal(obraGuardada(antigua.obraId).fechaInicio, '2022-05-09');
});

test('validarFechaInicio acepta solo días reales en formato AAAA-MM-DD dentro del rango', () => {
    const ahora = new Date('2026-12-07T12:00:00Z');
    assert.deepEqual(validarFechaInicio('2024-02-29', ahora), { valida: true, fecha: '2024-02-29' });
    assert.equal(validarFechaInicio('2031-12-31', ahora).valida, true);
    for (const v of ['2023-02-29', '2032-01-01', '1989-12-31', '2024-3-18', undefined, null, 5]) {
        assert.equal(validarFechaInicio(v, ahora).valida, false, String(v));
    }
});

const COMPLETITUD = { ambito: 'obra', obraId: 'o-1', dotacion: { dotacion: 12, origen: 'declarada' }, resumen: { cumplidos: 0, exigibles: 0, progreso: 0 }, bloques: [], organos: [] };

test('el export del FUF de una obra lleva su fecha de inicio; el de la empresa no', () => {
    const deObra = construirExport(COMPLETITUD, { nombreObra: 'Torre', fechaInicioObra: '2024-03-18' });
    assert.equal(deObra.fechaInicioObra, '2024-03-18');
    assert.equal(construirExport(COMPLETITUD, { nombreObra: 'Torre' }).fechaInicioObra, null);
    assert.equal(construirExport({ ...COMPLETITUD, ambito: 'empresa' }, { nombreEmpresa: 'C', fechaInicioObra: '2024-03-18' }).fechaInicioObra, null);
});
