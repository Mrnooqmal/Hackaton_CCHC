import type { FilaEnReintento } from '../api/personas.api';

const horaChile = (iso: string): string =>
    new Date(iso).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Santiago' });

export function textoProximoIntento(f: FilaEnReintento, ahora: Date = new Date()): string {
    if (f.reintentandoAhora) return `Reintentando ahora (intento ${f.intentos} de ${f.maxIntentos})`;
    const siguiente = Math.min(f.intentos + 1, f.maxIntentos);
    if (!f.proximoIntentoEn) return `Intento ${siguiente} de ${f.maxIntentos}, en unos minutos`;
    const minutos = Math.ceil((new Date(f.proximoIntentoEn).getTime() - ahora.getTime()) / 60000);
    const cuando = minutos <= 0 ? 'en cualquier momento' : minutos === 1 ? 'en 1 minuto' : `en ${minutos} minutos`;
    return `Intento ${siguiente} de ${f.maxIntentos} a las ${horaChile(f.proximoIntentoEn)} (${cuando})`;
}

export const tituloEnReintento = (n: number): string =>
    n === 1 ? '1 fila espera un nuevo intento' : `${n} filas esperan un nuevo intento`;
