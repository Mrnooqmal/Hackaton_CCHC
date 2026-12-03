// Cálculo de los agregados que mira la consola: docs/consola-agregados.md.
// Función pura: recibe proyecciones sin datos personales y devuelve números.

const { fechaHoraChile } = require('../utils/fechaChile');

const GLOBAL = '#GLOBAL';

const mesDe = (iso) => (typeof iso === 'string' && iso.length >= 7 ? iso.slice(0, 7) : null);

/** Entero o `null`. Nunca 0 por un dato ausente: `0` se lee como un hecho. */
function entero(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : null;
}

const redondear = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Cuenta por el valor que devuelve `clave`, salteando los nulos. */
function contarPor(lista, clave) {
    const acc = {};
    for (const it of lista || []) {
        const k = clave(it);
        if (k === null || k === undefined) continue;
        acc[k] = (acc[k] || 0) + 1;
    }
    return acc;
}

/* ─── Personas ───────────────────────────────────────────────────────────── */

function dePersonas(personas = []) {
    const activas = personas.filter((p) => p.estado !== 'inactivo');
    const conAcceso = personas.filter((p) => Boolean(p.ultimoAcceso)).length;
    return {
        total: personas.length,
        activas: activas.length,
        porRol: contarPor(personas, (p) => p.rol || 'sin_rol'),
        conAcceso,
        nuncaAccedieron: personas.length - conAcceso,
        altasPorMes: contarPor(personas, (p) => mesDe(p.createdAt)),
    };
}

/* ─── Obras y masa laboral ───────────────────────────────────────────────── */

/**
 * La masa laboral sale de la dotación declarada de cada obra. Si alguna no la
 * declara, el total se marca aproximado en vez de suponer un número.
 */
function deObras(obras = []) {
    const activas = obras.filter((o) => o.estado !== 'cerrada' && o.estado !== 'inactiva');
    const dotaciones = obras.map((o) => entero(o.dotacionDeclarada));
    const sinDotacion = dotaciones.filter((d) => d === null).length;
    const declarada = dotaciones.filter((d) => d !== null).reduce((a, b) => a + b, 0);
    return {
        total: obras.length,
        activas: activas.length,
        conDotacion: obras.length - sinDotacion,
        sinDotacion,
        dotacionDeclarada: declarada,
    };
}

/**
 * Una sola masa laboral por empresa, con su origen, para que no haya dos cifras
 * distintas con el mismo nombre en el documento.
 *
 * Manda la suma de las dotaciones de las obras: la mantiene quien administra cada
 * obra. Si ninguna la declara se cae a `cantidadTrabajadores` de la ficha, y se
 * dice de dónde salió.
 */
function masaLaboralDe(obrasAgg, empresa = {}) {
    if (obrasAgg.dotacionDeclarada > 0) {
        return {
            valor: obrasAgg.dotacionDeclarada,
            origen: 'obras',
            aproximada: obrasAgg.sinDotacion > 0,
            obrasSinDeclarar: obrasAgg.sinDotacion,
        };
    }
    const deLaFicha = entero(empresa.cantidadTrabajadores);
    return {
        valor: deLaFicha,
        origen: deLaFicha === null ? 'ninguno' : 'ficha',
        // Siempre aproximada: la ficha es un número que se declaró al dar de alta
        // la empresa y nadie mantiene.
        aproximada: deLaFicha !== null,
        obrasSinDeclarar: obrasAgg.sinDotacion,
    };
}

/* ─── Cumplimiento ───────────────────────────────────────────────────────── */

/**
 * Consolida sumando ítems, no promediando porcentajes: promediar le daría a una
 * oficina de 12 personas el mismo peso que a una obra de 134.
 *
 * `cumplimiento` llega del motor del servidor tal cual; acá solo se suma.
 */
function deCumplimiento(cumplimiento = {}) {
    const ambitos = [
        ...(cumplimiento.empresa ? [cumplimiento.empresa] : []),
        ...Object.values(cumplimiento.obras || {}),
    ];
    let cumplidos = 0;
    let exigibles = 0;
    for (const a of ambitos) {
        cumplidos += entero(a?.cumplidos) || 0;
        exigibles += entero(a?.exigibles) || 0;
    }
    return {
        empresa: cumplimiento.empresa || null,
        obras: cumplimiento.obras || {},
        consolidado: {
            cumplidos,
            exigibles,
            // Sin exigibles no hay porcentaje que informar: `null`, no 0.
            progreso: exigibles > 0 ? redondear((cumplidos / exigibles) * 100, 1) : null,
        },
    };
}

/* ─── Volumen de registros ───────────────────────────────────────────────── */

/**
 * Conteos por tabla y por mes. `registros` es { TABLA: [{ createdAt }] }: cada
 * consulta proyectó solo la fecha, así que acá no hay nada que no sea un conteo.
 */
function deRegistros(registros = {}) {
    const porTabla = {};
    const porMes = {};
    let total = 0;

    for (const [tabla, items] of Object.entries(registros)) {
        const lista = items || [];
        porTabla[tabla] = lista.length;
        total += lista.length;
        for (const it of lista) {
            const m = mesDe(it.createdAt || it.fecha);
            if (!m) continue;
            porMes[m] = porMes[m] || {};
            porMes[m][tabla] = (porMes[m][tabla] || 0) + 1;
        }
    }
    return { total, porTabla, porMes };
}

/* ─── Siniestralidad ─────────────────────────────────────────────────────── */

/**
 * Las tres tasas de la Ley 16.744, sobre los totales del período y no como
 * promedio de las mensuales. Mismas fórmulas que incidents.repository.
 */
function deSiniestralidad(incidentes = [], masaLaboral = null) {
    const accidentes = incidentes.filter((i) => i.tipo === 'accidente');
    const diasPerdidos = accidentes.reduce((s, a) => s + (entero(a.diasPerdidos) || 0), 0);
    const masa = entero(masaLaboral);
    const horasTrabajadas = masa !== null ? masa * 8 * 22 : null;

    return {
        accidentes: accidentes.length,
        diasPerdidos,
        porTipo: contarPor(incidentes, (i) => i.tipo || 'sin_tipo'),
        porGravedad: contarPor(accidentes, (a) => a.gravedad || 'sin_gravedad'),
        masaLaboral: masa,
        // Sin masa laboral las tasas no existen; no se devuelven en 0, que se
        // leería como "no hay accidentes".
        tasaAccidentabilidad: masa > 0 ? redondear((accidentes.length / masa) * 100) : null,
        siniestralidad: masa > 0 ? redondear((diasPerdidos / masa) * 100) : null,
        tasaFrecuencia: horasTrabajadas > 0
            ? redondear((accidentes.length / horasTrabajadas) * 1000000)
            : null,
    };
}

/* ─── Actividad ──────────────────────────────────────────────────────────── */

const minimo = (lista) => (lista.length ? lista.reduce((a, b) => (a < b ? a : b)) : null);
const maximo = (lista) => (lista.length ? lista.reduce((a, b) => (a > b ? a : b)) : null);

/**
 * Período de uso y distribución horaria de las firmas, en hora de Chile.
 *
 * La hora importa: en la marcha blanca el 27% de las firmas cae entre 08:00 y
 * 09:00, porque se firma en la charla de cinco minutos antes de entrar a la obra.
 */
function deActividad({ registros = {}, personas = [], empresa = {} } = {}) {
    const fechas = Object.values(registros)
        .flat()
        .map((it) => it?.createdAt || it?.fecha)
        .filter((f) => typeof f === 'string' && f.length >= 10);

    const accesos = personas.map((p) => p.ultimoAcceso).filter(Boolean);
    const firmas = registros.SIGNATURES_TABLE || [];

    const porHora = {};
    for (const f of firmas) {
        const iso = f?.createdAt;
        if (typeof iso !== 'string' || Number.isNaN(new Date(iso).getTime())) continue;
        const hh = fechaHoraChile(iso).horario.slice(0, 2);
        porHora[hh] = (porHora[hh] || 0) + 1;
    }

    return {
        creadaEl: empresa.createdAt || null,
        primerRegistro: minimo(fechas),
        ultimoRegistro: maximo(fechas),
        ultimoAcceso: maximo(accesos),
        firmasPorHora: porHora,
    };
}

/* ─── El documento ───────────────────────────────────────────────────────── */

/**
 * Agregado de una empresa. Todo lo que entra son proyecciones sin datos
 * personales; todo lo que sale son conteos.
 */
function agregadoDeEmpresa({
    empresa = {},
    personas = [],
    obras = [],
    registros = {},
    incidentes = [],
    cumplimiento = {},
    calculadoEl = new Date().toISOString(),
} = {}) {
    const obrasAgg = deObras(obras);
    const masaLaboral = masaLaboralDe(obrasAgg, empresa);

    return {
        tenantId: empresa.tenantId,
        empresa: empresa.nombre || null,
        calculadoEl,
        personas: dePersonas(personas),
        obras: obrasAgg,
        masaLaboral,
        cumplimiento: deCumplimiento(cumplimiento),
        registros: deRegistros(registros),
        siniestralidad: deSiniestralidad(incidentes, masaLaboral.valor),
        actividad: deActividad({ registros, personas, empresa }),
    };
}

/**
 * Totales entre empresas. Suma ítems y conteos; las tasas se recalculan sobre
 * los totales, nunca promediando las de cada empresa.
 */
function agregadoGlobal(agregados = [], calculadoEl = new Date().toISOString()) {
    const suma = (f) => agregados.reduce((a, x) => a + (f(x) || 0), 0);

    const cumplidos = suma((a) => a.cumplimiento?.consolidado?.cumplidos);
    const exigibles = suma((a) => a.cumplimiento?.consolidado?.exigibles);
    const accidentes = suma((a) => a.siniestralidad?.accidentes);
    const diasPerdidos = suma((a) => a.siniestralidad?.diasPerdidos);
    const masa = suma((a) => a.masaLaboral?.valor);
    const aproximada = agregados.some((a) => a.masaLaboral?.aproximada);

    const porTabla = {};
    for (const a of agregados) {
        for (const [t, n] of Object.entries(a.registros?.porTabla || {})) {
            porTabla[t] = (porTabla[t] || 0) + n;
        }
    }

    return {
        tenantId: GLOBAL,
        calculadoEl,
        empresas: agregados.length,
        personas: suma((a) => a.personas?.total),
        personasConAcceso: suma((a) => a.personas?.conAcceso),
        obras: suma((a) => a.obras?.total),
        masaLaboral: { valor: masa, aproximada },
        cumplimiento: {
            cumplidos,
            exigibles,
            progreso: exigibles > 0 ? redondear((cumplidos / exigibles) * 100, 1) : null,
        },
        siniestralidad: {
            accidentes,
            diasPerdidos,
            tasaAccidentabilidad: masa > 0 ? redondear((accidentes / masa) * 100) : null,
            siniestralidad: masa > 0 ? redondear((diasPerdidos / masa) * 100) : null,
        },
        registros: { total: suma((a) => a.registros?.total), porTabla },
    };
}

module.exports = {
    GLOBAL,
    agregadoDeEmpresa, agregadoGlobal,
    dePersonas, deObras, masaLaboralDe, deCumplimiento, deRegistros, deSiniestralidad, deActividad,
    entero, mesDe,
};
