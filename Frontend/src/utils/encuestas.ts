/**
 * Lo que comparten las pantallas de Encuestas: el listado, el detalle y la de
 * responder. Formatos de texto y el armado de la respuesta que se firma.
 */
import type { Survey, SurveyAnswer, SurveyQuestion, SurveyQuestionType } from '../api/client';
import { plural } from './plural';

const enumerar = (nombres: string[]): string =>
    nombres.length > 3 ? `${nombres.slice(0, 2).join(', ')} y ${nombres.length - 2} más` : nombres.join(', ');

/**
 * `nombreCargo` (de `useCargoCatalog`) y `obras`: la audiencia guarda el código
 * del cargo y el id de la obra, no sus nombres.
 */
export const etiquetaAudiencia = (
    survey: Survey,
    nombreCargo: (codigo?: string | null) => string,
    obras: { obraId: string; nombre: string }[],
): string => {
    if (survey.esFichaSalud) return 'Trabajadores nuevos';
    const audiencia = survey.audience;
    const menos = audiencia?.totalExcluidos ? `, menos ${plural(audiencia.totalExcluidos, 'persona', 'personas')}` : '';
    if (audiencia?.tipo === 'obra') {
        const obra = obras.find((o) => o.obraId === audiencia.obraId);
        return obra ? `Toda la obra: ${obra.nombre}` : 'Toda la obra';
    }
    if (audiencia?.tipo === 'cargo') {
        const cargos = audiencia.cargos?.length ? audiencia.cargos : [audiencia.cargo];
        return `${cargos.length === 1 ? 'Cargo' : 'Cargos'}: ${enumerar(cargos.map((c) => nombreCargo(c)))}${menos}`;
    }
    if (audiencia?.tipo === 'rol') {
        const roles = (audiencia.roles || []).map((r) => r.nombre);
        return `${roles.length === 1 ? 'Rol' : 'Roles'}: ${enumerar(roles)}${menos}`;
    }
    if (audiencia?.tipo === 'cuadrilla') return plural(audiencia.totalCuadrillas ?? 0, 'cuadrilla', 'cuadrillas') + menos;
    if (survey.audience?.tipo === 'personalizado') return `Lista personalizada (${survey.audience.totalRuts ?? 0})`;
    return 'Todos los trabajadores';
};

/** "20 sep": la fecha que se lee en tarjetas y filas. */
export const fechaCorta = (valor?: string | null): string => {
    if (!valor) return '—';
    const fecha = new Date(valor);
    if (Number.isNaN(fecha.getTime())) return '—';
    return fecha.toLocaleDateString('es-CL', { day: 'numeric', month: 'short', timeZone: 'America/Santiago' }).replace('.', '');
};

/** Si dos fechas caen el mismo día: la lista escribe el día una sola vez. */
export const mismoDia = (a?: string | null, b?: string | null): boolean =>
    mesDe(a) === mesDe(b) && fechaCorta(a) === fechaCorta(b);

/** "Diciembre", o "Diciembre 2025" si no es de este año: el margen de la lista. */
export const mesDe = (valor?: string | null, ahora = new Date()): string => {
    const fecha = new Date(valor || NaN);
    if (Number.isNaN(fecha.getTime())) return 'Sin fecha';
    const parte = (d: Date, opciones: Intl.DateTimeFormatOptions) =>
        d.toLocaleDateString('es-CL', { ...opciones, timeZone: 'America/Santiago' });
    const mes = parte(fecha, { month: 'long' });
    const anio = parte(fecha, { year: 'numeric' });
    return `${mes[0].toUpperCase()}${mes.slice(1)}${anio === parte(ahora, { year: 'numeric' }) ? '' : ` ${anio}`}`;
};

export const fechaHora = (valor?: string | null): string => {
    if (!valor) return '—';
    const fecha = new Date(valor);
    if (Number.isNaN(fecha.getTime())) return '—';
    return fecha.toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Santiago' });
};

/** "Nueva" el primer día; después, cuántos días lleva esperando respuesta. */
export const antiguedadAsignacion = (desde?: string | null, ahora = new Date()): string => {
    if (!desde) return 'Nueva';
    const dias = Math.floor((ahora.getTime() - new Date(desde).getTime()) / 86_400_000);
    if (!Number.isFinite(dias) || dias < 1) return 'Nueva';
    return dias === 1 ? '1 día' : `${dias} días`;
};

export const porcentaje = (parte: number, total: number): number =>
    total > 0 ? Math.round((parte / total) * 100) : 0;

export interface EstadoAvance {
    total: number;
    respondidas: number;
    pct: number;
    completada: boolean;
    /** Clase de `.survey-row` que da el color del estado. */
    tono: '' | 'is-completada';
}

/** Cómo va una encuesta: lo mismo en la lista y en su detalle. */
export const estadoAvance = (survey: Survey): EstadoAvance => {
    const total = survey.stats?.totalRecipients ?? survey.recipients?.length ?? 0;
    const respondidas = survey.stats?.responded ?? survey.recipients?.filter((r) => r.estado === 'respondida').length ?? 0;
    const completada = survey.estado === 'completada';
    return {
        total, respondidas, completada,
        pct: completada ? 100 : porcentaje(respondidas, total),
        tono: completada ? 'is-completada' : '',
    };
};

/** Se responde eligiendo una de sus opciones, sean escritas o las de verdadero o falso. */
export const seEligeOpcion = (tipo: SurveyQuestionType): boolean => tipo === 'multiple' || tipo === 'verdadero_falso';

export type ValoresRespuesta = Record<string, string | number>;

/** Valores del formulario a partir de lo que la persona ya respondió. */
export const valoresIniciales = (respuestas: SurveyAnswer[] = []): ValoresRespuesta => {
    const valores: ValoresRespuesta = {};
    respuestas.forEach((r) => {
        if (!r?.questionId) return;
        if (Array.isArray(r.value)) {
            if (r.value.length > 0) valores[r.questionId] = r.value[0];
        } else if (r.value !== undefined && r.value !== null) {
            valores[r.questionId] = r.value;
        }
    });
    return valores;
};

const vacio = (pregunta: SurveyQuestion, valor: string | number | undefined): boolean => {
    if (valor === undefined || valor === null) return true;
    if (pregunta.tipo === 'escala') return Number.isNaN(Number(valor));
    return String(valor).trim() === '';
};

/** Preguntas obligatorias sin responder, en orden. */
export const obligatoriasSinResponder = (preguntas: SurveyQuestion[], valores: ValoresRespuesta): SurveyQuestion[] =>
    preguntas.filter((p) => p.required && vacio(p, valores[p.questionId]));

/** La respuesta que se firma: solo lo contestado, con la escala como número. */
export const armarRespuestas = (preguntas: SurveyQuestion[], valores: ValoresRespuesta): SurveyAnswer[] =>
    preguntas.flatMap((p) => {
        const valor = valores[p.questionId];
        if (vacio(p, valor)) return [];
        if (p.tipo === 'escala') return [{ questionId: p.questionId, value: Number(valor) }];
        return [{ questionId: p.questionId, value: typeof valor === 'string' ? valor.trim() : valor }];
    });

// ─── Responder sin conexión ─────────────────────────────────────────────────
//
// Responder sin red ya funcionaba (vale de un solo uso, `useOfflineSignature`),
// pero la pantalla de responder necesita las preguntas, y sin red no se pueden
// pedir. Se guardan al verlas con red: título y preguntas, nada más. Nunca las
// respuestas ni a los destinatarios, que en la ficha de salud son datos de salud.

const CLAVE_CACHE = (surveyId: string) => `encuesta-preguntas:${surveyId}`;

export interface EncuestaEnCache {
    surveyId: string;
    titulo: string;
    descripcion?: string;
    preguntas: SurveyQuestion[];
    esFichaSalud?: boolean;
    /** Obra de la encuesta (null si es de la empresa): ata el vale de firma. */
    obraId?: string | null;
    /** Falta en las copias guardadas antes de que existiera la opción. */
    anonima?: boolean;
}

export const guardarPreguntasEnCache = (survey: Survey): void => {
    // La Ficha Básica de Salud se responde solo con señal: no se guarda para
    // responderla sin red (y si quedó una copia de antes, se quita).
    if (survey.esFichaSalud) {
        try { localStorage.removeItem(CLAVE_CACHE(survey.surveyId)); } catch { /* sin almacenamiento */ }
        return;
    }
    if (!survey.preguntas?.length) return;
    const copia: EncuestaEnCache = {
        surveyId: survey.surveyId,
        titulo: survey.titulo,
        descripcion: survey.descripcion,
        preguntas: survey.preguntas,
        esFichaSalud: survey.esFichaSalud,
        obraId: survey.obraId ?? null,
        anonima: survey.anonima,
    };
    try {
        localStorage.setItem(CLAVE_CACHE(survey.surveyId), JSON.stringify(copia));
    } catch {
        /* almacenamiento lleno o bloqueado: sin red no se podrá responder esta */
    }
};

export const leerPreguntasEnCache = (surveyId: string): EncuestaEnCache | null => {
    try {
        const crudo = localStorage.getItem(CLAVE_CACHE(surveyId));
        return crudo ? JSON.parse(crudo) as EncuestaEnCache : null;
    } catch {
        return null;
    }
};

export const borrarPreguntasEnCache = (): void => {
    try {
        Object.keys(localStorage)
            .filter((k) => k.startsWith('encuesta-preguntas:'))
            .forEach((k) => localStorage.removeItem(k));
    } catch {
        /* sin acceso al almacenamiento: no hay nada que borrar */
    }
};
