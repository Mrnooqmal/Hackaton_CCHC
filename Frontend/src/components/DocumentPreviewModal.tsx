import { Modal, Badge } from './ui';
import { useState } from 'react';
import { FiDownload, FiFile, FiVolume2 } from 'react-icons/fi';
import type { Document } from '../api/documents.api';
import { ultimaDifusion, descripcionDifusion } from '../utils/difusion';
import LecturaEnVoz from './LecturaEnVoz';
import VisorPdf from './VisorPdf';
import SpreadsheetViewer from './SpreadsheetViewer';
import WordViewer from './WordViewer';
import { extensionOf, previewKindOf } from '../utils/previewKind';
import { FUNCIONES } from '../config/funciones';

interface DocumentPreviewModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** URL presignada del archivo. null mientras se obtiene. */
    url: string | null;
    fileName?: string;
    onDownload?: () => void;
    /** Documento del repositorio, para la ficha. Sin él solo se ve el archivo. */
    documento?: Pick<
        Document,
        'tipo' | 'tipoDescripcion' | 'version' | 'fecha' | 'createdAt' |
        'fechaEntradaVigencia' | 'asignaciones' | 'difusiones'
    > | null;
    /**
     * Clave de S3 del archivo ORIGINAL. Con ella aparece "Escuchar documento".
     * La original y no la del PDF estampado: lo que se lee es el documento, no
     * el anexo de firmas.
     */
    fileKey?: string | null;
}

const fmt = (iso?: string | null) =>
    (iso ? new Date(iso).toLocaleDateString('es-CL') : null);

/** Firmas que faltan. Se deriva de las asignaciones, igual que en el motor de
 *  completitud: un campo duplicado se desincroniza. */
function firmasPendientes(doc?: DocumentPreviewModalProps['documento']): { firmadas: number; total: number } {
    const asignaciones = Array.isArray(doc?.asignaciones) ? doc!.asignaciones : [];
    const firmadas = asignaciones.filter((a) => a?.estado === 'firmado' || a?.fechaFirma).length;
    return { firmadas, total: asignaciones.length };
}

/**
 * Si el navegador muestra PDFs dentro de un <iframe>. Chrome en Android no
 * (`pdfViewerEnabled` es false) y Safari en iOS solo la primera página: en
 * pantallas táctiles se dibuja con PDF.js.
 */
const navegadorMuestraPdf = (): boolean => {
    if (typeof window === 'undefined') return true;
    const nav = navigator as Navigator & { pdfViewerEnabled?: boolean };
    if (nav.pdfViewerEnabled === false) return false;
    return !window.matchMedia?.('(pointer: coarse)').matches;
};

export default function DocumentPreviewModal({
    isOpen, onClose, url, fileName, onDownload, documento = null, fileKey = null,
}: DocumentPreviewModalProps) {
    const kind = previewKindOf(url, fileName);
    const isLegacyWord = [extensionOf(url), extensionOf(fileName)].includes('doc');

    // "Escuchar" es un botón del pie; al tocarlo se convierte en la barra de
    // reproducción, ahí mismo. Antes el reproductor iba fijo sobre el visor y
    // le quitaba alto al documento aunque nadie lo usara.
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
    const hayPie = conLectura || !!onDownload;

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={fileName || 'Vista previa'}
            size="xl"
            className="dpv-modal"
            footer={hayPie && (
                <div className={`dpv-pie${escuchando ? ' is-escuchando' : ''}`}>
                    {/* `key`: al cambiar de documento, el reproductor parte de cero. */}
                    {conLectura && escuchando && (
                        <LecturaEnVoz key={fileKey} fileKey={fileKey} variante="barra" autoIniciar onCerrar={() => setEscuchando(false)} />
                    )}
                    <div className="dpv-acciones">
                        {conLectura && !escuchando && (
                            <button type="button" className="btn btn-primary" onClick={() => setEscuchando(true)}>
                                <FiVolume2 /> Escuchar
                            </button>
                        )}
                        {onDownload && (
                            <button type="button" className="btn btn-secondary" onClick={onDownload}>
                                <FiDownload /> Descargar
                            </button>
                        )}
                    </div>
                </div>
            )}
        >
            {/* Ficha del documento. Frente a un fiscalizador la primera pregunta no
                es qué dice el archivo sino de qué versión es, si está firmado y
                cuándo se informó. Tenerlo que buscar fuera del visor es un paso de
                más en el peor momento. */}
            {documento && <FichaDocumento documento={documento} />}

            {/* El visor llena el alto que queda: el modal no scrollea. */}
            <div className="dpv-visor" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface-base, #0f0f1a)', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
                {!url ? (
                    <div className="spinner" />
                ) : !kind ? (
                    <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 'var(--space-6)' }}>
                        <FiFile size={40} style={{ marginBottom: 'var(--space-3)' }} />
                        <p>
                            {isLegacyWord
                                ? 'Los archivos .doc antiguos no tienen vista previa. Guárdalo como .docx en Word para verlo aquí.'
                                : 'La vista previa no está disponible para este formato.'}
                        </p>
                        {onDownload && (
                            <button className="btn btn-primary" style={{ marginTop: 'var(--space-3)' }} onClick={onDownload}>
                                <FiDownload /> Descargar archivo
                            </button>
                        )}
                    </div>
                ) : kind === 'spreadsheet' ? (
                    <SpreadsheetViewer key={url} url={url} />
                ) : kind === 'word' ? (
                    <WordViewer key={url} url={url} />
                ) : kind === 'image' ? (
                    <img src={url} alt={fileName || 'documento'} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                ) : !navegadorMuestraPdf() ? (
                    <VisorPdf url={url} nombre={fileName} />
                ) : (
                    <iframe
                        src={url}
                        title={fileName || 'documento'}
                        style={{ width: '100%', height: '100%', border: 'none', background: '#fff' }}
                    />
                )}
            </div>
        </Modal>
    );
}

function FichaDocumento({ documento }: { documento: NonNullable<DocumentPreviewModalProps['documento']> }) {
    const { firmadas, total } = firmasPendientes(documento);
    const difusion = ultimaDifusion(documento);
    const descripcionEnvio = descripcionDifusion(difusion);

    const campos: Array<{ label: string; valor: React.ReactNode }> = [
        { label: 'Tipo', valor: documento.tipoDescripcion || documento.tipo },
        { label: 'Versión', valor: documento.version ? `v${documento.version}` : '—' },
        // La fecha del hecho, no la de subida: un acta de marzo cargada en
        // septiembre acredita marzo, y es contra ésa que se mide la vigencia.
        { label: 'Fecha del documento', valor: fmt(documento.fecha) || fmt(documento.createdAt) || '—' },
    ];
    if (documento.fechaEntradaVigencia) {
        campos.push({ label: 'Rige desde', valor: fmt(documento.fechaEntradaVigencia) });
    }
    if (total > 0) {
        campos.push({
            label: 'Firmas',
            valor: (
                <Badge variant={firmadas === total ? 'success' : 'warning'}>
                    {firmadas} de {total}
                </Badge>
            ),
        });
    }
    if (descripcionEnvio) {
        campos.push({ label: 'Difusión', valor: descripcionEnvio.texto });
    }

    return (
        <dl
            style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                gap: 'var(--space-3)',
                margin: '0 0 var(--space-4)',
                padding: 'var(--space-3)',
                border: '1px solid var(--surface-border)',
                borderRadius: 'var(--radius-md)',
            }}
        >
            {campos.map((c) => (
                <div key={c.label} style={{ minWidth: 0 }}>
                    <dt style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginBottom: 2 }}>
                        {c.label}
                    </dt>
                    <dd style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--text-primary)', wordBreak: 'break-word' }}>
                        {c.valor}
                    </dd>
                </div>
            ))}
        </dl>
    );
}
