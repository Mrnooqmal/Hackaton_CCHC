const { edadEn, problemaEdadMinima } = require('./gobernanza/consentimiento');

const FORMATO = 'año-mes-día (1989-12-08) o día-mes-año (08-12-1989)';
const EDAD_MAXIMA = 100;

const ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const CHILENA = /^(\d{1,2})([-/])(\d{1,2})\2(\d{4})$/;

const diasDelMes = (anio, mes) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();
const dos = (n) => String(n).padStart(2, '0');

function normalizarFechaNacimiento(valor, ahora = new Date()) {
    const texto = valor == null ? '' : String(valor).trim();
    if (!texto) return { fecha: '', error: null };

    let anio;
    let mes;
    let dia;
    const iso = ISO.exec(texto);
    const chilena = iso ? null : CHILENA.exec(texto);
    if (iso) [anio, mes, dia] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else if (chilena) [dia, mes, anio] = [Number(chilena[1]), Number(chilena[3]), Number(chilena[4])];
    else return { fecha: texto, error: `La fecha de nacimiento «${texto}» no se entiende. Escríbela como ${FORMATO}.` };

    if (mes < 1 || mes > 12 || dia < 1 || dia > diasDelMes(anio, mes)) {
        return { fecha: texto, error: `La fecha de nacimiento «${texto}» no existe en el calendario. Escríbela como ${FORMATO}.` };
    }

    const fecha = `${anio}-${dos(mes)}-${dos(dia)}`;
    if (edadEn(fecha, ahora) > EDAD_MAXIMA) {
        return { fecha, error: `La fecha de nacimiento ${fecha} da más de ${EDAD_MAXIMA} años: revisa el año.` };
    }
    const problema = problemaEdadMinima(fecha, ahora);
    return { fecha, error: problema };
}

module.exports = { normalizarFechaNacimiento, FORMATO };
