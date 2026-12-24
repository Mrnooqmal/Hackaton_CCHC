import { useEffect, useMemo, useState } from 'react';
import { Modal } from './ui';
import { documentsApi } from '../api/client';
import FirmaModal, { ArchivoPorLeer, ArchivosPorLeer } from './firmas/FirmaModal';
import { useOfflineSignature } from '../hooks/useOfflineSignature';
import { useToast } from '../context/ToastContext';
import { useVerArchivo } from '../hooks/useVerArchivo';
import { guardarCopia, leerCopia } from '../utils/copiaLocal';
import { FiAlertCircle, FiCheck, FiFileText } from 'react-icons/fi';

interface FirmaAsistidaModalProps {
    isOpen: boolean;
    onClose: () => void;
    obraId: string;
    workers: any[];
    asistidoPor: string;
    initialWorkerId?: string;
    initialTipo?: string;
    onSigned?: () => void;
}

type Step = 'document' | 'signing';

/** Firma asistida: los documentos que una persona tiene por firmar, y la firma con SU PIN en este equipo. */
export default function FirmaAsistidaModal({
    isOpen, onClose, obraId, workers, asistidoPor, initialWorkerId, initialTipo, onSigned,
}: FirmaAsistidaModalProps) {
    const { signDocument } = useOfflineSignature();
    const { toast } = useToast();
    const [step, setStep] = useState<Step>('document');
    const [selectedWorker, setSelectedWorker] = useState<any | null>(null);
    const [docs, setDocs] = useState<any[]>([]);
    const [loadingDocs, setLoadingDocs] = useState(false);
    const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [okMsg, setOkMsg] = useState<string | null>(null);
    const { ver, visor } = useVerArchivo((mensaje) => toast.error(mensaje));

    const selectedDoc = docs.find((d) => d.documentId === selectedDocId);
    const dedupedDocs = useMemo(
        () => Array.from(new Map(docs.map((d) => [d.tipo, d])).values()),
        [docs]
    );

    const reset = () => {
        setStep('document');
        setSelectedWorker(null);
        setDocs([]);
        setSelectedDocId(null);
        setError(null);
        setOkMsg(null);
    };

    useEffect(() => {
        if (!isOpen) reset();
    }, [isOpen]);

    const loadDocs = async (w: any, preferTipo?: string) => {
        setSelectedWorker(w);
        setError(null);
        setOkMsg(null);
        setLoadingDocs(true);
        try {
            const res = await documentsApi.list({ obraId } as any);
            let all: any[] = res.success && res.data ? res.data.documents || [] : [];
            if (res.success) {
                // Copia mínima para la firma asistida sin red: qué documento, de qué
                // obra y a quién está asignado. Nada más.
                guardarCopia(`firma-asistida:${obraId}`, all.map((d: any) => ({
                    documentId: d.documentId, titulo: d.titulo, tipo: d.tipo, tipoDescripcion: d.tipoDescripcion,
                    obraId: d.obraId || null,
                    asignaciones: (d.asignaciones || []).map((a: any) => ({ personaId: a.personaId, estado: a.estado })),
                })));
            } else if (!navigator.onLine) {
                all = leerCopia<any[]>(`firma-asistida:${obraId}`)?.datos || [];
            }
            const pendientes = all.filter((d: any) =>
                (d.asignaciones || []).some((a: any) => a.personaId === w.personaId && a.estado === 'pendiente')
            );
            setDocs(pendientes);
            if (preferTipo) {
                const match = pendientes.find((d: any) => d.tipo === preferTipo);
                if (match) {
                    setSelectedDocId(match.documentId);
                    setStep('signing');
                }
            }
        } catch {
            // Sin red la petición lanza: la copia guardada, si la hay.
            const copia = leerCopia<any[]>(`firma-asistida:${obraId}`);
            if (copia) {
                setDocs(copia.datos.filter((d: any) =>
                    (d.asignaciones || []).some((a: any) => a.personaId === w.personaId && a.estado === 'pendiente')));
            } else {
                setError('No se pudieron cargar los documentos.');
            }
        } finally {
            setLoadingDocs(false);
        }
    };

    useEffect(() => {
        if (isOpen && initialWorkerId && !selectedWorker) {
            const w = (workers || []).find((x) => x.personaId === initialWorkerId);
            if (w) loadDocs(w, initialTipo);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, initialWorkerId, initialTipo]);

    const handleSelectDoc = (docId: string) => {
        setSelectedDocId(docId);
        setStep('signing');
        setError(null);
    };

    const handleBack = () => {
        setStep('document');
        setSelectedDocId(null);
        setError(null);
    };

    const handleSign = async (pin: string) => {
        if (!selectedWorker || !selectedDocId) return;
        setSubmitting(true);
        setError(null);
        // Sin red: el PIN del trabajador abre un vale suyo o va en un sobre para el
        // servidor (él no ve la diferencia); queda en el equipo y se envía solo.
        // Con red, la firma asistida con su PIN, que registra quién asistió.
        if (!navigator.onLine) {
            const nombre = [selectedWorker.nombre, selectedWorker.apellido].filter(Boolean).join(' ') || 'Trabajador';
            const r = await signDocument(selectedDocId, selectedDoc?.titulo || 'Documento', selectedWorker.personaId, nombre, pin, selectedDoc?.obraId || null);
            setSubmitting(false);
            if (!r.success) { setError(r.error || 'No se pudo guardar la firma en este equipo.'); return; }
            setOkMsg('Firma guardada en este equipo: se envía sola cuando vuelva la señal.');
            setDocs((prev) => prev.filter((d: any) => d.documentId !== selectedDocId));
            setStep('document');
            return;
        }
        try {
            const res = await documentsApi.signAssisted(selectedDocId, {
                firmanteId: selectedWorker.personaId,
                asistidoPor,
                metodo: 'PIN',
                pin,
            });
            if (!res.success || !res.data) {
                setError(res.error || 'PIN incorrecto o no se pudo firmar.');
                return;
            }
            onSigned?.();
            // Vuelve a la lista con lo que queda; el aviso va después, porque recargar lo borra.
            await loadDocs(selectedWorker);
            setStep('document');
            setOkMsg('Documento firmado correctamente.');
        } catch {
            setError('Error de conexión al firmar. Inténtalo de nuevo.');
        } finally {
            setSubmitting(false);
        }
    };

    const workerFullName = selectedWorker
        ? `${selectedWorker.nombre} ${selectedWorker.apellido || ''}`.trim()
        : '';

    if (isOpen && step === 'signing' && selectedWorker && selectedDoc) {
        const fileKey = selectedDoc.s3Key || selectedDoc.archivoUrl;
        const tipo = selectedDoc.tipoDescripcion || selectedDoc.tipo;
        return (
            <>
                <FirmaModal
                    key={selectedDoc.documentId}
                    isOpen
                    onClose={onClose}
                    onVolver={handleBack}
                    onConfirm={handleSign}
                    firmando={submitting}
                    error={error ?? undefined}
                    titulo={selectedDoc.titulo || tipo}
                    datos={[tipo !== selectedDoc.titulo && tipo]}
                    firmante={workerFullName}
                    declaracion="El trabajador declara haber leído conscientemente este documento antes de firmarlo"
                    aviso={navigator.onLine ? undefined : <>Sin señal: la firma queda en este equipo y se envía sola al volver. Una vez enviada, <strong>no se puede deshacer.</strong></>}
                >
                    {fileKey ? (
                        <ArchivosPorLeer>
                            <ArchivoPorLeer
                                nombre={selectedDoc.archivoNombre || selectedDoc.titulo || 'Documento'}
                                onVer={() => ver(fileKey, selectedDoc.archivoNombre || selectedDoc.titulo || 'Documento', selectedDoc.titulo)}
                            />
                        </ArchivosPorLeer>
                    ) : (
                        <p className="fm-texto">{navigator.onLine ? 'Este documento no tiene un archivo adjunto.' : 'El archivo se puede abrir cuando vuelva la señal.'}</p>
                    )}
                </FirmaModal>
                {visor}
            </>
        );
    }

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Documentos pendientes"
            subtitle={selectedWorker ? (
                <span className="fm-datos">
                    <span>{workerFullName}</span>
                    {selectedWorker.rut && <span>{selectedWorker.rut}</span>}
                </span>
            ) : 'Cargando…'}
            size="md"
            className="fm-corto"
            footer={<button type="button" className="btn btn-secondary" onClick={onClose}>Cerrar</button>}
        >
            <div className="fm">
                {error && <p className="fm-firma-error" role="alert"><FiAlertCircle size={14} aria-hidden="true" /> {error}</p>}
                {okMsg && <p className="fm-hecho" role="status"><FiCheck size={16} aria-hidden="true" /> {okMsg}</p>}

                {loadingDocs ? (
                    <div className="fm-vacio"><span className="spinner" role="status" aria-label="Cargando documentos" /></div>
                ) : dedupedDocs.length === 0 ? (
                    !error && selectedWorker && <p className="fm-vacio">{workerFullName} no tiene documentos por firmar.</p>
                ) : (
                    <ul className="fm-archivos">
                        {dedupedDocs.map((d) => {
                            const tipo = d.tipoDescripcion || d.tipo;
                            return (
                                <li key={d.documentId}>
                                    <button type="button" onClick={() => handleSelectDoc(d.documentId)}>
                                        <FiFileText size={18} aria-hidden="true" />
                                        <span className="fm-archivo-nombre">{d.titulo}{tipo !== d.titulo && <small>{tipo}</small>}</span>
                                        <span className="fm-archivo-ver">Firmar</span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        </Modal>
    );
}
