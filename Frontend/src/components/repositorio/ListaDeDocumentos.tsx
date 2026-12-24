import { FiDownload, FiFileText } from 'react-icons/fi';
import { FOLDERS, folderOf, type RepoDocument } from '../../utils/carpetasDelRepositorio';

const fecha = (valor?: string | null) => {
    const d = new Date(valor || NaN);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Santiago' });
};

const firmas = ({ asignaciones }: RepoDocument) => {
    const total = asignaciones?.length || 0;
    if (!total) return '';
    const listas = asignaciones.filter((a) => a.estado === 'firmado' || a.fechaFirma).length;
    return `${listas} de ${total} ${total === 1 ? 'firma' : 'firmas'}`;
};

interface ListaDeDocumentosProps {
    documentos: RepoDocument[];
    /** Nombre de cada tipo de documento, por su código. */
    tipos: Record<string, string>;
    /** Al buscar se mezclan carpetas: cada fila dice de cuál viene. */
    conCarpeta: boolean;
    onVer: (doc: RepoDocument) => void;
    onDescargar: (doc: RepoDocument) => void;
}

/** Los documentos de una carpeta, con la fila del historial de Mis firmas: título, su descripción si la tiene, una línea y «Ver». */
export default function ListaDeDocumentos({ documentos, tipos, conCarpeta, onVer, onDescargar }: ListaDeDocumentosProps) {
    return (
        <ul className="repo-doc-list">
            {documentos.map((doc) => {
                const tipo = tipos[doc.tipo] || doc.tipoDescripcion || doc.tipo;
                const datos = [conCarpeta && FOLDERS[folderOf(doc)].label, tipo !== doc.titulo && tipo, doc.creatorName, firmas(doc)].filter(Boolean).join(' · ');
                const tieneArchivo = Boolean(doc.s3Key || doc.archivoUrl);
                return (
                    <li key={doc.documentId} className={`repo-doc${tieneArchivo ? ' repo-doc--abre' : ''}`}>
                        <FiFileText size={18} className="repo-doc-icon" aria-hidden="true" />
                        <div className="repo-doc-main">
                            {/* El botón cubre la fila entera (::after): un solo blanco grande para abrirlo. */}
                            {tieneArchivo
                                ? <button type="button" className="repo-doc-title repo-doc-abrir" onClick={() => onVer(doc)}>{doc.titulo}</button>
                                : <span className="repo-doc-title">{doc.titulo}</span>}
                            {doc.descripcion && <p className="repo-doc-desc">{doc.descripcion}</p>}
                            <p className="repo-doc-meta">{datos}</p>
                        </div>
                        <time className="repo-doc-fecha" dateTime={doc.createdAt}>{fecha(doc.createdAt)}</time>
                        <div className="repo-doc-actions">
                            {tieneArchivo ? (
                                <>
                                    <button type="button" className="repo-doc-accion" onClick={() => onDescargar(doc)} title="Descargar" aria-label={`Descargar: ${doc.titulo}`}>
                                        <FiDownload size={16} aria-hidden="true" />
                                    </button>
                                    <button type="button" className="repo-doc-accion repo-doc-ver" onClick={() => onVer(doc)} aria-label={`Ver: ${doc.titulo}`}>Ver</button>
                                </>
                            ) : <span className="repo-doc-sin">Sin archivo</span>}
                        </div>
                    </li>
                );
            })}
        </ul>
    );
}
