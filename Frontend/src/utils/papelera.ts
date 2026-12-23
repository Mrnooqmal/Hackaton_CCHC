export type TipoPapelera = 'incidente' | 'documento' | 'encuesta';

export interface ElementoPapelera {
    tipo: TipoPapelera;
    id: string;
    titulo: string;
    detalle: string;
    obra: string;
    eliminadoEn: string;
    eliminadoPor: string;
    motivo?: string;
    bloqueo?: string;
    tieneArchivo?: boolean;
}

export const claveDe = (e: Pick<ElementoPapelera, 'tipo' | 'id'>) => `${e.tipo}:${e.id}`;

const plano = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export interface FiltrosPapelera {
    tipo: TipoPapelera | 'todo';
    texto: string;
    obra: string;
    por: string;
    dias: number;
}

export const SIN_FILTROS: FiltrosPapelera = { tipo: 'todo', texto: '', obra: '', por: '', dias: 0 };

export function filtrar(items: ElementoPapelera[], f: FiltrosPapelera, antiguosPrimero = false, ahora = new Date()) {
    const palabras = plano(f.texto).split(/\s+/).filter(Boolean);
    const desde = f.dias ? new Date(ahora.getTime() - f.dias * DIA).toISOString() : '';
    return items
        .filter((e) => (f.tipo === 'todo' || e.tipo === f.tipo) && (!f.obra || e.obra === f.obra)
            && (!f.por || e.eliminadoPor === f.por) && e.eliminadoEn >= desde)
        .filter((e) => {
            const todo = plano([e.titulo, e.detalle, e.obra, e.eliminadoPor, e.motivo || ''].join(' '));
            return palabras.every((p) => todo.includes(p));
        })
        .sort((a, b) => (antiguosPrimero ? 1 : -1) * a.eliminadoEn.localeCompare(b.eliminadoEn));
}

export const valoresDe = (items: ElementoPapelera[], campo: 'obra' | 'eliminadoPor') =>
    [...new Set(items.map((e) => e[campo]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));

const DIA = 24 * 60 * 60 * 1000;
const diaDe = (fecha: Date) => fecha.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

export function periodoDe(iso: string, ahora = new Date()) {
    const fecha = new Date(iso);
    if (diaDe(fecha) === diaDe(ahora)) return 'Hoy';
    const dias = (ahora.getTime() - fecha.getTime()) / DIA;
    if (dias <= 7) return 'Últimos 7 días';
    return dias <= 30 ? 'Últimos 30 días' : 'Más antiguos';
}

export function agrupar(items: ElementoPapelera[], ahora = new Date()) {
    const grupos: { periodo: string; items: ElementoPapelera[] }[] = [];
    for (const e of items) {
        const periodo = periodoDe(e.eliminadoEn, ahora);
        const ultimo = grupos[grupos.length - 1];
        if (ultimo?.periodo === periodo) ultimo.items.push(e);
        else grupos.push({ periodo, items: [e] });
    }
    return grupos;
}
