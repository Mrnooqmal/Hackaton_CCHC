import { apiRequest } from './client';
import { huellaSha256, headersDeSubida } from '../utils/huellaArchivo';
import type { Worker } from './workers.api';
import type { AvanceDelCaso, EstadoMedida, PapelRequerido, SiguientePaso, TipoPapel } from '../utils/casos';

export interface IncidentLocation {
    lat: number;
    lng: number;
    accuracy?: number;
    source?: 'geolocalizacion' | 'manual';
    timestamp?: number;
}

export interface IncidentEvidencePreview {
    key: string;
    url?: string;
}

// Gobernanza de hallazgos (reunion 2026-06-10): responsable, plazo y cierre verificado.
export interface HallazgoGobernanza {
    responsableId: string | null;
    responsableNombre: string | null;
    plazoRespuestaISO: string | null;
    estadoCierre: 'abierto' | 'en_proceso' | 'cerrado';
    verificadoPor: string | null;
    fechaVerificacion: string | null;
    comentarioCierre: string | null;
}

// Reporte flash: datos minimos al momento del registro, editable en investigacion.
// esFlash y segunInformacionDisponible son inmutables (trazabilidad).
export interface ReporteFlash {
    esFlash: boolean;
    segunInformacionDisponible: boolean;
    afectados: { nombre: string; rut: string | null; cargo: string | null }[];
    descripcionBreve: string;
    severidad: 'leve' | 'grave' | 'fatal';
    evidencias: string[];
    ubicacionReferencia: string;
    creadoEn: string;
    editadoEn: string | null;
}

export interface MedidaCorrectiva {
    numero: number | string;
    causaRaiz: string;
    medida: string;
    responsableId: string | null;
    responsableNombre: string;
    fechaMaxEjecucion: string | null;
    estado: EstadoMedida;
    jerarquia?: string | null;
}

export interface TriajeDelCaso {
    tipo: Incident['tipo'];
    clasificacion: 'hallazgo' | 'incidente';
    gravedad: 'leve' | 'grave' | 'fatal' | null;
    danoMayor: boolean | null;
    granSusto: boolean | null;
    clasificadoPor: string;
    clasificadoEn: string;
    anteriores: Array<Partial<TriajeDelCaso> & { origen?: 'reporte' }>;
}

export interface Incident {
    incidentId: string;
    obraId?: string;
    tenantId?: string;
    tipo: 'accidente' | 'incidente' | 'condicion_subestandar' | 'accion_subestandar';
    clasificacion?: 'hallazgo' | 'incidente';
    gobernanza?: HallazgoGobernanza | null;
    reporteFlash?: ReporteFlash | null;
    centroTrabajo: string;
    etapaConstructiva?: string;
    // Nombre para la tabla en pantalla. Viaja siempre, también en el listado.
    trabajadorNombre?: string;
    // Datos personales del accidentado: RUT, género y cargo. **Solo vienen en el
    // detalle** (`GET /incidents/{id}`), porque en el servidor viven en un
    // elemento aparte que ningún índice contiene. En el listado es `undefined`:
    // usa `trabajadorNombre`.
    trabajador?: {
        nombre: string;
        rut: string;
        genero: string;
        cargo: string;
    };
    realizadoPor?: {
        personaId?: string | null;
        nombre: string;
        cargo: string;
    };
    fecha: string;
    hora: string;
    descripcion: string;
    medidasInmediatas?: string;
    gravedad: 'leve' | 'grave' | 'fatal';
    diasPerdidos?: number;
    evidencias: string[];
    medidasCorrectivas?: MedidaCorrectiva[];
    altoPotencial?: boolean;
    triaje?: TriajeDelCaso | null;
    anonimizadoEl?: string | null;
    eliminado?: { en: string; por: string };
    motivoEliminacion?: string;
    eliminacionReservada?: boolean;
    cierre?: { comentario: string; cerradoPor: string; cerradoEn: string; causa?: string } | null;
    rechazado?: boolean;
    fueIncidente?: boolean;
    reclasificacion?: {
        tipoOriginal: string;
        clasificacionOriginal: string;
        gravedadOriginal: string | null;
        motivo: string;
        por: string;
        en: string;
    } | null;
    siguientePaso?: SiguientePaso;
    avance?: AvanceDelCaso;
    investigaciones: {
        prevencionista?: Investigation;
        jefeDirecto?: Investigation;
        comiteParitario?: Investigation;
    };
    estado: 'reportado' | 'en_investigacion' | 'cerrado';
    reportadoPor: string;
    viewedBy?: string[];
    createdAt: string;
    updatedAt: string;
    evidencePreviews?: IncidentEvidencePreview[];
    ubicacion?: IncidentLocation;
}

export interface Investigation {
    investigador: string;
    rolInvestigador: 'prevencionista' | 'jefe_directo' | 'comite_paritario';
    fecha: string;
    hallazgos: string;
    recomendaciones: string;
    medidas: string[];
    estado: 'pendiente' | 'completada';
}

export interface CreateIncidentData {
    tipo: 'accidente' | 'incidente' | 'condicion_subestandar' | 'accion_subestandar';
    obraId?: string;
    centroTrabajo: string;
    // Quien reporta (el backend valida rol para clasificacion 'incidente')
    solicitanteId?: string;
    // Reporte flash (solo clasificacion 'incidente')
    esFlash?: boolean;
    afectados?: { nombre: string; rut?: string | null; cargo?: string | null }[];
    descripcionBreve?: string;
    ubicacionReferencia?: string;
    // Gobernanza inicial del hallazgo
    responsableId?: string;
    responsableNombre?: string;
    plazoRespuestaISO?: string;
    trabajador: {
        nombre: string;
        rut: string;
        genero: string;
        cargo: string;
    };
    fecha?: string;
    hora?: string;
    descripcion: string;
    medidasInmediatas?: string;
    gravedad?: 'leve' | 'grave' | 'fatal';
    diasPerdidos?: number;
    evidencias?: string[];
    reportadoPor?: string;
    tenantId?: string;
    empresaId?: string;
    clasificacion?: 'hallazgo' | 'incidente';
    tipoHallazgo?: 'accion' | 'condicion';
    etapaConstructiva?: string;
    ubicacion?: IncidentLocation;
}

export interface UpdateIncidentData {
    investigacionPrevencionista?: Omit<Investigation, 'fecha'>;
    investigacionJefeDirecto?: Omit<Investigation, 'fecha'>;
    investigacionComiteParitario?: Omit<Investigation, 'fecha'>;
    diasPerdidos?: number;
    medidasInmediatas?: string;
    ubicacion?: IncidentLocation;
}

export { MAX_MEDIDAS_INMEDIATAS } from '../utils/casos';

export interface AddInvestigationData {
    tipo: 'prevencionista' | 'jefe_directo' | 'comite_paritario';
    hallazgos: string;
    recomendaciones: string;
    medidas: string[];
}

export interface PapelDelCaso {
    papelId: string;
    tipo: TipoPapel;
    nombreArchivo: string;
    tipoMime: string;
    subidoPor: string | null;
    subidoEn: string | null;
    fechaDocumento: string | null;
    tamano: number | null;
    legado?: boolean;
    anulado?: { anuladoEn: string; anuladoPor: string; motivo: string };
    firmado?: boolean;
    contieneSalud: boolean;
}

export interface PapelesDelCaso {
    archivos: PapelDelCaso[];
    informeNoDisponible?: boolean;
    fotos?: { url: string | null }[];
    requeridos: PapelRequerido[];
    avance: AvanceDelCaso;
}

export interface CasoResumen {
    incidentId: string;
    tipo: Incident['tipo'] | null;
    clasificacion: 'hallazgo' | 'incidente';
    gravedad: 'leve' | 'grave' | 'fatal' | null;
    fecha: string | null;
    hora: string | null;
    createdAt: string | null;
    anonimizadoEl: string | null;
    estado: 'abierto' | 'cerrado';
    clasificado: boolean;
    rechazado?: boolean;
    avance: AvanceDelCaso;
    requeridos: Pick<PapelRequerido, 'clave' | 'etiqueta' | 'cumplido'>[];
    informeInvestigacion: boolean;
}

export interface SubirPapelData {
    /** De él sale la huella SHA-256 que exige el bucket de evidencia. */
    archivo: File;
    tipo: TipoPapel;
    fechaDocumento?: string;
}

export interface ClasificarData {
    tipo: Incident['tipo'];
    gravedad?: 'leve' | 'grave' | 'fatal';
    danoMayor?: boolean;
    granSusto?: boolean;
    responsableId?: string;
    plazoRespuestaISO?: string;
    afectadoPersonaId?: string;
}

export interface AnalyticsData {
    periodo: string;
    distribucionPorTipo: {
        accidentes: number;
        incidentes: number;
        condicionesSubestandar: number;
    };
    distribucionPorGravedad: {
        leve: number;
        grave: number;
        fatal: number;
    };
    tendencias: Array<{
        mes: string;
        total: number;
        accidentes: number;
        incidentes: number;
    }>;
    porCentroTrabajo: Array<{
        centro: string;
        total: number;
        tasa: number;
    }>;
}

export interface IncidentListParams {
    tenantId?: string;
    obraId?: string;
    tipo?: string;
    estado?: string;
    fechaInicio?: string;
    fechaFin?: string;
}

export interface UploadEvidenceData {
    /** De él sale la huella SHA-256 que exige el bucket de evidencia. */
    archivo: Blob;
    fileName: string;
    fileType: string;
    incidentId?: string;
}

export interface UploadEvidenceResponse {
    /** Headers que el PUT a `uploadUrl` tiene que llevar tal cual (incluye la huella). */
    uploadHeaders: Record<string, string>;
    uploadUrl: string;
    s3Key: string;
    fileUrl: string;
}

export interface IncidentStats {
    mes: string;
    masaLaboral: number;
    numeroAccidentes: number;
    diasPerdidos: number;
    tasaAccidentabilidad: number;
    siniestralidad: number;
    tasaFrecuencia: number;
    porTipo: {
        accidentes: number;
        incidentes: number;
        condicionesSubestandar: number;
    };
    porGravedad: {
        leve: number;
        grave: number;
        fatal: number;
    };
    totalIncidentes: number;
}

export interface IncidentStatsParams {
    tenantId?: string;
    obraId?: string;
    mes?: string;
    masaLaboral?: number;
}

export interface IncidenteEliminado {
    incidentId: string;
    fecha?: string;
    tipo?: string;
    clasificacion?: string;
    gravedad?: string;
    obraId?: string | null;
    descripcion?: string;
    eliminado: { en: string; por: string };
    motivoEliminacion?: string;
    restriccion: 'reservado' | 'anonimizado' | null;
}

export const incidentsApi = {
    create: (data: CreateIncidentData) =>
        apiRequest<Incident>('/incidents', {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    list: (params?: IncidentListParams) => {
        const query = new URLSearchParams(params as Record<string, string>).toString();
        return apiRequest<Incident[]>(`/incidents${query ? `?${query}` : ''}`);
    },

    get: (id: string) =>
        apiRequest<Incident>(`/incidents/${id}`),

    update: (id: string, data: UpdateIncidentData) =>
        apiRequest<Incident>(`/incidents/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        }),

    agregarEvidencias: (id: string, evidencias: string[]) =>
        apiRequest<{ evidencias: string[] }>(`/incidents/${id}/evidencias`, {
            method: 'POST',
            body: JSON.stringify({ evidencias }),
        }),

    uploadEvidence: async ({ archivo, ...data }: UploadEvidenceData) => {
        const checksumSha256 = await huellaSha256(archivo);
        const res = await apiRequest<Omit<UploadEvidenceResponse, 'uploadHeaders'>>('/incidents/upload-evidence', {
            method: 'POST',
            body: JSON.stringify({ ...data, checksumSha256 }),
        });
        if (!res.success || !res.data) return res as { success: boolean; data?: UploadEvidenceResponse; error?: string };
        return { ...res, data: { ...res.data, uploadHeaders: headersDeSubida(data.fileType, checksumSha256) } };
    },

    getStats: (params?: IncidentStatsParams) => {
        const query = params ? new URLSearchParams(params as unknown as Record<string, string>).toString() : '';
        return apiRequest<IncidentStats>(`/incidents/stats${query ? `?${query}` : ''}`);
    },

    addInvestigation: (incidentId: string, data: AddInvestigationData) =>
        apiRequest<{ message: string; investigation: Investigation }>(`/incidents/${incidentId}/investigations`, {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    pedirSubidaPapel: async (incidentId: string, { archivo, tipo }: Pick<SubirPapelData, 'archivo' | 'tipo'>) => {
        const checksumSha256 = await huellaSha256(archivo);
        const res = await apiRequest<{ uploadUrl: string; s3Key: string; papelId: string }>(`/incidents/${incidentId}/documents`, {
            method: 'POST',
            body: JSON.stringify({ tipo, fileType: archivo.type, tamano: archivo.size, checksumSha256 }),
        });
        if (!res.success || !res.data) return res as { success: boolean; data?: undefined; error?: string };
        return { ...res, data: { ...res.data, uploadHeaders: headersDeSubida(archivo.type, checksumSha256) } };
    },

    confirmarPapel: (incidentId: string, data: { s3Key: string; fileName: string; fechaDocumento?: string }) =>
        apiRequest<{ papel: Omit<PapelDelCaso, 'contieneSalud'> }>(`/incidents/${incidentId}/documents/confirmar`, {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    getDocuments: (incidentId: string) =>
        apiRequest<PapelesDelCaso>(`/incidents/${incidentId}/documents`),

    getEnlacePapel: (incidentId: string, papelId: string) =>
        apiRequest<{ url: string }>(`/incidents/${incidentId}/documents/${encodeURIComponent(papelId)}/enlace`),

    anularPapel: (incidentId: string, papelId: string, motivo: string) =>
        apiRequest<{ papel: Omit<PapelDelCaso, 'contieneSalud'> }>(`/incidents/${incidentId}/documents/${encodeURIComponent(papelId)}/anular`, {
            method: 'PUT',
            body: JSON.stringify({ motivo }),
        }),

    eliminar: (id: string, motivo: string, password: string) =>
        apiRequest<void>(`/incidents/${id}/eliminar`, { method: 'POST', body: JSON.stringify({ motivo, password }) }),

    restaurar: (id: string) =>
        apiRequest<void>(`/incidents/${id}/restaurar`, { method: 'PUT' }),

    getPapelera: () =>
        apiRequest<{ incidents: IncidenteEliminado[] }>('/incidents/papelera'),

    getCasosResumen: (obraId: string) =>
        apiRequest<CasoResumen[]>(`/incidents/casos-resumen?obraId=${encodeURIComponent(obraId)}`),

    getAnalytics: (params?: { tenantId?: string; obraId?: string; fechaInicio?: string; fechaFin?: string }) => {
        const query = new URLSearchParams(params as Record<string, string>).toString();
        return apiRequest<AnalyticsData>(`/incidents/analytics${query ? `?${query}` : ''}`);
    },

    // Gobernanza de hallazgos: asignar responsable/plazo y verificar cierre (supervisor+).
    updateGobernanza: (id: string, data: Partial<HallazgoGobernanza> & { actorId: string }) =>
        apiRequest<{ incident: Incident; gobernanza: HallazgoGobernanza }>(`/incidents/${id}/gobernanza`, {
            method: 'PUT',
            body: JSON.stringify(data),
        }),

    // Completa/corrige el reporte flash con la informacion de la investigacion (supervisor+).
    completarFlash: (id: string, data: Partial<CreateIncidentData> & { actorId: string }) =>
        apiRequest<{ incident: Incident }>(`/incidents/${id}/flash-completar`, {
            method: 'PUT',
            body: JSON.stringify(data),
        }),

    // Seguimiento del estado de una medida correctiva (Art. 71): pendiente ->
    // en_proceso -> completada -> verificada. Insumo de la Fase ACT.
    updateMedidaEstado: (incidentId: string, numero: string | number, estado: 'pendiente' | 'en_proceso' | 'completada' | 'verificada') =>
        apiRequest<{ incident: Incident; medidas: unknown[] }>(`/incidents/${incidentId}/medidas/${encodeURIComponent(String(numero))}`, {
            method: 'PUT',
            body: JSON.stringify({ estado }),
        }),

    clasificar: (id: string, data: ClasificarData) =>
        apiRequest<{ incident: Incident; siguientePaso: SiguientePaso }>(`/incidents/${id}/triaje`, {
            method: 'PUT',
            body: JSON.stringify(data),
        }),

    cerrarCaso: (id: string, comentarioCierre: string) =>
        apiRequest<{ incident: Incident; siguientePaso: SiguientePaso }>(`/incidents/${id}/cerrar`, {
            method: 'PUT',
            body: JSON.stringify({ comentarioCierre }),
        }),

    rechazarHallazgo: (id: string, motivo: string) =>
        apiRequest<{ incident: Incident; siguientePaso: SiguientePaso }>(`/incidents/${id}/cerrar`, {
            method: 'PUT',
            body: JSON.stringify({ rechazar: true, motivo }),
        }),

    reclasificarComoHallazgo: (id: string, tipo: string, motivo: string) =>
        apiRequest<{ incident: Incident; siguientePaso: SiguientePaso }>(`/incidents/${id}/reclasificar-hallazgo`, {
            method: 'PUT',
            body: JSON.stringify({ tipo, motivo }),
        }),

    reabrirCaso: (id: string, motivo: string) =>
        apiRequest<{ incident: Incident; siguientePaso: SiguientePaso }>(`/incidents/${id}/reabrir`, {
            method: 'PUT',
            body: JSON.stringify({ motivo }),
        }),

    personasACargo: async () => {
        const res = await apiRequest<{ total: number; personas: Worker[] }>('/personas?estado=activo&conPermiso=incidentes.historial');
        if (res.success && res.data) return { success: true as const, data: res.data.personas };
        return { success: false as const, data: undefined, error: res.error };
    },

    personasParaAfectado: async () => {
        const res = await apiRequest<{ total: number; personas: Worker[] }>('/personas?minimo=1');
        if (res.success && res.data) return { success: true as const, data: res.data.personas };
        return { success: false as const, data: undefined, error: res.error };
    },

    markAsViewed: (id: string, userId: string) =>
        apiRequest<{ success: true }>(`/incidents/${id}/viewed`, {
            method: 'POST',
            body: JSON.stringify({ userId }),
        }),

    marcarAccidente: (id: string, actorId: string) =>
        apiRequest<Incident>(`/incidents/${id}/calificar-accidente`, {
            method: 'PUT',
            body: JSON.stringify({ actorId }),
        }),
};
