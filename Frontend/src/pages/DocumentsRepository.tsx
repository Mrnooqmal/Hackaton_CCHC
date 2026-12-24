import { useEffect, useMemo, useState } from 'react';
import { FiArrowLeft, FiFolder, FiSearch, FiUpload, FiX, FiUser } from 'react-icons/fi';
import { documentsApi, uploadsApi, tenantsApi } from '../api/client';
import { abrirDocumentoFirmable } from '../utils/documentoFirmado';
import { useAuth } from '../context/AuthContext';
import { useObraContext } from '../context/ObraContext';
import RepositorioDs44 from '../components/obra/RepositorioDs44';
import CarpetaIncidentes from '../components/repositorio/CarpetaIncidentes';
import ListaDeCarpetas from '../components/repositorio/ListaDeCarpetas';
import ListaDeCasos from '../components/repositorio/ListaDeCasos';
import ListaDeDocumentos from '../components/repositorio/ListaDeDocumentos';
import RepositorioSkeleton from '../components/repositorio/RepositorioSkeleton';
import SubirDocumento from '../components/repositorio/SubirDocumento';
import { useAvanceFuf } from '../hooks/useAvanceFuf';
import { useCasosDeLaObra } from '../hooks/useCasosDeLaObra';
import { admiteSubida, FOLDER_ORDER, FOLDERS, folderOf, type FolderKey, type RepoDocument } from '../utils/carpetasDelRepositorio';
import { buscarCasos } from '../utils/casosDelRepositorio';
import { plural } from '../utils/plural';
import { AMBITO as AMBITO_FUF } from '../utils/estructuraPreventiva';
import { PERMISSIONS } from '../permissions';
import { useToast } from '../context/ToastContext';
import { AlertBanner, PageHeader, SegmentedControl, LoadingSpinner } from '../components/ui';
import DocumentPreviewModal from '../components/DocumentPreviewModal';
import { ancla } from '../ayuda/registro';
import { useAlVolverLaSenal, useHaySenal } from '../hooks/useSenal';
import SinConexion from '../components/SinConexion';
import '../css/repositorio.css';

// Documentos corporativos (1 para todas las obras) que se suben en Onboarding.
// Se inyectan en el repositorio como carpeta "Documentos de empresa".
const EMPRESA_DOC_TITLES: Record<string, string> = {
    REGLAMENTO_INTERNO: 'Reglamento Interno (RIHS/RIOHS)',
    POLITICA_SSO: 'Política de SST',
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const extractEmpresaDocs = (cargos: any[]):{ tipo: string; fileKey: string; nombre?: string; subidoEn?: string }[] => {
    const out: { tipo: string; fileKey: string; nombre?: string; subidoEn?: string }[] = [];
    const seen = new Set<string>();
    for (const c of cargos || []) {
        for (const it of (c?.kit || [])) {
            const fileKey = it?.plantilla?.fileKey;
            if (fileKey && it?.tipo && EMPRESA_DOC_TITLES[it.tipo] && !seen.has(it.tipo)) {
                seen.add(it.tipo);
                out.push({ tipo: it.tipo, fileKey, nombre: it.plantilla.nombre, subidoEn: it.plantilla.subidoEn });
            }
        }
    }
    return out;
};

export default function DocumentsRepository() {
    const { user, hasPermission } = useAuth();
    const { selectedObraId } = useObraContext();
    const { toast } = useToast();

    const [documents, setDocuments] = useState<RepoDocument[]>([]);
    const [empresaDocuments, setEmpresaDocuments] = useState<RepoDocument[]>([]);
    const [documentTypes, setDocumentTypes] = useState<Record<string, string>>({});
    const [loading, setLoading] = useState(true);
    // Los documentos no se pudieron cargar por falta de señal: ni carpetas en
    // cero ni "no hay documentos". Subir necesita conexión: sin señal no se ofrece.
    const [sinDatos, setSinDatos] = useState(false);
    const hay = useHaySenal();
    useAlVolverLaSenal(() => { loadDocuments(); }, sinDatos);
    const [searchTerm, setSearchTerm] = useState('');
    const [openFolder, setOpenFolder] = useState<FolderKey | null>(null);
    const canViewGeneral = user?.rol !== 'trabajador';
    const [activeScope, setActiveScope] = useState<'general' | 'personal'>(canViewGeneral ? 'general' : 'personal');
    // Ámbito del formulario DS44. La entidad empleadora tiene sus propios ítems
    // (1, 50) que no viven en ninguna faena, así que no basta con el de la obra.
    const [ambitoFuf, setAmbitoFuf] = useState<'empresa' | 'obra'>('obra');

    const tenantId = user?.tenantId || localStorage.getItem('tenant_id') || '';
    const canUpload = hasPermission(PERMISSIONS.REPOSITORIO_SUBIR);
    const [subiendo, setSubiendo] = useState(false);

    useEffect(() => {
        if (!canViewGeneral) {
            setActiveScope('personal');
        }
    }, [canViewGeneral]);

    useEffect(() => {
        loadDocuments();
    }, [selectedObraId]);

    const loadDocuments = async () => {
        if (!selectedObraId) {
            setDocuments([]);
            setDocumentTypes({});
            setLoading(false);
            return;
        }

        setLoading(true);
        try {
            const [res, cargosRes] = await Promise.all([
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                documentsApi.list({ obraId: selectedObraId } as any),
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                tenantId ? tenantsApi.getCargos(tenantId) : Promise.resolve({ success: false } as any),
            ]);
            if (res.success && res.data) {
                setDocuments((res.data.documents || []) as RepoDocument[]);
                setDocumentTypes(res.data.types || {});
                setSinDatos(false);
            } else if (res.sinRed) {
                setSinDatos(true);
            }
            // Documentos corporativos (Reglamento Interno, Política SST) subidos en
            // Onboarding: se reflejan en el repositorio como carpeta "Documentos de empresa".
            const empresaRaw = cargosRes.success && cargosRes.data ? extractEmpresaDocs(cargosRes.data.cargos || []) : [];
            setEmpresaDocuments(empresaRaw.map((d) => ({
                documentId: `empresa-${d.tipo}`,
                tipo: d.tipo,
                titulo: EMPRESA_DOC_TITLES[d.tipo] || d.tipo,
                clasificacion: 'empresa',
                archivoUrl: d.fileKey,
                s3Key: d.fileKey,
                archivoNombre: d.nombre || null,
                createdAt: d.subidoEn,
                creatorName: 'Empresa',
            } as RepoDocument)));
        } catch (err) {
            console.error('Error loading repository documents:', err);
            toast.error('No se pudieron cargar los documentos');
        } finally {
            setLoading(false);
        }
    };

    // Las asignaciones usan personaId (workerId es legacy): se comprueban ambos, si no
    // los documentos recién asignados no aparecían en la sección "Personal".
    const isAssignedToUser = (doc: RepoDocument) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        Boolean(user?.personaId && doc.asignaciones?.some(a => (a as any).personaId === user.personaId || a.workerId === user.personaId));

    const personalDocuments = useMemo(() => documents.filter(isAssignedToUser), [documents, user?.personaId]);
    const generalDocuments = useMemo(
        () => [...empresaDocuments, ...documents.filter(doc => doc.clasificacion !== 'diario')],
        [documents, empresaDocuments]
    );

    // Documentos del scope activo (antes de aplicar carpeta o búsqueda).
    const scopeDocuments = activeScope === 'personal' ? personalDocuments : generalDocuments;

    // Conteo de documentos por carpeta dentro del scope activo.
    const folderCounts = useMemo(() => {
        const counts: Record<string, number> = {};
        scopeDocuments.forEach((doc) => { const f = folderOf(doc); counts[f] = (counts[f] || 0) + 1; });
        return counts;
    }, [scopeDocuments]);

    const isSearching = searchTerm.trim().length > 0;

    /** El formulario es del cumplimiento de la entidad, no de los archivos que a
     *  una persona le asignaron: no tiene sentido en el ámbito personal. */
    const puedeVerFuf = canViewGeneral && activeScope === 'general';

    const puedeVerIncidentes = Boolean(selectedObraId) && activeScope === 'general'
        && hasPermission(PERMISSIONS.INCIDENTES_HISTORIAL);
    const casosDeLaObra = useCasosDeLaObra(selectedObraId, puedeVerIncidentes);
    const casosEncontrados = puedeVerIncidentes && isSearching ? buscarCasos(casosDeLaObra.casos, searchTerm) : [];
    const enCarpetaIncidentes = openFolder === 'incidentes' && !isSearching && puedeVerIncidentes;
    const buscandoCasos = puedeVerIncidentes && isSearching && casosDeLaObra.cargando;
    const contadorDeCasos = () => {
        if (casosDeLaObra.cargando) return 'Cargando…';
        if (casosDeLaObra.error) return 'No se pudo cargar';
        return casosDeLaObra.casos.length ? plural(casosDeLaObra.casos.length, 'caso', 'casos') : 'Sin casos';
    };

    /** Sin obra seleccionada solo el ámbito empresa es evaluable. */
    const ambitoEfectivo: 'empresa' | 'obra' = selectedObraId ? ambitoFuf : 'empresa';

    /** Se sube desde dentro de la carpeta en la que queda el documento. */
    const puedeSubir = canUpload && Boolean(selectedObraId) && activeScope === 'general';

    /**
     * Carpetas de la raíz: las que tienen algo, y siempre
     * - DS44, que no es una carpeta de archivos sino el formulario de
     *   fiscalización: esconderla vacía la volvía inalcanzable justo cuando más
     *   sirve, que es para ver qué falta;
     * - las dos en las que se sube, para quien puede: ahí se sube el primero.
     */
    const carpetasVisibles = useMemo(
        () => FOLDER_ORDER.filter((k) => folderCounts[k] || (k === 'ds44' && puedeVerFuf) || (k === 'incidentes' && puedeVerIncidentes) || (puedeSubir && admiteSubida(k))),
        [folderCounts, puedeVerFuf, puedeVerIncidentes, puedeSubir]
    );

    const cuentaDe = (k: FolderKey) => (k === 'incidentes' && puedeVerIncidentes
        ? contadorDeCasos()
        : folderCounts[k] ? plural(folderCounts[k], 'documento', 'documentos') : 'Sin documentos');

    // Documentos visibles: al buscar se aplana todo el scope; si no, se filtra por
    // la carpeta abierta. La raíz (sin carpeta, sin búsqueda) muestra carpetas.
    // Del más nuevo al más antiguo.
    const visibleDocuments = useMemo(() => {
        const term = searchTerm.trim().toLowerCase();
        return scopeDocuments.filter((doc) => {
            if (!isSearching && openFolder && folderOf(doc) !== openFolder) return false;
            if (!term) return true;
            return doc.titulo.toLowerCase().includes(term)
                || (doc.descripcion || '').toLowerCase().includes(term)
                || (doc.archivoNombre || '').toLowerCase().includes(term);
        }).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    }, [scopeDocuments, openFolder, searchTerm, isSearching]);

    const showFolders = !isSearching && !openFolder;

    const avanceFuf = useAvanceFuf(tenantId, selectedObraId, puedeVerFuf && showFolders);

    const abrirCarpeta = (k: FolderKey) => {
        // El avance de la raíz es el de la obra: el formulario se abre en ese ámbito.
        if (k === 'ds44') setAmbitoFuf('obra');
        setOpenFolder(k);
    };

    /** Un paso atrás: de la búsqueda a donde se estaba, y de una carpeta a la raíz. */
    const volver = () => (isSearching ? setSearchTerm('') : setOpenFolder(null));

    const [preview, setPreview] = useState<{ url: string | null; name: string; doc: RepoDocument } | null>(null);

    const handleDownload = async (doc: RepoDocument) => {
        // Documentos con firmas: se descarga la versión con el anexo de
        // firmas estampado (validez legal), no el archivo original. La
        // pestaña se abre ya en el click (ver utils/documentoFirmado) para
        // que el navegador no la bloquee mientras se espera el estampado.
        await abrirDocumentoFirmable({
            documentId: doc.documentId,
            firmas: doc.firmas,
            fileKey: doc.s3Key || doc.archivoUrl,
            onPreparando: () => toast.info('Preparando documento firmado, esto puede tardar unos segundos...'),
            onError: (mensaje) => toast.error(mensaje),
        });
    };

    const handlePreview = async (doc: RepoDocument) => {
        const fileKey = doc.s3Key || doc.archivoUrl;
        if (!fileKey) return;
        // Abrimos el modal en estado de carga mientras se obtiene la URL presignada.
        setPreview({ url: null, name: doc.archivoNombre || doc.titulo || 'documento', doc });
        try {
            const response = await uploadsApi.getDownloadUrl(fileKey);
            if (response.success && response.data?.downloadUrl) {
                setPreview((prev) => prev ? { ...prev, url: response.data!.downloadUrl } : prev);
            } else {
                toast.error('No se pudo abrir la vista previa');
                setPreview(null);
            }
        } catch (err) {
            console.error('Preview error:', err);
            toast.error('No se pudo abrir la vista previa');
            setPreview(null);
        }
    };

    const switchScope = (scope: 'general' | 'personal') => {
        setActiveScope(scope);
        setOpenFolder(null);
        setSearchTerm('');
    };

    // Mientras carga no se cuenta: un cero se leería como dato.
    const generalCount = loading ? undefined : generalDocuments.length;
    const personalCount = loading ? undefined : personalDocuments.length;

    return (
        <>

            <div className="page-content">
                {/* El ámbito (general / personal) es una sección de la página,
                    no un filtro: vive en el encabezado, como las pestañas del
                    detalle de obra. Suelto sobre el contenido competía con la
                    barra de carpetas que viene justo debajo. */}
                <PageHeader
                    banner
                    title="Repositorio de documentos"
                    description={canViewGeneral
                        ? 'Los documentos de la obra y de la empresa, ordenados por carpeta.'
                        : 'Los documentos que te asignaron, ordenados por carpeta.'}
                    tabs={selectedObraId ? (
                        canViewGeneral
                            ? [
                                { id: 'general', label: 'General', icon: <FiFolder size={15} />, badge: generalCount },
                                { id: 'personal', label: 'Personal', icon: <FiUser size={15} />, badge: personalCount },
                            ]
                            // Sin acceso al general no hay nada que alternar, pero la
                            // pestaña sigue diciendo dónde se está parado y cuánto hay.
                            : [{ id: 'personal', label: 'Mis documentos', icon: <FiUser size={15} />, badge: personalCount }]
                    ) : undefined}
                    activeTab={activeScope}
                    onTabChange={(id) => switchScope(id as 'general' | 'personal')}
                    tabsLabel="Ámbito del repositorio"
                    tabsAncla={ancla('repositorio.ambito')}
                />

                {!selectedObraId && (
                    <AlertBanner
                        variant={puedeVerFuf ? 'info' : 'warning'}
                        message={puedeVerFuf
                            ? 'No hay una obra activa. Para ver el repositorio de una obra, usa «Cambiar de obra», en el botón de sesión al final del menú lateral. El formulario de cumplimiento de la entidad empleadora no depende de la obra y está disponible abajo.'
                            : 'No hay una obra activa. Para ver el repositorio de documentos de una obra, usa «Cambiar de obra», en el botón de sesión al final del menú lateral.'}
                    />
                )}

                {/* ── Dónde se está, buscador y subir ──
                    También sin obra: la carpeta DS44 se puede abrir a nivel empresa,
                    y sin el camino no habría forma de volver a la raíz. */}
                {(selectedObraId || puedeVerFuf) && (
                    <div className="repo-barra">
                        <div className="repo-donde">
                            {showFolders ? <h2>Carpetas</h2> : (
                                <>
                                    <button type="button" className="repo-volver" onClick={volver} aria-label="Volver" title="Volver">
                                        <FiArrowLeft size={18} aria-hidden="true" />
                                    </button>
                                    <h2>{isSearching || !openFolder ? 'Resultados de la búsqueda' : FOLDERS[openFolder].label}</h2>
                                </>
                            )}
                        </div>
                        <div className="tbar-search" {...ancla('repositorio.buscar')}>
                            <FiSearch size={15} aria-hidden="true" />
                            <input
                                type="text"
                                aria-label="Buscar en todo el repositorio"
                                placeholder="Buscar en todo el repositorio…"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                            {searchTerm && (
                                <button type="button" className="repo-limpiar" onClick={() => setSearchTerm('')} aria-label="Limpiar búsqueda">
                                    <FiX size={16} />
                                </button>
                            )}
                        </div>
                        {puedeSubir && hay && !loading && !sinDatos && !isSearching && admiteSubida(openFolder) && (
                            <button type="button" className="btn btn-primary" aria-label="Subir documento" onClick={() => setSubiendo(true)} {...ancla('repositorio.subir')}>
                                <FiUpload aria-hidden="true" /> <span>Subir<span className="repo-subir-que"> documento</span></span>
                            </button>
                        )}
                    </div>
                )}

                {!loading && sinDatos && selectedObraId && (
                    <SinConexion detalle="Los documentos de la obra se cargan cuando vuelva la señal." />
                )}

                {loading && <RepositorioSkeleton conFormulario={puedeVerFuf} />}

                {/* ── Carpeta DS44: el formulario seccionado ──
                    Es una VISTA sobre los documentos que ya viven en su módulo dueño,
                    con el estado que calcula el panel de cumplimiento. No indexa una
                    lista plana de archivos: el fiscalizador recorre el FUF por sección. */}
                {!loading && openFolder === 'ds44' && !isSearching && puedeVerFuf && (
                    <>
                        {/* El selector solo tiene sentido con obra activa: sin ella el
                            único ámbito evaluable es el de la entidad empleadora. */}
                        {selectedObraId && (
                            <div className="ds44-filtros" style={{ marginBottom: 'var(--space-4)' }}>
                                <SegmentedControl
                                    fullWidth={false}
                                    ariaLabel="Ámbito del formulario"
                                    value={ambitoFuf}
                                    onChange={(v) => setAmbitoFuf(v as 'empresa' | 'obra')}
                                    options={[
                                        { value: 'obra', label: 'Esta obra' },
                                        { value: 'empresa', label: 'Empresa' },
                                    ]}
                                />
                            </div>
                        )}
                        {/* `key` fuerza el remontaje al cambiar de ámbito: son dos
                            evaluaciones distintas, y reusar el estado dejaría abiertas
                            las secciones del ámbito anterior. */}
                        <RepositorioDs44
                            key={ambitoEfectivo}
                            tenantId={tenantId}
                            ambito={ambitoEfectivo === 'obra' ? AMBITO_FUF.OBRA : AMBITO_FUF.EMPRESA}
                            obraId={ambitoEfectivo === 'obra' ? selectedObraId : null}
                            onVerDocumento={(doc) => handlePreview(doc as RepoDocument)}
                            onDescargarDocumento={(doc) => handleDownload(doc as RepoDocument)}
                        />
                    </>
                )}

                {/* ── Las carpetas (raíz) ── */}
                {!loading && !sinDatos && showFolders && carpetasVisibles.length > 0 && (
                    <ListaDeCarpetas
                        carpetas={carpetasVisibles}
                        cuenta={cuentaDe}
                        conFormulario={puedeVerFuf}
                        avance={avanceFuf}
                        puedeSubir={puedeSubir}
                        onAbrir={abrirCarpeta}
                    />
                )}

                {!loading && !sinDatos && enCarpetaIncidentes && <CarpetaIncidentes {...casosDeLaObra} />}

                {!loading && !sinDatos && selectedObraId && showFolders && carpetasVisibles.length === 0 && (
                    <div className="repo-empty">
                        <div className="repo-empty-icon"><FiFolder size={32} /></div>
                        <h3>{activeScope === 'personal' ? 'Aún no tienes documentos asignados' : 'No hay documentos en esta obra'}</h3>
                        <p>{activeScope === 'personal'
                            ? 'Los que te asignen aparecerán aquí, ordenados por carpeta.'
                            : 'Los que se suban aparecerán aquí, ordenados por carpeta.'}</p>
                    </div>
                )}

                {/* ── Lista de documentos (dentro de carpeta o búsqueda) ── */}
                {/* La carpeta DS44 se muestra como formulario seccionado, no como lista
                    plana: con las dos a la vez el mismo documento aparecía dos veces.
                    Al buscar sí se aplana todo, incluido DS44, porque buscar es
                    justamente pedir resultados sin importar dónde estén. En el ámbito
                    personal el formulario no aplica, así que ahí la carpeta vuelve a
                    ser una lista: sin esto quedaría en blanco. */}
                {!loading && !sinDatos && selectedObraId && !showFolders && !enCarpetaIncidentes && (openFolder !== 'ds44' || isSearching || !puedeVerFuf)
                    && (visibleDocuments.length > 0 || (casosEncontrados.length === 0 && !buscandoCasos)) && (
                    visibleDocuments.length === 0 ? (
                        <div className="repo-empty">
                            <div className="repo-empty-icon"><FiFolder size={32} /></div>
                            {isSearching ? (
                                <>
                                    <h3>Sin resultados</h3>
                                    <p>Ningún documento coincide con «{searchTerm.trim()}». Prueba con otra parte del nombre.</p>
                                </>
                            ) : (
                                <>
                                    <h3>Esta carpeta está vacía</h3>
                                    {puedeSubir && admiteSubida(openFolder) && <p>{hay ? 'El primer documento que subas aparecerá aquí.' : 'Vas a poder subir documentos cuando vuelva la señal.'}</p>}
                                </>
                            )}
                        </div>
                    ) : (
                        <ListaDeDocumentos
                            documentos={visibleDocuments}
                            tipos={documentTypes}
                            conCarpeta={isSearching}
                            onVer={handlePreview}
                            onDescargar={handleDownload}
                        />
                    )
                )}

                {!loading && !sinDatos && buscandoCasos && <LoadingSpinner label="Buscando en los casos…" />}

                {!loading && !sinDatos && puedeVerIncidentes && isSearching && casosDeLaObra.error && (
                    <p className="repo-nota">
                        No pudimos buscar en los casos de incidentes y hallazgos: {casosDeLaObra.error}
                    </p>
                )}

                {!loading && !sinDatos && casosEncontrados.length > 0 && (
                    <section aria-label="Casos de incidentes y hallazgos encontrados" style={{ marginTop: visibleDocuments.length > 0 ? 'var(--space-4)' : 0 }}>
                        <div className="inc-ficha-label">{FOLDERS.incidentes.label}</div>
                        <ListaDeCasos casos={casosEncontrados} />
                    </section>
                )}

            </div>

            {subiendo && selectedObraId && admiteSubida(openFolder) && (
                <SubirDocumento
                    carpeta={openFolder}
                    tenantId={tenantId}
                    obraId={selectedObraId}
                    tipos={documentTypes}
                    onCerrar={() => setSubiendo(false)}
                    onSubido={(doc) => {
                        setDocuments((prev) => [doc as RepoDocument, ...prev]);
                        setSubiendo(false);
                        toast.success(doc.asignaciones?.length ? `Documento subido. Se pidió la firma a ${plural(doc.asignaciones.length, 'persona', 'personas')}` : 'Documento subido');
                    }}
                />
            )}

            <DocumentPreviewModal
                isOpen={!!preview}
                onClose={() => setPreview(null)}
                url={preview?.url ?? null}
                fileName={preview?.name}
                onDownload={preview ? () => handleDownload(preview.doc) : undefined}
                documento={preview?.doc ?? null}
                fileKey={preview ? (preview.doc.s3Key || preview.doc.archivoUrl || null) : null}
            />
        </>
    );
}
