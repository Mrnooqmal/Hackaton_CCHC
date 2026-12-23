import { apiRequest } from './client';

/** Documentos y encuestas eliminados. Los incidentes se piden a su propio módulo. */
export interface ElementoEliminado {
    tipo: 'documento' | 'encuesta';
    id: string;
    titulo: string;
    detalle: string | null;
    obraId: string | null;
    eliminado: { en: string; porNombre: string | null };
    tieneArchivo?: boolean;
}

/** Contenido de un elemento, para verlo sin restaurarlo. */
export interface ContenidoEliminado {
    descripcion: string;
    contenido?: string;
    archivoNombre?: string | null;
    version?: string | number | null;
    fecha?: string | null;
    tieneArchivo?: boolean;
    preguntas?: { questionId: string; titulo: string; tipo: 'multiple' | 'escala' | 'abierta'; opciones: string[]; escalaMax: number | null }[];
    /** Sin nombres; null si la sesión no gestiona la encuesta o son datos de salud. */
    respuestas?: Record<string, (string | number)[]> | null;
}

export const papeleraApi = {
    ver: (tipo: ElementoEliminado['tipo'], id: string) => apiRequest<ContenidoEliminado>(`/papelera/${tipo}/${id}`),
    listar: () => apiRequest<{ items: ElementoEliminado[] }>('/papelera'),
    restaurar: (tipo: ElementoEliminado['tipo'], id: string) =>
        apiRequest<{ id: string }>(`/papelera/${tipo}/${id}/restaurar`, { method: 'PUT' }),
    abrirArchivo: (id: string) => apiRequest<{ url: string; nombre: string }>(`/papelera/documento/${id}/archivo`),
};
