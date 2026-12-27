const {
    estaCerrado, esHallazgo, pendientesDeCierre, papelesRequeridos, avanceDelCaso, tieneInforme, hayTexto, hayLista,
    MAX_COMENTARIO_CIERRE,
} = require('./casos');

const sinNumero = (m) => m?.numero === undefined || m?.numero === null || m?.numero === '';
function conMedidasNumeradas(inc) {
    const medidas = inc?.medidasCorrectivas;
    if (!Array.isArray(medidas) || !medidas.some((m) => m && typeof m === 'object' && sinNumero(m))) return inc;
    let siguiente = medidas.reduce((mayor, m) => Math.max(mayor, Number(m?.numero) || 0), 0);
    return { ...inc, medidasCorrectivas: medidas.map((m) => (m && typeof m === 'object' && sinNumero(m) ? { ...m, numero: ++siguiente } : m)) };
}

function conVistoPor(inc) {
    if (!inc || Array.isArray(inc.viewedBy)) return inc;
    const v = inc.viewedBy;
    return { ...inc, viewedBy: v instanceof Set ? [...v] : [] };
}

const INVESTIGADORES_ANTERIORES = ['prevencionista', 'jefeDirecto', 'comiteParitario'];
const investigacionAnterior = (inc) => INVESTIGADORES_ANTERIORES.some((quien) => {
    const i = inc?.investigaciones?.[quien];
    return Boolean(i) && typeof i === 'object' && [i.hallazgos, i.recomendaciones, i.medidas].some((v) => hayTexto(v) || hayLista(v));
});

function resumenDelCaso(incidente) {
    const inc = incidente || {};
    const hallazgo = esHallazgo(inc);
    return {
        incidentId: inc.incidentId,
        tipo: inc.tipo || null,
        clasificacion: hallazgo ? 'hallazgo' : 'incidente',
        gravedad: hallazgo ? null : (inc.gravedad || null),
        fecha: inc.fecha || null,
        hora: inc.hora || null,
        createdAt: inc.createdAt || null,
        anonimizadoEl: inc.anonimizadoEl || null,
        estado: estaCerrado(inc) ? 'cerrado' : 'abierto',
        clasificado: Boolean(inc.triaje),
        ...(inc.rechazado === true ? { rechazado: true } : {}),
        avance: avanceDelCaso(inc),
        requeridos: papelesRequeridos(inc).map(({ clave, etiqueta, cumplido }) => ({ clave, etiqueta, cumplido })),
        informeInvestigacion: inc.teniaInforme === true || tieneInforme(inc) || investigacionAnterior(inc),
    };
}

const ERROR_ANONIMIZADO = 'Los datos personales de este caso se eliminaron al vencer su plazo de conservación. No admite cambios.';

function evaluarCierre(incidente, comentarioCierre, { conInforme = false } = {}) {
    if (incidente?.anonimizadoEl) return { estado: 409, error: ERROR_ANONIMIZADO };
    if (estaCerrado(incidente)) return { estado: 409, error: 'El caso ya está cerrado.' };
    const comentario = typeof comentarioCierre === 'string' ? comentarioCierre.trim() : '';
    if (!comentario) return { estado: 400, error: 'El comentario de cierre es obligatorio.' };
    if (comentario.length > MAX_COMENTARIO_CIERRE) {
        return { estado: 400, error: `El comentario de cierre admite hasta ${MAX_COMENTARIO_CIERRE} caracteres.` };
    }
    const evaluado = conInforme && !tieneInforme(incidente) ? { ...incidente, informeDocumentId: 'por-generar' } : incidente;
    const pendientes = pendientesDeCierre(evaluado, comentario);
    if (pendientes.length > 0) {
        return { estado: 409, error: `Todavía no se puede cerrar el caso. ${pendientes.join(' ')}`, pendientes };
    }
    return { comentario };
}

module.exports = { conMedidasNumeradas, conVistoPor, investigacionAnterior, resumenDelCaso, evaluarCierre, ERROR_ANONIMIZADO };
