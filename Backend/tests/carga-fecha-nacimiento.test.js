process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');

const { docClient } = require('../lib/clients/dynamodb');
const { TenantService } = require('../lib/services/TenantService');
const { PersonaService } = require('../lib/services/PersonaService');
const { crearDobleCola } = require('./doble-cola');
const { cargarTs } = require('./cargar-ts');
const { normalizarFechaNacimiento } = require('../lib/fechaNacimientoCarga');
const { problemaEdadMinima } = require('../lib/gobernanza/consentimiento');
const personas = require('../handlers/personas-module/handler');
const ExcelJS = require('exceljs');

const AHORA = new Date('2026-12-15T15:00:00Z');
const FORMATO = /año-mes-día \(1989-12-08\) o día-mes-año \(08-12-1989\)/;

const ENTRADAS = [
    '', '   ', null, undefined,
    '1989-12-08', '1989-12-8', '1989-1-8', ' 1989-12-08 ',
    '08-12-1989', '08/12/1989', '8-12-1989', '8/1/1990', '27-11-1982', '31-12-1999', '29-02-2000', '29/02/2004',
    '29-02-1990', '31-04-1989', '1989-02-31', '1989-13-01', '00-12-1989', '08-00-1989', '32-01-1989', '1989-00-10',
    '08-12-89', '08-12/1989', '08.12.1989', '1989/12/08', '12-1989', '08 12 1989', 'ayer', '34453', '1989-12-08T00:00:00',
    '2008-12-16', '2008-12-15', '15-12-2008', '16-12-2008', '2027-01-01', '01-01-2027', '1925-12-16', '1925-12-15', '1900-01-01', '01-01-1900',
];

test('se acepta año-mes-día y día-mes-año con guion o barra, y se convierte a año-mes-día', () => {
    const casos = {
        '1989-12-08': '1989-12-08', '1989-12-8': '1989-12-08', '08-12-1989': '1989-12-08', '08/12/1989': '1989-12-08',
        '8-12-1989': '1989-12-08', '8/1/1990': '1990-01-08', '27-11-1982': '1982-11-27', '29/02/2004': '2004-02-29', ' 1989-12-08 ': '1989-12-08',
    };
    for (const [entrada, esperada] of Object.entries(casos)) {
        assert.deepEqual(normalizarFechaNacimiento(entrada, AHORA), { fecha: esperada, error: null }, entrada);
    }
});

test('sin fecha no hay error: es un dato opcional', () => {
    for (const v of ['', '  ', null, undefined]) assert.deepEqual(normalizarFechaNacimiento(v, AHORA), { fecha: '', error: null });
});

test('una fecha imposible se rechaza diciendo que no existe y cuál es el formato', () => {
    for (const v of ['29-02-1990', '31-04-1989', '1989-02-31', '1989-13-01', '00-12-1989', '08-00-1989', '32-01-1989', '1989-00-10']) {
        const { error } = normalizarFechaNacimiento(v, AHORA);
        assert.ok(error?.includes(`«${v}» no existe en el calendario`), `${v}: ${error}`);
        assert.match(error, FORMATO);
    }
});

test('un valor ambiguo o en otro formato se rechaza diciendo cuál es el formato', () => {
    for (const v of ['08-12-89', '08-12/1989', '08.12.1989', '1989/12/08', '12-1989', '08 12 1989', 'ayer', '34453', '1989-12-08T00:00:00']) {
        const { error } = normalizarFechaNacimiento(v, AHORA);
        assert.ok(error?.includes(`«${v}» no se entiende`), `${v}: ${error}`);
        assert.match(error, FORMATO);
    }
});

test('la regla de edad es la del servidor: futura, menor de 18 y más de 100 años', () => {
    assert.equal(normalizarFechaNacimiento('2027-01-01', AHORA).error, 'La fecha de nacimiento no puede ser futura');
    assert.equal(normalizarFechaNacimiento('01-01-2027', AHORA).error, 'La fecha de nacimiento no puede ser futura');
    assert.match(normalizarFechaNacimiento('16-12-2008', AHORA).error, /menor de 18 años/);
    assert.equal(normalizarFechaNacimiento('15-12-2008', AHORA).error, null);
    assert.equal(normalizarFechaNacimiento('1925-12-16', AHORA).error, null);
    assert.equal(normalizarFechaNacimiento('1925-12-15', AHORA).error, 'La fecha de nacimiento 1925-12-15 da más de 100 años: revisa el año.');
});

test('lo que la revisión acepta lo acepta el servidor al crear, y lo que rechaza por edad también lo rechaza el servidor', () => {
    for (const v of ENTRADAS) {
        const { fecha, error } = normalizarFechaNacimiento(v, AHORA);
        if (!fecha || /no se entiende|no existe/.test(error || '')) continue;
        assert.equal(error === null, problemaEdadMinima(fecha, AHORA) === null, `${v} → ${fecha}: ${error}`);
    }
});

test('el espejo del navegador da exactamente lo mismo que el servidor', () => {
    const { normalizarFechaNacimiento: espejo } = cargarTs('fechaNacimiento.ts');
    for (const v of ENTRADAS) assert.deepEqual(espejo(v, AHORA), normalizarFechaNacimiento(v, AHORA), String(v));
    for (const v of ['1989-12-08', '08-12-1989', '2010-01-01', '1900-01-01', '2099-01-01']) {
        assert.deepEqual(espejo(v), normalizarFechaNacimiento(v), `${v} con la fecha de hoy`);
    }
});

test('la revisión en el navegador bloquea la fila con la fecha mala y la deja pasar con día-mes-año', () => {
    const { revalidar, editablesDesdeValidacion } = cargarTs('cargaMasivaLote.ts');
    const cat = { roles: ['Persona trabajadora'], rolesSupervisor: [], cargos: [], obras: [], supervisores: [] };
    const base = { rut: '11.111.111-1', nombre: 'Pedro', apellidoPaterno: '', apellidoMaterno: '', email: '', rol: 'Persona trabajadora', cargo: '', obra: '', supervisor: '', nivelEscolar: '', contactoEmergenciaNombre: '', contactoEmergenciaTelefono: '', contactoEmergenciaRelacion: '', cursos: '', errores: [], advertencias: [], estado: 'ok', esDuplicado: false, obraIds: [], supervisorRutKey: null };
    const filas = revalidar(editablesDesdeValidacion([
        { ...base, filaExcel: 2, fechaNacimiento: '08-12-1989' },
        { ...base, filaExcel: 3, rut: '12.345.678-5', fechaNacimiento: '31-02-1989' },
    ]), cat);
    assert.deepEqual([filas[0].estado, filas[0].errores], ['ok', []]);
    assert.equal(filas[1].estado, 'error');
    assert.match(filas[1].errores[0], /«31-02-1989» no existe en el calendario/);
});

let doble;
let cola;
let T;
let adminId;

const pedir = async (metodo, ruta, cuerpo) => {
    const r = await personas.personasHandler({
        requestContext: { http: { method: metodo }, authorizer: { lambda: { sessionId: 's', personaId: adminId, tenantId: T, rol: 'admin', permisos: 'personas.crear,personas.ver' } } },
        rawPath: ruta, body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    return { status: r.statusCode, data: JSON.parse(r.body).data, cuerpo: r.body };
};
const dv = (n) => { let t = 0, m = 2; for (const d of String(n).split('').reverse()) { t += Number(d) * m; m = m === 7 ? 2 : m + 1; } const r = 11 - (t % 11); return r === 11 ? '0' : r === 10 ? 'K' : String(r); };
const rut = (n) => `${n}-${dv(n)}`;
const validar = async (filas) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['rut', 'nombre', 'fechaNacimiento', 'rol'], ...filas]), 'Personas');
    const fileBase64 = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }).toString('base64');
    const r = await pedir('POST', '/personas/carga-masiva/validar', { fileBase64, fileName: 'p.xlsx' });
    assert.equal(r.status, 200, r.cuerpo);
    return r.data.filas;
};

const conEntorno = (nombre, fn) => test(nombre, async () => {
    doble = crearDobleTablas(docClient, esquemas);
    cola = crearDobleCola();
    try {
        T = (await new TenantService().setup({ nombre: 'Constructora Fechas', rutEmpresa: '76.543.210-3' })).tenantId;
        adminId = (await new PersonaService().crear(T, { rut: '9.876.543-3', nombre: 'Ana', rol: 'admin', email: 'ana@ejemplo.cl', password: 'clave-larga-1' })).persona.personaId;
        await fn();
    } finally {
        cola.restaurar();
        doble.restaurar();
    }
});

conEntorno('la planilla del incidente: día-mes-año pasa la revisión y se muestra ya convertida', async () => {
    const filas = await validar([
        [rut(11111111), 'Uno', '08-12-1989', 'Persona trabajadora'],
        [rut(12121212), 'Dos', '27/11/1982', 'Persona trabajadora'],
    ]);
    assert.deepEqual(filas.map((f) => [f.fechaNacimiento, f.estado, f.errores]), [['1989-12-08', 'ok', []], ['1982-11-27', 'ok', []]]);
});

conEntorno('en la revisión del servidor la fecha mala es un error que bloquea, con su mensaje', async () => {
    const enAnios = (n) => `${String(new Date().getUTCFullYear() + n)}-01-01`;
    const filas = await validar([
        [rut(11111111), 'Imposible', '31-02-1989', 'Persona trabajadora'],
        [rut(12121212), 'Ambigua', '08-12-89', 'Persona trabajadora'],
        [rut(13131313), 'Futura', enAnios(1), 'Persona trabajadora'],
        [rut(14141414), 'Menor', enAnios(-10), 'Persona trabajadora'],
        [rut(15151515), 'Sin fecha', '', 'Persona trabajadora'],
    ]);
    assert.deepEqual(filas.map((f) => f.estado), ['error', 'error', 'error', 'error', 'ok']);
    assert.match(filas[0].errores[0], /«31-02-1989» no existe en el calendario/);
    assert.match(filas[1].errores[0], /«08-12-89» no se entiende/);
    assert.equal(filas[2].errores[0], 'La fecha de nacimiento no puede ser futura');
    assert.match(filas[3].errores[0], /menor de 18 años/);
    assert.equal(filas[0].fechaNacimiento, '31-02-1989', 'lo que no se pudo convertir se muestra como vino');
});

conEntorno('convive con las fechas reales de Excel (PR #21): el número de serie sigue entrando', async () => {
    const filas = await validar([[rut(11111111), 'Excel', 34453, 'Persona trabajadora']]);
    assert.deepEqual([filas[0].fechaNacimiento, filas[0].estado], ['1994-04-29', 'ok']);
});

conEntorno('al confirmar, día-mes-año se guarda como año-mes-día y la persona se crea con esa fecha', async () => {
    const r = await pedir('POST', '/personas/carga-masiva/confirmar', { filas: [{ filaExcel: 2, rut: rut(11111111), nombre: 'Uno', rol: 'Persona trabajadora', fechaNacimiento: '08/12/1989' }] });
    assert.equal(r.status, 202, r.cuerpo);
    await cola.drenar();
    const persona = doble.items('PERSONAS_TABLE').find((p) => p.nombre === 'Uno');
    assert.equal(persona.fechaNacimiento, '1989-12-08');
});

conEntorno('al confirmar, una fecha mala deja la fila fallida en el acto, sin pasar por la cola', async () => {
    const r = await pedir('POST', '/personas/carga-masiva/confirmar', { filas: [{ filaExcel: 2, rut: rut(11111111), nombre: 'Uno', rol: 'Persona trabajadora', fechaNacimiento: '1989-02-31' }] });
    assert.equal(r.status, 202, r.cuerpo);
    assert.deepEqual(cola.colas.cargas.map((m) => JSON.parse(m.body).tipo).filter((t) => t === 'carga.fila'), []);
    const e = (await pedir('GET', `/personas/cargas/${r.data.cargaId}`)).data;
    assert.equal(e.estado, 'completada_con_errores');
    assert.match(e.filasFallidas[0].motivo, /«1989-02-31» no existe en el calendario/);
});


test('la instrucción de la plantilla dice los dos formatos que se aceptan', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await personas.createTemplateBuffer({ roles: ['Persona trabajadora'], cargos: [], obras: [] }));
    const texto = [];
    wb.getWorksheet('Instrucciones').eachRow((r) => texto.push(String(r.getCell(1).value || '')));
    const seis = texto.find((t) => t.startsWith('6.'));
    assert.match(seis, /AAAA-MM-DD \(ej\. 1990-05-12\)/);
    assert.match(seis, /DD-MM-AAAA \(ej\. 12-05-1990\)/);
    assert.match(seis, /12\/05\/1990/);
    for (const ejemplo of ['1990-05-12', '12-05-1990', '12/05/1990']) {
        assert.deepEqual(normalizarFechaNacimiento(ejemplo, AHORA), { fecha: '1990-05-12', error: null }, ejemplo);
    }
});
