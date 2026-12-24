import { apiRequest } from './client';
import { renovarValesEnSilencio } from '../utils/valesTurno';

export type SurveyAudienceType = 'todos' | 'obra' | 'rol' | 'cargo' | 'cuadrilla' | 'personalizado';
export type SurveyQuestionType = 'multiple' | 'verdadero_falso' | 'escala' | 'abierta';

/** Una cuadrilla es un supervisor en una obra: el mismo supervisor en otra obra es otra. */
export interface SurveyCrew {
    obraId: string;
    supervisorPersonaId: string;
}

export interface SurveyQuestion {
    questionId: string;
    titulo: string;
    descripcion?: string;
    tipo: SurveyQuestionType;
    opciones?: string[];
    escalaMax?: number;
    required: boolean;
}

export interface CreateSurveyQuestion {
    titulo: string;
    descripcion?: string;
    tipo: SurveyQuestionType;
    opciones?: string[];
    escalaMax?: number;
    required?: boolean;
}

export interface SurveyAnswer {
    questionId: string;
    value: string | string[] | number;
    comentario?: string;
}

export interface SurveyRecipient {
    personaId?: string;
    workerId: string;
    nombre: string;
    apellido?: string;
    rut?: string;
    cargo: string;
    estado: 'pendiente' | 'respondida';
    respondedAt?: string | null;
    responses?: SurveyAnswer[];
}

export interface SurveyStats {
    totalRecipients: number;
    responded: number;
    pending: number;
    completionRate: number;
}

export interface Survey {
    surveyId: string;
    titulo: string;
    descripcion: string;
    empresaId: string;
    estado: string;
    createdBy?: string;
    audience: {
        tipo: SurveyAudienceType;
        /** La obra, cuando es para toda una obra o para roles o cargos de ella. */
        obraId?: string | null;
        /** Los roles de sistema elegidos, con el nombre que tenían al crearla. */
        roles?: { id: string; nombre: string }[];
        /** El cargo, cuando es uno solo. */
        cargo?: string | null;
        /** Todos los cargos elegidos; falta en las encuestas anteriores. */
        cargos?: string[];
        totalCuadrillas?: number;
        /** Personas quitadas de los grupos elegidos. */
        totalExcluidos?: number;
        // Cuántas personas se eligieron a mano. Los RUT en sí no se guardan: la
        // audiencia ya está resuelta en `recipients`.
        totalRuts?: number;
    };
    kitItemKey?: string | null;
    /** Solo en el detalle. Anónima: se ven los resultados, no qué respondió cada persona. */
    anonima?: boolean;
    /** En una anónima, a quien la gestiona: los valores por pregunta, sin de quién son. */
    respuestas?: Record<string, SurveyAnswer['value'][]>;
    // Solo en el detalle (`GET /surveys/{id}`). El listado no los trae: se sirve
    // de un índice que a propósito no proyecta ni las preguntas ni a los
    // destinatarios (ahí viven el RUT y las respuestas). En el detalle, quien no
    // gestiona la encuesta recibe solo su propia fila en `recipients`.
    preguntas?: SurveyQuestion[];
    recipients?: SurveyRecipient[];
    stats?: SurveyStats;
    createdAt?: string;
    updatedAt?: string;
    /** La Ficha Básica de Salud: sus respuestas son datos de salud. */
    esFichaSalud?: boolean;
    /** Obra de la encuesta; null si es de la empresa. Ata el vale de firma sin conexión. */
    obraId?: string | null;
}

/** Lo que el listado dice de cada encuesta, para quien la mira. */
export interface SurveyListItem extends Survey {
    totalPreguntas: number;
    /** La asignación de quien consulta, o null si no es destinatario. */
    miAsignacion: { estado: 'pendiente' | 'respondida'; respondedAt: string | null } | null;
    /** Solo con `?asignadoA=`: la asignación de esa persona. */
    asignacionDe?: { estado: 'pendiente' | 'respondida'; respondedAt: string | null };
    /** Solo en encuestas del kit y con permiso para ver fichas de personas. */
    avanceKit?: { asignados: string[]; respondidos: string[] };
}

export interface CreateSurveyPayload {
    titulo: string;
    descripcion?: string;
    preguntas: CreateSurveyQuestion[];
    /** Sin este campo, el backend la crea anónima. */
    anonima?: boolean;
    audienceType?: SurveyAudienceType;
    /** Con `audienceType` 'obra', a cuál; con 'rol' o 'cargo', la obra en que se buscan (sin ella, toda la empresa). */
    obraDestino?: string;
    /** Códigos de los roles de sistema, con `audienceType` 'rol'. */
    rolesDestino?: string[];
    cargosDestino?: string[];
    cuadrillas?: SurveyCrew[];
    /** personaIds que no la reciben aunque estén en un grupo elegido. */
    excluidos?: string[];
    ruts?: string[];
    kitItemKey?: string;
    empresaId?: string;
    estado?: string;
    createdBy?: string;
}

export interface UpdateSurveyResponsePayload {
    estado: 'pendiente' | 'respondida';
    responses?: SurveyAnswer[];
    pin?: string;
}

export const surveysApi = {
    /** `asignadoA`: solo las encuestas de esa persona, con `asignacionDe` (su estado, sin respuestas). */
    list: (params?: { empresaId?: string; obraId?: string; asignadoA?: string }) => {
        const queryParams = new URLSearchParams();
        if (params?.empresaId) queryParams.append('empresaId', params.empresaId);
        if (params?.obraId) queryParams.append('obraId', params.obraId);
        if (params?.asignadoA) queryParams.append('asignadoA', params.asignadoA);
        const query = queryParams.toString();
        // `alcance` viene solo a quien gestiona encuestas: personas distintas
        // alcanzadas, de las que hoy están en la empresa.
        return apiRequest<{ total: number; surveys: SurveyListItem[]; alcance?: { personasAlcanzadas: number; totalPersonas: number } }>(`/surveys${query ? `?${query}` : ''}`);
    },

    get: (surveyId: string) =>
        apiRequest<Survey>(`/surveys/${surveyId}`),

    create: (payload: CreateSurveyPayload) =>
        apiRequest<Survey>('/surveys', {
            method: 'POST',
            body: JSON.stringify(payload),
        }),

    /** La quita de la plataforma. El servidor conserva las respuestas firmadas. */
    eliminar: (surveyId: string) =>
        apiRequest<{ surveyId: string }>(`/surveys/${surveyId}/eliminar`, { method: 'POST' }),
    updateResponseStatus: async (surveyId: string, workerId: string, data: UpdateSurveyResponsePayload) => {
        const r = await apiRequest<{ message: string; recipient: SurveyRecipient; survey: Survey }>(
            `/surveys/${surveyId}/responses/${workerId}`,
            {
                method: 'POST',
                body: JSON.stringify(data),
            }
        );
        // Escribió su PIN con red: el equipo le renueva los vales, sin decir nada.
        if (r.success) void renovarValesEnSilencio(workerId, (data as { pin?: string }).pin);
        return r;
    },
};
