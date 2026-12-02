// Plazos de atención de los tickets de soporte.
//
// Lo que se fija acá es lo que la constructora VE como promesa: "te respondemos
// antes del lunes a las 10:00". Un error de cálculo no es un error de pantalla,
// es una promesa incumplida por escrito durante la marcha blanca.
//
// Dos garantías mandan sobre el resto:
//
//   1. La prioridad la deriva el servidor de dos preguntas. Si el usuario
//      pudiera elegirla, todo sería P1 y la tabla de plazos no significaría nada.
//   2. El plazo respeta jornada, fin de semana y feriado. Las tres cosas, no dos.
//
// Y una prueba distinta de las demás: `el calendario de feriados no está por
// caducar` falla cuando quedan menos de seis meses cargados. El año nuevo se
// agrega cuando lo avisa la suite, no cuando alguien se acuerda — que es
// exactamente el riesgo que `lib/utils/fechaChile.js` documenta al decidir no
// tener calendario.

const test = require('node:test');
const assert = require('node:assert/strict');

const { fechaHoraChile } = require('../lib/utils/fechaChile');
const P = require('../lib/soporte/plazos');

/** Lectura humana en hora de Chile: `AAAA-MM-DD HH:MM`. */
const enChile = (iso) => {
    const { fecha, horario } = fechaHoraChile(iso);
    return `${fecha} ${horario.slice(0, 5)}`;
};

/** Instante UTC a partir de una hora local de Chile, para escribir los casos. */
const chile = (ymd, hora, minuto = 0) => P.instanteChile(ymd, hora, minuto).toISOString();

const vence = (desde, horas) => enChile(P.sumarHorasHabiles(desde, horas).vence);

/* ─── La jornada ─────────────────────────────────────────────────────────── */

test('dentro de la jornada, el plazo cae el mismo día', () => {
    // Martes 17 de noviembre de 2026, 10:00. Seis horas hábiles: 16:00.
    assert.equal(vence(chile('2026-11-17', 10), 6), '2026-11-17 16:00');
});

test('el plazo que no cabe en el día sigue a la mañana siguiente', () => {
    // Lunes 08:00 + 12 horas: diez el lunes (08:00 a 18:00) y dos el martes.
    assert.equal(vence(chile('2026-11-16', 8), 12), '2026-11-17 10:00');
});

test('lo que entra después del cierre empieza a correr al abrir', () => {
    // Martes 20:00: el reloj no corre de noche. Arranca el miércoles a las 08:00.
    assert.equal(vence(chile('2026-11-17', 20), 3), '2026-11-18 11:00');
});

test('lo que entra antes de abrir espera a las 08:00, no cuenta la madrugada', () => {
    assert.equal(vence(chile('2026-11-17', 6), 2), '2026-11-17 10:00');
});

/* ─── Fin de semana ──────────────────────────────────────────────────────── */

test('el viernes por la tarde se completa el lunes', () => {
    // Viernes 17:00: una hora el viernes y cinco el lunes.
    assert.equal(vence(chile('2026-11-20', 17), 6), '2026-11-23 13:00');
});

test('lo que entra el sábado arranca el lunes a las 08:00', () => {
    assert.equal(vence(chile('2026-11-21', 11), 3), '2026-11-23 11:00');
});

/* ─── Feriados: la razón de ser de este módulo ───────────────────────────── */

test('el plazo salta un feriado nacional', () => {
    // Jueves 24 de diciembre 17:00. El viernes 25 es Navidad y después cae fin
    // de semana: una hora el jueves y dos el lunes 28.
    assert.equal(vence(chile('2026-12-24', 17), 3), '2026-12-28 10:00');
});

test('el plazo salta un feriado trasladado', () => {
    // En 2027 San Pedro y San Pablo cae martes 29 y se observa el LUNES 28.
    // Un ticket del viernes 25 a las 17:00 no vence el lunes: vence el martes.
    assert.equal(P.esFeriado('2027-06-28'), true, 'el traslado de San Pedro no está cargado');
    assert.equal(P.esFeriado('2027-06-29'), false, 'el 29 no es feriado ese año: se trasladó');
    assert.equal(vence(chile('2027-06-25', 17), 3), '2027-06-29 10:00');
});

test('el Viernes Santo es feriado y el calendario lo sabe', () => {
    assert.equal(P.esDiaHabil('2026-04-03'), false, 'Viernes Santo 2026');
    assert.equal(P.esDiaHabil('2027-03-26'), false, 'Viernes Santo 2027');
});

test('una semana con feriado en medio corre el plazo un día', () => {
    // Martes 8 de diciembre de 2026 es Inmaculada Concepción. Un ticket del
    // lunes 7 a las 14:00 con 12 horas: cuatro el lunes, y las ocho restantes
    // NO el martes (feriado) sino el miércoles.
    assert.equal(P.esFeriado('2026-12-08'), true);
    assert.equal(vence(chile('2026-12-07', 14), 12), '2026-12-09 16:00');
});

/* ─── Cambio de hora ─────────────────────────────────────────────────────── */

test('el cambio de hora no corre los plazos', () => {
    // Chile cambia la hora a medianoche, y la jornada va de 08:00 a 18:00, así
    // que ninguna frontera de jornada cae dentro de una transición. Se comprueba
    // con los dos cambios de 2026, en horas de reloj LOCAL: si el cálculo se
    // hiciera en UTC, estos plazos saldrían corridos una hora.

    // Termina el horario de verano el domingo 5 de abril. Jueves 2 a las 16:00
    // más cuatro horas: dos el jueves, el viernes 3 es Viernes Santo, y las dos
    // que faltan caen el lunes 6 ya con el reloj cambiado.
    assert.equal(vence(chile('2026-04-02', 16), 4), '2026-04-06 10:00');

    // Empieza el horario de verano el domingo 6 de septiembre. Viernes 4 a las
    // 16:00 más cuatro horas: dos el viernes y dos el lunes 7.
    assert.equal(vence(chile('2026-09-04', 16), 4), '2026-09-07 10:00');
});

/* ─── La prioridad la deriva el servidor ─────────────────────────────────── */

test('P1 exige las dos cosas: nadie puede trabajar Y es toda la obra', () => {
    const { BLOQUEO, ALCANCE } = P;
    assert.equal(P.prioridadDe({ bloqueo: BLOQUEO.NADIE_TRABAJA, alcance: ALCANCE.OBRA_COMPLETA }), 'P1');
    // Un bloqueo total que afecta a una sola persona es grave, pero no detiene
    // una obra. Si esto fuera P1, cada contraseña olvidada sería una emergencia.
    assert.equal(P.prioridadDe({ bloqueo: BLOQUEO.NADIE_TRABAJA, alcance: ALCANCE.SOLO_YO }), 'P2');
    assert.equal(P.prioridadDe({ bloqueo: BLOQUEO.NADIE_TRABAJA, alcance: ALCANCE.VARIAS_PERSONAS }), 'P2');
});

test('cada respuesta del formulario cae en la prioridad que le toca', () => {
    const { BLOQUEO, ALCANCE } = P;
    assert.equal(P.prioridadDe({ bloqueo: BLOQUEO.FUNCION_CAIDA, alcance: ALCANCE.OBRA_COMPLETA }), 'P2');
    assert.equal(P.prioridadDe({ bloqueo: BLOQUEO.CON_RODEO, alcance: ALCANCE.OBRA_COMPLETA }), 'P3');
    assert.equal(P.prioridadDe({ bloqueo: BLOQUEO.SIN_FALLA, alcance: ALCANCE.SOLO_YO }), 'P4');
});

test('una respuesta inventada no termina siendo P4 en silencio', () => {
    // P4 es el cajón de las dudas: un valor que no está en el catálogo no puede
    // caer ahí, porque sería la forma de que una falla se trate como consulta.
    for (const bloqueo of ['', null, undefined, 'urgentisimo', 'P1']) {
        const p = P.prioridadDe({ bloqueo, alcance: 'obra_completa' });
        assert.notEqual(p, 'P4', `"${bloqueo}" se trató como duda`);
        assert.ok(['P1', 'P2', 'P3'].includes(p));
    }
});

/* ─── Los compromisos que se guardan ─────────────────────────────────────── */

test('los dos vencimientos se calculan al recibir, y el de resolución es posterior', () => {
    const recibido = chile('2026-11-17', 9);
    for (const prioridad of ['P1', 'P2', 'P3', 'P4']) {
        const c = P.compromisosDe(prioridad, recibido);
        assert.ok(c.venceRespuesta, `${prioridad} sin plazo de respuesta`);
        assert.ok(c.venceResolucion, `${prioridad} sin plazo de resolución`);
        assert.ok(Date.parse(c.venceResolucion) > Date.parse(c.venceRespuesta),
            `${prioridad}: la resolución no puede vencer antes que la respuesta`);
        assert.ok(Date.parse(c.venceRespuesta) > Date.parse(recibido),
            `${prioridad}: el plazo no puede vencer antes de recibirlo`);
    }
});

test('los plazos de la tabla de soporte son los que se aplican', () => {
    // Si alguien cambia la tabla, que sea a propósito: estos números son los que
    // se le prometen por escrito a la constructora.
    assert.deepEqual(P.COMPROMISOS.P1, { respuesta: 3, resolucion: 12 });
    assert.deepEqual(P.COMPROMISOS.P2, { respuesta: 6, resolucion: 20 });
    assert.deepEqual(P.COMPROMISOS.P3, { respuesta: 8, resolucion: 30 });
    assert.deepEqual(P.COMPROMISOS.P4, { respuesta: 12, resolucion: 40 });
    assert.equal(P.JORNADA_INICIO, 8);
    assert.equal(P.JORNADA_FIN, 18);
});

test('una prioridad desconocida no produce un plazo cualquiera', () => {
    assert.throws(() => P.compromisosDe('P9', new Date()), /prioridad desconocida/);
});

/* ─── El calendario no puede caducar en silencio ─────────────────────────── */

test('el calendario de feriados no está por caducar', () => {
    // Esta prueba es el mantenimiento del calendario. Falla seis meses antes de
    // que se acabe, con tiempo para cargar el año siguiente. Sin ella, el
    // calendario envejece sin que nadie lo note y los plazos se calculan como si
    // no hubiera feriados: justo lo que fechaChile.js advierte.
    const seisMeses = new Date(Date.now() + 182 * 86400000).toISOString().slice(0, 10);
    assert.ok(P.HASTA >= seisMeses,
        `el calendario llega hasta ${P.HASTA} y faltan menos de seis meses: `
        + 'carga los feriados del año siguiente en lib/soporte/plazos.js');
});

test('fuera del calendario el plazo se sigue calculando, y lo avisa', () => {
    // Un ticket no puede fallar porque el calendario esté viejo: quien reporta
    // una falla se quedaría sin canal justo cuando lo necesita.
    const lejos = '2032-03-02T13:00:00Z';
    const r = P.sumarHorasHabiles(lejos, 3);
    assert.ok(r.vence, 'dejó de calcular fuera del calendario');
    assert.equal(r.fueraDeCalendario, true, 'no avisó que el plazo salió del calendario');
    assert.equal(P.calendarioCubre(new Date(lejos)), false);
    assert.equal(P.calendarioCubre(new Date(chile('2026-11-17', 10))), true);
});

test('el calendario solo trae feriados nacionales, sin regionales ni bancarios', () => {
    // Los regionales (Morro de Arica, Chillán) no aplican a todas las obras, y
    // el del 31 de diciembre es bancario, no general. Incluirlos alargaría
    // plazos que sí corren.
    for (const ajeno of ['2026-06-07', '2026-08-20', '2026-12-31', '2027-12-31']) {
        assert.equal(P.esFeriado(ajeno), false, `${ajeno} no es feriado nacional`);
    }
});

test('ningún feriado cargado cae en fin de semana sin razón', () => {
    // No es un error que un feriado caiga sábado o domingo, pero sí lo sería que
    // la lista estuviera corrida un día. Se comprueba que los que deben caer en
    // día de semana, caen.
    for (const [ymd, dia] of [['2026-12-25', 5], ['2026-09-18', 5], ['2027-06-28', 1], ['2027-10-11', 1]]) {
        const real = new Date(`${ymd}T12:00:00Z`).getUTCDay();
        assert.equal(real, dia, `${ymd} no cae en el día esperado: la lista puede estar corrida`);
    }
});
