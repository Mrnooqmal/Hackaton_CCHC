// Lo que la consola lee. Ver docs/consola-app.md.
//
// Empresas y Uso piden a la API de la consola (GET /consola/agregados) los
// conteos que deja el proceso nocturno; Soporte pide los tickets a la misma API,
// con la sesión del ingreso. Salud es el único archivo estático: datos/salud.json
// del propio origen, que no pasa por el ingreso.

import { pedir, ErrorSesion, type Sesion } from './sesion';

export type Estado = 'bien' | 'aviso' | 'mal' | 'nose';

/* ─── Salud del sistema (scripts/salud-sistema.js --json) ────────────────── */

/** Genérico en `items` para que cada bloque tipe los suyos sin perderlos. */
export interface Bloque<T = unknown> {
    estado: Estado;
    detalle: string;
    items?: T[];
    [k: string]: unknown;
}

export interface Frontend {
    estado: Estado;
    detalle: string;
    codigo?: string;
    ms?: number;
    url?: string;
}

export interface Certificado {
    nombres: string[];
    estado: string;
    dias: number | null;
    salud: Estado;
    enUso: boolean;
}

export interface Ambiente {
    stage: string;
    estado: Estado;
    bloques: Record<string, Bloque>;
}

export interface Salud {
    generadoEl: string;
    estado: Estado;
    ambientes: Ambiente[];
    certificados: Bloque<Certificado>;
    frontend: Record<string, Frontend>;
}

/* ─── Agregados (handlers/consola/agregados.js) ──────────────────────────── */

export interface MasaLaboral {
    valor: number | null;
    origen: 'obras' | 'ficha' | 'ninguno';
    aproximada: boolean;
    obrasSinDeclarar: number;
}

/**
 * Quién no ha entrado todavía, y qué se puede hacer.
 *
 * `personas.nuncaAccedieron` dice cuántas son; esto dice qué hacer con ellas: a
 * `conCorreo` se le manda el enlace de 72 horas desde su ficha, a `sinCorreo`
 * hay que activarla en terreno, y a `suprimidas` el envío le va a fallar siempre
 * porque su dirección rebotó.
 */
export interface Accesos {
    pendientes: number;
    conCorreo: number;
    sinCorreo: number;
    /** `null` si no se pudo consultar la tabla de supresión. */
    suprimidas: number | null;
    proximoVencimiento: string | null;
    vencidas: number;
}

export interface Cargas {
    total: number;
    filas: number;
    creadas: number;
    fallidas: number;
    enProceso: number;
    ultima: {
        creadaEn: string | null;
        estado: string | null;
        filas: number | null;
        creadas: number | null;
        fallidas: number | null;
        /** Si marcaron la casilla de enviar el correo de bienvenida. */
        pidioCorreo: boolean;
    } | null;
}

export interface Licencias {
    total: number;
    vigentes: number;
    usadas: number;
    revocadas: number;
    vencidas: number;
    proximoVencimiento: string | null;
}

export interface AgregadoEmpresa {
    tenantId: string;
    empresa: string | null;
    calculadoEl: string;
    personas: { total: number; activas: number; porRol: Record<string, number>; conAcceso: number; nuncaAccedieron: number; altasPorMes: Record<string, number> };
    accesos: Accesos;
    cargas: Cargas;
    correos: { enlacesEnviados: number; ultimoEnvio: string | null; porMes: Record<string, number> };
    obras: { total: number; activas: number; conDotacion: number; sinDotacion: number; dotacionDeclarada: number };
    masaLaboral: MasaLaboral;
    cumplimiento: { consolidado: { cumplidos: number; exigibles: number; progreso: number | null }; obras: Record<string, { progreso: number | null; cumplidos: number; exigibles: number }> };
    registros: { total: number; porTabla: Record<string, number>; porMes: Record<string, Record<string, number>> };
    siniestralidad: { accidentes: number; diasPerdidos: number; masaLaboral: number | null; tasaAccidentabilidad: number | null; siniestralidad: number | null; tasaFrecuencia: number | null; porTipo: Record<string, number>; porGravedad: Record<string, number> };
    actividad: { creadaEl: string | null; primerRegistro: string | null; ultimoRegistro: string | null; ultimoAcceso: string | null; firmasPorHora: Record<string, number> };
}

export interface AgregadoGlobal {
    tenantId: string;
    calculadoEl: string;
    empresas: number;
    personas: number;
    personasConAcceso: number;
    accesos: { pendientes: number; conCorreo: number; sinCorreo: number; vencidas: number };
    /** `null` si el proceso nocturno no pudo leer la tabla de licencias. */
    licencias: Licencias | null;
    obras: number;
    masaLaboral: { valor: number; aproximada: boolean };
    cumplimiento: { cumplidos: number; exigibles: number; progreso: number | null };
    siniestralidad: { accidentes: number; diasPerdidos: number; tasaAccidentabilidad: number | null; siniestralidad: number | null };
    registros: { total: number; porTabla: Record<string, number> };
}

export interface Agregados {
    global: AgregadoGlobal;
    empresas: AgregadoEmpresa[];
}

/* ─── Tickets de soporte ─────────────────────────────────────────────────── */

export type EstadoTicket = 'recibido' | 'en_curso' | 'resuelto';

export const ETIQUETA_TICKET: Record<EstadoTicket, string> = {
    recibido: 'Recibido',
    en_curso: 'En curso',
    resuelto: 'Resuelto',
};

/**
 * Nombres legibles de lo que cuentan los agregados.
 *
 * Las claves son los nombres de las variables de entorno de las tablas
 * (handlers/consola/agregados.js), que no se leen: «ACTIVITIES_TABLE» obliga a
 * traducir mentalmente en la pantalla. Una tabla que no esté acá sale con su
 * clave en minúsculas, feo pero visible: si mañana se cuenta una tabla nueva,
 * el panel la muestra igual en vez de esconderla.
 */
export const ETIQUETA_TABLA: Record<string, string> = {
    ACTIVITIES_TABLE: 'Actividades',
    AUSENCIAS_TABLE: 'Ausencias',
    DOCUMENTS_TABLE: 'Documentos',
    EPP_TABLE: 'Entregas de EPP',
    ESTRUCTURA_TABLE: 'Estructura preventiva',
    INCIDENTS_TABLE: 'Incidentes',
    SIGNATURES_TABLE: 'Firmas',
    SIGNATURE_REQUESTS_TABLE: 'Solicitudes de firma',
    SUGGESTIONS_TABLE: 'Sugerencias',
    SURVEYS_TABLE: 'Encuestas',
};

export const etiquetaTabla = (t: string) => ETIQUETA_TABLA[t] ?? t.replace('_TABLE', '').toLowerCase();

/** Los roles que trae `personas.porRol`, como los nombra la aplicación. */
export const ETIQUETA_ROL: Record<string, string> = {
    admin: 'Administrador',
    jefe_obra: 'Jefe de Obra',
    prevencionista: 'Prevencionista',
    supervisor: 'Supervisor',
    trabajador: 'Persona trabajadora',
};

export const etiquetaRol = (r: string) => ETIQUETA_ROL[r] ?? r;

/** Lo que trae la lista: un resumen, nunca el texto completo ni el contexto. */
export interface TicketResumen {
    ticketId: string;
    tenantId: string;
    /** Lo guarda el handler de soporte al crear. Los tickets viejos no lo traen. */
    empresa: string | null;
    /** Quién de nosotros atiende a esa empresa, congelado al crear el ticket. */
    responsable: string | null;
    prioridad: 'P1' | 'P2' | 'P3' | 'P4';
    estado: EstadoTicket;
    recibidoEl: string;
    cerradoEl: string | null;
    venceRespuesta: string;
    bloqueo: string;
    alcance: string | null;
    resumen: string;
    recortado: boolean;
    /** Si trae captura. La imagen no viene en la lista: se pide con el detalle. */
    conCaptura: boolean;
}

/** El detalle. Pedirlo deja traza de quién lo leyó: ver docs/soporte-tickets.md. */
export interface TicketDetalle extends Omit<TicketResumen, 'resumen' | 'recortado'> {
    mensaje: string;
    personaId: string | null;
    venceResolucion: string;
    estadoPor?: string;
    estadoEl?: string;
    contexto?: { ip?: string; dispositivo?: string; ruta?: string | null; rol?: string | null; conSenal?: boolean | null };
    /**
     * URL firmada de la captura, válida cinco minutos. La firma la API al
     * entregar el detalle, que es la lectura que queda en la auditoría. Es `null`
     * si el ticket no trae captura o si la firma falló.
     */
    capturaUrl?: string | null;
}

/* ─── La carga ───────────────────────────────────────────────────────────── */

export type Carga<T> =
    | { estado: 'cargando' }
    | { estado: 'listo'; datos: T }
    | { estado: 'sin-datos' }
    | { estado: 'error'; motivo: string };

/**
 * Trae un JSON del propio origen.
 *
 * Distingue «no está» de «falló», porque significan cosas distintas y la
 * pantalla las dice distinto: un archivo estático no pasa por el ingreso, así
 * que los datos reales NO se publican y «no está» es el caso normal, no un
 * error que haya que arreglar.
 */
export async function traer<T>(ruta: string): Promise<Carga<T>> {
    try {
        const r = await fetch(ruta, { cache: 'no-store' });
        if (r.status === 404) return { estado: 'sin-datos' };
        if (!r.ok) return { estado: 'error', motivo: `El servidor respondió ${r.status}.` };
        const texto = await r.text();
        // Un index.html servido en lugar del JSON (el 404 → index.html que hace
        // CloudFront para las rutas de la aplicación) no es un dato: es ausencia.
        if (texto.trimStart().startsWith('<')) return { estado: 'sin-datos' };
        return { estado: 'listo', datos: JSON.parse(texto) as T };
    } catch (err) {
        return { estado: 'error', motivo: err instanceof Error ? err.message : 'No se pudo leer el archivo.' };
    }
}

/* ─── Frescura ───────────────────────────────────────────────────────────── */

/**
 * Horas desde que se calculó un dato.
 *
 * Importa más de lo que parece: estas cifras las produce un proceso nocturno. Si
 * el proceso deja de correr, la consola seguiría mostrando los mismos números
 * para siempre, y nadie lo notaría. Así que la pantalla dice siempre cuándo se
 * calcularon, y avisa cuando ya no se pueden creer.
 */
export function frescura(iso: string | undefined, cadaHoras = 24) {
    if (!iso) return { horas: null, estado: 'nose' as Estado, texto: 'sin fecha de cálculo' };
    const h = (Date.now() - new Date(iso).getTime()) / 3600000;
    if (Number.isNaN(h)) return { horas: null, estado: 'nose' as Estado, texto: 'fecha de cálculo ilegible' };
    const texto = h < 1 ? 'hace menos de una hora'
        : h < 48 ? `hace ${Math.round(h)} h`
            : `hace ${Math.round(h / 24)} días`;
    // 1,5 veces su período: con margen, pero sin tapar un proceso detenido.
    const estado: Estado = h > cadaHoras * 3 ? 'mal' : h > cadaHoras * 1.5 ? 'aviso' : 'bien';
    return { horas: h, estado, texto };
}

export const ETIQUETA_ESTADO: Record<Estado, string> = {
    bien: 'Bien',
    aviso: 'Con avisos',
    mal: 'Con problemas',
    nose: 'No se pudo medir',
};

/** El peor de varios estados: con un solo problema, nada dice «bien». */
const ORDEN: Estado[] = ['bien', 'nose', 'aviso', 'mal'];
export const peorDe = (lista: Estado[]): Estado =>
    lista.reduce<Estado>((a, b) => (ORDEN.indexOf(b) > ORDEN.indexOf(a) ? b : a), 'bien');

export const numero = (n: number | null | undefined) =>
    n === null || n === undefined ? null : n.toLocaleString('es-CL');

export const fechaHora = (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'sin dato';

/** Sin hora: para un vencimiento, la hora exacta no cambia ninguna decisión. */
export const fechaCorta = (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: 'numeric' }) : 'sin dato';

/* ─── Lo que llega de la API, con la sesión puesta ───────────────────────── */

/**
 * Trae algo de la API de la consola.
 *
 * Separa tres cosas que la pantalla dice distinto: todavía no hay corridas del
 * proceso nocturno (`sin-datos`), la sesión venció (vuelve al ingreso) y
 * cualquier otra falla (`error`, con el motivo a la vista).
 */
export async function traerDeApi<T extends { global: unknown }>(
    ruta: string,
    sesion: Sesion,
    alCaducar: () => void,
): Promise<Carga<T>> {
    try {
        const datos = await pedir<T>(ruta, sesion);
        // El proceso nocturno todavía no corrió: no es un error, es que no hay
        // nada que mostrar, y la pantalla explica cómo se genera.
        if (!datos || datos.global === null) return { estado: 'sin-datos' };
        return { estado: 'listo', datos };
    } catch (err) {
        if (err instanceof ErrorSesion) { alCaducar(); return { estado: 'sin-datos' }; }
        return { estado: 'error', motivo: err instanceof Error ? err.message : 'No se pudo leer.' };
    }
}

/** Lo que recibe cada pantalla. */
export interface PropsPantalla {
    sesion: Sesion;
    alCaducar: () => void;
}
