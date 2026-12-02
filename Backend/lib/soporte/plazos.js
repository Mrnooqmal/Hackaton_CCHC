/**
 * Plazos de atención de los tickets de soporte, en horas hábiles de Chile.
 *
 * ── Por qué este módulo tiene su propio calendario ───────────────────────────
 *
 * `lib/utils/fechaChile.js` decide, a propósito y por escrito, NO usar feriados:
 * un calendario desactualizado miente con más confianza que no tenerlo, y para
 * un recordatorio interno el error cae del lado seguro, porque los feriados solo
 * alargan el plazo real.
 *
 * Para un ticket de soporte ese argumento **se invierte**. El plazo no es un
 * recordatorio interno: se le MUESTRA a la constructora como una promesa ("te
 * respondemos antes del lunes a las 10:00"). Si el lunes es feriado, acabamos de
 * prometer por escrito algo que no vamos a cumplir. Acá el calendario importa.
 *
 * El riesgo que `fechaChile.js` señala es real, y se ataja de dos formas:
 *
 *   1. `calendarioCubre()` dice si la fecha cae en un año cargado. Fuera de él,
 *      el cálculo sigue funcionando con fines de semana solamente y lo avisa,
 *      en vez de reventar y dejar sin soporte a quien reporta una falla.
 *   2. `tests/soporte-plazos.test.js` FALLA cuando al calendario le quedan menos
 *      de seis meses de vigencia. El año se agrega cuando lo avisa la suite, no
 *      cuando alguien se acuerda.
 *
 * ── Jornada ──────────────────────────────────────────────────────────────────
 *
 * De 08:00 a 18:00, de lunes a viernes, hora de Chile. Diez horas por día.
 */

const { fechaHoraChile } = require('../utils/fechaChile');

/** Jornada hábil, en hora de Chile. */
const JORNADA_INICIO = 8;
const JORNADA_FIN = 18;
const HORAS_POR_DIA = JORNADA_FIN - JORNADA_INICIO;

/**
 * Feriados legales NACIONALES de Chile, verificados contra feriados.cl y
 * feriadoschilenos.cl (que coinciden en todas las fechas nacionales de estos
 * dos años). No incluye regionales (Morro de Arica, Chillán) ni el feriado
 * bancario del 31 de diciembre, que no es feriado general.
 *
 * Los dos que se trasladan cuando caen martes ya vienen resueltos a la fecha en
 * que se OBSERVAN: en 2027, San Pedro y San Pablo pasa al lunes 28 de junio y el
 * Encuentro de Dos Mundos al lunes 11 de octubre.
 */
const FERIADOS = new Set([
    // ── 2026 ──
    '2026-01-01', // Año Nuevo
    '2026-04-03', // Viernes Santo
    '2026-04-04', // Sábado Santo
    '2026-05-01', // Día Nacional del Trabajo
    '2026-05-21', // Glorias Navales
    '2026-06-21', // Día Nacional de los Pueblos Indígenas
    '2026-06-29', // San Pedro y San Pablo (cae lunes: no se traslada)
    '2026-07-16', // Virgen del Carmen
    '2026-08-15', // Asunción de la Virgen
    '2026-09-18', // Independencia Nacional
    '2026-09-19', // Glorias del Ejército
    '2026-10-12', // Encuentro de Dos Mundos (cae lunes: no se traslada)
    '2026-10-31', // Iglesias Evangélicas y Protestantes
    '2026-11-01', // Todos los Santos
    '2026-12-08', // Inmaculada Concepción
    '2026-12-25', // Navidad

    // ── 2027 ──
    '2027-01-01', // Año Nuevo
    '2027-03-26', // Viernes Santo
    '2027-03-27', // Sábado Santo
    '2027-05-01', // Día Nacional del Trabajo
    '2027-05-21', // Glorias Navales
    '2027-06-21', // Día Nacional de los Pueblos Indígenas
    '2027-06-28', // San Pedro y San Pablo, TRASLADADO del martes 29
    '2027-07-16', // Virgen del Carmen
    '2027-08-15', // Asunción de la Virgen
    // 2027-09-17: las fuentes coinciden en la fecha y discrepan en el nombre
    // ("Feriado Adicional Fiestas Patrias" en feriados.cl, "San Viernes" en
    // feriadoschilenos.cl). Es feriado en las dos, así que se incluye.
    '2027-09-17',
    '2027-09-18', // Independencia Nacional
    '2027-09-19', // Glorias del Ejército
    '2027-10-11', // Encuentro de Dos Mundos, TRASLADADO del martes 12
    '2027-10-31', // Iglesias Evangélicas y Protestantes
    '2027-11-01', // Todos los Santos
    '2027-12-08', // Inmaculada Concepción
    '2027-12-25', // Navidad
]);

/** Años con feriados cargados. Se deriva de la lista: no se escribe aparte. */
const ANIOS_CUBIERTOS = new Set([...FERIADOS].map((f) => f.slice(0, 4)));

/** El último día cubierto por el calendario, para avisar antes de que caduque. */
const HASTA = `${Math.max(...[...ANIOS_CUBIERTOS].map(Number))}-12-31`;

/* ─── Hora de Chile ──────────────────────────────────────────────────────── */

const dosDigitos = (n) => String(n).padStart(2, '0');

/** Partes locales de Chile de un instante. */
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
    // Se redondea al minuto: los segundos no cambian el desfase y arrastrarlos
    // solo agrega error.
    return Math.round((comoUtc - Math.floor(instante.getTime() / 60000) * 60000) / 60000);
}

/**
 * Instante UTC de una hora local de Chile.
 *
 * Dos pasadas porque el desfase depende del instante que se está calculando.
 * Los cambios de hora de Chile ocurren a medianoche, y la jornada va de 08:00 a
 * 18:00, así que ninguna frontera de jornada cae dentro de una transición.
 */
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

/** Sábado o domingo, evaluado en hora de Chile. */
function esFinDeSemana(ymd) {
    // Mediodía UTC evita que el desfase corra el día al convertir.
    const dia = new Date(`${ymd}T12:00:00Z`).getUTCDay();
    return dia === 0 || dia === 6;
}

/** Día hábil: ni fin de semana ni feriado nacional. */
const esDiaHabil = (ymd) => !esFinDeSemana(ymd) && !esFeriado(ymd);

/** El día siguiente, en formato AAAA-MM-DD. */
function diaSiguiente(ymd) {
    const d = new Date(`${ymd}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
}

/**
 * El primer instante hábil igual o posterior a `instante`.
 *
 * Antes de las 08:00 de un día hábil, espera a las 08:00. Después de las 18:00,
 * o en un día no hábil, salta al próximo día hábil a las 08:00.
 */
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
 * Suma `horas` hábiles a un instante y devuelve el ISO del vencimiento.
 *
 * Si el instante de partida cae fuera de la jornada, el reloj empieza a correr
 * al abrir la siguiente: un ticket que entra un sábado a las 11:00 arranca el
 * lunes a las 08:00. La hora de recepción se guarda aparte y no se toca.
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

    // Tope de seguridad: con 10 horas hábiles por día, ni el plazo más largo
    // (40 horas) pasa de una semana. Mil vueltas es tres años de jornadas: si se
    // alcanza, hay un error de programación y es mejor que se vea.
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

/**
 * Las dos preguntas del formulario. El usuario NO elige la prioridad: si se la
 * dejas elegir, todo es P1.
 */
const BLOQUEO = {
    NADIE_TRABAJA: 'nadie_trabaja',     // "No, y creo que nadie más tampoco"
    FUNCION_CAIDA: 'funcion_caida',     // "No, esta función no me deja seguir"
    CON_RODEO: 'con_rodeo',             // "Sí, dando una vuelta más larga"
    SIN_FALLA: 'sin_falla',             // "No hay falla: es una duda o una idea"
};

const ALCANCE = {
    OBRA_COMPLETA: 'obra_completa',
    VARIAS_PERSONAS: 'varias_personas',
    SOLO_YO: 'solo_yo',
};

/**
 * Compromisos por prioridad, en HORAS hábiles.
 *
 * La tabla de soporte mezcla unidades: la respuesta va en horas y la resolución
 * de P2 a P4 en días hábiles. Acá todo se expresa en horas, a diez por jornada,
 * por dos razones: una sola función calcula ambos plazos, y el vencimiento cae a
 * una hora exacta en vez de "al final del día". De paso el plazo queda más
 * estricto para nosotros: dos días hábiles desde el martes a las 10:00 vencen el
 * jueves a las 10:00, no el jueves a las 18:00.
 */
const COMPROMISOS = {
    P1: { respuesta: 3,  resolucion: 12 },
    P2: { respuesta: 6,  resolucion: 2 * HORAS_POR_DIA },
    P3: { respuesta: 8,  resolucion: 3 * HORAS_POR_DIA },
    P4: { respuesta: 12, resolucion: 4 * HORAS_POR_DIA },
};

/**
 * Deriva la prioridad de las dos respuestas.
 *
 * P1 exige las dos cosas: que nadie pueda trabajar Y que alcance a la obra
 * completa. Es la definición de la tabla de soporte ("el sistema no se puede
 * usar... afecta a toda la empresa o a una obra completa y detiene el trabajo").
 * Un bloqueo total que afecta a una sola persona es grave, pero no detiene una
 * obra: es P2.
 */
function prioridadDe({ bloqueo, alcance } = {}) {
    if (bloqueo === BLOQUEO.SIN_FALLA) return 'P4';
    if (bloqueo === BLOQUEO.CON_RODEO) return 'P3';
    if (bloqueo === BLOQUEO.NADIE_TRABAJA) {
        return alcance === ALCANCE.OBRA_COMPLETA ? 'P1' : 'P2';
    }
    if (bloqueo === BLOQUEO.FUNCION_CAIDA) return 'P2';
    // Una respuesta que no está en el catálogo no puede terminar siendo P4 en
    // silencio: se trata como falla con alternativa, que es el medio.
    return 'P3';
}

/**
 * Los dos vencimientos de un ticket, calculados una vez al recibirlo.
 *
 * Se GUARDAN, no se recalculan al leer: es el mismo criterio de `recibidaEl` en
 * las solicitudes de derechos. Si mañana cambia la jornada o se corrige un
 * feriado, los tickets ya recibidos conservan el plazo que se les prometió.
 */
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
        // Verdadero cuando el plazo cruzó un año sin feriados cargados: el
        // vencimiento puede quedar antes de lo que corresponde.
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
