/**
 * Estados de un ticket de soporte. Ver docs/soporte-tickets.md.
 *
 * Son tres y no mas, a proposito: cada uno significa algo que se puede
 * verificar, y pocos estados es lo que hace que se mantengan al dia. Un estado
 * que nadie mantiene miente, y por eso la pantalla del usuario no mostraba
 * ninguno hasta que existio el panel que los mantiene.
 */

const ESTADOS = {
    RECIBIDO: 'recibido',
    EN_CURSO: 'en_curso',
    RESUELTO: 'resuelto',
};

/** Lo que ve quien reporto. No dice "abierto": dice si alguien lo esta mirando. */
const ETIQUETA = {
    [ESTADOS.RECIBIDO]: 'Recibido',
    [ESTADOS.EN_CURSO]: 'En curso',
    [ESTADOS.RESUELTO]: 'Resuelto',
};

/**
 * A donde puede pasar cada estado.
 *
 * `resuelto` vuelve a `en_curso` a proposito: un ticket que se cerro y el
 * problema seguia tiene que poder reabrirse sin inventar un ticket nuevo, que
 * es como se pierde el historial de algo que paso dos veces.
 */
const TRANSICIONES = {
    [ESTADOS.RECIBIDO]: [ESTADOS.EN_CURSO, ESTADOS.RESUELTO],
    [ESTADOS.EN_CURSO]: [ESTADOS.RESUELTO],
    [ESTADOS.RESUELTO]: [ESTADOS.EN_CURSO],
};

const esEstado = (v) => Object.values(ESTADOS).includes(v);

/** `null` si la transicion vale; si no, el motivo, para responderlo. */
function motivoSiNoPuede(desde, hacia) {
    if (!esEstado(hacia)) return `«${hacia}» no es un estado`;
    if (!esEstado(desde)) return `el ticket tiene un estado desconocido («${desde}»)`;
    if (desde === hacia) return `el ticket ya está en «${ETIQUETA[hacia]}»`;
    if (!TRANSICIONES[desde].includes(hacia)) return `no se puede pasar de «${ETIQUETA[desde]}» a «${ETIQUETA[hacia]}»`;
    return null;
}

/** Solo `resuelto` cierra: de ahi cuelga el plazo de conservacion. */
const cierra = (estado) => estado === ESTADOS.RESUELTO;

module.exports = { ESTADOS, ETIQUETA, TRANSICIONES, esEstado, motivoSiNoPuede, cierra };
