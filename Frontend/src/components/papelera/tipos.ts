import { FiAlertTriangle, FiClipboard, FiFileText } from 'react-icons/fi';

export const TIPOS = {
    incidente: { icono: FiAlertTriangle, nombre: 'Incidente' },
    documento: { icono: FiFileText, nombre: 'Documento' },
    encuesta: { icono: FiClipboard, nombre: 'Encuesta' },
} as const;

export const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago', dateStyle: 'medium', timeStyle: 'short' });
