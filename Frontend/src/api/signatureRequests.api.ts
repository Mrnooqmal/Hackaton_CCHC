import { apiRequest } from './client';

export interface SignatureRequestType {
    label: string;
    icon: string;
    requiresDoc: boolean;
    requiereFirmaRelator?: boolean;
    descripcionLegal?: string;
}

export interface DocumentoAdjunto {
    nombre: string;
    url: string;  // S3 key
    tipo: string; // MIME type
    tamaño: number;
    subidoEn?: string;
}

export interface TrabajadorEnSolicitud {
    workerId: string;
    nombre: string;
    rut: string;
    cargo: string;
    firmado: boolean;
    signatureId: string | null;
    fechaFirma: string | null;
}

export interface SignatureRequest {
    requestId: string;
    /** Documento al que se refiere la solicitud (la re-firma de una versión). */
    referenciaId?: string | null;
    referenciaTipo?: string | null;
    documentId?: string | null;
    tipo: string;
    tipoInfo: SignatureRequestType;
    titulo: string;
    descripcion: string;
    documentos: DocumentoAdjunto[];
    tieneDocumentos: boolean;
    solicitanteId: string;
    solicitanteNombre: string;
    solicitanteRut: string;
    trabajadores: TrabajadorEnSolicitud[];
    totalRequeridos: number;
    totalFirmados: number;
    fechaCreacion: string;
    fechaLimite: string | null;
    fechaCompletado: string | null;
    ubicacion: string | null;
    obraId?: string | null;
    empresaId: string;
    estado: 'pendiente' | 'en_proceso' | 'completada' | 'cancelada' | 'vencida';
    motivoCancelacion?: string;
    createdAt: string;
    updatedAt: string;
}

export interface CreateSignatureRequestData {
    tipo: string;
    titulo: string;
    descripcion?: string;
    documentos?: DocumentoAdjunto[];
    trabajadoresIds: string[];
    solicitanteId: string;
    fechaLimite?: string;
    ubicacion?: string;
    tenantId?: string;
    obraId?: string;
    referenciaId?: string;
    referenciaTipo?: string;
    documentId?: string;
}

export interface DisputeInfo {
    motivo: string;
    reportadoPor: string;
    fechaReporte: string;
    resolucion?: string;
    resueltoPor?: string;
    fechaResolucion?: string;
}

// New Signature Types for Signature Requests
export interface NewSignature {
    signatureId: string;
    token: string;
    requestId: string | null;
    requestTitulo: string;
    requestTipo: string;
    /** Rótulo legible del tipo cuando no está en REQUEST_TYPES (firmas de documento, actividad o encuesta). */
    requestTipoLabel?: string | null;
    /** Qué se firmó, en las firmas que no vienen de una solicitud. */
    tipoFirma?: string;
    referenciaTipo?: 'document' | 'activity' | 'survey' | string | null;
    referenciaId?: string | null;
    /** La versión archivada que lleva esta firma, si el documento cambió después. */
    versionFirmada?: { version: number | null; s3Key: string; archivoNombre: string | null } | null;
    workerId: string;
    workerRut: string;
    workerNombre: string;
    workerCargo: string;
    solicitanteId: string | null;
    solicitanteNombre: string;
    fecha: string;
    horario: string;
    timestamp: string;
    ipAddress: string;
    userAgent: string;
    metodoValidacion: string;
    documentosFirmados: DocumentoAdjunto[];
    estado: 'valida' | 'disputada' | 'revocada' | 'pendiente' | 'superada';
    disputaInfo?: DisputeInfo;
    empresaId: string;
    createdAt: string;
}

// Stats Types
export interface SignatureRequestStats {
    total: number;
    pendientes: number;
    enProceso: number;
    completadas: number;
    canceladas: number;
    vencidas: number;
    totalFirmasRequeridas: number;
    totalFirmasObtenidas: number;
    porTipo: Record<string, {
        label: string;
        icon: string;
        total: number;
        completadas: number;
    }>;
}

export const REQUEST_TYPES: Record<string, SignatureRequestType> = {
    CHARLA_5MIN: { label: 'Charla de 5 Minutos', icon: '💬', requiresDoc: false },
    CAPACITACION: { label: 'Capacitación', icon: '📚', requiresDoc: true },
    INDUCCION: { label: 'Inducción', icon: '🎓', requiresDoc: true },
    ENTREGA_EPP: { label: 'Entrega de EPP', icon: '🦺', requiresDoc: true },
    ART: { label: 'Análisis de Riesgos en Terreno', icon: '⚠️', requiresDoc: true },
    PROCEDIMIENTO: { label: 'Procedimiento de Trabajo', icon: '📋', requiresDoc: true },
    INSPECCION: { label: 'Inspección de Seguridad', icon: '🔍', requiresDoc: false },
    REGLAMENTO: { label: 'Reglamento Interno', icon: '📖', requiresDoc: true },
    DOCUMENTO: { label: 'Documento DS44', icon: '📄', requiresDoc: true },
    OTRO: { label: 'Otro', icon: '📝', requiresDoc: false },
    CAPACITACION_SST: {
        label: 'Capacitación SST 8 horas',
        icon: '',
        requiresDoc: true,
        requiereFirmaRelator: true,
        descripcionLegal: 'Art. 16 DS 44 - Registro de asistencia con firma cruzada'
    },
};

// ========================================
// API: SIGNATURE REQUESTS (Solicitudes de Firma)
// ========================================
export const signatureRequestsApi = {
    create: (data: CreateSignatureRequestData) =>
        apiRequest<SignatureRequest>('/signature-requests', {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    list: (params?: { tenantId?: string; estado?: string; solicitanteId?: string; tipo?: string; obraId?: string }) => {
        // Omitir valores vacíos: un "tenantId=" vacío bloquearía el auto-append del client
        const clean = Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v));
        const query = new URLSearchParams(clean as Record<string, string>).toString();
        return apiRequest<{ requests: SignatureRequest[]; total: number; types: Record<string, SignatureRequestType> }>(
            `/signature-requests${query ? `?${query}` : ''}`
        );
    },

    get: (id: string) =>
        apiRequest<SignatureRequest & { firmasDetalle: NewSignature[] }>(`/signature-requests/${id}`),

    getPendingByWorker: (workerId: string) =>
        apiRequest<{ pendientes: SignatureRequest[]; total: number }>(`/signature-requests/pending/${workerId}`),

    getHistoryByWorker: (workerId: string) =>
        apiRequest<{ historial: { firma: NewSignature; solicitud: SignatureRequest | null }[]; totalFirmas: number }>(
            `/signature-requests/history/${workerId}`
        ),

    cancel: (id: string, motivo?: string) =>
        apiRequest<{ message: string }>(`/signature-requests/${id}/cancel`, {
            method: 'POST',
            body: JSON.stringify({ motivo }),
        }),

    getStats: (params?: { tenantId?: string; solicitanteId?: string }) => {
        const clean = Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v));
        const query = new URLSearchParams(clean as Record<string, string>).toString();
        return apiRequest<SignatureRequestStats>(`/signature-requests/stats${query ? `?${query}` : ''}`);
    },
};
