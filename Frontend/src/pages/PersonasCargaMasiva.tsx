import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiBaseUrl, personasApi } from '../api/client';
import { normalizarFechaNacimiento } from '../utils/fechaNacimiento';
import type { BulkPreviewRow, BulkCatalogos, BulkRowInput, CargaEstado, CargaResumen } from '../api/personas.api';
import { useAuth } from '../context/AuthContext';
import { AVISO_SUPERVISOR_SIN_OBRA, aplicarEnLote, editablesDesdeValidacion, pieDeRevision, filasConProblemas, marcarIncluidas, observacion, resumenRevision, revalidar, seCarga, seEnvia, sinSupervisor, textoSinSupervisor, valorObras, type CampoLote, type EditableRow } from '../utils/cargaMasivaLote';
import { textoProximoIntento, tituloEnReintento } from '../utils/cargaMasivaReintento';
import { PageHeader } from '../components/ui';
import { DIAS_ACCESO_INICIAL } from '../utils/accesoPersona';
import {
    FiDownload, FiUpload, FiCheckCircle, FiAlertTriangle, FiInfo, FiX,
    FiCheck, FiFilter, FiFileText, FiRefreshCw, FiClock,
} from 'react-icons/fi';

const ESTADO_CARGA_LABEL: Record<CargaEstado['estado'], string> = {
    en_proceso: 'En proceso',
    completada: 'Completada',
    completada_con_errores: 'Completada con filas fallidas',
    encolado_incompleto: 'Detenida: reanúdala',
};

const MOTIVOS_SIN_SUPERVISOR: Array<{ motivo: 'sin_obra' | 'no_encontrado'; texto: string }> = [
    { motivo: 'no_encontrado', texto: 'El supervisor indicado no se encontró' },
    { motivo: 'sin_obra', texto: 'No tienen obra, y la cuadrilla se arma por obra' },
];

// Opciones estáticas (coinciden con los desplegables de la plantilla).
const NIVEL_ESCOLAR_OPC = ['Básica incompleta', 'Básica completa', 'Media incompleta', 'Media completa', 'Técnica', 'Universitaria', 'Postgrado'];
const RELACION_OPC = ['Cónyuge', 'Conviviente', 'Padre', 'Madre', 'Hijo/a', 'Hermano/a', 'Otro familiar', 'Amigo/a'];

const ESTADO_ORDER: Record<string, number> = { error: 0, advertencia: 1, ok: 2 };

const PASOS = [
    { id: 'form', label: 'Subir' },
    { id: 'review', label: 'Revisar y corregir' },
    { id: 'result', label: 'Resultado' },
] as const;

/**
 * Los tres pasos a la vista desde el principio: el que viene ya se anuncia, y
 * queda claro que subir el archivo no crea a nadie todavía.
 */
function Pasos({ actual }: { actual: 'form' | 'review' | 'result' }) {
    const i = PASOS.findIndex((x) => x.id === actual);
    return (
        <ol className="cm-pasos">
            {PASOS.map((paso, idx) => (
                <li key={paso.id} className="cm-paso-wrap">
                    {idx > 0 && <span className="cm-paso-line" aria-hidden="true" />}
                    <span
                        className={`cm-paso${idx === i ? ' cm-paso--on' : ''}${idx < i ? ' cm-paso--done' : ''}`}
                        aria-current={idx === i ? 'step' : undefined}
                    >
                        <span className="cm-paso-num" aria-hidden="true">
                            {idx < i ? <FiCheck size={13} /> : idx + 1}
                        </span>
                        {paso.label}
                    </span>
                </li>
            ))}
        </ol>
    );
}

/**
 * Campo al que apunta un mensaje de validación. El error se marca en la celda
 * culpable, no solo al final de la fila: así se corrige donde se lee.
 */
const campoCulpable = (msg: string): keyof BulkPreviewRow | null => {
    if (msg === AVISO_SUPERVISOR_SIN_OBRA) return 'obra';
    const m = msg.toLowerCase();
    if (m.startsWith('la fecha de nacimiento') || m.includes('menor de 18')) return 'fechaNacimiento';
    if (m.includes('supervisor')) return 'supervisor';
    if (m.includes('rut')) return 'rut';
    if (m.includes('nombre')) return 'nombre';
    if (m.includes('rol')) return 'rol';
    if (m.includes('obra')) return 'obra';
    return null;
};


const campoConError = (r: EditableRow, campo: keyof BulkPreviewRow) =>
    r.errores.some((e) => campoCulpable(e) === campo);
const campoConAdvertencia = (r: EditableRow, campo: keyof BulkPreviewRow) =>
    r.advertencias.some((e) => campoCulpable(e) === campo);

export default function PersonasCargaMasiva() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const tenantId = user?.tenantId || user?.empresaId || localStorage.getItem('tenant_id') || '';

    const [searchParams, setSearchParams] = useSearchParams();
    const cargaIdUrl = searchParams.get('carga');
    const [step, setStep] = useState<'form' | 'review' | 'result'>(cargaIdUrl ? 'result' : 'form');
    const [uploadFile, setUploadFile] = useState<File | null>(null);
    const [arrastrando, setArrastrando] = useState(false);
    const [archivoRechazado, setArchivoRechazado] = useState<string | null>(null);
    const [sendWelcomeEmail, setSendWelcomeEmail] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [downloadError, setDownloadError] = useState('');
    const [rows, setRows] = useState<EditableRow[]>([]);
    const [catalogos, setCatalogos] = useState<BulkCatalogos | null>(null);
    // La carga corre en el servidor (D-24): la pantalla solo consulta su avance,
    // y el id va en la URL para poder cerrar y volver.
    const [carga, setCarga] = useState<CargaEstado | null>(null);
    const [recientes, setRecientes] = useState<CargaResumen[]>([]);
    const [reintentando, setReintentando] = useState(false);
    // Con planillas largas lo que importa son las filas que no pasan: el filtro
    // deja ver solo esas sin perder el recuento total, que manda arriba.
    const [soloProblemas, setSoloProblemas] = useState(false);
    const [seleccion, setSeleccion] = useState<Set<number>>(new Set());
    const [lote, setLote] = useState<{ obras: string[]; supervisor: string; cargo: string; rol: string }>({ obras: [], supervisor: '', cargo: '', rol: '' });
    const [avisoLote, setAvisoLote] = useState('');
    const fileInputRef = useRef<HTMLInputElement>(null);

    const readFileAsBase64 = (file: File) => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const result = typeof reader.result === 'string' ? reader.result : '';
            resolve(result.includes('base64,') ? result.split('base64,')[1] : result);
        };
        reader.onerror = () => reject(new Error('No se pudo leer el archivo'));
        reader.readAsDataURL(file);
    });

    const handleDownloadTemplate = async () => {
        setDownloadError('');
        try {
            const token = localStorage.getItem('auth_token');
            const params = new URLSearchParams();
            if (tenantId) params.set('tenantId', tenantId);
            const url = `${apiBaseUrl}/personas/plantilla${params.toString() ? `?${params}` : ''}`;
            const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : undefined });
            if (!response.ok) { setDownloadError('No fue posible descargar la plantilla.'); return; }
            const blob = await response.blob();
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = 'plantilla_personas.xlsx';
            document.body.appendChild(link);
            link.click();
            link.remove();
            URL.revokeObjectURL(link.href);
        } catch { setDownloadError('Error al descargar la plantilla.'); }
    };

    // Paso 1 → 2: valida el archivo (sin crear) y muestra la tabla de revisión.
    const handleValidar = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!uploadFile) { setError('Selecciona un archivo Excel primero.'); return; }
        setLoading(true); setError('');
        try {
            const fileBase64 = await readFileAsBase64(uploadFile);
            const res = await personasApi.bulkValidate(tenantId, { fileBase64, fileName: uploadFile.name });
            if (res.success && res.data) {
                const editables = revalidar(editablesDesdeValidacion(res.data.filas), res.data.catalogos);
                editables.sort((a, b) => (ESTADO_ORDER[a.estado] - ESTADO_ORDER[b.estado]) || (a.filaExcel - b.filaExcel));
                setRows(editables);
                setCatalogos(res.data.catalogos);
                setSeleccion(new Set());
                setLote({ obras: [], supervisor: '', cargo: '', rol: '' });
                setAvisoLote('');
                setStep('review');
            } else {
                setError(res.error || 'No se pudo validar el archivo.');
            }
        } catch { setError('Error de conexión. Intenta nuevamente.'); }
        finally { setLoading(false); }
    };

    /**
     * Acepta el archivo, venga del selector o de arrastrarlo.
     *
     * Y si no sirve, LO DICE. Antes el selector simplemente no mostraba los
     * archivos que no eran .xlsx, asi que quien llegaba con un .xls o un .csv
     * se quedaba mirando una pantalla que no reaccionaba.
     */
    const recibirArchivo = (f: File | null) => {
        setArchivoRechazado(null);
        if (!f) { setUploadFile(null); return; }
        if (!f.name.toLowerCase().endsWith('.xlsx')) {
            setArchivoRechazado(`«${f.name}» no es un archivo .xlsx. Si lo tienes en otro formato, ábrelo en Excel y usa «Guardar como» → Libro de Excel (.xlsx).`);
            setUploadFile(null);
            return;
        }
        setUploadFile(f);
    };

    const updateRow = (idx: number, patch: Partial<EditableRow>) => {
        setRows((prev) => {
            const next = prev.map((r, i) => (i === idx ? { ...r, ...patch } : r));
            return catalogos ? revalidar(next, catalogos) : next;
        });
    };

    const alternarFila = (fila: number) => setSeleccion((prev) => {
        const s = new Set(prev);
        if (s.has(fila)) s.delete(fila); else s.add(fila);
        return s;
    });

    const aplicarLote = () => {
        if (!catalogos) return;
        const cambios: Partial<Record<CampoLote, string>> = {};
        if (lote.obras.length) cambios.obra = valorObras(lote.obras, catalogos);
        if (lote.supervisor) cambios.supervisor = lote.supervisor;
        if (lote.cargo) cambios.cargo = lote.cargo;
        if (lote.rol) cambios.rol = lote.rol;
        if (!Object.keys(cambios).length) { setAvisoLote('Elige al menos un valor para aplicar.'); return; }
        if (!seleccion.size) { setAvisoLote('Selecciona al menos una fila.'); return; }
        const n = seleccion.size;
        setRows((prev) => aplicarEnLote(prev, seleccion, cambios, catalogos));
        setAvisoLote(`Aplicado a ${n} fila${n !== 1 ? 's' : ''}.`);
    };

    const incluirLote = (incluir: boolean) => {
        if (!catalogos || !seleccion.size) return;
        const conError = rows.filter((r) => seleccion.has(r.filaExcel) && r.estado === 'error').length;
        setRows((prev) => marcarIncluidas(prev, seleccion, incluir, catalogos));
        setAvisoLote(incluir
            ? `Incluidas en la carga.${conError ? ` ${conError} con error entran cuando las corrijas.` : ''}`
            : 'Excluidas de la carga.');
    };

    // Paso 2 → 3: crea solo las filas incluidas (JSON).
    const handleConfirmar = async () => {
        if (!rows.some(seCarga)) { setError('No hay filas válidas para cargar. Corrige o incluye al menos una.'); return; }
        setLoading(true); setError('');
        try {
            const filas: BulkRowInput[] = rows.filter(seEnvia).map((r) => ({
                filaExcel: r.filaExcel, rut: r.rut, nombre: r.nombre,
                apellidoPaterno: r.apellidoPaterno, apellidoMaterno: r.apellidoMaterno,
                fechaNacimiento: r.fechaNacimiento, email: r.email,
                rol: r.rol, cargo: r.cargo, obra: r.obra, supervisor: r.supervisor,
                nivelEscolar: r.nivelEscolar,
                contactoEmergenciaNombre: r.contactoEmergenciaNombre,
                contactoEmergenciaTelefono: r.contactoEmergenciaTelefono,
                contactoEmergenciaRelacion: r.contactoEmergenciaRelacion,
                cursos: r.cursos,
            }));
            const res = await personasApi.bulkConfirm(tenantId, { filas, sendWelcomeEmail });
            if (res.success && res.data) {
                setCarga(null);
                setSearchParams({ carga: res.data.cargaId });
                setStep('result');
            } else {
                setError(res.error || 'Error al cargar las personas.');
            }
        } catch { setError('Error de conexión. Intenta nuevamente.'); }
        finally { setLoading(false); }
    };

    const reset = () => {
        setStep('form'); setUploadFile(null); setRows([]); setCatalogos(null);
        setCarga(null); setSearchParams({}); setError(''); setSoloProblemas(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const cargarEstado = useCallback(async (id: string) => {
        const r = await personasApi.cargaEstado(id).catch(() => null);
        if (r?.success && r.data) setCarga(r.data);
        else if (r && !r.success) setError(r.error || 'No se pudo leer la carga.');
    }, []);

    // Mientras está en proceso, se consulta cada 2 segundos.
    useEffect(() => {
        if (!cargaIdUrl) return undefined;
        setStep('result');
        cargarEstado(cargaIdUrl);
        const t = setInterval(() => {
            setCarga((c) => { if (!c || c.estado === 'en_proceso') cargarEstado(cargaIdUrl); return c; });
        }, 2000);
        return () => clearInterval(t);
    }, [cargaIdUrl, cargarEstado]);

    useEffect(() => {
        if (step !== 'form') return;
        personasApi.cargasRecientes().then((r) => { if (r.success && r.data) setRecientes(r.data.cargas); }).catch(() => null);
    }, [step]);

    const reintentarFallidas = async () => {
        if (!carga) return;
        setReintentando(true); setError('');
        const r = await personasApi.reintentarCarga(carga.cargaId).catch(() => null);
        setReintentando(false);
        if (r?.success) cargarEstado(carga.cargaId); else setError(r?.error || 'No se pudo reintentar.');
    };

    const resumen = resumenRevision(rows);
    const { seCargan: incluidasOk, conError } = resumen;
    const conAdv = rows.filter((r) => r.estado === 'advertencia').length;
    const visibles = soloProblemas ? rows.filter((r) => r.estado !== 'ok') : rows;
    const todasVisiblesSeleccionadas = visibles.length > 0 && visibles.every((r) => seleccion.has(r.filaExcel));
    const alternarVisibles = () => setSeleccion((prev) => {
        const s = new Set(prev);
        visibles.forEach((r) => (todasVisiblesSeleccionadas ? s.delete(r.filaExcel) : s.add(r.filaExcel)));
        return s;
    });

    return (
        <>
            <div className="page-content">
                <PageHeader
                    banner
                    title="Carga masiva de personas"
                    description={
                        (step === 'form' && 'Nada se crea hasta que revises el archivo. La validación es el paso 2.') ||
                        (step === 'review' && 'Corrige aquí mismo. Solo se crean las filas marcadas y sin error.') ||
                        (step === 'result' && 'Las personas se crean en segundo plano. Puedes cerrar esta pantalla y volver: el avance queda guardado.') ||
                        undefined
                    }
                />
                <div style={{ maxWidth: step === 'review' ? 1300 : 900, margin: '0 auto' }}>

                    <div style={{ marginBottom: 'var(--space-6)' }}><Pasos actual={step} /></div>

                    {error && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 'var(--space-3) var(--space-4)', borderRadius: 'var(--radius-md)', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', color: 'var(--danger-700)', fontSize: 'var(--text-sm)', marginBottom: 'var(--space-4)' }}>
                            <FiAlertTriangle style={{ flexShrink: 0 }} /> {error}
                        </div>
                    )}

                    {/* ── Paso 1: subir ── */}
                    {step === 'form' && (
                        <form onSubmit={handleValidar} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-6)' }}>
                            {/* Cada bloque es un rótulo con regla: la numeración ya
                                la lleva la barra de pasos, y repetirla en cada
                                encabezado contaba dos veces lo mismo. */}
                            <section aria-label="Descarga la plantilla">
                                <div className="cm-rotulo">
                                    <span className="cm-rotulo-title">Descarga la plantilla</span>
                                    <span className="cm-rotulo-sub">Trae los roles y cargos de tu empresa como desplegables.</span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-4)', flexWrap: 'wrap' }}>
                                    <button type="button" className="btn btn-secondary" onClick={handleDownloadTemplate}><FiDownload /> Descargar plantilla Excel</button>
                                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Obligatorios: RUT, nombre y rol.</span>
                                </div>
                                {downloadError && <p style={{ color: 'var(--danger-600)', fontSize: 'var(--text-sm)', marginTop: 8 }}>{downloadError}</p>}
                                <ul className="cm-reglas">
                                    <li><strong>obra:</strong> elígela del desplegable (o escribe el código; varias separadas por coma).</li>
                                    <li><strong>supervisor:</strong> RUT del supervisor de la cuadrilla (puede venir en el mismo Excel con rol Supervisor).</li>
                                </ul>
                            </section>

                            <section aria-label="Sube el archivo">
                                <div className="cm-rotulo">
                                    <span className="cm-rotulo-title">Sube el archivo</span>
                                    <span className="cm-rotulo-sub">Solo .xlsx</span>
                                </div>
                                {/* El recuadro decia «Arrastra la plantilla completada» y
                                    no aceptaba que arrastraras nada: solo tenia onClick.
                                    Al soltar un archivo encima, el navegador hacia lo
                                    suyo —abrirlo en otra pestaña— y en la pantalla no
                                    pasaba nada: ni archivo, ni error, ni mensaje. Una
                                    empresa quedo trabada ahi sin saber que mirar. */}
                                <div
                                    className={`cm-dropzone${uploadFile ? ' cm-dropzone--on' : ''}${arrastrando ? ' cm-dropzone--sobre' : ''}`}
                                    onClick={() => fileInputRef.current?.click()}
                                    onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }}
                                    onDragLeave={() => setArrastrando(false)}
                                    onDrop={(e) => {
                                        e.preventDefault();
                                        setArrastrando(false);
                                        recibirArchivo(e.dataTransfer.files?.[0] || null);
                                    }}
                                >
                                    <span className="cm-dropzone-icon"><FiUpload size={24} /></span>
                                    <span className="cm-dropzone-text">
                                        <span className="cm-dropzone-title">Arrastra la plantilla completada</span>
                                        <span className="cm-dropzone-sub">o búscala en tu equipo</span>
                                    </span>
                                    {/* Archivo elegido: se confirma qué se va a validar, antes de validar. */}
                                    {uploadFile && (
                                        <span className="cm-file">
                                            <FiFileText size={16} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />
                                            <span className="cm-file-info">
                                                <span className="cm-file-name">{uploadFile.name}</span>
                                                <span className="cm-file-meta">{(uploadFile.size / 1024).toFixed(1)} KB</span>
                                            </span>
                                            <button
                                                type="button"
                                                aria-label="Quitar archivo"
                                                className="cm-file-x"
                                                onClick={e => { e.stopPropagation(); setUploadFile(null); if (fileInputRef.current) fileInputRef.current.value = ''; }}
                                            >
                                                <FiX size={15} />
                                            </button>
                                        </span>
                                    )}
                                </div>
                                <input ref={fileInputRef} type="file" accept=".xlsx" style={{ display: 'none' }} onChange={e => recibirArchivo(e.target.files?.[0] || null)} />
                                {archivoRechazado && (
                                    <p className="cm-rechazado" role="alert">{archivoRechazado}</p>
                                )}
                            </section>

                            <div className="cm-repisa">
                                <span className="cm-repisa-hint">Subir el archivo no crea a nadie: en el paso 2 eliges qué filas se cargan.</span>
                                <button type="button" className="btn btn-secondary" onClick={() => navigate('/personas')}>Cancelar</button>
                                <button type="submit" className="btn btn-primary" disabled={loading || !uploadFile}>
                                    {loading ? 'Validando…' : 'Revisar el archivo'}
                                </button>
                            </div>
                        </form>
                    )}

                    {/* ── Paso 2: revisión editable ── */}
                    {step === 'review' && catalogos && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)', paddingBottom: 'var(--space-8)' }}>
                            {/* El recuento manda: dice cuántas entran y cuántas no,
                                antes de la tabla. El error va en naranjo y con punto;
                                la advertencia se carga igual, así que no se tiñe. */}
                            <div className="cm-cuenta">
                                <span className="cm-chip"><strong>{incluidasOk}</strong> se van a crear</span>
                                <span className="cm-chip cm-chip--muted">{conAdv} con advertencia</span>
                                {conError > 0 && (
                                    <span className="cm-chip cm-chip--err">
                                        <span className="cm-dot" aria-hidden="true" />
                                        {conError} con error, no se cargan
                                    </span>
                                )}
                                <span style={{ flex: 1 }} />
                                <label className="cm-check">
                                    <input type="checkbox" checked={sendWelcomeEmail} onChange={e => setSendWelcomeEmail(e.target.checked)} />
                                    Enviar enlace de activación a quienes tienen correo
                                </label>
                                <button
                                    type="button"
                                    className={`cm-filtro${soloProblemas ? ' cm-filtro--on' : ''}`}
                                    aria-pressed={soloProblemas}
                                    onClick={() => setSoloProblemas(v => !v)}
                                >
                                    <FiFilter size={14} /> Solo con problemas
                                </button>
                            </div>

                            <section className="cm-lote" aria-label="Corregir en bloque">
                                <div className="cm-lote-sel">
                                    <span className="cm-lote-paso">1. Elige filas</span>
                                    <button type="button" className="cm-filtro" onClick={() => setSeleccion(new Set(rows.map((r) => r.filaExcel)))}>Seleccionar todas</button>
                                    <button type="button" className="cm-filtro" onClick={() => setSeleccion(new Set(filasConProblemas(rows)))}>Seleccionar las con error o advertencia</button>
                                    {seleccion.size > 0 && (
                                        <button type="button" className="cm-filtro" onClick={() => setSeleccion(new Set())}>Quitar selección</button>
                                    )}
                                    <span className="cm-lote-n">{seleccion.size} seleccionada{seleccion.size !== 1 ? 's' : ''}</span>
                                    {seleccion.size > 0 && (
                                        <>
                                            <button type="button" className="cm-filtro" onClick={() => incluirLote(false)}>Excluir de la carga</button>
                                            <button type="button" className="cm-filtro" onClick={() => incluirLote(true)}>Incluir en la carga</button>
                                        </>
                                    )}
                                </div>
                                <div className="cm-lote-campos">
                                    <span className="cm-lote-paso">2. Elige qué cambiar</span>
                                    <details className="cm-lote-obras">
                                        <summary className="cm-input">{lote.obras.length ? `${lote.obras.length} obra${lote.obras.length !== 1 ? 's' : ''}` : 'Obra'}</summary>
                                        <div className="cm-lote-obras-lista">
                                            {catalogos.obras.length === 0 && <span className="cm-lote-n">La empresa no tiene obras.</span>}
                                            {catalogos.obras.map((o) => (
                                                <label key={o.obraId} className="cm-check">
                                                    <input
                                                        type="checkbox"
                                                        checked={lote.obras.includes(o.obraId)}
                                                        onChange={(e) => setLote((l) => ({ ...l, obras: e.target.checked ? [...l.obras, o.obraId] : l.obras.filter((x) => x !== o.obraId) }))}
                                                    />
                                                    {o.label}
                                                </label>
                                            ))}
                                        </div>
                                    </details>
                                    <select className="cm-input" aria-label="Supervisor" value={lote.supervisor} onChange={(e) => setLote((l) => ({ ...l, supervisor: e.target.value }))}>
                                        <option value="">Supervisor</option>
                                        {catalogos.supervisores.map((x) => <option key={x.rut} value={x.rut}>{x.nombre} ({x.rut})</option>)}
                                    </select>
                                    <select className="cm-input" aria-label="Cargo" value={lote.cargo} onChange={(e) => setLote((l) => ({ ...l, cargo: e.target.value }))}>
                                        <option value="">Cargo</option>
                                        {catalogos.cargos.map((x) => <option key={x} value={x}>{x}</option>)}
                                    </select>
                                    <select className="cm-input" aria-label="Rol" value={lote.rol} onChange={(e) => setLote((l) => ({ ...l, rol: e.target.value }))}>
                                        <option value="">Rol</option>
                                        {catalogos.roles.map((x) => <option key={x} value={x}>{x}</option>)}
                                    </select>
                                    <button type="button" className="btn btn-primary btn-sm" onClick={aplicarLote} disabled={!seleccion.size}>
                                        3. Aplicar a {seleccion.size} fila{seleccion.size !== 1 ? 's' : ''}
                                    </button>
                                </div>
                                {avisoLote && <span className="cm-lote-n" role="status">{avisoLote}</span>}
                            </section>

                            {(() => {
                                const lista = sinSupervisor(rows, catalogos);
                                if (!lista.length) return null;
                                return (
                                    <div className="cm-cuadrillas" role="note">
                                        <strong>
                                            {lista.length === 1 ? '1 persona quedará sin supervisor' : `${lista.length} personas quedarán sin supervisor`}
                                        </strong>
                                        <ul>
                                            {lista.slice(0, 8).map((x) => (
                                                <li key={x.fila}><b>Fila {x.fila}{x.nombre ? ` (${x.nombre})` : ''}:</b> {textoSinSupervisor(x)}</li>
                                            ))}
                                            {lista.length > 8 && <li>y {lista.length - 8} más: usa «Solo con problemas» para verlas.</li>}
                                        </ul>
                                    </div>
                                );
                            })()}

                            {/* El alto maximo es lo que hace que ESTE div sea el que
                                scrollea, y de ahi salen dos cosas: el encabezado
                                pegajoso tiene a que pegarse (antes se anclaba a un
                                contenedor que no scrolleaba, asi que se iba con la
                                pagina), y la barra horizontal queda en el borde de
                                abajo del recuadro en vez de al final de todas las
                                filas, donde habia que bajar hasta el fondo para
                                encontrarla. */}
                            <div className="cm-table-wrap">
                                <table className="cm-table">
                                    <thead>
                                        <tr>
                                            <th style={{ width: 36, position: 'sticky', left: 0, zIndex: 2 }}>
                                                <input type="checkbox" checked={todasVisiblesSeleccionadas} onChange={alternarVisibles} aria-label="Seleccionar todas las filas visibles" />
                                            </th>
                                            <th style={{ width: 44 }}>Fila</th>
                                            <th style={{ width: 34 }} aria-label="Estado" />
                                            <th>Nombre</th>
                                            <th>Ap. paterno</th>
                                            <th>Ap. materno</th>
                                            <th>RUT</th>
                                            <th>Fecha nac.</th>
                                            <th>Email</th>
                                            <th>Rol</th>
                                            <th>Cargo</th>
                                            <th>Obra</th>
                                            <th>Supervisor (RUT)</th>
                                            <th>Nivel escolar</th>
                                            <th>Contacto nombre</th>
                                            <th>Contacto teléfono</th>
                                            <th>Contacto relación</th>
                                            <th>Cursos</th>
                                            <th style={{ minWidth: 200 }}>Observación</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {visibles.map((r) => {
                                            const idx = rows.indexOf(r);
                                            const cls = (campo: Parameters<typeof campoConError>[1]) =>
                                                `cm-input${campoConError(r, campo) ? ' cm-input--err' : campoConAdvertencia(r, campo) ? ' cm-input--adv' : ''}`;
                                            return (
                                            <tr key={r.filaExcel} className={`cm-row cm-row-${r.estado}${!r.incluir ? ' cm-row--excluida' : ''}`}>
                                                <td className="cm-sticky-col"><input type="checkbox" checked={seleccion.has(r.filaExcel)} onChange={() => alternarFila(r.filaExcel)} aria-label={`Seleccionar fila ${r.filaExcel}`} /></td>
                                                <td style={{ fontFamily: 'monospace', color: 'var(--text-muted)' }}>{r.filaExcel}</td>
                                                <td>
                                                    {!r.incluir && (
                                                        <span className="cm-nocarga">
                                                            Excluida por ti
                                                            <button type="button" className="cm-nocarga-accion" onClick={() => updateRow(idx, { incluir: true })} aria-label={`Incluir la fila ${r.filaExcel} en la carga`}>Incluir</button>
                                                        </span>
                                                    )}
                                                    {r.incluir && r.estado === 'ok' && <FiCheck size={15} style={{ color: 'var(--text-secondary)' }} aria-label="Listo" />}
                                                    {r.incluir && r.estado === 'advertencia' && <FiInfo size={15} style={{ color: 'var(--text-secondary)' }} aria-label="Con advertencia" />}
                                                    {r.estado === 'error' && <FiAlertTriangle size={15} style={{ color: 'var(--danger-alerta)' }} aria-label="Con error" />}
                                                    {r.estado === 'omitida' && <FiInfo size={15} style={{ color: 'var(--warning-600)' }} aria-label="Se omite" />}
                                                </td>
                                                <td><input className={cls('nombre')} style={{ width: 130 }} value={r.nombre} onChange={e => updateRow(idx, { nombre: e.target.value })} /></td>
                                                <td><input className="cm-input" style={{ width: 110 }} value={r.apellidoPaterno || ''} onChange={e => updateRow(idx, { apellidoPaterno: e.target.value })} placeholder="—" /></td>
                                                <td><input className="cm-input" style={{ width: 110 }} value={r.apellidoMaterno || ''} onChange={e => updateRow(idx, { apellidoMaterno: e.target.value })} placeholder="—" /></td>
                                                <td><input className={cls('rut')} style={{ width: 110, fontFamily: 'monospace' }} value={r.rut} onChange={e => updateRow(idx, { rut: e.target.value })} /></td>
                                                <td><input className={cls('fechaNacimiento')} style={{ width: 120 }} value={r.fechaNacimiento || ''} onChange={e => updateRow(idx, { fechaNacimiento: e.target.value })} onBlur={e => { const n = normalizarFechaNacimiento(e.target.value); if (!n.error && n.fecha !== e.target.value) updateRow(idx, { fechaNacimiento: n.fecha }); }} placeholder="AAAA-MM-DD" /></td>
                                                <td><input className="cm-input" style={{ width: 170 }} value={r.email || ''} onChange={e => updateRow(idx, { email: e.target.value })} placeholder="—" /></td>
                                                <td>
                                                    <select className={cls('rol')} style={{ width: 140 }} value={r.rol} onChange={e => updateRow(idx, { rol: e.target.value })}>
                                                        <option value="">—</option>
                                                        {!catalogos.roles.some(x => x.toLowerCase() === (r.rol || '').toLowerCase()) && r.rol && <option value={r.rol}>{r.rol} (inválido)</option>}
                                                        {catalogos.roles.map(x => <option key={x} value={x}>{x}</option>)}
                                                    </select>
                                                </td>
                                                <td>
                                                    <select className="cm-input" style={{ width: 150 }} value={r.cargo || ''} onChange={e => updateRow(idx, { cargo: e.target.value })}>
                                                        <option value="">—</option>
                                                        {r.cargo && !catalogos.cargos.some(x => x.toLowerCase() === (r.cargo || '').toLowerCase()) && <option value={r.cargo}>{r.cargo}</option>}
                                                        {catalogos.cargos.map(x => <option key={x} value={x}>{x}</option>)}
                                                    </select>
                                                </td>
                                                <td><input className={cls('obra')} list="cm-obras" style={{ width: 160 }} value={r.obra || ''} onChange={e => updateRow(idx, { obra: e.target.value })} placeholder="—" /></td>
                                                <td><input className={cls('supervisor')} list="cm-sups" style={{ width: 130, fontFamily: 'monospace' }} value={r.supervisor || ''} onChange={e => updateRow(idx, { supervisor: e.target.value })} placeholder="—" /></td>
                                                <td>
                                                    <select className="cm-input" style={{ width: 150 }} value={r.nivelEscolar || ''} onChange={e => updateRow(idx, { nivelEscolar: e.target.value })}>
                                                        <option value="">—</option>
                                                        {r.nivelEscolar && !NIVEL_ESCOLAR_OPC.includes(r.nivelEscolar) && <option value={r.nivelEscolar}>{r.nivelEscolar}</option>}
                                                        {NIVEL_ESCOLAR_OPC.map(x => <option key={x} value={x}>{x}</option>)}
                                                    </select>
                                                </td>
                                                <td><input className="cm-input" style={{ width: 130 }} value={r.contactoEmergenciaNombre || ''} onChange={e => updateRow(idx, { contactoEmergenciaNombre: e.target.value })} placeholder="—" /></td>
                                                <td><input className="cm-input" style={{ width: 120 }} value={r.contactoEmergenciaTelefono || ''} onChange={e => updateRow(idx, { contactoEmergenciaTelefono: e.target.value })} placeholder="—" /></td>
                                                <td>
                                                    <select className="cm-input" style={{ width: 130 }} value={r.contactoEmergenciaRelacion || ''} onChange={e => updateRow(idx, { contactoEmergenciaRelacion: e.target.value })}>
                                                        <option value="">—</option>
                                                        {r.contactoEmergenciaRelacion && !RELACION_OPC.includes(r.contactoEmergenciaRelacion) && <option value={r.contactoEmergenciaRelacion}>{r.contactoEmergenciaRelacion}</option>}
                                                        {RELACION_OPC.map(x => <option key={x} value={x}>{x}</option>)}
                                                    </select>
                                                </td>
                                                <td><input className="cm-input" style={{ width: 200 }} value={r.cursos || ''} onChange={e => updateRow(idx, { cursos: e.target.value })} placeholder="Curso 1; Curso 2" /></td>
                                                <td className={`cm-obs${r.errores.length ? ' cm-obs--err' : ''}${r.estado === 'omitida' ? ' cm-obs--omitida' : ''}`}>
                                                    {observacion(r)}
                                                </td>
                                            </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                                <datalist id="cm-obras">{catalogos.obras.map(o => <option key={o.obraId} value={o.label} />)}</datalist>
                                <datalist id="cm-sups">{catalogos.supervisores.map(s => <option key={s.rut} value={s.rut}>{s.nombre}</option>)}</datalist>
                            </div>

                            <div className="cm-repisa">
                                <button type="button" className="btn btn-secondary" onClick={reset} disabled={loading}>Volver</button>
                                <span style={{ flex: 1 }} />
                                <span className="cm-repisa-hint" style={{ marginRight: 0 }}>
                                    {pieDeRevision(resumen)}
                                </span>
                                <button type="button" className="btn btn-primary" onClick={handleConfirmar} disabled={loading || incluidasOk === 0}>
                                    {loading ? 'Cargando…' : `Crear ${incluidasOk} persona${incluidasOk !== 1 ? 's' : ''}`}
                                </button>
                            </div>
                        </div>
                    )}

                    {/* ── Paso 3: avance y resultado (D-24) ── */}
                    {step === 'result' && !carga && (
                        <div style={{ display: 'flex', justifyContent: 'center', padding: 'var(--space-8)' }}><div className="spinner" /></div>
                    )}
                    {step === 'result' && carga && (() => {
                        const pct = carga.total ? Math.round((carga.procesadas / carga.total) * 100) : 100;
                        const reintentables = carga.filasFallidas.filter((f) => f.reintentable).length;
                        const pendientes = carga.total - carga.procesadas;
                        const omitidas = carga.omitidas ?? 0;
                        const enReintento = carga.filasEnReintento ?? [];
                        return (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-6)', paddingBottom: 'var(--space-8)' }}>
                                <div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, marginBottom: 8, flexWrap: 'wrap' }}>
                                        <strong style={{ fontSize: '0.95rem' }}>{ESTADO_CARGA_LABEL[carga.estado]}</strong>
                                        <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{carga.procesadas} de {carga.total} filas</span>
                                    </div>
                                    <div className="cm-progreso" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Avance de la carga">
                                        <div className="cm-progreso-barra" style={{ width: `${pct}%` }} />
                                    </div>
                                </div>
                                <div className="grid-collapse-mobile" style={{ display: 'grid', gridTemplateColumns: `repeat(${omitidas ? 4 : 3}, 1fr)`, gap: 'var(--space-4)' }}>
                                    <div className="cm-stat cm-stat-ok"><FiCheckCircle size={26} /><div className="cm-stat-n">{carga.creadas}</div><div className="cm-stat-l">Creadas</div></div>
                                    <div className="cm-stat cm-stat-adv"><FiClock size={26} /><div className="cm-stat-n">{pendientes}</div><div className="cm-stat-l">Pendientes</div></div>
                                    <div className={`cm-stat ${carga.fallidas ? 'cm-stat-err' : 'cm-stat-ok'}`}>{carga.fallidas ? <FiAlertTriangle size={26} /> : <FiCheckCircle size={26} />}<div className="cm-stat-n">{carga.fallidas}</div><div className="cm-stat-l">Fallidas</div></div>
                                    {omitidas > 0 && <div className="cm-stat cm-stat-omitida"><FiInfo size={26} /><div className="cm-stat-n">{omitidas}</div><div className="cm-stat-l">Ya existían</div></div>}
                                </div>
                                {carga.creadas > 0 && (
                                    <p style={{ margin: 0, fontSize: '0.88rem', lineHeight: 1.55, color: 'var(--text-secondary)', maxWidth: '72ch' }}>
                                        Cada persona entra con su RUT y los cuatro primeros dígitos de su RUT durante {DIAS_ACCESO_INICIAL} días, y al entrar elige su contraseña y crea su PIN.
                                        Si a alguien se le vencen, en <strong>Activar accesos</strong> elige la obra y toca <strong>Reactivar acceso inicial</strong>.
                                        Quien tiene correo también puede elegir su contraseña con el enlace, si lo marcaste.
                                    </p>
                                )}
                                {enReintento.length > 0 && (
                                    <div className="cm-reintento" role="status">
                                        <strong>{tituloEnReintento(enReintento.length)}</strong>
                                        <p>
                                            Algo falló al crearlas y el sistema las vuelve a intentar solo: no tienes que hacer nada.
                                            Si después de {enReintento[0].maxIntentos} intentos siguen fallando, quedan como fallidas con su motivo.
                                        </p>
                                        <table className="cm-table">
                                            <thead><tr><th style={{ width: 60 }}>Fila</th><th>RUT</th><th>Qué pasó</th><th>Próximo intento</th></tr></thead>
                                            <tbody>
                                                {enReintento.map((f) => (
                                                    <tr key={`r${f.fila}-${f.rut}`}>
                                                        <td style={{ fontFamily: 'monospace' }}>{f.fila}</td>
                                                        <td style={{ fontFamily: 'monospace' }}>{f.rut || '—'}</td>
                                                        <td>
                                                            {f.explicacion}
                                                            {f.detalle && <span className="cm-reintento-detalle">{f.detalle}</span>}
                                                        </td>
                                                        <td>{textoProximoIntento(f)}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                                {(carga.filasOmitidas?.length ?? 0) > 0 && (
                                    <section className="cm-omitidas" aria-label="Ya existían">
                                        <strong>{carga.filasOmitidas!.length === 1 ? '1 fila ya existía y se omitió' : `${carga.filasOmitidas!.length} filas ya existían y se omitieron`}</strong>
                                        <table className="cm-table">
                                            <thead><tr><th style={{ width: 60 }}>Fila</th><th>RUT</th><th>Motivo</th></tr></thead>
                                            <tbody>
                                                {carga.filasOmitidas!.map((f) => (
                                                    <tr key={`o${f.fila}-${f.rut}`}>
                                                        <td style={{ fontFamily: 'monospace' }}>{f.fila}</td>
                                                        <td style={{ fontFamily: 'monospace' }}>{f.rut || '—'}</td>
                                                        <td>{f.motivo}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </section>
                                )}
                                {carga.filasFallidas.length > 0 && (
                                    <div style={{ border: '1px solid var(--surface-border)', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
                                        <table className="cm-table">
                                            <thead><tr><th style={{ width: 60 }}>Fila</th><th>RUT</th><th>Motivo</th></tr></thead>
                                            <tbody>
                                                {carga.filasFallidas.map((f) => (
                                                    <tr key={`f${f.fila}-${f.rut}`}>
                                                        <td style={{ fontFamily: 'monospace', color: f.tipoFallo === 'duplicado' ? 'var(--warning-600)' : 'var(--danger-600)' }}>{f.fila}</td>
                                                        <td style={{ fontFamily: 'monospace' }}>{f.rut || '—'}</td>
                                                        <td>{f.motivo}{f.reintentable ? ' (se puede reintentar)' : ''}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                                {(carga.avisos.length > 0 || carga.correosFallidos.length > 0) && (
                                    <div style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                                        {carga.avisos.map((a) => <span key={`a${a.fila}`}>Fila {a.fila}: {a.aviso}</span>)}
                                        {carga.correosFallidos.map((c) => <span key={`c${c.fila}`}>Fila {c.fila}: {c.correo === 'suprimido' ? 'su correo rebotó antes; no se le escribió' : 'no se pudo enviar el enlace de activación; actívala en terreno'}.</span>)}
                                    </div>
                                )}
                                {(carga.sinSupervisor?.length ?? 0) > 0 && (
                                    <div className="cm-cuadrillas" role="note">
                                        <strong>
                                            {carga.sinSupervisor!.length === 1 ? '1 persona quedó sin supervisor' : `${carga.sinSupervisor!.length} personas quedaron sin supervisor`}.
                                        </strong>
                                        <p>
                                            Se crearon, pero su cuadrilla no quedó armada. Asígnales supervisor desde el equipo de la obra.
                                        </p>
                                        <ul>
                                            {MOTIVOS_SIN_SUPERVISOR.map(({ motivo, texto }) => {
                                                const filas = carga.sinSupervisor!.filter((x) => x.motivo === motivo).map((x) => x.fila).sort((a, b) => a - b);
                                                if (!filas.length) return null;
                                                return <li key={motivo}>{texto}: {filas.length === 1 ? 'fila' : 'filas'} {filas.slice(0, 30).join(', ')}{filas.length > 30 ? ` y ${filas.length - 30} más` : ''}</li>;
                                            })}
                                        </ul>
                                    </div>
                                )}
                                {carga.fallidas > reintentables && (
                                    <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)', maxWidth: '72ch' }}>
                                        Las filas con datos inválidos o duplicadas no se reintentan: corrígelas en la planilla y cárgalas de nuevo.
                                    </p>
                                )}
                                <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
                                    {(reintentables > 0 || carga.estado === 'encolado_incompleto') && (
                                        <button className="btn btn-primary" onClick={reintentarFallidas} disabled={reintentando}>
                                            <FiRefreshCw size={15} /> {carga.estado === 'encolado_incompleto' ? 'Reanudar la carga' : `Reintentar ${reintentables} fallida${reintentables !== 1 ? 's' : ''}`}
                                        </button>
                                    )}
                                    <button className="btn btn-secondary" onClick={reset}>Cargar otra planilla</button>
                                    <button className="btn btn-secondary" onClick={() => navigate('/personas')}>Ver personas</button>
                                </div>
                            </div>
                        );
                    })()}

                    {step === 'form' && recientes.length > 0 && (
                        <section aria-label="Cargas recientes" style={{ marginTop: 'var(--space-8)' }}>
                            <div className="cm-rotulo"><span className="cm-rotulo-title">Cargas recientes</span></div>
                            <ul className="cm-recientes">
                                {recientes.map((c) => (
                                    <li key={c.cargaId}>
                                        <button type="button" onClick={() => setSearchParams({ carga: c.cargaId })}>
                                            <span>{new Date(c.creadaEn).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}{c.iniciadaPor?.nombre ? ` · ${c.iniciadaPor.nombre}` : ''}</span>
                                            <span>{ESTADO_CARGA_LABEL[c.estado]} · {c.creadas} de {c.total} creadas{c.omitidas ? ` · ${c.omitidas} ya existían` : ''}{c.fallidas ? ` · ${c.fallidas} fallidas` : ''}</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}
                </div>
            </div>

            <style>{`
                /* ── Avance de la carga ───────────────────────── */
                .cm-progreso { height: 8px; border-radius: 999px; background: var(--surface-border); overflow: hidden; }
                .cm-progreso-barra { height: 100%; background: var(--primary-600, var(--success-600)); transition: width 400ms cubic-bezier(0.22, 1, 0.36, 1); }
                @media (prefers-reduced-motion: reduce) { .cm-progreso-barra { transition: none; } }
                .cm-recientes { list-style: none; margin: var(--space-3) 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
                .cm-recientes button { width: 100%; display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 10px 12px; background: none; border: 1px solid var(--surface-border); border-radius: var(--radius-md); font: inherit; font-size: 0.86rem; color: var(--text-primary); text-align: left; cursor: pointer; }
                .cm-recientes button:hover { background: var(--surface-hover, rgba(0,0,0,0.03)); }
                .cm-recientes button span:last-child { color: var(--text-secondary); }

                /* ── Pasos ────────────────────────────────────── */
                .cm-pasos { margin: 0; padding: 0; list-style: none; display: flex; align-items: center; flex-wrap: wrap; }
                .cm-paso-wrap { display: flex; align-items: center; gap: 10px; }
                .cm-paso-line { width: 40px; height: 1px; background: var(--surface-border); }
                .cm-paso {
                    display: inline-flex; align-items: center; gap: 9px;
                    font-size: 13px; color: var(--text-secondary); white-space: nowrap;
                }
                .cm-paso--on { color: var(--text-primary); font-weight: 600; }
                .cm-paso-num {
                    display: flex; align-items: center; justify-content: center;
                    width: 26px; height: 26px; border-radius: 50%;
                    border: 1.5px solid var(--surface-border); color: var(--text-muted);
                    font-size: 12px; font-weight: 700; flex-shrink: 0;
                }
                .cm-paso--on .cm-paso-num {
                    background: var(--accent-tint); border-color: var(--accent); color: var(--accent-text);
                }
                .cm-paso--done .cm-paso-num { color: var(--text-secondary); }

                /* ── Rótulo con regla ─────────────────────────── */
                .cm-rotulo {
                    display: flex; align-items: baseline; gap: var(--space-3); flex-wrap: wrap;
                    padding-bottom: 9px; margin-bottom: var(--space-4);
                    border-bottom: 1px solid var(--surface-border);
                }
                .cm-rotulo-title { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
                .cm-rotulo-sub { font-size: 11.5px; color: var(--text-secondary); }
                .cm-reglas {
                    margin: var(--space-4) 0 0; padding-left: 18px;
                    font-size: var(--text-xs); color: var(--text-secondary); line-height: 1.7;
                }
                .cm-reglas strong { color: var(--text-primary); }

                /* ── Zona de arrastre ─────────────────────────── */
                .cm-dropzone {
                    display: flex; flex-direction: column; align-items: center; justify-content: center;
                    gap: 12px; padding: var(--space-8); text-align: center; cursor: pointer;
                    border: 1.5px dashed color-mix(in srgb, var(--surface-border) 55%, var(--text-muted));
                    border-radius: 12px; transition: border-color 0.2s, background 0.2s;
                }
                .cm-dropzone:hover { border-color: var(--accent); }
                .cm-dropzone--on { border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
                .cm-dropzone-icon {
                    display: flex; align-items: center; justify-content: center;
                    width: 52px; height: 52px; border-radius: 50%;
                    border: 1.5px solid var(--surface-border); color: var(--text-muted);
                }
                .cm-dropzone-text { display: flex; flex-direction: column; gap: 4px; }
                .cm-dropzone-title { font-size: 14px; font-weight: 600; color: var(--text-primary); }
                .cm-dropzone-sub { font-size: 12.5px; color: var(--text-secondary); }
                .cm-file {
                    display: inline-flex; align-items: center; gap: 10px; margin-top: 6px;
                    padding: 9px 12px; border: 1px solid var(--surface-border); border-radius: 9px;
                }
                .cm-file-info { display: flex; flex-direction: column; gap: 1px; text-align: left; }
                .cm-file-name { font-size: 12.5px; font-weight: 600; color: var(--text-primary); }
                .cm-file-meta { font-size: 11px; color: var(--text-muted); }
                .cm-file-x {
                    display: flex; padding: 2px; background: none; border: none;
                    color: var(--text-muted); cursor: pointer;
                }
                .cm-file-x:hover { color: var(--danger-alerta); }

                /* ── Repisa de acciones ──────────────────────── */
                .cm-repisa {
                    display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap;
                    padding-top: 18px; margin-bottom: var(--space-8);
                    border-top: 1px solid var(--surface-border);
                }
                .cm-repisa-hint { font-size: 12px; color: var(--text-muted); margin-right: auto; }

                /* ── Recuento de la revisión ──────────────────── */
                .cm-cuenta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
                .cm-chip {
                    display: inline-flex; align-items: center; gap: 6px;
                    padding: 5px 12px; border: 1px solid var(--surface-border); border-radius: 9999px;
                    font-size: 12.5px; color: var(--text-primary);
                }
                .cm-chip strong { font-weight: 600; }
                .cm-chip--muted { color: var(--text-secondary); }
                .cm-chip--err {
                    color: var(--danger-alerta);
                    border-color: color-mix(in srgb, var(--danger-alerta) 45%, transparent);
                }
                .cm-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--danger-alerta); }
                .cm-check {
                    display: flex; align-items: center; gap: 8px;
                    font-size: 12.5px; color: var(--text-secondary); cursor: pointer;
                }
                .cm-filtro {
                    display: inline-flex; align-items: center; gap: 7px;
                    padding: 7px 13px; background: none;
                    border: 1px solid var(--surface-border); border-radius: 8px;
                    color: var(--text-primary); font-family: inherit; font-size: 12.5px; cursor: pointer;
                    transition: border-color 0.12s, background 0.12s;
                }
                .cm-filtro:hover { border-color: var(--accent); }
                .cm-filtro--on { border-color: var(--accent); background: var(--accent-tint); color: var(--accent-text); }

                /* ── Tabla de revisión ─────────────────────────
                   La advertencia se carga igual, así que la fila no se tiñe; el
                   error sí bloquea, y se marca con el acento a la izquierda y en
                   la celda culpable. */
                .cm-rechazado {
                    margin: 8px 0 0;
                    padding: 8px 12px;
                    font-size: 12.5px;
                    color: var(--danger-700, var(--danger-alerta));
                    background: rgba(239, 68, 68, 0.08);
                    border: 1px solid rgba(239, 68, 68, 0.25);
                    border-radius: var(--radius-md);
                }
                /* Mientras se arrastra encima, el recuadro tiene que responder:
                   si no, no se sabe si va a aceptarlo hasta soltarlo. */
                .cm-dropzone--sobre { border-color: var(--accent, var(--primary-600)); background: var(--surface-hover); }

                .cm-reintento {
                    padding: 10px 14px;
                    border-radius: var(--radius-md);
                    background: rgba(234, 179, 8, 0.08);
                    border: 1px solid rgba(234, 179, 8, 0.3);
                    font-size: 12.5px;
                }
                .cm-reintento p { margin: 4px 0 8px; color: var(--text-secondary); max-width: 72ch; }
                .cm-reintento-detalle { display: block; margin-top: 2px; color: var(--text-secondary); }

                .cm-cuadrillas {
                    margin-bottom: var(--space-3);
                    padding: 10px 14px;
                    border-radius: var(--radius-md);
                    background: rgba(234, 179, 8, 0.08);
                    border: 1px solid rgba(234, 179, 8, 0.3);
                    font-size: 12.5px;
                }
                .cm-cuadrillas p { margin: 4px 0 6px; color: var(--text-secondary); }
                .cm-cuadrillas em { font-style: normal; font-weight: 600; }
                .cm-cuadrillas ul { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 0; padding: 0; list-style: none; }
                .cm-cuadrillas li { color: var(--text-primary); }
                .cm-cuadrillas li span { color: var(--text-secondary); }

                .cm-table-wrap {
                    border: 1px solid var(--surface-border);
                    border-radius: var(--radius-md);
                    /* Deja ver los botones de abajo y el encabezado de la pagina;
                       el minimo es para que en una pantalla baja siga siendo una
                       tabla y no una rendija. */
                    max-height: calc(100dvh - 330px);
                    min-height: 260px;
                    overflow: auto;
                }
                .cm-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
                .cm-table th {
                    padding: 9px var(--space-3); text-align: left; white-space: nowrap;
                    font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.07em;
                    color: var(--text-secondary); background: var(--surface-card);
                    border-bottom: 1px solid var(--surface-border);
                    position: sticky; top: 0; z-index: 2;
                }
                .cm-table td {
                    padding: var(--space-2) var(--space-3); vertical-align: middle; white-space: nowrap;
                    border-top: 1px solid color-mix(in srgb, var(--surface-border) 70%, transparent);
                }
                .cm-table td.cm-sticky-col { position: sticky; left: 0; background: var(--surface-card); z-index: 1; }
                .cm-lote-paso { font-size: 12.5px; font-weight: 600; color: var(--text-primary); min-width: 140px; }
                .cm-nocarga { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: 600; color: var(--text-secondary); white-space: nowrap; padding: 2px 8px; border: 1px dashed var(--surface-border); border-radius: 999px; }
                .cm-nocarga-accion { border: 0; background: none; padding: 0; font: inherit; font-weight: 600; color: var(--accent-text); text-decoration: underline; cursor: pointer; }
                .cm-row--excluida td { background: color-mix(in srgb, var(--surface-border) 22%, transparent); }
                .cm-row--excluida td:first-child { box-shadow: inset 3px 0 0 var(--text-muted); }
                .cm-lote { display: flex; flex-direction: column; gap: 10px; padding: var(--space-3) var(--space-4); border: 1px solid var(--surface-border); border-radius: var(--radius-md); }
                .cm-lote-sel, .cm-lote-campos { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
                .cm-lote-campos > .cm-input { width: auto; min-width: 150px; }
                .cm-lote-n { font-size: 12.5px; color: var(--text-secondary); }
                .cm-lote-obras { position: relative; }
                .cm-lote-obras > summary { list-style: none; cursor: pointer; min-width: 150px; }
                .cm-lote-obras-lista { position: absolute; z-index: 5; top: calc(100% + 4px); left: 0; min-width: 240px; max-height: 260px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; padding: 10px; background: var(--surface-card); border: 1px solid var(--surface-border); border-radius: 8px; box-shadow: var(--shadow-md, 0 6px 20px rgba(0,0,0,.12)); }
                .cm-table thead th:first-child { z-index: 3; }
                .cm-row-error td:first-child { box-shadow: inset 2px 0 0 var(--danger-alerta); }
                .cm-obs { white-space: normal; max-width: 260px; color: var(--text-secondary); font-size: 11.5px; }
                .cm-obs--err { color: var(--danger-alerta); }
                .cm-obs--omitida { color: var(--warning-600); }
                .cm-input {
                    width: 100%; min-width: 90px; padding: 4px 8px;
                    border: 1px solid var(--surface-border); border-radius: 6px;
                    background: none; color: var(--text-primary); font-size: 12.5px; font-family: inherit;
                }
                .cm-input:focus { outline: none; border-color: var(--accent); }
                .cm-input--err { border-color: color-mix(in srgb, var(--danger-alerta) 50%, transparent); color: var(--danger-alerta); }
                .cm-input--adv { border-color: color-mix(in srgb, var(--surface-border) 40%, var(--text-muted)); }

                /* ── Resultado ─────────────────────────────── */
                .cm-stat {
                    padding: var(--space-5); border-radius: 12px;
                    display: flex; flex-direction: column; align-items: center; gap: 6px;
                    border: 1px solid var(--surface-border); color: var(--text-primary);
                }
                .cm-stat-n { font-size: var(--text-3xl); font-weight: 700; font-variant-numeric: tabular-nums; }
                .cm-stat-l { font-size: var(--text-sm); color: var(--text-secondary); }
                .cm-stat-ok { color: var(--success-apagado); }
                .cm-stat-adv { color: var(--text-secondary); }
                .cm-stat-err {
                    color: var(--danger-alerta);
                    border-color: color-mix(in srgb, var(--danger-alerta) 40%, transparent);
                }
                .cm-stat-omitida { color: var(--warning-600); }
                .cm-omitidas { display: flex; flex-direction: column; gap: 8px; border: 1px solid var(--surface-border); border-radius: var(--radius-md); padding: var(--space-3) var(--space-4); }
                .cm-omitidas > strong { font-size: 0.9rem; color: var(--warning-600); }
            `}</style>
        </>
    );
}
