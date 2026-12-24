import { useState, useEffect, useEffectEvent, useMemo, useRef } from 'react';
import { LARGO_PIN } from '../utils/pin';
import { useLocation, useNavigate } from 'react-router-dom';
import FirmaModal, { ArchivoPorLeer, ArchivosPorLeer } from '../components/firmas/FirmaModal';
import DocumentPreviewModal from '../components/DocumentPreviewModal';
import LecturaEnVoz from '../components/LecturaEnVoz';
import { FUNCIONES } from '../config/funciones';
import { avisarFirmasCambiaron } from '../utils/firmasPendientes';
import { useOfflineSignature } from '../hooks/useOfflineSignature';
import { useAlVolverLaSenal } from '../hooks/useSenal';
import { haySenal } from '../utils/conexion';
import SinConexion from '../components/SinConexion';
import { guardarCopia, leerCopia, deCuando } from '../utils/copiaLocal';
import { descargarComprobanteFirma } from '../utils/comprobanteFirmaPdf';
import {
    FiCheck,
    FiClock,
    FiFileText,
    FiCalendar,
    FiUser,
    FiAlertCircle,
    FiAlertTriangle,
    FiDownload,
    FiEdit3,
    FiRefreshCw,
    FiChevronRight,
} from 'react-icons/fi';

import {
    signatureRequestsApi,
    signaturesApi,
    documentsApi,
    uploadsApi,
    type SignatureRequest,
    type DocumentoAdjunto,
    type Document as DocumentoApi,
    type DocumentAssignment,
    REQUEST_TYPES,
} from '../api/client';

type PendingItem = SignatureRequest & {
    __kind?: 'document';
    __documentId?: string;
    __tipoLabel?: string;
};

/**
 * Un documento asignado tal como lo devuelve `documentsApi.list({ pendienteDe })`.
 * Trae campos que el tipo `Document` de la API no declara: la obra y la empresa, quién lo
 * creó, el artículo del onboarding y el rol de cada asignación (representante).
 */
type DocumentoAsignado = Omit<DocumentoApi, 'asignaciones'> & {
    obraId?: string | null;
    tenantId?: string;
    createdBy?: string;
    creatorName?: string;
    articulo?: string;
    clasificacion?: string;
    asignaciones?: Array<DocumentAssignment & { rol?: string }>;
};

const docToPendingItem = (doc: DocumentoAsignado): PendingItem => {
    const fileKey: string | null = doc.s3Key || doc.archivoUrl || null;
    const nombre: string = doc.archivoNombre || doc.titulo || 'Documento';
    const tipoLabel = esDelRepresentante(doc)
        ? 'Aprobación como representante legal'
        : doc.articulo ? `Onboarding · ${doc.articulo}`
            // Lo que alguien subió a la obra o al Repositorio y le pidió firmar.
            : ['obra', 'repositorio'].includes(doc.clasificacion || '') ? doc.tipoDescripcion || 'Documento'
                : 'Onboarding';
    return {
        requestId: `doc:${doc.documentId}`,
        tipo: doc.tipo,
        tipoInfo: { label: tipoLabel, icon: '📄', requiresDoc: true },
        titulo: doc.titulo || doc.tipoDescripcion || 'Documento de onboarding',
        descripcion: doc.descripcion || '',
        documentos: fileKey ? [{ nombre, url: fileKey, tipo: '', tamaño: 0 }] : [],
        tieneDocumentos: Boolean(fileKey),
        solicitanteId: doc.createdBy || 'system',
        solicitanteNombre: doc.creatorName || 'Sistema DS44',
        solicitanteRut: '',
        trabajadores: [],
        totalRequeridos: 1,
        totalFirmados: 0,
        fechaCreacion: doc.createdAt || new Date().toISOString(),
        fechaLimite: null,
        fechaCompletado: null,
        ubicacion: null,
        obraId: doc.obraId || null,
        empresaId: doc.tenantId || '',
        estado: 'pendiente',
        createdAt: doc.createdAt || '',
        updatedAt: doc.updatedAt || '',
        __kind: 'document',
        __documentId: doc.documentId,
        __tipoLabel: tipoLabel,
    };
};

/** La asignación la puso el backend porque la persona es el representante legal. */
const esDelRepresentante = (doc: { tipo?: string; asignaciones?: Array<{ rol?: string }> }) =>
    requiereFirmaRepresentante(doc.tipo)
    && (doc.asignaciones || []).some((a) => a.rol === ROL_REPRESENTANTE);
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { PERMISSIONS } from '../permissions';
import { AlertBanner, PageHeader } from '../components/ui';
import HistorialFirmas from '../components/firmas/HistorialFirmas';
import DetalleFirmaModal from '../components/firmas/DetalleFirmaModal';
import { loFirmado, tipoPreciso, tituloDeFirma, type FirmaDelHistorial, type LoFirmado } from '../utils/loFirmado';
import { resolverDocumentoFirmable } from '../utils/documentoFirmado';
import { previewKindOf } from '../utils/previewKind';
import { AVISO_DOCUMENTO_ENLAZADO, estadoDocumentoEnlazado } from '../utils/documentoEnlazado';
import { requiereFirmaRepresentante, ROL_REPRESENTANTE } from '../utils/firmaRepresentante';
import { MsigAvanceSkeleton, MsigCardSkeleton } from '../components/firmas/FirmasSkeleton';
import { ancla } from '../ayuda/registro';

type TabType = 'pendientes' | 'historial';

const formatLocalDateTime = (timestamp: string) => {
    const d = new Date(timestamp);
    if (isNaN(d.getTime())) return { date: '—', time: '—' };
    return {
        date: d.toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }),
        time: d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }),
    };
};

/** Icono neutro por tipo de solicitud: los emoji de REQUEST_TYPES quedan
 *  reservados para el rótulo de texto, nunca para la caja del ícono. */
const TIPO_ICON: Record<string, React.ReactNode> = {
    ART: <FiAlertTriangle size={17} />,
    INSPECCION: <FiAlertTriangle size={17} />,
    CHARLA_5MIN: <FiClock size={17} />,
    CAPACITACION: <FiClock size={17} />,
    CAPACITACION_SST: <FiClock size={17} />,
    INDUCCION: <FiClock size={17} />,
};
const tipoIcon = (tipo: string) => TIPO_ICON[tipo] || <FiFileText size={17} />;

/** Urgencia real a partir de fechaLimite — nunca inventada: sin fecha límite
 *  (p. ej. documentos de onboarding) no hay pastilla. "Hoy"/"Mañana" usan un
 *  neutro un poco más marcado que el resto, no un color de alerta: es una
 *  fecha próxima, no un problema. */
const urgencia = (fechaLimite: string | null): { label: string; hoy: boolean } | null => {
    if (!fechaLimite) return null;
    const dias = Math.ceil((new Date(fechaLimite).getTime() - Date.now()) / 86400000);
    if (dias <= 0) return { label: 'Hoy', hoy: true };
    if (dias === 1) return { label: 'Mañana', hoy: true };
    return { label: `${dias} días`, hoy: false };
};

const bytesToLabel = (bytes: number) => {
    if (!bytes) return null;
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/** Documentos de una solicitud: abrir la vista previa o escucharlos ahí mismo. */
function DocPreviewCards({ documentos, onVer }: { documentos: DocumentoAdjunto[]; onVer: (doc: DocumentoAdjunto) => void }) {
    return (
        <ArchivosPorLeer>
            {documentos.map((doc, i) => (
                <ArchivoPorLeer key={i} nombre={doc.nombre} detalle={bytesToLabel(doc.tamaño)} onVer={() => onVer(doc)}>
                    {/* "Escuchar" va aquí y no solo en el visor: quien no sabe leer no
                        tiene por qué abrir el documento para oírlo. */}
                    {FUNCIONES.lecturaEnVoz && doc.url && <LecturaEnVoz fileKey={doc.url} compacto />}
                </ArchivoPorLeer>
            ))}
        </ArchivosPorLeer>
    );
}

export default function MySignatures() {
    const { user, hasPermission } = useAuth();
    const { toast } = useToast();
    const location = useLocation();
    const navigate = useNavigate();
    // `?tab=historial`: al volver de la encuesta o la actividad que se firmó.
    const [activeTab, setActiveTab] = useState<TabType>(
        () => (new URLSearchParams(location.search).get('tab') === 'historial' ? 'historial' : 'pendientes'),
    );
    const [pendingRequests, setPendingRequests] = useState<PendingItem[]>([]);
    const [signatureHistory, setSignatureHistory] = useState<FirmaDelHistorial[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedRequest, setSelectedRequest] = useState<PendingItem | null>(null);
    const [showSignModal, setShowSignModal] = useState(false);
    const [signing, setSigning] = useState(false);
    const [error, setError] = useState('');
    const [avisoEnlace, setAvisoEnlace] = useState('');
    const { signDocument } = useOfflineSignature();
    /** Si se está mostrando la copia guardada (sin red), desde cuándo. */
    const [copiaDe, setCopiaDe] = useState<string | null>(null);
    // Sin señal, lo que no se pudo cargar ni hay copia: se dice que no está
    // disponible, nunca "Todo al día", "Sin historial" ni "0 de 0".
    const [pendientesSinDatos, setPendientesSinDatos] = useState(false);
    const [historialSinDatos, setHistorialSinDatos] = useState(false);

    const [selectedHistorial, setSelectedHistorial] = useState<FirmaDelHistorial | null>(null);

    // Se carga al entrar y cada vez que cambia la persona. `loadData` se lee
    // desde un evento de efecto: es una función nueva en cada render, y como
    // dependencia volvería a cargar después de cada carga, sin fin.
    const cargarAlCambiarPersona = useEffectEvent(() => {
        if (user?.personaId) {
            loadData();
        } else {
            setLoading(false);
        }
    });
    useEffect(() => { cargarAlCambiarPersona(); }, [user?.personaId]);

    // Lo que falta (o la copia guardada) se completa solo cuando vuelve la señal.
    useAlVolverLaSenal(() => { loadData(); }, pendientesSinDatos || historialSinDatos || copiaDe !== null);

    useEffect(() => {
        const target = (location.state as { firmarRequestId?: string } | null)?.firmarRequestId;
        if (!target || pendingRequests.length === 0) return;
        const item = pendingRequests.find(r => r.requestId === target);
        if (item) {
            setSelectedRequest(item);
            setError('');
            setShowSignModal(true);
            setActiveTab('pendientes');
        }
        navigate(location.pathname, { replace: true, state: null });
    }, [pendingRequests, location.state, location.pathname, navigate]);

    const loadData = async () => {
        if (!user?.personaId) return;
        setLoading(true);
        try {
            const [pendingRes, historyRes, onboardingDocsRes] = await Promise.all([
                signatureRequestsApi.getPendingByWorker(user.personaId),
                signatureRequestsApi.getHistoryByWorker(user.personaId),
                // TODO lo que la persona tiene pendiente de firmar, no solo lo
                // 'diario': el Programa de Trabajo Preventivo es de obra, y el
                // representante legal no lo veía en ninguna pantalla aunque se lo
                // asignaran.
                documentsApi.list({ pendienteDe: user.personaId }),
            ]);

            const requests: PendingItem[] = (pendingRes.success && pendingRes.data)
                ? pendingRes.data.pendientes
                : [];
            // Un documento que ya llega por una solicitud de firma (la re-firma de
            // un procedimiento versionado) no se lista dos veces.
            const yaSolicitados = new Set(requests.map((r) => r.referenciaId).filter(Boolean));
            const onboardingDocs: PendingItem[] = (onboardingDocsRes.success && onboardingDocsRes.data?.documents)
                ? onboardingDocsRes.data.documents
                    .filter((d) => !yaSolicitados.has(d.documentId))
                    .map(docToPendingItem)
                : [];
            setPendingRequests([...onboardingDocs, ...requests]);
            if (pendingRes.success || onboardingDocsRes.success) {
                // Copia para firmar sin red: los documentos pendientes (las
                // solicitudes de firma exigen señal igual, ver handleSign).
                guardarCopia(`mis-firmas:${user.personaId}`, onboardingDocs);
                setCopiaDe(null);
                setPendientesSinDatos(false);
            } else if (!navigator.onLine || pendingRes.sinRed || onboardingDocsRes.sinRed) {
                setPendientesSinDatos(!usarCopia());
            }

            if (historyRes.success && historyRes.data) {
                setSignatureHistory(historyRes.data.historial);
                setHistorialSinDatos(false);
            } else if (historyRes.sinRed) {
                setHistorialSinDatos(true);
            }
        } catch (error) {
            console.error('Error loading data:', error);
            // Un error no es falta de señal: solo sin señal se dice "no disponible".
            setPendientesSinDatos(!usarCopia() && !haySenal());
        } finally {
            setLoading(false);
        }
    };

    /** La copia guardada de lo pendiente, si hay. Devuelve si la había. */
    const usarCopia = (): boolean => {
        if (!user?.personaId) return false;
        const copia = leerCopia<PendingItem[]>(`mis-firmas:${user.personaId}`);
        if (copia) {
            setPendingRequests(copia.datos);
            setCopiaDe(copia.guardadaEn);
            return true;
        }
        return false;
    };

    const handleSign = async (pin: string) => {
        if (!selectedRequest || !user?.personaId || pin.length !== LARGO_PIN) return;
        setSigning(true);
        setError('');
        try {
            // Un documento se firma por el hook: con red, con el PIN; sin red,
            // con un vale de esta persona para la obra del documento, y se envía
            // solo al volver la señal.
            if (selectedRequest.__kind === 'document' && selectedRequest.__documentId) {
                const r = await signDocument(
                    selectedRequest.__documentId,
                    selectedRequest.titulo || 'Documento',
                    user.personaId,
                    [user.nombre, (user as { apellido?: string }).apellido].filter(Boolean).join(' ') || 'Trabajador',
                    pin,
                    selectedRequest.obraId || null,
                );
                if (!r.success) { setError(r.error || 'Error al firmar'); return; }
                if (r.offline) {
                    // Sin red: queda en el equipo; se saca de la lista para no firmarla dos veces.
                    setPendingRequests((prev) => prev.filter((p) => p.__documentId !== selectedRequest.__documentId));
                } else {
                    await loadData();
                }
                avisarFirmasCambiaron();
                setShowSignModal(false);
                setSelectedRequest(null);
                return;
            }
            // Una solicitud de firma no admite firma sin conexión: necesita señal.
            if (!navigator.onLine) {
                setError('Esta solicitud de firma necesita señal. Vuelve a intentarlo cuando tengas conexión.');
                return;
            }
            const response = await signaturesApi.create({
                    personaId: user.personaId,
                    workerId: user.personaId,
                    pin,
                    requestId: selectedRequest.requestId,
                });

            if (response.success) {
                await loadData();
                avisarFirmasCambiaron();
                setShowSignModal(false);
                setSelectedRequest(null);
            } else {
                setError(response.error || 'Error al firmar');
            }
        } catch (error) {
            console.error('Error signing:', error);
            setError('Error al procesar la firma');
        } finally {
            setSigning(false);
        }
    };

    const openSignModal = (request: PendingItem) => {
        setSelectedRequest(request);
        setError('');
        setShowSignModal(true);
    };

    const downloadDocument = async (fileKey: string, fileName: string) => {
        try {
            const response = await uploadsApi.getDownloadUrl(fileKey);
            if (response.success && response.data) {
                const link = document.createElement('a');
                link.href = response.data.downloadUrl;
                link.download = fileName;
                link.target = '_blank';
                link.click();
            }
        } catch (error) {
            console.error('Error downloading:', error);
        }
    };

    // ── Avance: misma fórmula que MisFirmasResumen (widget del Dashboard),
    // para que ambos coincidan en el mismo número.
    const firmadas = signatureHistory.length;
    const totalFirmas = firmadas + pendingRequests.length;
    const progreso = totalFirmas > 0 ? Math.round((firmadas / totalFirmas) * 100) : 100;

    const proximosVencimientos = useMemo(() => {
        return pendingRequests
            .filter((r) => r.fechaLimite)
            .sort((a, b) => new Date(a.fechaLimite!).getTime() - new Date(b.fechaLimite!).getTime())
            .slice(0, 2);
    }, [pendingRequests]);

    const DocChips = ({ documentos }: { documentos: DocumentoAdjunto[] }) => (
        documentos.length === 0 ? null : (
            <div className="msig-docs">
                {documentos.map((doc, idx) => (
                    <button key={idx} className="msig-doc-chip" onClick={() => downloadDocument(doc.url, doc.nombre)}>
                        <FiDownload size={12} />
                        {doc.nombre}
                        {bytesToLabel(doc.tamaño) && <span className="msig-doc-chip-size">· {bytesToLabel(doc.tamaño)}</span>}
                    </button>
                ))}
            </div>
        )
    );

    // ── Vista previa real del documento (no una silueta decorativa): abre
    // el mismo DocumentPreviewModal que ya usa el Repositorio, apilado sobre
    // este modal (Modal.tsx ya soporta esa pila).
    const [previewDoc, setPreviewDoc] = useState<{
        nombre: string; url: string | null; fileKey?: string | null; documento?: DocumentoApi | null;
        /** Cómo se llama lo firmado; `nombre` es el del archivo, que suele no decir nada. */
        titulo?: string;
        /** Lo que se ve es el PDF con el anexo de firmas: se descarga ese, no el original. */
        conAnexo?: boolean;
    } | null>(null);
    // Cerrar el visor, o abrir otro documento, descarta la respuesta que venía en camino.
    const turnoVista = useRef(0);
    const cerrarVistaPrevia = () => { turnoVista.current += 1; setPreviewDoc(null); };

    const abrirVistaPrevia = async (doc: DocumentoAdjunto, documento: DocumentoApi | null = null, titulo?: string) => {
        const turno = ++turnoVista.current;
        const vista = { nombre: doc.nombre, fileKey: doc.url, documento, titulo };
        setPreviewDoc({ ...vista, url: null });
        const response = await uploadsApi.getDownloadUrl(doc.url).catch(() => null);
        if (turno !== turnoVista.current) return;
        if (response?.success && response.data) {
            setPreviewDoc({ ...vista, url: response.data.downloadUrl });
        } else {
            setPreviewDoc(null);
            toast.error(response?.error || 'No se pudo abrir el documento. Inténtalo de nuevo.');
        }
    };

    /** Un documento firmado del repositorio: el PDF con su anexo de firmas, si se puede armar. */
    const abrirDocumentoFirmado = async (documentId: string, titulo: string) => {
        const turno = ++turnoVista.current;
        setPreviewDoc({ nombre: titulo, titulo, url: null });
        const res = await documentsApi.get(documentId).catch(() => null);
        if (turno !== turnoVista.current) return;
        const documento = res?.success ? res.data : null;
        const fileKey = documento?.s3Key || documento?.archivoUrl;
        if (!documento || !fileKey) {
            setPreviewDoc(null);
            toast.error(documento ? 'Este documento no tiene un archivo para mostrar.' : res?.error || 'No se pudo abrir el documento. Inténtalo de nuevo.');
            return;
        }
        const nombre = documento.archivoNombre || titulo;
        // El anexo solo se estampa en un PDF; un Word, un Excel o una foto se ven tal cual.
        if (documento.firmas?.length && previewKindOf(fileKey, nombre) === 'pdf') {
            const firmado = await resolverDocumentoFirmable({ documentId, firmas: documento.firmas, fileKey }).catch(() => null);
            if (turno !== turnoVista.current) return;
            if (firmado && 'url' in firmado) {
                setPreviewDoc({ nombre, titulo, fileKey, documento, url: firmado.url, conAnexo: true });
                return;
            }
        }
        await abrirVistaPrevia({ nombre, url: fileKey, tipo: '', tamaño: 0 }, documento, titulo);
    };

    const visiblesDe = (item: FirmaDelHistorial) =>
        loFirmado(item).filter((f) => f.clase !== 'actividad' || hasPermission(PERMISSIONS.ACTIVIDADES_VER));

    /** Un archivo se ve aquí mismo; una encuesta o una actividad, en su propia pantalla. */
    const verLoFirmado = (firmado: LoFirmado, item: FirmaDelHistorial) => {
        if (firmado.clase === 'archivo') { abrirVistaPrevia(firmado.archivo); return; }
        if (firmado.clase === 'documento') { abrirDocumentoFirmado(firmado.id, tituloDeFirma(item)); return; }
        // "Atrás" vuelve al historial, no a Pendientes.
        navigate(`${location.pathname}?tab=historial`, { replace: true });
        navigate(firmado.clase === 'encuesta'
            ? `/surveys/${encodeURIComponent(firmado.id)}?ver=mias`
            : `/activities?actividad=${encodeURIComponent(firmado.id)}`);
    };

    const nombreDeSesion = [user?.nombre, (user as { apellido?: string } | null)?.apellido].filter(Boolean).join(' ');

    // "Ver documento" desde una notificación llega como ?doc=<documentId>:
    // se abre directo la vista previa, con la ficha del documento.
    const docDeEnlace = new URLSearchParams(location.search).get('doc');
    useEffect(() => {
        if (!docDeEnlace) return;
        setAvisoEnlace('');
        navigate(location.pathname, { replace: true, state: location.state });
        setActiveTab('pendientes');
        (async () => {
            try {
                const res = await documentsApi.get(docDeEnlace);
                const d = res.success ? res.data : null;
                const fileKey = d && (d.s3Key || d.archivoUrl);
                if (d && user?.personaId) {
                    let estado = estadoDocumentoEnlazado(d, user.personaId);
                    if (estado === 'firmado') {
                        const pend = await signatureRequestsApi.getPendingByWorker(user.personaId).catch(() => null);
                        const refs = pend?.success && pend.data ? pend.data.pendientes.map((r) => r.referenciaId).filter((x): x is string => Boolean(x)) : [];
                        estado = estadoDocumentoEnlazado(d, user.personaId, refs);
                    }
                    const aviso = AVISO_DOCUMENTO_ENLAZADO[estado];
                    if (aviso) {
                        setAvisoEnlace(aviso);
                        if (estado === 'firmado') setActiveTab('historial');
                        return;
                    }
                }
                if (!d || !fileKey) {
                    setError('No se pudo abrir el documento.');
                    return;
                }
                abrirVistaPrevia(
                    { nombre: d.archivoNombre || d.titulo || 'Documento', url: fileKey, tipo: '', tamaño: 0 },
                    d,
                );
            } catch (err) {
                console.error('Error abriendo el documento enlazado:', err);
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docDeEnlace]);

    // DocPreviewCards vive fuera del componente: definida aquí adentro era un
    // componente nuevo en cada render, y cualquier cambio de estado (un PIN
    // rechazado) desmontaba el reproductor y cortaba la lectura en curso.

    if (!loading && !user?.personaId) {
        return (
            <div className="main-content">
                <div className="empty-state">
                    <div className="empty-state-icon"><FiAlertCircle size={48} style={{ color: 'var(--warning-500)' }} /></div>
                    <h3 className="empty-state-title">No tienes acceso</h3>
                    <p className="empty-state-description">Tu cuenta no está asociada a un perfil de trabajador.</p>
                </div>
            </div>
        );
    }

    return (
        <>
            {/* El encabezado no depende de los datos (título y descripción son
                fijos, y los contadores de las pestañas quedan sin badge
                mientras `pendingRequests`/`signatureHistory` están vacíos), así
                que se dibuja real desde el primer render — igual que
                Actividades y Encuestas. Solo el panel de avance y las
                tarjetas/filas de abajo, que sí dependen de la respuesta,
                se reemplazan por su esqueleto mientras `loading` es true. */}
            <div className="page-content" aria-busy={loading}>
                {copiaDe && (
                    <p className="aviso-copia-local" role="status">
                        {/* El aviso de "sin señal" es el del layout: aquí solo de cuándo es lo que se ve. */}
                        <FiClock aria-hidden /> Estás viendo los documentos guardados el {deCuando(copiaDe)}.
                    </p>
                )}
                {/* Pendientes / Historial son dos vistas de lo mismo, no un
                    filtro: van en el encabezado, como en Actividades, el
                    repositorio de documentos y las encuestas. */}
                <PageHeader
                    banner
                    title="Mis Firmas"
                    description="Documentos pendientes de firma y registro de tu historial."
                    tabs={[
                        {
                            id: 'pendientes', label: 'Pendientes', icon: <FiClock size={15} />,
                            badge: pendingRequests.length > 0 ? pendingRequests.length : undefined,
                        },
                        {
                            id: 'historial', label: 'Historial', icon: <FiCheck size={15} />,
                            badge: signatureHistory.length > 0 ? signatureHistory.length : undefined,
                        },
                    ]}
                    activeTab={activeTab}
                    onTabChange={(id) => setActiveTab(id as TabType)}
                    tabsLabel="Vista de firmas"
                    tabsAncla={ancla('mis-firmas.pestanas')}
                    actions={
                        <button className="btn btn-secondary" onClick={loadData} disabled={loading}>
                            <FiRefreshCw className={loading ? 'spin' : ''} /> Actualizar
                        </button>
                    }
                />

                {avisoEnlace && <AlertBanner variant="info" message={avisoEnlace} onDismiss={() => setAvisoEnlace('')} />}

                {/* Pendientes: lista a la izquierda, panel de avance a la
                    derecha (en el mismo lugar que "Tu día" en el inicio de
                    obra) — en vez de una sola columna de tarjetas sueltas. */}
                {activeTab === 'pendientes' && (
                    <div className="msig-layout">
                        {/* El paso "Cómo se firma" apunta a la primera tarjeta (o al
                            "Todo al día"), no a la lista entera: en el teléfono
                            una lista de varias tarjetas pasa de la mitad de la
                            pantalla y el globo no tenía dónde ir sin taparla. */}
                        <div className="msig-list-col">
                            {loading ? (
                                <div className="msig-list">
                                    <MsigCardSkeleton i={0} />
                                    <MsigCardSkeleton i={1} />
                                </div>
                            ) : pendingRequests.length === 0 && pendientesSinDatos ? (
                                <SinConexion detalle="Tus firmas pendientes se cargan cuando vuelva la señal." />
                            ) : pendingRequests.length === 0 ? (
                                <div className="empty-state" style={{ padding: 'var(--space-16)' }} {...ancla('mis-firmas.lista')}>
                                    <div className="empty-state-icon">
                                        <FiCheck size={40} style={{ color: 'var(--success-apagado)' }} />
                                    </div>
                                    <h3 className="empty-state-title">Todo al día</h3>
                                    <p className="empty-state-description">
                                        No tienes solicitudes pendientes de firma. Te notificaremos cuando haya nuevos documentos.
                                    </p>
                                </div>
                            ) : (
                                <div className="msig-list">
                                    {pendingRequests.map((request, i) => {
                                        const urg = urgencia(request.fechaLimite);
                                        return (
                                            <div key={request.requestId} className="msig-card" {...(i === 0 ? ancla('mis-firmas.lista') : {})}>
                                                <div className="msig-card-main">
                                                    <div className="msig-card-icon">
                                                        {tipoIcon(request.tipo)}
                                                    </div>
                                                    <div className="msig-card-body">
                                                        <div className="msig-card-type">
                                                            {REQUEST_TYPES[request.tipo]?.label || request.__tipoLabel || 'Documento'}
                                                        </div>
                                                        <h3 className="msig-card-title">{request.titulo}</h3>
                                                        <div className="msig-card-meta">
                                                            <span className="msig-meta-item">
                                                                <FiUser size={12} />
                                                                {request.solicitanteNombre}
                                                            </span>
                                                            <span className="msig-meta-sep">·</span>
                                                            <span className="msig-meta-item">
                                                                <FiCalendar size={12} />
                                                                {new Date(request.fechaCreacion).toLocaleDateString('es-CL', {
                                                                    day: 'numeric',
                                                                    month: 'short',
                                                                    year: 'numeric',
                                                                })}
                                                            </span>
                                                        </div>
                                                        {request.descripcion && (
                                                            <p className="msig-card-desc">{request.descripcion}</p>
                                                        )}
                                                        <DocChips documentos={request.documentos} />
                                                    </div>
                                                    <div className="msig-card-action">
                                                        {urg && (
                                                            <span className={`msig-pill ${urg.hoy ? 'msig-pill--hoy' : ''}`}>{urg.label}</span>
                                                        )}
                                                        <button
                                                            className="btn btn-primary btn-sm"
                                                            onClick={() => openSignModal(request)}
                                                        >
                                                            <FiEdit3 size={14} /> Firmar
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        <div className="msig-avance-col" {...ancla('mis-firmas.avance')}>
                            {loading ? <MsigAvanceSkeleton /> : (
                            <section className="msig-avance-card">
                                <div className="msig-avance-head">
                                    <h2>Tu avance</h2>
                                    <span>Este mes</span>
                                </div>
                                {historialSinDatos || pendientesSinDatos ? <SinConexion compacto /> : (
                                <div className="msig-avance-bar-wrap">
                                    <div className="msig-avance-numbers">
                                        <span className="msig-avance-pct">{progreso}%</span>
                                        <span className="msig-avance-count">{firmadas} de {totalFirmas} al día</span>
                                    </div>
                                    <span className="msig-progress-track"><span className="msig-progress-fill" style={{ width: `${progreso}%` }} /></span>
                                </div>
                                )}

                                <h3 className="msig-avance-sub">Próximos vencimientos</h3>
                                {pendientesSinDatos ? <SinConexion compacto /> : proximosVencimientos.length === 0 ? (
                                    <p className="msig-avance-empty">No hay vencimientos próximos en tu obra.</p>
                                ) : (
                                    <ul className="msig-timeline">
                                        {proximosVencimientos.map((r, idx) => {
                                            const { date, time } = formatLocalDateTime(r.fechaLimite!);
                                            const esHoy = urgencia(r.fechaLimite)?.hoy;
                                            return (
                                                <li key={r.requestId} className="msig-timeline-item">
                                                    <span className="msig-timeline-rail">
                                                        <span className={`msig-timeline-dot ${esHoy ? 'msig-timeline-dot--next' : ''}`} />
                                                        {idx < proximosVencimientos.length - 1 && <span className="msig-timeline-line" />}
                                                    </span>
                                                    <span className="msig-timeline-body">
                                                        <span className="msig-timeline-title">{r.titulo}</span>
                                                        <span className="msig-timeline-when">{esHoy ? `Vence hoy a las ${time}` : `Vence el ${date}`}</span>
                                                    </span>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                )}

                                <button type="button" className="msig-avance-link" onClick={() => setActiveTab('historial')}>
                                    Ver historial completo <FiChevronRight size={16} />
                                </button>
                            </section>
                            )}
                        </div>
                    </div>
                )}

                {activeTab === 'historial' && (
                    <HistorialFirmas
                        historial={signatureHistory}
                        loading={loading}
                        sinDatos={historialSinDatos}
                        visibles={visiblesDe}
                        onAbrir={setSelectedHistorial}
                        onVer={verLoFirmado}
                    />
                )}
            </div>

            {/* Modal de firma: ya no es solo el PIN — muestra qué se está
                firmando (documento, ficha, otras firmas) para que la
                decisión de firmar no dependa de haber leído algo en otra
                pantalla. */}
            <FirmaModal
                isOpen={showSignModal && !!selectedRequest}
                onClose={() => setShowSignModal(false)}
                onConfirm={handleSign}
                firmando={signing}
                error={error}
                titulo={selectedRequest?.titulo || 'Firmar documento'}
                datos={selectedRequest ? [
                    REQUEST_TYPES[selectedRequest.tipo]?.label || selectedRequest.__tipoLabel || 'Documento',
                    selectedRequest.solicitanteNombre && `Solicitó ${selectedRequest.solicitanteNombre}`,
                    selectedRequest.fechaLimite && `Plazo: ${formatLocalDateTime(selectedRequest.fechaLimite).date}`,
                    selectedRequest.ubicacion,
                    selectedRequest.trabajadores.length > 1
                        && `${selectedRequest.trabajadores.filter((t) => t.firmado).length} de ${selectedRequest.trabajadores.length} ya firmaron`,
                ] : undefined}
            >
                {selectedRequest && (selectedRequest.descripcion || selectedRequest.documentos.length > 0) && (
                    <>
                        {selectedRequest.descripcion && <p className="fm-texto">{selectedRequest.descripcion}</p>}
                        {selectedRequest.documentos.length > 0 && <DocPreviewCards documentos={selectedRequest.documentos} onVer={abrirVistaPrevia} />}
                    </>
                )}
            </FirmaModal>

            <DetalleFirmaModal
                item={selectedHistorial}
                firmado={selectedHistorial ? visiblesDe(selectedHistorial) : []}
                firmanteRespaldo={nombreDeSesion}
                onClose={() => setSelectedHistorial(null)}
                onVer={verLoFirmado}
                onComprobante={(item) => descargarComprobanteFirma({
                    firma: item.firma,
                    titulo: tituloDeFirma(item),
                    tipo: tipoPreciso(item.firma),
                    solicitante: item.firma.solicitanteNombre || item.solicitud?.solicitanteNombre || null,
                    firmanteRespaldo: nombreDeSesion || null,
                })}
            />

            <DocumentPreviewModal
                isOpen={!!previewDoc}
                onClose={cerrarVistaPrevia}
                url={previewDoc?.url ?? null}
                fileName={previewDoc?.nombre}
                titulo={previewDoc?.titulo}
                onDownload={previewDoc?.fileKey ? () => {
                    if (previewDoc.conAnexo && previewDoc.url) window.open(previewDoc.url, '_blank', 'noopener');
                    else downloadDocument(previewDoc.fileKey!, previewDoc.nombre);
                } : undefined}
                fileKey={previewDoc?.fileKey ?? null}
                documento={previewDoc?.documento ?? null}
            />

            <style>{`
                /* ── Layout de pendientes: lista + panel de avance ── */
                .msig-layout {
                    display: flex;
                    align-items: flex-start;
                    gap: var(--space-5);
                }
                .msig-list-col { flex: 1 1 0; min-width: 0; order: 1; }
                .msig-avance-col { flex: 0 0 340px; order: 2; }
                @media (max-width: 900px) {
                    .msig-layout { flex-direction: column; }
                    .msig-avance-col { order: -1; flex-basis: auto; width: 100%; }
                }

                /* ── Lista de pendientes ── */
                .msig-list {
                    display: flex;
                    flex-direction: column;
                    gap: var(--space-3);
                }
                .msig-card {
                    background: var(--surface-card);
                    border: 1px solid var(--surface-border);
                    border-radius: var(--radius-xl);
                    padding: var(--space-4) var(--space-5);
                    transition: border-color 0.15s, box-shadow 0.15s;
                }
                .msig-card:hover {
                    border-color: var(--primary-300);
                    box-shadow: var(--shadow-md);
                }
                .msig-card-main {
                    display: flex;
                    align-items: flex-start;
                    gap: var(--space-4);
                }
                .msig-card-icon {
                    flex-shrink: 0;
                    width: 40px;
                    height: 40px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    background: var(--surface-elevated);
                    border: 1px solid var(--surface-border);
                    border-radius: var(--radius-lg);
                    color: var(--text-secondary);
                    font-size: 18px;
                }
                .msig-card-body { flex: 1; min-width: 0; }
                .msig-card-type {
                    font-size: 11px;
                    font-weight: 600;
                    letter-spacing: 0.04em;
                    text-transform: uppercase;
                    color: var(--text-muted);
                    margin-bottom: var(--space-1);
                }
                .msig-card-title {
                    font-size: var(--text-base);
                    font-weight: 600;
                    color: var(--text-primary);
                    margin: 0 0 var(--space-2);
                    line-height: 1.3;
                }
                .msig-card-meta {
                    display: flex;
                    align-items: center;
                    flex-wrap: wrap;
                    gap: var(--space-1);
                    font-size: var(--text-xs);
                    color: var(--text-muted);
                }
                .msig-meta-item {
                    display: inline-flex;
                    align-items: center;
                    gap: 4px;
                }
                .msig-meta-sep { color: var(--surface-border); }
                .msig-card-desc {
                    font-size: var(--text-sm);
                    color: var(--text-secondary);
                    margin: var(--space-2) 0 0;
                    line-height: 1.5;
                    padding: var(--space-2) var(--space-3);
                    background: var(--surface-elevated);
                    border-left: 3px solid var(--surface-border);
                    border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
                }
                .msig-docs {
                    display: flex;
                    flex-wrap: wrap;
                    gap: var(--space-2);
                    margin-top: var(--space-3);
                    padding-top: var(--space-3);
                    border-top: 1px solid var(--surface-border);
                }
                .msig-doc-chip {
                    display: inline-flex;
                    align-items: center;
                    gap: var(--space-1);
                    padding: 4px 10px;
                    background: var(--surface-elevated);
                    border: 1px solid var(--surface-border);
                    border-radius: var(--radius-md);
                    font-size: var(--text-xs);
                    color: var(--text-secondary);
                    cursor: pointer;
                    transition: background 0.15s, color 0.15s;
                }
                .msig-doc-chip:hover {
                    background: var(--surface-hover);
                    color: var(--text-primary);
                }
                .msig-doc-chip-size { color: var(--text-muted); }

                .msig-card-action {
                    flex-shrink: 0;
                    display: flex;
                    flex-direction: column;
                    align-items: flex-end;
                    gap: var(--space-2);
                }

                /* Pastilla de urgencia: "Hoy"/"Mañana" usan un tono un poco más
                   marcado que el resto, nunca color de alerta. */
                .msig-pill {
                    display: inline-flex;
                    align-items: center;
                    gap: 4px;
                    padding: 3px 9px;
                    border-radius: var(--radius-full);
                    font-size: 11px;
                    font-weight: 600;
                    background: var(--surface-hover);
                    color: var(--text-secondary);
                }
                .msig-pill--hoy { background: var(--surface-active, var(--surface-hover)); color: var(--text-primary); }

                /* ── Panel "Tu avance" ── */
                .msig-avance-card {
                    display: flex;
                    flex-direction: column;
                    border: 1px solid var(--surface-border);
                    border-radius: var(--radius-xl);
                    overflow: hidden;
                }
                .msig-avance-head {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    padding: var(--space-4) var(--space-5);
                    border-bottom: 1px solid var(--surface-border);
                }
                .msig-avance-head h2 { margin: 0; font-size: var(--text-base); font-weight: 700; }
                .msig-avance-head span { font-size: var(--text-xs); color: var(--text-secondary); }
                .msig-avance-bar-wrap { padding: var(--space-5) var(--space-5) 0; display: flex; flex-direction: column; gap: var(--space-2); }
                .msig-avance-numbers { display: flex; align-items: baseline; justify-content: space-between; }
                .msig-avance-pct { font-size: 1.75rem; font-weight: 700; color: var(--text-primary); }
                .msig-avance-count { font-size: var(--text-xs); color: var(--text-secondary); }
                .msig-progress-track { display: block; width: 100%; height: 6px; border-radius: 999px; background: var(--surface-hover); }
                .msig-progress-fill { display: block; height: 6px; border-radius: 999px; background: var(--accent); transition: width 0.3s ease; }
                .msig-avance-sub {
                    margin: var(--space-5) var(--space-5) 0;
                    font-size: 11px;
                    font-weight: 700;
                    text-transform: uppercase;
                    letter-spacing: 0.05em;
                    color: var(--text-muted);
                }
                .msig-avance-empty { margin: var(--space-2) var(--space-5) var(--space-5); font-size: var(--text-sm); color: var(--text-secondary); }
                .msig-timeline { margin: 0; padding: var(--space-3) var(--space-5) var(--space-2); list-style: none; display: flex; flex-direction: column; }
                .msig-timeline-item { display: flex; gap: var(--space-3); }
                .msig-timeline-rail { display: flex; flex-direction: column; align-items: center; width: 10px; flex-shrink: 0; padding-top: 5px; }
                .msig-timeline-dot { width: 9px; height: 9px; border-radius: 50%; border: 1.5px solid var(--text-muted); box-sizing: border-box; }
                .msig-timeline-dot--next { border: none; background: var(--accent); box-shadow: 0 0 0 4px var(--accent-tint); }
                .msig-timeline-line { flex-grow: 1; width: 1px; margin-top: 5px; background: var(--surface-border); }
                .msig-timeline-body { display: flex; flex-direction: column; gap: 3px; padding-bottom: var(--space-4); min-width: 0; }
                .msig-timeline-title { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
                .msig-timeline-when { font-size: var(--text-xs); color: var(--text-secondary); }
                .msig-avance-link {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: var(--space-2);
                    padding: var(--space-4) var(--space-5);
                    border-top: 1px solid var(--surface-border);
                    background: none;
                    border-left: none;
                    border-right: none;
                    border-bottom: none;
                    font-size: var(--text-sm);
                    font-weight: 500;
                    color: var(--accent-text);
                    cursor: pointer;
                    font-family: inherit;
                }

                /* ── Mobile ── */
                @media (max-width: 640px) {
                    .msig-card-main { flex-wrap: wrap; }
                    .msig-card-action { flex-direction: column; align-items: stretch; width: 100%; gap: var(--space-2); padding-top: var(--space-3); border-top: 1px solid var(--surface-border); }
                    .msig-card-action .msig-pill { align-self: flex-start; }
                    .msig-card-action .btn { width: 100%; justify-content: center; }
                }
            `}</style>
        </>
    );
}
