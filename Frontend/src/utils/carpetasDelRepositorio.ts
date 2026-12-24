import type { IconType } from 'react-icons';
import { FiAlertTriangle, FiArchive, FiCalendar, FiFile, FiFolder, FiHome, FiShield, FiUsers } from 'react-icons/fi';
import type { Document } from '../api/client';

/** Documento tal como llega al repositorio: trae campos que el tipo base no declara. */
export type RepoDocument = Document & {
    clasificacion?: string;
    fase?: string | null;
    obraId?: string | null;
    creatorName?: string | null;
    createdBy?: string | null;
};

export type FolderKey = 'empresa' | 'obra' | 'ds44' | 'incidentes' | 'repositorio' | 'diario' | 'trabajador' | 'otros';

export const FOLDERS: Record<FolderKey, { label: string; detalle: string; icon: IconType }> = {
    ds44:        { label: 'DS44 · Cumplimiento',     detalle: 'El formulario de fiscalización, sección por sección: qué está y qué falta.', icon: FiShield },
    obra:        { label: 'Documentos de obra',      detalle: 'Procedimientos, planes y actas propios de esta obra.',      icon: FiHome },
    empresa:     { label: 'Documentos de empresa',   detalle: 'Reglamento interno y política de SST, para todas las obras.', icon: FiArchive },
    incidentes:  { label: 'Incidentes y hallazgos',  detalle: 'Los papeles, fotos e informes de cada caso.',               icon: FiAlertTriangle },
    trabajador:  { label: 'Documentos de personas',  detalle: 'Lo que pertenece a una persona en particular.',             icon: FiUsers },
    diario:      { label: 'Registros y actividades', detalle: 'Actas y registros de la operación diaria.',                 icon: FiCalendar },
    repositorio: { label: 'Repositorio general',     detalle: 'Archivos de apoyo que no van en las otras carpetas.',       icon: FiFolder },
    otros:       { label: 'Otros',                   detalle: 'Documentos sin clasificar.',                                icon: FiFile },
};
export const FOLDER_ORDER = Object.keys(FOLDERS) as FolderKey[];

/** Las carpetas en las que se sube a mano; las demás se llenan desde su módulo. */
export type CarpetaConSubida = 'obra' | 'repositorio';
export const admiteSubida = (k: FolderKey | null): k is CarpetaConSubida => k === 'obra' || k === 'repositorio';

export const folderOf = (doc: { clasificacion?: string; fase?: string | null }): FolderKey => {
    if (doc.clasificacion === 'empresa') return 'empresa';
    if (doc.fase) return 'ds44';
    switch (doc.clasificacion) {
        case 'obra': return 'obra';
        case 'repositorio': return 'repositorio';
        case 'diario': return 'diario';
        case 'trabajador': return 'trabajador';
        default: return 'otros';
    }
};
