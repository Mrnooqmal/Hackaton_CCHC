import { apiRequest } from './client';
import type { SurveyQuestionType } from './surveys.api';

export interface ElementoEliminado {
    tipo: 'documento' | 'encuesta';
    id: string;
    titulo: string;
    detalle: string | null;
    obraId: string | null;
    eliminado: { en: string; porNombre: string | null };
    tieneArchivo?: boolean;
}

export interface ContenidoEliminado {
    descripcion: string;
    contenido?: string;
    archivoNombre?: string | null;
    version?: string | number | null;
    fecha?: string | null;
    tieneArchivo?: boolean;
    preguntas?: { questionId: string; titulo: string; tipo: SurveyQuestionType; opciones: string[]; escalaMax: number | null }[];
    respuestas?: Record<string, (string | number)[]> | null;
}

export const papeleraApi = {
    ver: (tipo: ElementoEliminado['tipo'], id: string) => apiRequest<ContenidoEliminado>(`/tenants/papelera/${tipo}/${id}`),
    listar: () => apiRequest<{ items: ElementoEliminado[] }>('/tenants/papelera'),
    restaurar: (tipo: ElementoEliminado['tipo'], id: string) =>
        apiRequest<{ id: string }>(`/tenants/papelera/${tipo}/${id}/restaurar`, { method: 'PUT' }),
    abrirArchivo: (id: string) => apiRequest<{ url: string; nombre: string }>(`/tenants/papelera/documento/${id}/archivo`),
};
