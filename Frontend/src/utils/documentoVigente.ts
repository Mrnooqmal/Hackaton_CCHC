import type { Document } from '../api/documents.api';

/** Los informes que genera un caso van al final: no son el archivo que la persona cargó. */
const generado = (d: Document) => (d.tipo === 'INVESTIGACION_ACCIDENTE' ? 1 : 0);
const fechaDe = (d: Document) => String(d.fecha || d.updatedAt || d.createdAt || '');

/** Mismo criterio que el motor de completitud: mayor versión y, a igual versión, el más reciente. */
export const porVigencia = <D extends Document>(documentos: D[]): D[] => documentos.slice()
    .sort((a, b) => (generado(a) - generado(b)) || ((b.version || 0) - (a.version || 0)) || fechaDe(b).localeCompare(fechaDe(a)));
