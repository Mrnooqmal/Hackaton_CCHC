import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiAlertTriangle, FiChevronDown, FiChevronRight } from 'react-icons/fi';
import type { CasoResumen } from '../../api/client';
import { avanceEnTexto, estadoDelCaso, fechaDelCaso, tituloDelCaso } from '../../utils/casosDelRepositorio';
import DocumentosDelCaso from './DocumentosDelCaso';

export default function CasoEnRepositorio({ caso }: { caso: CasoResumen }) {
    const [abierto, setAbierto] = useState(false);
    const idCuerpo = useId();
    const estado = estadoDelCaso(caso);
    const incompleto = estado === 'Abierto' && caso.avance.cumplidos < caso.avance.total;

    return (
        <div className="repo-caso">
            <button
                type="button"
                className="repo-doc repo-caso-cabecera"
                aria-expanded={abierto}
                aria-controls={idCuerpo}
                onClick={() => setAbierto((v) => !v)}
            >
                <span className="repo-doc-icon" style={{ color: incompleto ? 'var(--warning-600)' : 'var(--text-muted)' }}>
                    <FiAlertTriangle size={18} />
                </span>
                <span className="repo-doc-main">
                    <span className="repo-doc-title repo-caso-titulo">{tituloDelCaso(caso)}</span>
                    <span className="repo-doc-meta">
                        <span className={`badge ${estado === 'Abierto' ? 'badge-secondary' : 'badge-neutral'}`}>{estado}</span>
                        <span>{fechaDelCaso(caso)}</span>
                        {!caso.anonimizadoEl && <span>· {avanceEnTexto(caso)}</span>}
                        {!caso.anonimizadoEl && !caso.clasificado && <span>· Sin clasificar</span>}
                    </span>
                </span>
                <span className="repo-doc-actions">
                    {abierto ? <FiChevronDown size={18} /> : <FiChevronRight size={18} />}
                </span>
            </button>
            {abierto && (
                <div id={idCuerpo} className="repo-caso-cuerpo">
                    {caso.anonimizadoEl ? (
                        <p className="inc-ficha-texto inc-ficha-vacio">
                            Los datos personales de este caso se eliminaron al vencer su plazo de conservación. No tiene documentos para mostrar aquí.
                        </p>
                    ) : (
                        <DocumentosDelCaso incidentId={caso.incidentId} />
                    )}
                    <div>
                        <Link to={`/incidents/${caso.incidentId}`} className="btn btn-ghost btn-sm">
                            Ver caso <FiChevronRight />
                        </Link>
                    </div>
                </div>
            )}
        </div>
    );
}
