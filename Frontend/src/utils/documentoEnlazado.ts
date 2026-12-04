export type EstadoDocumentoEnlazado = 'pendiente' | 'firmado' | 'archivado' | 'sin_asignacion';

interface DocumentoEnlazado {
    documentId: string;
    estado?: string;
    asignaciones?: Array<{ personaId?: string; estado?: string }>;
}

export function estadoDocumentoEnlazado(
    doc: DocumentoEnlazado,
    personaId: string,
    solicitudesPendientes: string[] = [],
): EstadoDocumentoEnlazado {
    if (doc.estado === 'archivado') return 'archivado';
    if (solicitudesPendientes.includes(doc.documentId)) return 'pendiente';
    const propias = (doc.asignaciones || []).filter((a) => a.personaId === personaId);
    if (propias.some((a) => a.estado === 'pendiente')) return 'pendiente';
    if (propias.some((a) => a.estado === 'firmado')) return 'firmado';
    return 'sin_asignacion';
}

export const AVISO_DOCUMENTO_ENLAZADO: Partial<Record<EstadoDocumentoEnlazado, string>> = {
    archivado: 'Este documento fue retirado y ya no está pendiente de firma.',
    firmado: 'Ya firmaste este documento: no tienes nada pendiente en él. Lo encuentras en tu historial.',
};
