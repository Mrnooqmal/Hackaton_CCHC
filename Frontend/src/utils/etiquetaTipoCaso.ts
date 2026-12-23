import type { Incident } from '../api/client';

export const ETIQUETA_TIPO: Record<Incident['tipo'], string> = {
    accidente: 'Accidente',
    incidente: 'Incidente',
    condicion_subestandar: 'Condición subestándar',
    accion_subestandar: 'Acción subestándar',
};
