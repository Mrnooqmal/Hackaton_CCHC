import type { CasoResumen } from '../api/incidents.api';
import { ordenarCasos } from './incidentes';
import { fechaCorta } from './papeles';
import { plural } from './plural';

export type FiltroDeCasos = 'todos' | 'incidente' | 'hallazgo';

const ETIQUETA_TIPO: Record<string, string> = {
    accidente: 'Accidente',
    incidente: 'Incidente',
    condicion_subestandar: 'Hallazgo · condición subestándar',
    accion_subestandar: 'Hallazgo · acción subestándar',
};

export const tituloDelCaso = (c: CasoResumen): string => {
    const tipo = c.tipo ? ETIQUETA_TIPO[c.tipo] || c.tipo : 'Caso';
    return c.gravedad && c.gravedad !== 'leve' ? `${tipo} · ${c.gravedad}` : tipo;
};

export const fechaDelCaso = (c: CasoResumen): string => {
    if (!c.fecha) return 'Sin fecha';
    const fecha = fechaCorta(c.fecha.slice(0, 10));
    return c.hora ? `${fecha}, ${c.hora.slice(0, 5)}` : fecha;
};

export const estadoDelCaso = (c: CasoResumen): 'Anonimizado' | 'Rechazado' | 'Cerrado' | 'Abierto' => {
    if (c.anonimizadoEl) return 'Anonimizado';
    if (c.rechazado) return 'Rechazado';
    return c.estado === 'cerrado' ? 'Cerrado' : 'Abierto';
};

export const avanceEnTexto = (c: CasoResumen): string =>
    (c.avance.total === 0 ? 'No exige papeles' : `${c.avance.cumplidos} de ${plural(c.avance.total, 'papel', 'papeles')}`);

export const ordenarResumenes = (casos: readonly CasoResumen[]): CasoResumen[] => ordenarCasos(casos.map((caso) => ({
    caso,
    clasificacion: caso.clasificacion,
    estado: caso.estado,
    anonimizadoEl: caso.anonimizadoEl,
    fecha: caso.fecha ?? undefined,
    hora: caso.hora ?? undefined,
    createdAt: caso.createdAt ?? undefined,
}))).map((ordenable) => ordenable.caso);

const sinTildes = (texto: string) => texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const textoDelCaso = (c: CasoResumen) => sinTildes([
    tituloDelCaso(c), c.gravedad || '', c.clasificacion, estadoDelCaso(c), fechaDelCaso(c), c.fecha || '',
].join(' '));

export const buscarCasos = (casos: readonly CasoResumen[], termino: string): CasoResumen[] => {
    const buscado = sinTildes(termino.trim());
    return buscado ? casos.filter((c) => textoDelCaso(c).includes(buscado)) : [...casos];
};

export const filtrarPorClase = (casos: readonly CasoResumen[], filtro: FiltroDeCasos): CasoResumen[] =>
    (filtro === 'todos' ? [...casos] : casos.filter((c) => c.clasificacion === filtro));
