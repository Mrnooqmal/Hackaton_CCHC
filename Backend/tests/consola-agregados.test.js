// Agregados de la consola: docs/consola-agregados.md.
//
// Lo que estas pruebas defienden no es la aritmética, es el criterio: que un dato
// ausente no se rellene con cero, que el cumplimiento se consolide sumando ítems
// y no promediando porcentajes, y que las tasas salgan de la dotación declarada y
// no de un supuesto.

const { test } = require('node:test');
const assert = require('node:assert/strict');

const A = require('../lib/consola/agregados');

/* ─── Personas ───────────────────────────────────────────────────────────── */

test('cuenta personas por rol, y separa quién accedió de quién nunca entró', () => {
    const r = A.dePersonas([
        { rol: 'trabajador', estado: 'activo', createdAt: '2026-09-01T10:00:00Z', ultimoAcceso: '2026-11-01T12:00:00Z' },
        { rol: 'trabajador', estado: 'activo', createdAt: '2026-09-15T10:00:00Z', ultimoAcceso: null },
        { rol: 'supervisor', estado: 'activo', createdAt: '2026-10-02T10:00:00Z', ultimoAcceso: '2026-11-02T12:00:00Z' },
        { rol: 'admin', estado: 'inactivo', createdAt: '2026-10-03T10:00:00Z' },
    ]);

    assert.equal(r.total, 4);
    assert.equal(r.activas, 3);
    assert.deepEqual(r.porRol, { trabajador: 2, supervisor: 1, admin: 1 });
    assert.equal(r.conAcceso, 2);
    assert.equal(r.nuncaAccedieron, 2);
    assert.deepEqual(r.altasPorMes, { '2026-09': 2, '2026-10': 2 });
});

test('una persona sin rol se cuenta aparte, no se le adivina uno', () => {
    const r = A.dePersonas([{ estado: 'activo' }, { rol: 'trabajador', estado: 'activo' }]);
    assert.deepEqual(r.porRol, { sin_rol: 1, trabajador: 1 });
});

/* ─── Obras y masa laboral ───────────────────────────────────────────────── */

test('la masa laboral suma la dotacion declarada y avisa cuántas obras no la declaran', () => {
    // En dev, 4 de 10 obras no declaran dotación: llega como null, no como 0.
    const r = A.deObras([
        { obraId: 'a', estado: 'activa', dotacionDeclarada: 134 },
        { obraId: 'b', estado: 'activa', dotacionDeclarada: 12 },
        { obraId: 'c', estado: 'activa', dotacionDeclarada: null },
        { obraId: 'd', estado: 'cerrada', dotacionDeclarada: 9 },
    ]);

    assert.equal(r.total, 4);
    assert.equal(r.activas, 3);
    assert.equal(r.conDotacion, 3);
    assert.equal(r.sinDotacion, 1);
    assert.equal(r.dotacionDeclarada, 155);
});

test('la masa laboral sale de las obras cuando alguna la declara, y dice que es aproximada', () => {
    const obras = A.deObras([
        { obraId: 'a', estado: 'activa', dotacionDeclarada: 134 },
        { obraId: 'b', estado: 'activa', dotacionDeclarada: null },
    ]);
    const m = A.masaLaboralDe(obras, { cantidadTrabajadores: 200 });

    assert.equal(m.valor, 134, 'la ficha de la empresa no se mezcla con las obras');
    assert.equal(m.origen, 'obras');
    assert.equal(m.aproximada, true, 'falta una obra por declarar');
    assert.equal(m.obrasSinDeclarar, 1);
});

test('si NINGUNA obra declara dotacion, la masa sale de la ficha y se marca su origen', () => {
    // Es el caso de TCC en dev: 2 obras sin dotación y la ficha dice 15. Sin
    // esto, el documento decía 0 trabajadores en una empresa con quince.
    const obras = A.deObras([
        { obraId: 'a', estado: 'activa', dotacionDeclarada: null },
        { obraId: 'b', estado: 'activa', dotacionDeclarada: null },
    ]);
    const m = A.masaLaboralDe(obras, { cantidadTrabajadores: '15' });

    assert.equal(m.valor, 15);
    assert.equal(m.origen, 'ficha');
    assert.equal(m.aproximada, true, 'la ficha se declaró al dar de alta y nadie la mantiene');
});

test('sin obras y sin ficha, la masa laboral es null y su origen es ninguno', () => {
    const m = A.masaLaboralDe(A.deObras([]), {});
    assert.equal(m.valor, null, 'nunca 0: un 0 haría ver tasas de cero');
    assert.equal(m.origen, 'ninguno');
    assert.equal(m.aproximada, false);
});

test('el documento tiene UNA sola masa laboral, y la siniestralidad usa esa misma', () => {
    const r = A.agregadoDeEmpresa({
        empresa: { tenantId: 't', cantidadTrabajadores: '15' },
        obras: [{ obraId: 'a', estado: 'activa', dotacionDeclarada: null }],
        incidentes: [{ tipo: 'accidente', diasPerdidos: 0 }],
    });

    assert.equal(r.masaLaboral.valor, 15);
    assert.equal(r.siniestralidad.masaLaboral, 15,
        'dos cifras distintas con el mismo nombre en un documento confunden a quien lo lee');
    assert.equal(r.obras.masaLaboral, undefined, 'las obras informan su dotacion, no una masa laboral');
});

test('si todas declaran, la masa laboral no se marca aproximada', () => {
    const r = A.deObras([
        { obraId: 'a', estado: 'activa', dotacionDeclarada: 10 },
        { obraId: 'b', estado: 'activa', dotacionDeclarada: 20 },
    ]);
    assert.equal(r.dotacionDeclarada, 30);
    assert.equal(A.masaLaboralDe(r, {}).aproximada, false);
});

test('la dotacion declarada como texto se lee igual: DynamoDB guarda algunas como cadena', () => {
    // cantidadTrabajadores viene como "15" en la tabla de empresas de dev.
    assert.equal(A.entero('15'), 15);
    assert.equal(A.entero(15), 15);
    assert.equal(A.entero(null), null);
    assert.equal(A.entero(undefined), null);
    assert.equal(A.entero(''), null);
    assert.equal(A.entero('no es un numero'), null);
    assert.equal(A.entero(0), 0, 'un cero declarado es un dato, no una ausencia');
});

/* ─── Cumplimiento: la regla que más importa ─────────────────────────────── */

test('el cumplimiento consolidado suma items, NO promedia porcentajes', () => {
    // Una oficina chica al 100% y una obra grande al 50%. El promedio de los
    // porcentajes daría 75%; la suma de los ítems da 56,5%, que es la realidad.
    const r = A.deCumplimiento({
        empresa: { cumplidos: 12, exigibles: 12, progreso: 100 },
        obras: {
            grande: { cumplidos: 60, exigibles: 120, progreso: 50 },
        },
    });

    assert.equal(r.consolidado.cumplidos, 72);
    assert.equal(r.consolidado.exigibles, 132);
    assert.equal(r.consolidado.progreso, 54.5);
    assert.notEqual(r.consolidado.progreso, 75, 'promediar porcentajes mentiría');
});

test('sin exigibles el progreso es null, no 0: un 0% se lee como incumplimiento', () => {
    const r = A.deCumplimiento({ empresa: { cumplidos: 0, exigibles: 0 } });
    assert.equal(r.consolidado.progreso, null);
});

test('el cumplimiento de cada ambito pasa tal cual: el motor del servidor decide, no este modulo', () => {
    const delMotor = { cumplidos: 7, exigibles: 9, progreso: 77.8, excluidos: 3 };
    const r = A.deCumplimiento({ empresa: delMotor, obras: { x: delMotor } });
    assert.deepEqual(r.empresa, delMotor, 'no se recalcula ni se reescribe');
    assert.deepEqual(r.obras.x, delMotor);
});

/* ─── Registros ──────────────────────────────────────────────────────────── */

test('cuenta registros por tabla y por mes', () => {
    const r = A.deRegistros({
        SIGNATURES_TABLE: [
            { createdAt: '2026-07-02T12:00:00Z' },
            { createdAt: '2026-07-20T12:00:00Z' },
            { createdAt: '2026-08-01T12:00:00Z' },
        ],
        DOCUMENTS_TABLE: [{ createdAt: '2026-07-02T12:00:00Z' }],
        EPP_TABLE: [],
    });

    assert.equal(r.total, 4);
    assert.deepEqual(r.porTabla, { SIGNATURES_TABLE: 3, DOCUMENTS_TABLE: 1, EPP_TABLE: 0 });
    assert.deepEqual(r.porMes, {
        '2026-07': { SIGNATURES_TABLE: 2, DOCUMENTS_TABLE: 1 },
        '2026-08': { SIGNATURES_TABLE: 1 },
    });
});

test('un registro sin fecha se cuenta en el total de su tabla pero no inventa un mes', () => {
    const r = A.deRegistros({ ACTIVITIES_TABLE: [{ createdAt: '2026-07-01T00:00:00Z' }, {}] });
    assert.equal(r.porTabla.ACTIVITIES_TABLE, 2);
    assert.deepEqual(Object.keys(r.porMes), ['2026-07']);
});

test('los incidentes se fechan con `fecha`, no con createdAt', () => {
    // incidents usa `fecha`; si solo se mirara createdAt, el mes saldría vacío.
    const r = A.deRegistros({ INCIDENTS_TABLE: [{ fecha: '2026-08-14' }] });
    assert.deepEqual(r.porMes, { '2026-08': { INCIDENTS_TABLE: 1 } });
});

/* ─── Siniestralidad ─────────────────────────────────────────────────────── */

test('las tasas se calculan sobre la masa laboral declarada', () => {
    const r = A.deSiniestralidad([
        { tipo: 'accidente', gravedad: 'leve', diasPerdidos: 3 },
        { tipo: 'accidente', gravedad: 'grave', diasPerdidos: 12 },
        { tipo: 'incidente' },
        { tipo: 'condicion_subestandar' },
    ], 355);

    assert.equal(r.accidentes, 2);
    assert.equal(r.diasPerdidos, 15);
    assert.deepEqual(r.porTipo, { accidente: 2, incidente: 1, condicion_subestandar: 1 });
    assert.deepEqual(r.porGravedad, { leve: 1, grave: 1 });
    assert.equal(r.masaLaboral, 355);
    assert.equal(r.tasaAccidentabilidad, redondeo((2 / 355) * 100));
    assert.equal(r.siniestralidad, redondeo((15 / 355) * 100));
    assert.equal(r.tasaFrecuencia, redondeo((2 / (355 * 8 * 22)) * 1000000));
});

test('sin masa laboral las tasas son null, no 0: un 0 se leería como "sin accidentes"', () => {
    const r = A.deSiniestralidad([{ tipo: 'accidente', diasPerdidos: 5 }], null);
    assert.equal(r.accidentes, 1, 'el accidente se cuenta igual');
    assert.equal(r.diasPerdidos, 5);
    assert.equal(r.masaLaboral, null);
    assert.equal(r.tasaAccidentabilidad, null);
    assert.equal(r.siniestralidad, null);
    assert.equal(r.tasaFrecuencia, null);
});

test('una masa laboral de 600 supuesta contra 355 real cambia las tasas al doble', () => {
    // Es el error que /incidents/stats cometía: asumir 100 por obra.
    const real = A.deSiniestralidad([{ tipo: 'accidente', diasPerdidos: 0 }], 355);
    const supuesta = A.deSiniestralidad([{ tipo: 'accidente', diasPerdidos: 0 }], 600);
    assert.ok(real.tasaAccidentabilidad > supuesta.tasaAccidentabilidad * 1.6,
        `la tasa real (${real.tasaAccidentabilidad}) es muy distinta de la supuesta (${supuesta.tasaAccidentabilidad})`);
});

/* ─── Actividad ──────────────────────────────────────────────────────────── */

test('el periodo va del primer al ultimo registro, mirando todas las tablas', () => {
    const r = A.deActividad({
        registros: {
            DOCUMENTS_TABLE: [{ createdAt: '2026-06-22T15:00:00Z' }],
            SIGNATURES_TABLE: [{ createdAt: '2026-08-31T11:00:00Z' }],
        },
        personas: [{ ultimoAcceso: '2026-09-03T14:00:00Z' }, { ultimoAcceso: '2026-07-01T10:00:00Z' }],
        empresa: { createdAt: '2026-06-22T14:00:00Z' },
    });

    assert.equal(r.creadaEl, '2026-06-22T14:00:00Z');
    assert.equal(r.primerRegistro, '2026-06-22T15:00:00Z');
    assert.equal(r.ultimoRegistro, '2026-08-31T11:00:00Z');
    assert.equal(r.ultimoAcceso, '2026-09-03T14:00:00Z', 'el más reciente de todas las personas');
});

test('la distribucion horaria de las firmas va en hora de Chile, no en UTC', () => {
    // 12:00 UTC en noviembre (horario de verano, UTC-3) son las 09:00 en Chile.
    const r = A.deActividad({ registros: { SIGNATURES_TABLE: [{ createdAt: '2026-11-24T12:00:00Z' }] } });
    assert.deepEqual(r.firmasPorHora, { '09': 1 });
    assert.equal(r.firmasPorHora['12'], undefined, 'no se informa la hora UTC');
});

test('en invierno el desfase es otro, y la hora sigue siendo la de Chile', () => {
    // 12:00 UTC en junio (horario de invierno, UTC-4) son las 08:00 en Chile.
    const r = A.deActividad({ registros: { SIGNATURES_TABLE: [{ createdAt: '2026-06-24T12:00:00Z' }] } });
    assert.deepEqual(r.firmasPorHora, { '08': 1 });
});

test('una fecha inválida no rompe la distribucion horaria', () => {
    const r = A.deActividad({
        registros: { SIGNATURES_TABLE: [{ createdAt: 'cualquier cosa' }, { createdAt: '2026-11-24T12:00:00Z' }] },
    });
    assert.deepEqual(r.firmasPorHora, { '09': 1 });
});

/* ─── El documento completo ──────────────────────────────────────────────── */

const empresaDeEjemplo = {
    empresa: { tenantId: 't-1', nombre: 'EBCO', cantidadTrabajadores: '29', createdAt: '2026-06-22T14:00:00Z' },
    personas: [
        { rol: 'trabajador', estado: 'activo', createdAt: '2026-06-22T15:00:00Z', ultimoAcceso: '2026-09-03T14:00:00Z' },
        { rol: 'admin', estado: 'activo', createdAt: '2026-06-22T15:00:00Z', ultimoAcceso: null },
    ],
    obras: [{ obraId: 'o-1', estado: 'activa', dotacionDeclarada: 134 }],
    registros: { SIGNATURES_TABLE: [{ createdAt: '2026-08-01T11:00:00Z' }] },
    incidentes: [{ tipo: 'accidente', gravedad: 'leve', diasPerdidos: 2 }],
    cumplimiento: {
        empresa: { cumplidos: 10, exigibles: 12 },
        obras: { 'o-1': { cumplidos: 40, exigibles: 100 } },
    },
    calculadoEl: '2026-11-24T06:10:00Z',
};

test('el agregado de una empresa lleva su identificador, su nombre y cuándo se calculó', () => {
    const r = A.agregadoDeEmpresa(empresaDeEjemplo);
    assert.equal(r.tenantId, 't-1');
    assert.equal(r.empresa, 'EBCO');
    assert.equal(r.calculadoEl, '2026-11-24T06:10:00Z');
    assert.equal(r.cumplimiento.consolidado.cumplidos, 50);
    assert.equal(r.cumplimiento.consolidado.exigibles, 112);
});

test('el agregado NO lleva ningun dato personal', () => {
    const r = A.agregadoDeEmpresa({
        ...empresaDeEjemplo,
        // Si por descuido entraran campos personales, no deben salir.
        personas: [{
            rol: 'trabajador', estado: 'activo', ultimoAcceso: '2026-09-03T14:00:00Z',
            nombre: 'Juan', apellido: 'Pérez', rutCifrado: 'xxx', rutHmac: 'yyy',
            email: 'juan@ejemplo.cl', fechaNacimiento: '1990-01-01',
            vigilanciaSalud: 'cifrado', restriccionLaboral: 'cifrado',
        }],
    });

    const texto = JSON.stringify(r);
    for (const prohibido of ['Juan', 'Pérez', 'rutCifrado', 'rutHmac', 'xxx', 'yyy',
        'juan@ejemplo.cl', 'fechaNacimiento', 'vigilanciaSalud', 'restriccionLaboral']) {
        assert.ok(!texto.includes(prohibido), `el agregado filtró "${prohibido}"`);
    }
});

test('la dotacion de las obras le gana a cantidadTrabajadores de la ficha', () => {
    // La ficha dice 29; la obra declara 134. Manda la obra: la mantiene quien la
    // administra, y es la que usa el panel de la empresa.
    const r = A.agregadoDeEmpresa(empresaDeEjemplo);
    assert.equal(r.siniestralidad.masaLaboral, 134);
});

test('sin obras que declaren dotacion, se cae a la cantidad de la ficha de la empresa', () => {
    const r = A.agregadoDeEmpresa({
        ...empresaDeEjemplo,
        obras: [{ obraId: 'o-1', estado: 'activa', dotacionDeclarada: null }],
    });
    assert.equal(r.siniestralidad.masaLaboral, 29, 'de cantidadTrabajadores: "29"');
    assert.equal(r.masaLaboral.origen, 'ficha');
});

test('una empresa sin nada no revienta y no miente con ceros', () => {
    const r = A.agregadoDeEmpresa({ empresa: { tenantId: 't-vacio' } });
    assert.equal(r.tenantId, 't-vacio');
    assert.equal(r.personas.total, 0);
    assert.equal(r.obras.total, 0);
    assert.equal(r.registros.total, 0);
    assert.equal(r.cumplimiento.consolidado.progreso, null);
    assert.equal(r.siniestralidad.tasaAccidentabilidad, null);
    assert.equal(r.actividad.primerRegistro, null);
});

/* ─── El global ──────────────────────────────────────────────────────────── */

test('el global suma empresas y recalcula las tasas sobre los totales', () => {
    const uno = A.agregadoDeEmpresa(empresaDeEjemplo);
    const dos = A.agregadoDeEmpresa({
        ...empresaDeEjemplo,
        empresa: { tenantId: 't-2', nombre: 'Otra', createdAt: '2026-07-01T00:00:00Z' },
        obras: [{ obraId: 'o-9', estado: 'activa', dotacionDeclarada: 66 }],
        cumplimiento: { empresa: { cumplidos: 5, exigibles: 10 }, obras: {} },
        incidentes: [{ tipo: 'accidente', diasPerdidos: 4 }],
    });

    const g = A.agregadoGlobal([uno, dos], '2026-11-24T06:10:00Z');

    assert.equal(g.tenantId, '#GLOBAL');
    assert.equal(g.empresas, 2);
    assert.equal(g.obras, 2);
    assert.equal(g.masaLaboral.valor, 200, '134 + 66');
    assert.equal(g.cumplimiento.cumplidos, 55, '50 + 5');
    assert.equal(g.cumplimiento.exigibles, 122, '112 + 10');
    assert.equal(g.siniestralidad.accidentes, 2);
    assert.equal(g.siniestralidad.diasPerdidos, 6);
    assert.equal(g.siniestralidad.tasaAccidentabilidad, redondeo((2 / 200) * 100));
});

test('el global no promedia los porcentajes de cada empresa', () => {
    const base = { registros: { porTabla: {}, total: 0 }, obras: { total: 1 }, masaLaboral: { valor: 10 }, personas: {} };
    // 100% sobre 2 ítems y 0% sobre 98: el promedio daría 50%, la suma 2%.
    const g = A.agregadoGlobal([
        { ...base, cumplimiento: { consolidado: { cumplidos: 2, exigibles: 2 } }, siniestralidad: {} },
        { ...base, cumplimiento: { consolidado: { cumplidos: 0, exigibles: 98 } }, siniestralidad: {} },
    ]);
    assert.equal(g.cumplimiento.progreso, 2);
    assert.notEqual(g.cumplimiento.progreso, 50);
});

test('si una sola empresa tiene la masa laboral incompleta, el global queda aproximado', () => {
    const base = {
        cumplimiento: { consolidado: { cumplidos: 1, exigibles: 2 } },
        siniestralidad: {}, registros: { porTabla: {}, total: 0 }, personas: {}, obras: { total: 1 },
    };
    const g = A.agregadoGlobal([
        { ...base, masaLaboral: { valor: 10, aproximada: false } },
        { ...base, masaLaboral: { valor: 5, aproximada: true } },
    ]);
    assert.equal(g.masaLaboral.aproximada, true);
});

test('el global de cero empresas no divide por cero', () => {
    const g = A.agregadoGlobal([]);
    assert.equal(g.empresas, 0);
    assert.equal(g.cumplimiento.progreso, null);
    assert.equal(g.siniestralidad.tasaAccidentabilidad, null);
});

function redondeo(n) { return Math.round(n * 100) / 100; }
