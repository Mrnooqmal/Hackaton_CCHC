import { apiRequest } from './client';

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
    /** Nombres para el correo; el servidor usa los identificadores de la sesión. */
    empresaNombre?: string | null;
    obraNombre?: string | null;
    personaNombre?: string | null;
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
