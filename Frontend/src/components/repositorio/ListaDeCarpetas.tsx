import { FiChevronRight } from 'react-icons/fi';
import { ancla } from '../../ayuda/registro';
import type { ResumenCompletitud } from '../../utils/completitud';
import { FOLDERS, type FolderKey } from '../../utils/carpetasDelRepositorio';

interface ListaDeCarpetasProps {
    carpetas: FolderKey[];
    /** Cuánto hay en cada una, en palabras. */
    cuenta: (carpeta: FolderKey) => string;
    /** El DS 44 como formulario, destacado arriba; si no, es una carpeta más (ámbito personal). */
    conFormulario: boolean;
    /** Avance del formulario: `undefined` cargando, `null` si no se pudo obtener. */
    avance: ResumenCompletitud | null | undefined;
    puedeSubir: boolean;
    onAbrir: (carpeta: FolderKey) => void;
}

/**
 * La raíz del repositorio. El DS 44 va aparte y con peso propio: no guarda
 * archivos, dice cómo va la obra ante una fiscalización. Las carpetas son
 * renglones sin caja, con el ícono neutro: el color queda para el avance.
 */
export default function ListaDeCarpetas({ carpetas, cuenta, conFormulario, avance, puedeSubir, onAbrir }: ListaDeCarpetasProps) {
    const Escudo = FOLDERS.ds44.icon;
    const filas = carpetas.filter((k) => k !== 'ds44' || !conFormulario);
    return (
        <div {...ancla('repositorio.carpetas')}>
            {conFormulario && carpetas.includes('ds44') && (
                <button type="button" className="repo-fuf" onClick={() => onAbrir('ds44')} {...ancla('repositorio.ds44')}>
                    <Escudo size={26} className="repo-fuf-icono" aria-hidden="true" />
                    <span className="repo-carpeta-texto">
                        <span className="repo-carpeta-nombre">{FOLDERS.ds44.label}</span>
                        <span className="repo-carpeta-detalle">{FOLDERS.ds44.detalle}</span>
                    </span>
                    {avance === undefined && (
                        <span className="repo-fuf-avance" aria-hidden="true">
                            <span className="ui-skel ui-skel--linea" style={{ display: 'block', width: '100%', height: 14, margin: '6px 0' }} />
                            <span className="repo-fuf-barra" />
                        </span>
                    )}
                    {avance && (
                        <span className="repo-fuf-avance">
                            <span className="repo-fuf-cifras">
                                <strong>{avance.progreso}%</strong>
                                <span>{avance.cumplidos} de {avance.exigibles} completados</span>
                            </span>
                            <span className={`repo-fuf-barra${avance.progreso === 100 ? ' is-completa' : ''}`}><span style={{ width: `${avance.progreso}%` }} /></span>
                        </span>
                    )}
                    <FiChevronRight size={18} className="repo-carpeta-flecha" aria-hidden="true" />
                </button>
            )}
            {filas.length > 0 && (
                <ul className="repo-carpetas">
                    {filas.map((k) => {
                        const { icon: Icono, label, detalle } = FOLDERS[k];
                        return (
                            <li key={k}>
                                <button type="button" className="repo-carpeta" onClick={() => onAbrir(k)} {...(k === 'obra' && puedeSubir ? ancla('repositorio.subir') : {})}>
                                    <Icono size={22} className="repo-carpeta-icono" aria-hidden="true" />
                                    <span className="repo-carpeta-texto">
                                        <span className="repo-carpeta-nombre">{label}</span>
                                        <span className="repo-carpeta-detalle">{detalle}</span>
                                    </span>
                                    <span className="repo-carpeta-cuenta">{cuenta(k)}</span>
                                    <FiChevronRight size={18} className="repo-carpeta-flecha" aria-hidden="true" />
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
