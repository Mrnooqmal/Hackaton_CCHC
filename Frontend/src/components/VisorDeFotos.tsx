import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { FiChevronLeft, FiChevronRight, FiExternalLink, FiX } from 'react-icons/fi';

export interface FotoDelVisor {
    url: string;
    title: string;
}

interface Props {
    fotos: FotoDelVisor[];
    indice: number | null;
    onIndice: (indice: number | null) => void;
    conEnlace?: boolean;
}

export default function VisorDeFotos({ fotos, indice, onIndice, conEnlace = false }: Props) {
    const total = fotos.length;
    const foto = indice === null ? undefined : fotos[indice];
    const abierto = Boolean(foto);
    const botonCerrar = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        if (!abierto) return undefined;
        const previo = document.activeElement as HTMLElement | null;
        botonCerrar.current?.focus();
        return () => previo?.focus();
    }, [abierto]);

    const anterior = () => { if (indice !== null) onIndice((indice - 1 + total) % total); };
    const siguiente = () => { if (indice !== null) onIndice((indice + 1) % total); };

    useEffect(() => {
        if (indice === null) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                onIndice(null);
            } else if (e.key === 'ArrowLeft') onIndice((indice - 1 + total) % total);
            else if (e.key === 'ArrowRight') onIndice((indice + 1) % total);
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [indice, total, onIndice]);

    if (!foto) return null;

    return createPortal(
        <div className="incident-evidence-lightbox" onClick={() => onIndice(null)}>
            <div className="incident-evidence-lightbox-content" role="dialog" aria-modal="true" aria-label={foto.title} onClick={(e) => e.stopPropagation()}>
                <button ref={botonCerrar} type="button" className="incident-evidence-lightbox-close" onClick={() => onIndice(null)} aria-label="Cerrar imagen">
                    <FiX size={20} />
                </button>
                {total > 1 && (
                    <button type="button" className="incident-evidence-lightbox-nav prev" onClick={anterior} aria-label="Imagen anterior">
                        <FiChevronLeft size={26} />
                    </button>
                )}
                <img src={foto.url} alt={foto.title} />
                {total > 1 && (
                    <button type="button" className="incident-evidence-lightbox-nav next" onClick={siguiente} aria-label="Imagen siguiente">
                        <FiChevronRight size={26} />
                    </button>
                )}
                <p>
                    {foto.title}
                    {total > 1 && (
                        <span className="incident-evidence-lightbox-counter">
                            {(indice ?? 0) + 1} / {total}
                        </span>
                    )}
                    {conEnlace && (
                        <a href={foto.url} target="_blank" rel="noopener noreferrer" className="incident-evidence-lightbox-enlace">
                            <FiExternalLink size={14} /> Abrir original
                        </a>
                    )}
                </p>
            </div>
        </div>,
        document.body,
    );
}
