/**
 * Las respuestas por pregunta, sin de quién son. Van ordenadas por su valor: en
 * el orden de los destinatarios, la posición diría quién respondió qué.
 */
const respuestasSinNombre = (recipients) => {
    const porPregunta = {};
    for (const r of recipients) {
        for (const { questionId, value } of r.responses || []) {
            if (questionId) (porPregunta[questionId] ||= []).push(value);
        }
    }
    Object.values(porPregunta).forEach((valores) => valores.sort((a, b) => String(a).localeCompare(String(b), 'es', { numeric: true })));
    return porPregunta;
};

module.exports = { respuestasSinNombre };
