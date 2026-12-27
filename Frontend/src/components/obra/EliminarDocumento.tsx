import { useState } from 'react';
import { LuFilePen, LuTrash2 } from 'react-icons/lu';
import { documentsApi, type Document } from '../../api/documents.api';
import { mensajeDeError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { PERMISSIONS } from '../../permissions';
import { esCopiaDe, tieneFirmas } from '../../utils/documentoDePersona';
import { esVersionable } from '../../utils/versionarDocumento';
import Modal from '../ui/Modal';

const GENERADOS = new Set(['INVESTIGACION_ACCIDENTE', 'REGISTRO_AT_EP']);

interface Props {
    documento: Document & { obraId?: string | null; clasificacion?: string; kitItemKey?: string | null };
    className: string;
    onRecargar: () => void | Promise<void>;
    /** El documento entero se fue a la papelera (no solo una versión). */
    onAPapelera?: () => void;
    onNuevaVersion: (documento: Document) => void;
}

export default function EliminarDocumento({ documento, className, onRecargar, onAPapelera, onNuevaVersion }: Props) {
    const { hasPermission } = useAuth();
    const { toast } = useToast();
    const [abierto, setAbierto] = useState(false);
    const [eliminando, setEliminando] = useState(false);
    const [error, setError] = useState<string | null>(null);

    if (GENERADOS.has(documento.tipo)) return null;
    if (!hasPermission(PERMISSIONS.REPOSITORIO_SUBIR) && !hasPermission(PERMISSIONS.OBRA_SUBIR_DOCUMENTOS)) return null;

    const firmado = tieneFirmas(documento);
    const versionable = esVersionable(documento.tipo);
    const version = documento.version || 1;
    const anterior = documento.versiones?.at(-1)?.s3Key ? documento.versiones.at(-1) : null;
    const titular = documento.asignaciones?.length === 1 ? documento.asignaciones[0].personaId : null;
    const esPersonal = (documento.clasificacion || 'diario') === 'diario' || Boolean(documento.kitItemKey);
    const alcance = esPersonal && titular && esCopiaDe(documento, titular) ? 'Es la copia de una persona y se quita solo la suya'
        : documento.obraId ? 'Se quita de la obra' : 'Es un documento de la empresa y se quita de todas las obras';
    const cerrar = () => {
        if (eliminando) return;
        setAbierto(false);
        setError(null);
    };

    const eliminar = async () => {
        setEliminando(true);
        setError(null);
        try {
            const res = await documentsApi.remove(documento.documentId, version);
            if (!res.success) throw new Error(res.error || 'No se pudo eliminar el documento.');
            toast.success(res.data?.versionVigente
                ? `Volvió a quedar vigente la versión ${res.data.versionVigente}`
                : 'Documento enviado a la papelera');
            await onRecargar();
            setAbierto(false);
            if (!res.data?.versionVigente) onAPapelera?.();
        } catch (e) {
            setError(mensajeDeError(e, 'No se pudo eliminar el documento.'));
            await onRecargar();
        } finally {
            setEliminando(false);
        }
    };

    return (
        <>
            <button type="button" className={className} disabled={eliminando} title={documento.titulo}
                aria-label={`Eliminar ${documento.titulo}`} onClick={() => setAbierto(true)}>
                <LuTrash2 size={12} aria-hidden="true" /> {anterior ? `Eliminar versión ${version}` : 'Eliminar documento'}
            </button>
            <Modal
                isOpen={abierto}
                onClose={cerrar}
                preventClose={eliminando}
                title={firmado ? 'Este documento ya tiene firmas' : anterior ? `Eliminar la versión ${version}` : 'Eliminar documento'}
                subtitle={documento.titulo}
                footer={(
                    <>
                        <button type="button" className="btn btn-secondary" disabled={eliminando} onClick={cerrar}>
                            {firmado && !versionable ? 'Entendido' : 'Cancelar'}
                        </button>
                        {!firmado && (
                            <button type="button" className="btn btn-danger" disabled={eliminando} onClick={eliminar}>
                                {eliminando ? 'Eliminando…' : anterior ? 'Eliminar versión' : 'Eliminar'}
                            </button>
                        )}
                        {firmado && versionable && (
                            <button type="button" className="btn btn-primary" onClick={() => { cerrar(); onNuevaVersion(documento); }}>
                                <LuFilePen size={15} aria-hidden="true" /> Publicar nueva versión
                            </button>
                        )}
                    </>
                )}
            >
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', lineHeight: 1.6, margin: 0 }}>
                    {firmado
                        ? `No se puede eliminar porque las firmas son un registro legal. ${versionable
                            ? 'Publica una nueva versión: la actual queda archivada con sus firmas.'
                            : 'Para reemplazarlo, sube un documento nuevo desde el Repositorio.'}`
                        : anterior
                            ? `Se quita la versión ${version} y vuelve a quedar vigente la versión ${anterior.version}, con las firmas que tenía.`
                            : `${alcance}. Va a la papelera de Mi Empresa, desde donde se puede restaurar.`}
                </p>
                {error && <p role="alert" style={{ color: 'var(--danger-600, #dc2626)', fontSize: 'var(--text-sm)', margin: '8px 0 0' }}>{error}</p>}
            </Modal>
        </>
    );
}
