import { Modal } from './ui';
import { useState } from 'react';
import { FiCheck, FiDownload, FiExternalLink, FiFile, FiVolume2 } from 'react-icons/fi';
import type { Document } from '../api/documents.api';
import { ultimaDifusion, descripcionDifusion } from '../utils/difusion';
import LecturaEnVoz from './LecturaEnVoz';
import PreviewStatus from './PreviewStatus';
import VisorPdf from './VisorPdf';
import SpreadsheetViewer from './SpreadsheetViewer';
import WordViewer from './WordViewer';
import { extensionOf, previewKindOf } from '../utils/previewKind';
import { FUNCIONES } from '../config/funciones';

type DocumentoDeFicha = Pick<
    Document,
    'tipo' | 'tipoDescripcion' | 'version' | 'fecha' | 'createdAt' |
    'fechaEntradaVigencia' | 'asignaciones' | 'difusiones'
>;

interface DocumentPreviewModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** URL presignada del archivo. null mientras se obtiene. */
    url: string | null;
    /** El archivo: de su extensión sale con qué se muestra. */
    fileName?: string;
    /** Cómo se llama el documento. Sin él, el encabezado dice el nombre del archivo. */
    titulo?: string;
    onDownload?: () => void;
    /** Documento del repositorio, para la ficha. Sin él solo se ve el archivo. */
    documento?: DocumentoDeFicha | null;
    /**
     * Clave de S3 del archivo ORIGINAL. Con ella aparece "Escuchar documento".
     * La original y no la del PDF estampado: lo que se lee es el documento, no
     * el anexo de firmas.
     */
    fileKey?: string | null;
}

/** Una fecha sin hora ("2026-11-13") es medianoche UTC: leída en hora de Chile, retrocede un día. */
const fmt = (iso?: string | null) =>
    (iso ? new Date(iso).toLocaleDateString('es-CL', {
        day: 'numeric', month: 'short', year: 'numeric', timeZone: iso.length === 10 ? 'UTC' : 'America/Santiago',
    }) : null);

/** Firmas que faltan. Se deriva de las asignaciones, igual que en el motor de
 *  completitud: un campo duplicado se desincroniza. */
function firmasPendientes(doc: DocumentoDeFicha): { firmadas: number; total: number } {
    const asignaciones = Array.isArray(doc.asignaciones) ? doc.asignaciones : [];
    const firmadas = asignaciones.filter((a) => a?.estado === 'firmado' || a?.fechaFirma).length;
    return { firmadas, total: asignaciones.length };
}

/**
 * Si el navegador muestra PDFs dentro de un <iframe>. Chrome en Android no
 * (`pdfViewerEnabled` es false) y Safari en iOS solo la primera página:
 * ahí no hay respaldo si PDF.js falla.
 */
const navegadorMuestraPdf = (): boolean => {
    if (typeof window === 'undefined') return true;
    const nav = navigator as Navigator & { pdfViewerEnabled?: boolean };
    if (nav.pdfViewerEnabled === false) return false;
    return !window.matchMedia?.('(pointer: coarse)').matches;
};

export default function DocumentPreviewModal({
    isOpen, onClose, url, fileName, titulo, onDownload, documento = null, fileKey = null,
}: DocumentPreviewModalProps) {
    const kind = previewKindOf(url, fileName);
    const isLegacyWord = [extensionOf(url), extensionOf(fileName)].includes('doc');

    // "Escuchar" es un botón del encabezado; al tocarlo aparece la barra de
    // reproducción en el pie. Fija, le quitaba alto al documento aunque nadie
    // la usara.
    // Se recuerda DE QUÉ archivo se abrió la barra: al cambiar de documento
    // o al cerrar y volver a abrir el visor, vuelve a ser solo el botón.
    const [escuchandoDe, setEscuchandoDe] = useState<string | null>(null);
    const [abiertoAntes, setAbiertoAntes] = useState(isOpen);
    if (isOpen !== abiertoAntes) {
        setAbiertoAntes(isOpen);
        setEscuchandoDe(null);
    }
    const escuchando = !!fileKey && escuchandoDe === fileKey;
    const setEscuchando = (si: boolean) => setEscuchandoDe(si ? fileKey ?? null : null);

    const conLectura = FUNCIONES.lecturaEnVoz && !!fileKey;
    // Si PDF.js no puede con el archivo (uno con contraseña, por ejemplo), queda el visor del navegador.
    const [sinPdfJs, setSinPdfJs] = useState<string | null>(null);
    // Un PDF o una imagen: el navegador los abre en una pestaña, donde se buscan e imprimen.
    const abrible = !!url && (kind === 'pdf' || kind === 'image');

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={titulo || fileName || 'Vista previa'}
            // Frente a un fiscalizador la primera pregunta no es qué dice el archivo
            // sino de qué versión es, si está firmado y cuándo se informó. Va en una
            // línea: el alto es del documento.
            subtitle={documento ? <FichaDocumento documento={documento} titulo={titulo || fileName} /> : undefined}
            size="xl"
            className={kind === 'spreadsheet' ? 'dpv-modal' : 'dpv-modal dpv-modal--hoja'}
            headerActions={
                <div className="dpv-acciones">
                    {conLectura && !escuchando && (
                        <button type="button" className="btn btn-secondary" onClick={() => setEscuchando(true)} aria-label="Escuchar" title="Escuchar">
                            <FiVolume2 /> <span>Escuchar</span>
                        </button>
                    )}
                    {abrible && (
                        <a className="btn btn-ghost btn-icon" href={url} target="_blank" rel="noopener noreferrer" aria-label="Abrir en otra pestaña" title="Abrir en otra pestaña, para buscar o imprimir">
                            <FiExternalLink size={18} />
                        </a>
                    )}
                    {onDownload && (
                        <button type="button" className="btn btn-secondary" onClick={onDownload} aria-label="Descargar" title="Descargar">
                            <FiDownload /> <span>Descargar</span>
                        </button>
                    )}
                </div>
            }
            footer={conLectura && escuchando && (
                <div className="dpv-pie">
                    {/* `key`: al cambiar de documento, el reproductor parte de cero. */}
                    <LecturaEnVoz key={fileKey} fileKey={fileKey} variante="barra" autoIniciar onCerrar={() => setEscuchando(false)} />
                </div>
            )}
        >
            {/* El visor llena el alto que queda: el modal no scrollea. */}
            <div className="dpv-visor">
                {!url ? (
                    <PreviewStatus status="loading" errorText="" />
                ) : !kind ? (
                    <div className="dpv-status">
                        <FiFile size={32} />
                        <p>
                            {isLegacyWord
                                ? 'Los archivos .doc antiguos no tienen vista previa. Guárdalo como .docx en Word para verlo aquí.'
                                : 'La vista previa no está disponible para este formato.'}
                        </p>
                        {onDownload && (
                            <button type="button" className="btn btn-primary" onClick={onDownload}>
                                <FiDownload /> Descargar archivo
                            </button>
                        )}
                    </div>
                ) : kind === 'spreadsheet' ? (
                    <SpreadsheetViewer key={url} url={url} />
                ) : kind === 'word' ? (
                    <WordViewer key={url} url={url} />
                ) : kind === 'image' ? (
                    <img src={url} alt={titulo || fileName || 'documento'} />
                ) : sinPdfJs === url && navegadorMuestraPdf() ? (
                    <iframe src={url} title={fileName || 'documento'} />
                ) : (
                    <VisorPdf key={url} url={url} nombre={titulo || fileName} onError={() => setSinPdfJs(url)} />
                )}
            </div>
        </Modal>
    );
}

/** "Reglamento Interno · Versión 2 · 13 nov 2026 · Firmas 1 de 1". */
function FichaDocumento({ documento, titulo }: { documento: DocumentoDeFicha; titulo?: string }) {
    const { firmadas, total } = firmasPendientes(documento);
    const envio = descripcionDifusion(ultimaDifusion(documento));
    const tipo = documento.tipoDescripcion || documento.tipo;
    // La fecha del hecho, no la de subida: un acta de marzo cargada en
    // septiembre acredita marzo, y es contra ésa que se mide la vigencia.
    const fecha = fmt(documento.fecha) || fmt(documento.createdAt);
    const vigencia = fmt(documento.fechaEntradaVigencia);

    return (
        <span className="dpv-ficha">
            {tipo && tipo !== titulo && <span className="dpv-ficha-tipo">{tipo}</span>}
            {documento.version ? <span>Versión {documento.version}</span> : null}
            {fecha && <span>{fecha}</span>}
            {vigencia && <span>Rige desde el {vigencia}</span>}
            {total > 0 && (
                <span className={firmadas === total ? 'is-completa' : 'is-pendiente'}>
                    {firmadas === total && <FiCheck size={14} aria-hidden="true" />}Firmas {firmadas} de {total}
                </span>
            )}
            {envio && <span>{envio.texto}</span>}
        </span>
    );
}
