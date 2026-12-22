process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');

const { docClient } = require('../lib/clients/dynamodb');
const { TenantService } = require('../lib/services/TenantService');
const { PersonaService } = require('../lib/services/PersonaService');
const { crearDobleCola } = require('./doble-cola');
const { cargarTs } = require('./cargar-ts');
const personas = require('../handlers/personas-module/handler');

const { editablesDesdeValidacion, observacion, pieDeRevision, resumenRevision, revalidar, seCarga, seEnvia } = cargarTs('cargaMasivaLote.ts');

const dv = (n) => { let t = 0, m = 2; for (const d of String(n).split('').reverse()) { t += Number(d) * m; m = m === 7 ? 2 : m + 1; } const r = 11 - (t % 11); return r === 11 ? '0' : r === 10 ? 'K' : String(r); };
const rut = (n) => `${n}-${dv(n)}`;
const RUT_EXISTE = rut(15151515);
const RUT_NUEVA_1 = rut(16161616);
const RUT_NUEVA_2 = rut(17171717);
const RUT_OTRA_EMPRESA = rut(18181818);
const RUT_INVALIDO = `12345678-${dv(12345678) === '9' ? '8' : '9'}`;

let doble;
let cola;
let T;
let adminId;

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    cola = crearDobleCola();
    T = (await new TenantService().setup({ nombre: 'Constructora Omisiones', rutEmpresa: '76.543.210-3' })).tenantId;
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

const validar = async (filas) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['rut', 'nombre', 'apellidoPaterno', 'rol'], ...filas]), 'Personas');
    const fileBase64 = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }).toString('base64');
    const r = await pedir('POST', '/personas/carga-masiva/validar', { fileBase64, fileName: 'personas.xlsx' });
    assert.equal(r.status, 200, r.cuerpo);
    return r.data;
};

const confirmarRevision = async (rows) => {
    const filas = rows.filter(seEnvia).map(({ filaExcel, rut: r, nombre, apellidoPaterno, rol }) => ({ filaExcel, rut: r, nombre, apellidoPaterno, rol }));
    const r = await pedir('POST', '/personas/carga-masiva/confirmar', { filas });
    assert.equal(r.status, 202, r.cuerpo);
    await cola.drenar();
    return (await pedir('GET', `/personas/cargas/${r.data.cargaId}`)).data;
};

const fichasDeEmpresa = (tenantId) => new PersonaService().listByTenant(tenantId, { incluirBloqueadas: true });
const mismoRut = (a, b) => String(a || '').replace(/[.\-\s]/g, '').toLowerCase() === String(b || '').replace(/[.\-\s]/g, '').toLowerCase();

test('planilla con un RUT inválido, uno que ya existe, uno repetido y dos nuevas: crea solo las dos nuevas y explica cada fila', async () => {
    const existente = (await new PersonaService().crear(T, { rut: RUT_EXISTE, nombre: 'Elena', apellidoPaterno: 'Ya Estaba', rol: 'Persona trabajadora', email: 'elena@ejemplo.cl' })).persona;
    const fichaAntes = structuredClone(doble.items('PERSONAS_TABLE').find((p) => p.personaId === existente.personaId));

    const { filas, catalogos, resumen } = await validar([
        [RUT_NUEVA_1, 'Beatriz', 'Nueva', 'Persona trabajadora'],
        [RUT_INVALIDO, 'Carlos', 'Mal Escrito', 'Persona trabajadora'],
        [RUT_EXISTE, 'Elena Otra Vez', 'Cambiada', 'Supervisor'],
        [RUT_NUEVA_2, 'Diego', 'Nuevo', 'Persona trabajadora'],
        [RUT_NUEVA_1, 'Beatriz Repetida', 'Copia', 'Persona trabajadora'],
    ]);

    assert.deepEqual(filas.map((f) => [f.filaExcel, f.estado, f.errores, f.omision]), [
        [2, 'ok', [], null],
        [3, 'error', ['RUT inválido'], null],
        [4, 'omitida', [], 'Ya existe en la empresa: se omite'],
        [5, 'ok', [], null],
        [6, 'omitida', [], 'RUT repetido en la planilla (fila 2): se omite'],
    ]);
    assert.deepEqual([resumen.ok, resumen.errores, resumen.omitidas], [2, 1, 2]);

    const rows = revalidar(editablesDesdeValidacion(filas), catalogos);
    assert.deepEqual(rows.map((r) => [r.filaExcel, observacion(r)]), [
        [2, '—'],
        [3, 'No se carga hasta corregir: RUT inválido'],
        [4, 'Ya existe en la empresa: se omite'],
        [5, '—'],
        [6, 'RUT repetido en la planilla (fila 2): se omite'],
    ]);
    assert.deepEqual(rows.filter(seCarga).map((r) => r.filaExcel), [2, 5]);
    assert.equal(pieDeRevision(resumenRevision(rows)), 'Quedan fuera 3 filas: 1 por corregir, 1 que ya existe en la empresa y 1 repetida en la planilla.');

    const carga = await confirmarRevision(rows);
    assert.deepEqual([carga.estado, carga.total, carga.creadas, carga.omitidas, carga.fallidas], ['completada', 4, 2, 2, 0]);
    assert.deepEqual(carga.filasOmitidas, [
        { fila: 4, rut: RUT_EXISTE, motivo: 'Ya existe en la empresa: se omite' },
        { fila: 6, rut: RUT_NUEVA_1, motivo: 'RUT repetido en la planilla (fila 2): se omite' },
    ]);
    assert.deepEqual(carga.filasFallidas, []);

    const fichas = await fichasDeEmpresa(T);
    const nombresPorRut = (r) => fichas.filter((p) => mismoRut(p.rut, r)).map((p) => p.nombre);
    assert.deepEqual(nombresPorRut(RUT_NUEVA_1), ['Beatriz']);
    assert.deepEqual(nombresPorRut(RUT_NUEVA_2), ['Diego']);
    assert.deepEqual(nombresPorRut(RUT_EXISTE), ['Elena']);
    assert.equal(fichas.filter((p) => p.rol !== 'admin').length, 3);
    assert.deepEqual(doble.items('PERSONAS_TABLE').find((p) => p.personaId === existente.personaId), fichaAntes);
});

test('el confirmar no se fía del navegador: una fila que ya existe en la empresa enviada como válida se omite igual', async () => {
    const existente = (await new PersonaService().crear(T, { rut: RUT_EXISTE, nombre: 'Elena', rol: 'Persona trabajadora' })).persona;
    const fichaAntes = structuredClone(doble.items('PERSONAS_TABLE').find((p) => p.personaId === existente.personaId));
    const r = await pedir('POST', '/personas/carga-masiva/confirmar', { filas: [
        { filaExcel: 2, rut: RUT_EXISTE, nombre: 'Elena Pisada', rol: 'Persona trabajadora' },
        { filaExcel: 3, rut: RUT_NUEVA_1, nombre: 'Beatriz', rol: 'Persona trabajadora' },
    ] });
    assert.equal(r.status, 202, r.cuerpo);
    await cola.drenar();
    const carga = (await pedir('GET', `/personas/cargas/${r.data.cargaId}`)).data;
    assert.deepEqual([carga.creadas, carga.omitidas, carga.fallidas], [1, 1, 0]);
    assert.deepEqual(doble.items('PERSONAS_TABLE').find((p) => p.personaId === existente.personaId), fichaAntes);
});

test('una persona que existe en otra empresa no se omite: se carga como hoy', async () => {
    const otra = (await new TenantService().setup({ nombre: 'Otra Constructora', rutEmpresa: '77.777.777-7' })).tenantId;
    await new PersonaService().crear(otra, { rut: RUT_OTRA_EMPRESA, nombre: 'Fabián', rol: 'Persona trabajadora' });

    const { filas, catalogos } = await validar([[RUT_OTRA_EMPRESA, 'Fabián', 'Compartido', 'Persona trabajadora']]);
    assert.deepEqual(filas.map((f) => [f.estado, f.omision]), [['ok', null]]);
    const carga = await confirmarRevision(revalidar(editablesDesdeValidacion(filas), catalogos));
    assert.deepEqual([carga.creadas, carga.omitidas, carga.fallidas], [1, 0, 0]);
    assert.deepEqual((await fichasDeEmpresa(T)).filter((p) => mismoRut(p.rut, RUT_OTRA_EMPRESA)).map((p) => p.nombre), ['Fabián']);
});
