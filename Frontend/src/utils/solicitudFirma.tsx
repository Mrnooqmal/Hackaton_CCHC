import type { ReactNode } from 'react';
import { FiClock, FiLayers, FiShield, FiFileText, FiAlertCircle, FiSearch, FiBriefcase } from 'react-icons/fi';

// Tipos de solicitud de firma: los mismos en el módulo de solicitudes y en la
// ficha de una persona. `requiresDoc`: no se puede pedir sin adjuntar archivo.
export const REQUEST_TYPES: Record<string, { label: string; icon: ReactNode; color: string; requiresDoc?: boolean }> = {
    CHARLA_5MIN: { label: 'Charla 5 Minutos', icon: <FiClock />, color: 'var(--primary-500)', requiresDoc: false },
    CAPACITACION: { label: 'Capacitación', icon: <FiLayers />, color: 'var(--info-500)', requiresDoc: true },
    INDUCCION: { label: 'Inducción', icon: <FiShield />, color: 'var(--success-600)', requiresDoc: true },
    ENTREGA_EPP: { label: 'Entrega EPP', icon: <FiShield />, color: 'var(--success-500)', requiresDoc: true },
    DOCUMENTO_GENERAL: { label: 'Documento General', icon: <FiFileText />, color: 'var(--warning-500)', requiresDoc: true },
    ART: { label: 'Análisis de Riesgos', icon: <FiAlertCircle />, color: 'var(--warning-500)', requiresDoc: true },
    PROCEDIMIENTO: { label: 'Procedimiento', icon: <FiFileText />, color: 'var(--info-600)', requiresDoc: true },
    INSPECCION: { label: 'Inspección', icon: <FiSearch />, color: 'var(--neutral-600)', requiresDoc: false },
    REGLAMENTO: { label: 'Reglamento Interno', icon: <FiFileText />, color: 'var(--primary-600)', requiresDoc: true },
    OTRO: { label: 'Otro', icon: <FiBriefcase />, color: 'var(--neutral-500)' },
};

// El navegador a veces no informa el tipo del archivo: se deduce de la extensión.
export const conTipoMime = (file: File): File => {
    if (file.type) return file;
    const ext = file.name.split('.').pop()?.toLowerCase();
    const mimeMap: Record<string, string> = {
        pdf: 'application/pdf',
        doc: 'application/msword',
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        xls: 'application/vnd.ms-excel',
        xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
    };
    return new File([file], file.name, { type: mimeMap[ext || ''] || 'application/octet-stream' });
};
