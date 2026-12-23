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
