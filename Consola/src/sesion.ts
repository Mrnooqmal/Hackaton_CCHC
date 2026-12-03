/**
 * La sesión de la consola. Ver docs/consola-login.md.
 *
 * El token vive en `sessionStorage` y no en `localStorage`: se borra al cerrar
 * la pestaña. En un computador compartido, la diferencia es que la sesión no
 * sigue abierta para quien lo use después.
 */

const CLAVE = 'consola.sesion';

/**
 * Dónde vive la API.
 *
 * `undefined` (la variable no existe) y `''` (cadena vacía) NO son lo mismo, a
 * propósito: vacía significa «el mismo origen», que es como corre en local;
 * ausente significa que nadie la configuró, y entonces la consola lo dice en
 * vez de pedirse los datos a sí misma y mostrar un 404 incomprensible. En el
 * sitio publicado son orígenes distintos (consola… y api…), así que ahí la
 * variable es obligatoria.
 */
const CRUDO = import.meta.env.VITE_API_CONSOLA;
export const API: string | null = CRUDO === undefined ? null : CRUDO.replace(/\/$/, '');

export interface Sesion {
    token: string;
    usuario: string;
    /** Cuándo deja de servir, en milisegundos desde la época. */
    vence: number;
}

export function guardada(): Sesion | null {
    try {
        const crudo = sessionStorage.getItem(CLAVE);
        if (!crudo) return null;
        const s = JSON.parse(crudo) as Sesion;
        // Una sesión vencida es lo mismo que no tenerla: se descarta acá para
        // que la pantalla no muestre datos viejos mientras el servidor la rechaza.
        if (!s?.token || !Number.isFinite(s.vence) || s.vence <= Date.now()) return null;
        return s;
    } catch { return null; }
}

const guardar = (s: Sesion | null) => {
    try { if (s) sessionStorage.setItem(CLAVE, JSON.stringify(s)); else sessionStorage.removeItem(CLAVE); }
    catch { /* en modo privado puede fallar: la sesión vive solo en memoria */ }
};

export function salir() { guardar(null); }

export class ErrorSesion extends Error {}

/**
 * Ingresa. Devuelve la sesión, o lanza con un mensaje que se puede mostrar.
 *
 * No traduce el error del servidor a algo más específico: el servidor responde
 * lo mismo para «ese usuario no existe» y «esa clave no es», a propósito.
 */
export async function ingresar(usuario: string, clave: string): Promise<Sesion> {
    if (API === null) throw new Error('Falta configurar la dirección de la API (VITE_API_CONSOLA).');

    let r: Response;
    try {
        r = await fetch(`${API}/consola/ingresar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ usuario, clave }),
        });
    } catch {
        throw new Error('No se pudo contactar al servidor. ¿Hay conexión?');
    }

    const cuerpo = await r.json().catch(() => ({}));
    if (!r.ok) {
        if (r.status === 429) throw new Error('Demasiados intentos. Esperá un minuto y volvé a probar.');
        throw new Error(cuerpo?.error || 'No se pudo ingresar.');
    }

    const datos = cuerpo?.data ?? cuerpo;
    if (!datos?.token) throw new Error('El servidor no devolvió una sesión.');

    const s: Sesion = {
        token: datos.token,
        usuario: datos.usuario || usuario,
        vence: Date.now() + (Number(datos.expiraEn) || 0) * 1000,
    };
    guardar(s);
    return s;
}

/**
 * Pide algo a la API con la sesión puesta.
 *
 * Un 401 no se reintenta ni se disimula: lanza `ErrorSesion`, y la aplicación
 * vuelve a la pantalla de ingreso. Un token vencido tiene que verse como lo que
 * es y no como «no hay datos».
 */
export async function pedir<T>(ruta: string, sesion: Sesion): Promise<T> {
    const r = await fetch(`${API}${ruta}`, {
        headers: { Authorization: `Bearer ${sesion.token}` },
        cache: 'no-store',
    });
    if (r.status === 401 || r.status === 403) {
        salir();
        throw new ErrorSesion('La sesión venció. Volvé a ingresar.');
    }
    if (!r.ok) throw new Error(`El servidor respondió ${r.status}.`);
    const cuerpo = await r.json();
    return (cuerpo?.data ?? cuerpo) as T;
}
