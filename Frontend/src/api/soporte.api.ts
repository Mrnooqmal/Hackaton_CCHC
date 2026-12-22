import { apiRequest } from './client';
import { uploadsApi } from './uploads.api';

// Tickets de soporte. El cliente no manda la prioridad ni la empresa: las pone
// el servidor (docs/soporte-tickets.md §3 y §9).

/** "¿Puedes seguir trabajando?" */
export type Bloqueo = 'nadie_trabaja' | 'funcion_caida' | 'con_rodeo' | 'sin_falla';

/** "¿A quiénes afecta?" — solo se pregunta cuando hay bloqueo. */
export type Alcance = 'obra_completa' | 'varias_personas' | 'solo_yo';

export type Prioridad = 'P1' | 'P2' | 'P3' | 'P4';

export interface TicketNuevo {
    mensaje: string;
    bloqueo: Bloqueo;
    alcance?: Alcance | null;
    /** Contexto que arma la pantalla, no la persona. */
    ruta?: string;
    obraId?: string | null;
    version?: string;
    conSenal?: boolean;
    /**
     * Nombres para el correo; el servidor usa los identificadores de la sesión.
     * El de la EMPRESA no va acá: lo resuelve el servidor desde la tabla, porque
     * termina en el asunto del correo de soporte y un nombre puesto por el
     * navegador desviaría las reglas del buzón.
     */
    obraNombre?: string | null;
    personaNombre?: string | null;
    /**
     * Clave en S3 de la captura, que el navegador ya subió. El servidor
     * comprueba que sea una captura de ESTA empresa antes de guardarla:
     * `esCapturaDeSoporte` en Backend/lib/almacenamiento.js.
     */
    capturaClave?: string | null;
}

export interface TicketCreado {
    ticketId: string;
    prioridad: Prioridad;
    recibidoEl: string;
    venceRespuesta: string;
    venceResolucion: string;
}

export interface Ticket extends TicketCreado {
    personaId: string;
    mensaje: string;
    bloqueo: Bloqueo;
    alcance: Alcance | null;
    ruta: string | null;
}

export const soporteApi = {
    crear: (data: TicketNuevo) =>
        apiRequest<TicketCreado>('/soporte/tickets', {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    /**
     * Sube la captura y devuelve su clave, que después viaja en el ticket.
     *
     * No llama a `confirmUpload` a propósito: eso daría de alta un documento en
     * la tabla de la empresa, y una captura de soporte no es documentación de
     * la obra. Vive en el bucket de trabajo y la borra la retención del ticket.
     */
    subirCaptura: async (archivo: File): Promise<string> => {
        const r = await uploadsApi.getUploadUrl({
            archivo,
            fileName: archivo.name || 'captura.png',
            fileType: archivo.type,
            fileSize: archivo.size,
            categoria: 'soporte',
        });
        if (!r.success || !r.data) throw new Error(r.error || 'No pudimos preparar la subida.');
        const put = await fetch(r.data.uploadUrl, {
            method: 'PUT',
            body: archivo,
            headers: r.data.uploadHeaders,
        });
        if (!put.ok) throw new Error(`La captura no se pudo subir (${put.status}).`);
        return r.data.fileKey;
    },

    /** Los propios; con `empresa.ver`, los de toda la empresa. */
    listar: () => apiRequest<{ total: number; tickets: Ticket[] }>('/soporte/tickets'),
};

/* ─── Textos compartidos entre el formulario y la lista ──────────────────── */

export const PRIORIDAD_LABEL: Record<Prioridad, string> = {
    P1: 'P1 · El sistema no se puede usar',
    P2: 'P2 · Una función no deja seguir',
    P3: 'P3 · Hay una forma alternativa',
    P4: 'P4 · Duda o sugerencia',
};

/** Lo que se le promete a quien reporta, para que la pantalla no lo invente. */
export const PRIORIDAD_COMPROMISO: Record<Prioridad, string> = {
    P1: 'Respuesta en 3 horas hábiles, solución o alternativa en 12.',
    P2: 'Respuesta en 6 horas hábiles, solución o alternativa en 2 días.',
    P3: 'Respuesta en 8 horas hábiles, solución en 3 días.',
    P4: 'Respuesta en 12 horas hábiles, respuesta final en 4 días.',
};
