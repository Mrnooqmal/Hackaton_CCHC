import { useState, useEffect, useEffectEvent, useMemo } from 'react';
import { LARGO_PIN } from '../utils/pin';
import { useLocation, useNavigate } from 'react-router-dom';
import FirmaModal, { FichaFirma } from '../components/firmas/FirmaModal';
import DocumentPreviewModal from '../components/DocumentPreviewModal';
import LecturaEnVoz from '../components/LecturaEnVoz';
import { FUNCIONES } from '../config/funciones';
import { useLecturaActiva } from '../components/lecturaActiva';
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
    FiShield,
    FiRefreshCw,
    FiFilter,
    FiChevronRight,
    FiExternalLink,
} from 'react-icons/fi';

import {
    signatureRequestsApi,
    signaturesApi,
    documentsApi,
    uploadsApi,
    type SignatureRequest,
    type NewSignature,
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
    asignaciones?: Array<DocumentAssignment & { rol?: string }>;
};

const docToPendingItem = (doc: DocumentoAsignado): PendingItem => {
    const fileKey: string | null = doc.s3Key || doc.archivoUrl || null;
    const nombre: string = doc.archivoNombre || doc.titulo || 'Documento';
    const tipoLabel = esDelRepresentante(doc)
        ? 'Aprobación como representante legal'
        : doc.articulo ? `Onboarding · ${doc.articulo}` : 'Onboarding';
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
import { AlertBanner, Modal, PageHeader, SearchInput, Select } from '../components/ui';
import { AVISO_DOCUMENTO_ENLAZADO, estadoDocumentoEnlazado } from '../utils/documentoEnlazado';
import { requiereFirmaRepresentante, ROL_REPRESENTANTE } from '../utils/firmaRepresentante';
import { MsigAvanceSkeleton, MsigCardSkeleton, MsigHistRowSkeleton } from '../components/firmas/FirmasSkeleton';
import { ancla } from '../ayuda/registro';

type TabType = 'pendientes' | 'historial';

const etiquetaTipo = (firma: NewSignature) =>
    REQUEST_TYPES[firma.requestTipo]?.label || firma.requestTipoLabel || firma.requestTipo || 'Documento';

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
    const lectura = useLecturaActiva();
    if (documentos.length === 0) return null;
    return (
        <div className="msig-doc-cards">
            {documentos.map((doc, idx) => (
                // "Escuchar" va en la misma tarjeta y no solo en el visor: quien
                // no sabe leer no tiene por qué abrir el documento para oírlo.
                <div key={idx} className="msig-doc-card msig-doc-card--con-lectura">
                    <div className="msig-doc-card-fila">
                        <span className="msig-doc-card-icon"><FiFileText size={16} /></span>
                        <div className="msig-doc-card-body">
                            <span className="msig-doc-card-name">{doc.nombre}</span>
                            {bytesToLabel(doc.tamaño) && <span className="msig-doc-card-size">{bytesToLabel(doc.tamaño)}</span>}
                        </div>
                        <button
                            type="button"
                            className="msig-doc-card-action"
                            onClick={() => { lectura?.alRevisar(); onVer(doc); }}
                        >
                            <span className="msig-doc-card-action-largo">Ver documento</span>
                            <span className="msig-doc-card-action-corto">Abrir</span>
                            <FiExternalLink size={13} />
                        </button>
                    </div>
                    {FUNCIONES.lecturaEnVoz && doc.url && <LecturaEnVoz fileKey={doc.url} compacto />}
                </div>
            ))}
        </div>
    );
}

export default function MySignatures() {
    const { user } = useAuth();
    const location = useLocation();
    const navigate = useNavigate();
    const [activeTab, setActiveTab] = useState<TabType>('pendientes');
    const [pendingRequests, setPendingRequests] = useState<PendingItem[]>([]);
    const [signatureHistory, setSignatureHistory] = useState<{ firma: NewSignature; solicitud: SignatureRequest | null }[]>([]);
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

    // Historial: buscador + filtro por tipo + paginación. Crece con el
    // tiempo, así que no todo cabe en pantalla de una vez.
    const [historySearch, setHistorySearch] = useState('');
    const [historyTipo, setHistoryTipo] = useState('');
    const [historyVisible, setHistoryVisible] = useState(8);
    const [selectedHistorial, setSelectedHistorial] = useState<{ firma: NewSignature; solicitud: SignatureRequest | null } | null>(null);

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

    const tiposEnHistorial = useMemo(() => {
        const vistos = new Set<string>();
        const opciones: { value: string; label: string }[] = [];
        signatureHistory.forEach(({ firma }) => {
            if (vistos.has(firma.requestTipo)) return;
            vistos.add(firma.requestTipo);
            opciones.push({ value: firma.requestTipo, label: etiquetaTipo(firma) });
        });
        return opciones;
    }, [signatureHistory]);

    const historialFiltrado = useMemo(() => {
        const q = historySearch.trim().toLowerCase();
        return signatureHistory.filter(({ firma, solicitud }) => {
            if (historyTipo && firma.requestTipo !== historyTipo) return false;
            if (!q) return true;
            const titulo = (firma.requestTitulo || solicitud?.titulo || '').toLowerCase();
            const solicitante = (firma.solicitanteNombre || '').toLowerCase();
            return titulo.includes(q) || solicitante.includes(q);
        });
    }, [signatureHistory, historySearch, historyTipo]);

    const historialVisible = historialFiltrado.slice(0, historyVisible);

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
    const [previewDoc, setPreviewDoc] = useState<{ nombre: string; fileKey: string; url: string | null; documento?: DocumentoApi | null } | null>(null);

    const abrirVistaPrevia = async (doc: DocumentoAdjunto, documento: DocumentoApi | null = null) => {
        setPreviewDoc({ nombre: doc.nombre, fileKey: doc.url, url: null, documento });
        try {
            const response = await uploadsApi.getDownloadUrl(doc.url);
            if (response.success && response.data) {
                setPreviewDoc({ nombre: doc.nombre, fileKey: doc.url, url: response.data.downloadUrl, documento });
            }
        } catch (err) {
            console.error('Error obteniendo la vista previa:', err);
        }
    };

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

                {/* Historial: buscador + filtro por tipo, filas de solo
                    lectura que abren el detalle en un modal, y paginación —
                    ya no expande inline, porque con el tiempo esta lista
                    crece bastante. */}
                {activeTab === 'historial' && (
                    <div className="msig-hist-wrap">
                        {signatureHistory.length > 0 && (
                            <div className="msig-hist-toolbar">
                                <SearchInput
                                    value={historySearch}
                                    onChange={(v) => { setHistorySearch(v); setHistoryVisible(8); }}
                                    placeholder="Buscar por nombre de documento o solicitante…"
                                    maxWidth="360px"
                                />
                                {tiposEnHistorial.length > 1 && (
                                    <Select
                                        value={historyTipo}
                                        onChange={(v) => { setHistoryTipo(v); setHistoryVisible(8); }}
                                        options={[{ value: '', label: 'Todos los tipos' }, ...tiposEnHistorial]}
                                        leadingIcon={<FiFilter size={14} />}
                                        ariaLabel="Filtrar por tipo de documento"
                                        className="msig-hist-filter"
                                    />
                                )}
                            </div>
                        )}

                        {loading ? (
                            <div className="msig-history">
                                <MsigHistRowSkeleton i={0} />
                                <MsigHistRowSkeleton i={1} />
                                <MsigHistRowSkeleton i={2} />
                            </div>
                        ) : signatureHistory.length === 0 && historialSinDatos ? (
                            <SinConexion detalle="Tu historial se carga cuando vuelva la señal." />
                        ) : signatureHistory.length === 0 ? (
                            <div className="empty-state" style={{ padding: 'var(--space-16)' }}>
                                <div className="empty-state-icon">
                                    <FiFileText size={40} style={{ color: 'var(--text-muted)' }} />
                                </div>
                                <h3 className="empty-state-title">Sin historial</h3>
                                <p className="empty-state-description">
                                    Aún no has firmado ningún documento. Aparecerán aquí con su información de validación.
                                </p>
                            </div>
                        ) : historialFiltrado.length === 0 ? (
                            <div className="empty-state" style={{ padding: 'var(--space-10)' }}>
                                <p className="empty-state-description">Ninguna firma coincide con la búsqueda.</p>
                            </div>
                        ) : (
                            <>
                                <div className="msig-history">
                                    {historialVisible.map(({ firma, solicitud }) => {
                                        const { date, time } = formatLocalDateTime(firma.timestamp || firma.createdAt);
                                        const titulo = firma.requestTitulo || solicitud?.titulo || etiquetaTipo(firma);
                                        const esValida = firma.estado === 'valida';
                                        return (
                                            <button
                                                key={firma.signatureId}
                                                type="button"
                                                className="msig-hist-row"
                                                onClick={() => setSelectedHistorial({ firma, solicitud })}
                                            >
                                                <span className="msig-hist-icon">
                                                    {tipoIcon(firma.requestTipo)}
                                                </span>
                                                <span className="msig-hist-body">
                                                    <span className="msig-hist-title">{titulo}</span>
                                                    <span className="msig-hist-meta">
                                                        <span className="msig-meta-item"><FiCalendar size={11} />{date} · {time}</span>
                                                        {firma.solicitanteNombre && (
                                                            <>
                                                                <span className="msig-meta-sep">·</span>
                                                                <span className="msig-meta-item"><FiUser size={11} />{firma.solicitanteNombre}</span>
                                                            </>
                                                        )}
                                                    </span>
                                                </span>
                                                {/* "Válida" es el estado esperado y no lleva color — solo un
                                                    check gris. La excepción real (disputada/revocada) es la
                                                    única que se resalta, para que el color marque lo distinto
                                                    y no se repita fila tras fila. */}
                                                {esValida ? (
                                                    <span className="msig-hist-status">
                                                        <FiCheck size={13} /> Válida
                                                    </span>
                                                ) : (
                                                    <span className="msig-pill msig-pill--atencion">
                                                        {firma.estado === 'disputada' ? 'Disputada' : firma.estado === 'revocada' ? 'Revocada' : firma.estado === 'superada' ? 'Versión anterior' : firma.estado}
                                                    </span>
                                                )}
                                                <FiChevronRight size={18} className="msig-hist-chevron" />
                                            </button>
                                        );
                                    })}
                                </div>
                                {historyVisible < historialFiltrado.length && (
                                    <div className="msig-hist-pagination">
                                        <span>Mostrando {historialVisible.length} de {historialFiltrado.length} firmas</span>
                                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setHistoryVisible((n) => n + 10)}>
                                            Cargar más
                                        </button>
                                    </div>
                                )}
                            </>
                        )}
                    </div>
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
                titulo="Firmar documento"
                subtitulo={selectedRequest?.titulo}
            >
                {selectedRequest && (
                    <>
                        <FichaFirma items={[
                            { label: 'Tipo', valor: REQUEST_TYPES[selectedRequest.tipo]?.label || selectedRequest.__tipoLabel || 'Documento' },
                            { label: 'Solicitado por', valor: selectedRequest.solicitanteNombre },
                            { label: 'Fecha límite', valor: selectedRequest.fechaLimite ? formatLocalDateTime(selectedRequest.fechaLimite).date : 'Sin fecha límite' },
                            ...(selectedRequest.ubicacion ? [{ label: 'Ubicación', valor: selectedRequest.ubicacion }] : []),
                            ...(selectedRequest.documentos.length > 0 ? [{ label: 'Documentos', valor: <DocPreviewCards documentos={selectedRequest.documentos} onVer={abrirVistaPrevia} />, full: true }] : []),
                        ]} />
                        {selectedRequest.trabajadores.length > 1 && (() => {
                            const firmantes = selectedRequest.trabajadores.filter((t) => t.firmado);
                            return (
                                <div className="msig-otras-firmas">
                                    <span>Otras firmas de este documento</span>
                                    <span>{firmantes.length} de {selectedRequest.trabajadores.length} completadas</span>
                                </div>
                            );
                        })()}
                    </>
                )}
            </FirmaModal>

            {/* Detalle en el historial: misma estructura de modal que el de
                firmar, para que revisar una firma ya hecha se sienta la
                misma familia de pantalla. */}
            <Modal
                isOpen={!!selectedHistorial}
                onClose={() => setSelectedHistorial(null)}
                title={selectedHistorial ? (selectedHistorial.firma.requestTitulo || selectedHistorial.solicitud?.titulo || etiquetaTipo(selectedHistorial.firma)) : ''}
                subtitle={selectedHistorial ? `Firmada el ${formatLocalDateTime(selectedHistorial.firma.timestamp || selectedHistorial.firma.createdAt).date} a las ${formatLocalDateTime(selectedHistorial.firma.timestamp || selectedHistorial.firma.createdAt).time}` : undefined}
                icon={<FiFileText size={22} />}
                size="lg"
                footer={
                    <>
                        <button className="btn btn-secondary" onClick={() => setSelectedHistorial(null)}>Cerrar</button>
                        <button
                            className="btn btn-primary"
                            onClick={() => selectedHistorial && descargarComprobanteFirma({
                                firma: selectedHistorial.firma,
                                titulo: selectedHistorial.firma.requestTitulo || selectedHistorial.solicitud?.titulo || etiquetaTipo(selectedHistorial.firma),
                                tipo: etiquetaTipo(selectedHistorial.firma),
                                solicitante: selectedHistorial.firma.solicitanteNombre || selectedHistorial.solicitud?.solicitanteNombre || null,
                                firmanteRespaldo: [user?.nombre, (user as { apellido?: string } | null)?.apellido].filter(Boolean).join(' ') || null,
                            })}
                        >
                            <FiDownload size={16} /> Descargar comprobante
                        </button>
                    </>
                }
            >
                {selectedHistorial && (() => {
                    const { firma, solicitud } = selectedHistorial;
                    const documentos = solicitud?.documentos?.length ? solicitud.documentos : firma.documentosFirmados;
                    const esValida = firma.estado === 'valida';
                    return (
                        <div className="msig-modal-grid">
                            <div className="msig-modal-col">
                                <FichaFirma items={[
                                    { label: 'Tipo', valor: etiquetaTipo(firma) },
                                    { label: 'Solicitado por', valor: firma.solicitanteNombre || solicitud?.solicitanteNombre || '—' },
                                    ...(documentos?.length ? [{ label: 'Documentos', valor: <DocPreviewCards documentos={documentos} onVer={abrirVistaPrevia} />, full: true }] : []),
                                ]} />
                                {solicitud && solicitud.trabajadores.length > 1 && (() => {
                                    const firmantes = solicitud.trabajadores.filter((t) => t.firmado);
                                    return (
                                        <div className="msig-otras-firmas">
                                            <span>Otras firmas de este documento</span>
                                            <span>{firmantes.length} de {solicitud.trabajadores.length} completadas</span>
                                        </div>
                                    );
                                })()}
                            </div>

                            <div className="msig-modal-col">
                                <div className="msig-hist-detail-status">
                                    {esValida ? <FiCheck size={15} /> : <FiAlertCircle size={15} />}
                                    {esValida ? 'Firma válida' : firma.estado === 'disputada' ? 'Firma disputada' : firma.estado === 'superada' ? 'Firma de una versión anterior' : firma.estado}
                                </div>
                                <div className="msig-verif">
                                    <span className="msig-verif-label"><FiShield size={13} /> Token de verificación</span>
                                    <span className="msig-token">{firma.token}</span>
                                    <span className="msig-verif-sub">Validado con {firma.metodoValidacion || 'PIN'}{firma.ipAddress ? ` · IP ${firma.ipAddress}` : ''}</span>
                                </div>
                            </div>
                        </div>
                    );
                })()}
            </Modal>

            <DocumentPreviewModal
                isOpen={!!previewDoc}
                onClose={() => setPreviewDoc(null)}
                url={previewDoc?.url ?? null}
                fileName={previewDoc?.nombre}
                onDownload={() => previewDoc && downloadDocument(previewDoc.fileKey, previewDoc.nombre)}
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
                .msig-ficha .msig-docs { margin-top: var(--space-1); padding-top: 0; border-top: none; }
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

                /* Tarjeta de documento en los modales de detalle: más peso que
                   el chip de descarga de la lista, con acción explícita para
                   abrir la vista previa real (DocumentPreviewModal), no una
                   silueta decorativa. */
                .msig-doc-cards { display: flex; flex-direction: column; gap: var(--space-2); }
                .msig-doc-card {
                    display: flex;
                    align-items: center;
                    gap: var(--space-3);
                    padding: var(--space-3);
                    background: var(--surface-elevated);
                    border: 1px solid var(--surface-border);
                    border-radius: 14px;
                }
                .msig-doc-card-icon {
                    flex-shrink: 0;
                    width: 36px;
                    height: 36px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    background: var(--surface-hover);
                    border-radius: 9px;
                    color: var(--text-secondary);
                }
                .msig-doc-card--con-lectura { flex-direction: column; align-items: stretch; }
                .msig-doc-card-fila { display: flex; align-items: center; gap: var(--space-3); min-width: 0; }
                .msig-doc-card-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
                .msig-doc-card-name {
                    font-size: var(--text-sm);
                    font-weight: 600;
                    color: var(--text-primary);
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                }
                .msig-doc-card-size { font-size: 12px; color: var(--text-secondary); }
                /* Botón con borde, no un enlace suelto: en el celular es un
                   blanco de dedo de 40 px. */
                .msig-doc-card-action {
                    flex-shrink: 0;
                    display: inline-flex;
                    align-items: center;
                    gap: 7px;
                    height: 36px;
                    padding: 0 12px;
                    background: var(--surface-card);
                    border: 1px solid var(--surface-border);
                    border-radius: 9px;
                    font-size: 13px;
                    font-weight: 600;
                    color: var(--accent-text);
                    cursor: pointer;
                    font-family: inherit;
                    transition: border-color 0.15s, background 0.15s;
                }
                .msig-doc-card-action:hover { border-color: var(--accent); background: var(--accent-tint); }
                .msig-doc-card-action-corto { display: none; }
                @media (max-width: 640px) {
                    .msig-doc-card-action { height: 40px; }
                    .msig-doc-card-action-largo { display: none; }
                    .msig-doc-card-action-corto { display: inline; }
                }
                .msig-card-action {
                    flex-shrink: 0;
                    display: flex;
                    flex-direction: column;
                    align-items: flex-end;
                    gap: var(--space-2);
                }

                /* Pastilla neutra reutilizable: "Hoy"/"Mañana" usan un tono un
                   poco más marcado que el resto (nunca color de alerta); la
                   excepción real (disputada/revocada) usa ámbar, la única
                   vez que este flujo usa un color con significado. */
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
                .msig-pill--atencion { background: rgba(234, 179, 8, 0.16); color: var(--warning-500); }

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

                /* ── Historial ── */
                .msig-hist-wrap { display: flex; flex-direction: column; gap: var(--space-4); }
                .msig-hist-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
                .msig-hist-filter { min-width: 180px; }
                .msig-history {
                    display: flex;
                    flex-direction: column;
                    gap: 0;
                    background: var(--surface-card);
                    border: 1px solid var(--surface-border);
                    border-radius: var(--radius-xl);
                    overflow: hidden;
                }
                .msig-hist-row {
                    display: flex;
                    align-items: center;
                    gap: var(--space-3);
                    width: 100%;
                    padding: var(--space-3) var(--space-4);
                    background: none;
                    border: none;
                    border-bottom: 1px solid var(--surface-border);
                    text-align: left;
                    cursor: pointer;
                    font-family: inherit;
                    transition: background 0.12s;
                }
                .msig-hist-row:last-child { border-bottom: none; }
                .msig-hist-row:hover { background: var(--surface-hover); }
                .msig-hist-icon {
                    flex-shrink: 0;
                    width: 32px;
                    height: 32px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    background: var(--surface-elevated);
                    border: 1px solid var(--surface-border);
                    border-radius: var(--radius-md);
                    color: var(--text-secondary);
                    font-size: 15px;
                }
                .msig-hist-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
                .msig-hist-title {
                    font-size: var(--text-sm);
                    font-weight: 500;
                    color: var(--text-primary);
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                }
                .msig-hist-meta {
                    display: flex;
                    align-items: center;
                    flex-wrap: wrap;
                    gap: var(--space-1);
                    font-size: 11px;
                    color: var(--text-muted);
                }
                .msig-hist-status {
                    flex-shrink: 0;
                    display: inline-flex;
                    align-items: center;
                    gap: 5px;
                    font-size: var(--text-xs);
                    color: var(--text-secondary);
                }
                .msig-hist-chevron { flex-shrink: 0; color: var(--text-muted); }
                .msig-hist-pagination {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: var(--space-3);
                    padding: var(--space-2) var(--space-1);
                    font-size: var(--text-xs);
                    color: var(--text-muted);
                }

                .msig-otras-firmas {
                    display: flex;
                    flex-direction: column;
                    gap: 3px;
                    font-size: var(--text-xs);
                    color: var(--text-muted);
                }
                .msig-otras-firmas span:last-child { color: var(--text-secondary); }
                .msig-hist-detail-status {
                    display: inline-flex;
                    align-items: center;
                    gap: 6px;
                    align-self: flex-start;
                    font-size: var(--text-sm);
                    font-weight: 600;
                    color: var(--text-primary);
                }
                .msig-verif {
                    display: flex;
                    flex-direction: column;
                    gap: var(--space-2);
                    padding: var(--space-3) var(--space-4);
                    background: var(--surface-elevated);
                    border: 1px solid var(--surface-border);
                    border-radius: var(--radius-md);
                }
                .msig-verif-label {
                    display: inline-flex;
                    align-items: center;
                    gap: 6px;
                    font-size: 10.5px;
                    font-weight: 600;
                    text-transform: uppercase;
                    letter-spacing: 0.04em;
                    color: var(--text-muted);
                }
                .msig-token { font-family: var(--font-mono); font-size: var(--text-sm); letter-spacing: 0.02em; color: var(--text-secondary); word-break: break-all; }
                .msig-verif-sub { font-size: 10.5px; color: var(--text-muted); }

                /* ── Mobile ── */
                @media (max-width: 640px) {
                    .msig-card-main { flex-wrap: wrap; }
                    .msig-card-action { flex-direction: column; align-items: stretch; width: 100%; gap: var(--space-2); padding-top: var(--space-3); border-top: 1px solid var(--surface-border); }
                    .msig-card-action .msig-pill { align-self: flex-start; }
                    .msig-card-action .btn { width: 100%; justify-content: center; }
                    .msig-hist-toolbar { flex-direction: column; align-items: stretch; }
                    .msig-hist-toolbar .ui-search-input { max-width: none !important; }
                }
            `}</style>
        </>
    );
}
