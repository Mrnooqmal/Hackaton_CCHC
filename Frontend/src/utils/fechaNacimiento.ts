export const FORMATO_FECHA_NACIMIENTO = 'año-mes-día (1989-12-08) o día-mes-año (08-12-1989)';
const EDAD_MAXIMA = 100;

const ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const CHILENA = /^(\d{1,2})([-/])(\d{1,2})\2(\d{4})$/;

const diasDelMes = (anio: number, mes: number): number => new Date(Date.UTC(anio, mes, 0)).getUTCDate();
const dos = (n: number): string => String(n).padStart(2, '0');

function edadEn(fecha: string, ahora: Date): number | null {
    const f = new Date(`${fecha.slice(0, 10)}T12:00:00Z`);
    if (Number.isNaN(f.getTime())) return null;
    let edad = ahora.getUTCFullYear() - f.getUTCFullYear();
    const m = ahora.getUTCMonth() - f.getUTCMonth();
    if (m < 0 || (m === 0 && ahora.getUTCDate() < f.getUTCDate())) edad -= 1;
    return edad;
}

function problemaEdadMinima(fecha: string, ahora: Date): string | null {
    const edad = edadEn(fecha, ahora);
    if (edad === null) return 'La fecha de nacimiento no es válida';
    if (edad < 0) return 'La fecha de nacimiento no puede ser futura';
    if (edad < 18) {
        return 'No se puede registrar a una persona menor de 18 años: el trabajo en faenas de construcción está prohibido para '
            + 'menores de edad (DS N° 1 de 2021 del Ministerio del Trabajo, art. 4, letra A, N° 31).';
    }
    if (edad > 100) return 'La fecha de nacimiento no es válida';
    return null;
}

export function normalizarFechaNacimiento(valor: unknown, ahora: Date = new Date()): { fecha: string; error: string | null } {
    const texto = valor == null ? '' : String(valor).trim();
    if (!texto) return { fecha: '', error: null };

    let anio: number;
    let mes: number;
    let dia: number;
    const iso = ISO.exec(texto);
    const chilena = iso ? null : CHILENA.exec(texto);
    if (iso) [anio, mes, dia] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else if (chilena) [dia, mes, anio] = [Number(chilena[1]), Number(chilena[3]), Number(chilena[4])];
    else return { fecha: texto, error: `La fecha de nacimiento «${texto}» no se entiende. Escríbela como ${FORMATO_FECHA_NACIMIENTO}.` };

    if (mes < 1 || mes > 12 || dia < 1 || dia > diasDelMes(anio, mes)) {
        return { fecha: texto, error: `La fecha de nacimiento «${texto}» no existe en el calendario. Escríbela como ${FORMATO_FECHA_NACIMIENTO}.` };
    }

    const fecha = `${anio}-${dos(mes)}-${dos(dia)}`;
    if ((edadEn(fecha, ahora) ?? 0) > EDAD_MAXIMA) {
        return { fecha, error: `La fecha de nacimiento ${fecha} da más de ${EDAD_MAXIMA} años: revisa el año.` };
    }
    return { fecha, error: problemaEdadMinima(fecha, ahora) };
}
