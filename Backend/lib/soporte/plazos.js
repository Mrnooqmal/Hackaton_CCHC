// Plazos de atención de los tickets de soporte, en horas hábiles de Chile.
// Jornada, calendario propio y derivación de prioridad: docs/soporte-tickets.md.

const { fechaHoraChile } = require('../utils/fechaChile');

const JORNADA_INICIO = 8;
const JORNADA_FIN = 18;
const HORAS_POR_DIA = JORNADA_FIN - JORNADA_INICIO;

// Feriados legales nacionales. El nombre al lado de cada fecha es deliberado:
// sin él la lista no se puede revisar en un diff (docs/soporte-tickets.md §4).
const FERIADOS = new Set([
    '2026-01-01', // Año Nuevo
    '2026-04-03', // Viernes Santo
    '2026-04-04', // Sábado Santo
    '2026-05-01', // Día Nacional del Trabajo
    '2026-05-21', // Glorias Navales
    '2026-06-21', // Día Nacional de los Pueblos Indígenas
    '2026-06-29', // San Pedro y San Pablo (lunes: no se traslada)
    '2026-07-16', // Virgen del Carmen
    '2026-08-15', // Asunción de la Virgen
    '2026-09-18', // Independencia Nacional
    '2026-09-19', // Glorias del Ejército
    '2026-10-12', // Encuentro de Dos Mundos (lunes: no se traslada)
    '2026-10-31', // Iglesias Evangélicas y Protestantes
    '2026-11-01', // Todos los Santos
    '2026-12-08', // Inmaculada Concepción
    '2026-12-25', // Navidad

    '2027-01-01', // Año Nuevo
    '2027-03-26', // Viernes Santo
    '2027-03-27', // Sábado Santo
    '2027-05-01', // Día Nacional del Trabajo
    '2027-05-21', // Glorias Navales
    '2027-06-21', // Día Nacional de los Pueblos Indígenas
    '2027-06-28', // San Pedro y San Pablo, trasladado del martes 29
    '2027-07-16', // Virgen del Carmen
    '2027-08-15', // Asunción de la Virgen
    '2027-09-17', // Feriado adicional de Fiestas Patrias
    '2027-09-18', // Independencia Nacional
    '2027-09-19', // Glorias del Ejército
    '2027-10-11', // Encuentro de Dos Mundos, trasladado del martes 12
    '2027-10-31', // Iglesias Evangélicas y Protestantes
    '2027-11-01', // Todos los Santos
    '2027-12-08', // Inmaculada Concepción
    '2027-12-25', // Navidad
]);

const ANIOS_CUBIERTOS = new Set([...FERIADOS].map((f) => f.slice(0, 4)));

/** Último día cubierto por el calendario. */
const HASTA = `${Math.max(...[...ANIOS_CUBIERTOS].map(Number))}-12-31`;

/* ─── Hora de Chile ──────────────────────────────────────────────────────── */

const dosDigitos = (n) => String(n).padStart(2, '0');

function partes(instante) {
    const { fecha, horario } = fechaHoraChile(instante);
    const [hh, mm] = horario.split(':').map(Number);
    return { ymd: fecha, hora: hh, minuto: mm };
}

/** Desfase de Chile respecto de UTC en ese instante, en minutos. */
function desfaseMin(instante) {
    const { ymd, hora, minuto } = partes(instante);
    const [a, m, d] = ymd.split('-').map(Number);
    const comoUtc = Date.UTC(a, m - 1, d, hora, minuto, 0);
    return Math.round((comoUtc - Math.floor(instante.getTime() / 60000) * 60000) / 60000);
}

/** Instante UTC de una hora local de Chile. */
function instanteChile(ymd, hora, minuto = 0) {
    const aprox = new Date(`${ymd}T${dosDigitos(hora)}:${dosDigitos(minuto)}:00Z`);
    const uno = desfaseMin(aprox);
    const real = new Date(aprox.getTime() - uno * 60000);
    const dos = desfaseMin(real);
    return dos === uno ? real : new Date(aprox.getTime() - dos * 60000);
}

/* ─── Días hábiles ───────────────────────────────────────────────────────── */

/** ¿El calendario de feriados cubre esta fecha? */
const calendarioCubre = (instante) => ANIOS_CUBIERTOS.has(partes(instante).ymd.slice(0, 4));

const esFeriado = (ymd) => FERIADOS.has(ymd);

function esFinDeSemana(ymd) {
    // Mediodía UTC: evita que el desfase corra el día al convertir.
    const dia = new Date(`${ymd}T12:00:00Z`).getUTCDay();
    return dia === 0 || dia === 6;
}

const esDiaHabil = (ymd) => !esFinDeSemana(ymd) && !esFeriado(ymd);

function diaSiguiente(ymd) {
    const d = new Date(`${ymd}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
}

/** El primer instante hábil igual o posterior a `instante`. */
function proximoHabil(instante) {
    let { ymd, hora, minuto } = partes(instante);
    if (esDiaHabil(ymd)) {
        if (hora < JORNADA_INICIO) return instanteChile(ymd, JORNADA_INICIO);
        if (hora < JORNADA_FIN) return new Date(instanteChile(ymd, hora, minuto).getTime());
    }
    do { ymd = diaSiguiente(ymd); } while (!esDiaHabil(ymd));
    return instanteChile(ymd, JORNADA_INICIO);
}

/* ─── La cuenta ──────────────────────────────────────────────────────────── */

/**
 * Suma `horas` hábiles a un instante.
 *
 * @returns {{ vence: string, fueraDeCalendario: boolean }}
 */
function sumarHorasHabiles(desde, horas) {
    const inicio = desde instanceof Date ? new Date(desde) : new Date(desde);
    if (Number.isNaN(inicio.getTime())) throw new Error('fecha inválida');
    const cantidad = Number(horas);
    if (!Number.isFinite(cantidad) || cantidad < 0) throw new Error('horas inválidas');

    let cursor = proximoHabil(inicio);
    let restantes = Math.round(cantidad * 60);
    let fueraDeCalendario = !calendarioCubre(cursor);

    // Mil vueltas son tres años de jornadas: si se alcanza, hay un error de
    // programación y es mejor que se vea.
    for (let vuelta = 0; vuelta < 1000; vuelta++) {
        if (restantes === 0) return { vence: cursor.toISOString(), fueraDeCalendario };
        const { ymd } = partes(cursor);
        const cierre = instanteChile(ymd, JORNADA_FIN);
        const disponibles = Math.round((cierre.getTime() - cursor.getTime()) / 60000);
        if (disponibles >= restantes) {
            const vence = new Date(cursor.getTime() + restantes * 60000);
            return { vence: vence.toISOString(), fueraDeCalendario };
        }
        restantes -= disponibles;
        cursor = proximoHabil(new Date(cierre.getTime() + 60000));
        if (!calendarioCubre(cursor)) fueraDeCalendario = true;
    }
    throw new Error('no se pudo calcular el plazo');
}

/* ─── Prioridad y compromisos ────────────────────────────────────────────── */

const BLOQUEO = {
    NADIE_TRABAJA: 'nadie_trabaja',
    FUNCION_CAIDA: 'funcion_caida',
    CON_RODEO: 'con_rodeo',
    SIN_FALLA: 'sin_falla',
};

const ALCANCE = {
    OBRA_COMPLETA: 'obra_completa',
    VARIAS_PERSONAS: 'varias_personas',
    SOLO_YO: 'solo_yo',
};

/** Compromisos por prioridad, en horas hábiles. */
const COMPROMISOS = {
    P1: { respuesta: 3,  resolucion: 12 },
    P2: { respuesta: 6,  resolucion: 2 * HORAS_POR_DIA },
    P3: { respuesta: 8,  resolucion: 3 * HORAS_POR_DIA },
    P4: { respuesta: 12, resolucion: 4 * HORAS_POR_DIA },
};

/** Deriva la prioridad de las dos respuestas del formulario. */
function prioridadDe({ bloqueo, alcance } = {}) {
    if (bloqueo === BLOQUEO.SIN_FALLA) return 'P4';
    if (bloqueo === BLOQUEO.CON_RODEO) return 'P3';
    if (bloqueo === BLOQUEO.NADIE_TRABAJA) {
        return alcance === ALCANCE.OBRA_COMPLETA ? 'P1' : 'P2';
    }
    if (bloqueo === BLOQUEO.FUNCION_CAIDA) return 'P2';
    return 'P3';
}

/** Los dos vencimientos de un ticket, calculados una vez al recibirlo. */
function compromisosDe(prioridad, recibidoEl = new Date()) {
    const tabla = COMPROMISOS[prioridad];
    if (!tabla) throw new Error(`prioridad desconocida: ${prioridad}`);
    const respuesta = sumarHorasHabiles(recibidoEl, tabla.respuesta);
    const resolucion = sumarHorasHabiles(recibidoEl, tabla.resolucion);
    return {
        venceRespuesta: respuesta.vence,
        venceResolucion: resolucion.vence,
        horasRespuesta: tabla.respuesta,
        horasResolucion: tabla.resolucion,
        fueraDeCalendario: respuesta.fueraDeCalendario || resolucion.fueraDeCalendario,
    };
}

module.exports = {
    JORNADA_INICIO, JORNADA_FIN, HORAS_POR_DIA,
    FERIADOS, ANIOS_CUBIERTOS, HASTA,
    BLOQUEO, ALCANCE, COMPROMISOS,
    calendarioCubre, esDiaHabil, esFeriado, proximoHabil, instanteChile,
    sumarHorasHabiles, prioridadDe, compromisosDe,
};
