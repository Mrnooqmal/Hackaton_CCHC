import { useEffect, useMemo, useState } from 'react';
import { plural } from '../utils/plural';
import { useLocation, useSearchParams } from 'react-router-dom';
import { FiBriefcase, FiPlus, FiCopy, FiTrash2, FiEdit2, FiLock, FiAlertTriangle, FiAlertCircle, FiUpload, FiRefreshCw, FiCheck, FiX } from 'react-icons/fi';
import { ActionMenu, EmptyState, Modal, Select, SegmentedControl, PageActions, PageHeader, Drawer, type ActionMenuItem } from '../components/ui';
import { uploadsApi } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useAlVolverLaSenal } from '../hooks/useSenal';
import SinConexion from '../components/SinConexion';
import { tenantsApi, type PersonasPorCargo, type TenantCargo } from '../api/tenants.api';
import { invalidateCargoCatalog, buildSeedCargoCatalog } from '../hooks/useCargoCatalog';
import type { Ds44KitItem, Ds44AccionTipo } from '../utils/ds44';
import { buildBaseCargoKit, claveCargo } from '../utils/ds44';

const ACCION_OPTIONS: { value: Ds44AccionTipo; label: string }[] = [
    { value: 'DIFUSION_FIRMA', label: 'Difusión + firma' },
    { value: 'CAPACITACION_EVALUACION', label: 'Capacitación + evaluación' },
    { value: 'ENTREGA_EPP', label: 'Entrega de EPP' },
    { value: 'EVIDENCIA_EXTERNA', label: 'Evidencia externa' },
    { value: 'INGRESO_VIGILANCIA', label: 'Ingreso a vigilancia (MINSAL)' },
    { value: 'ENCUESTA', label: 'Encuesta' },
];
const ALCANCE_OPTIONS = [
    { value: 'tenant', label: 'Empresa (1 documento para todas las obras)' },
    { value: 'obra', label: 'Obra (específico de cada obra)' },
    { value: 'persona', label: 'Persona (evidencia individual)' },
    { value: 'ninguno', label: 'Sin documento' },
];
const NATURALEZA_OPTIONS = [
    { value: 'procedimiento_corporativo', label: 'Procedimiento corporativo' },
    { value: 'derivado_miper', label: 'Derivado del MIPER' },
    { value: 'evidencia_individual', label: 'Evidencia individual' },
];

const ACCION_LABEL: Record<string, string> = Object.fromEntries(ACCION_OPTIONS.map((o) => [o.value, o.label]));
/** Lo que va en el lugar del documento cuando no se sube aquí. */
const SIN_SUBIDA: Record<string, string> = { obra: 'Se sube en cada obra', persona: 'Se adjunta por trabajador', ninguno: 'Sin documento' };

const codeFromLabel = (label: string) =>
    label.trim().toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'CARGO';

// Ítems que son de empresa: idénticos en todos los cargos (kitTransversal).
// Tienen su propio recuadro, sobre la lista de cargos.
const EMPRESA_KEYS = new Set(['RI_76', 'POLITICA_SST']);
/** Valor de `selected` para los documentos de empresa. Los códigos de cargo no llevan minúsculas. */
const EMPRESA = 'empresa';

const itemsDelCargo = (c: TenantCargo) => c.kit.filter((it) => !EMPRESA_KEYS.has(it.key));

/** Cuántos de los documentos que se suben aquí ya están cargados. */
const avanceDocs = (items: Ds44KitItem[]) => {
    const propios = items.filter((it) => it.alcancePlantilla === 'tenant');
    return { total: propios.length, cargados: propios.filter((it) => it.plantilla).length };
};

// Grupos del kit ESPECÍFICO del cargo. Excluye EMPRESA_KEYS.
const GRUPOS_CARGO: { naturaleza: Ds44KitItem['naturaleza']; titulo: string; sub: string }[] = [
    { naturaleza: 'derivado_miper', titulo: 'IRL del cargo', sub: 'Los riesgos de su trabajo. Se capacita a cada persona al ingresar.' },
    { naturaleza: 'procedimiento_corporativo', titulo: 'Procedimientos del cargo', sub: 'Capacitaciones y procedimientos propios de este cargo.' },
    { naturaleza: 'evidencia_individual', titulo: 'Evidencia individual', sub: 'EPP, exámenes y encuestas. Se completa con cada trabajador en la obra.' },
];

// Normaliza datos llegados de DB: corrige IRL con alcance 'obra' (seed anterior)
// y elimina PLAN_EMERGENCIAS del kit-cargo (ahora vive en DS44_PLAN_DOCS por obra).
const normalizeCargos = (list: TenantCargo[]): TenantCargo[] =>
    list.map((c) => ({
        ...c,
        kit: c.kit
            .filter((it) => it.key !== 'PLAN_EMERGENCIAS')
            .map((it) => it.key === 'IRL' && it.alcancePlantilla === 'obra'
                ? { ...it, alcancePlantilla: 'tenant' as const }
                : it
            ),
    }));

const emptyItem = (): Ds44KitItem => ({
    key: '', tipo: '', titulo: '', naturaleza: 'procedimiento_corporativo',
    alcancePlantilla: 'tenant', accion: 'DIFUSION_FIRMA',
});

export default function CargosOnboarding() {
    const { user } = useAuth();
    const tenantId = (user as any)?.tenantId as string | undefined;
    const [searchParams] = useSearchParams();
    const location = useLocation();

    const [cargos, setCargos] = useState<TenantCargo[]>([]);
    /** Quiénes tienen cada cargo: mientras haya alguien, no se puede eliminar. */
    const [personas, setPersonas] = useState<PersonasPorCargo>({});
    const [selected, setSelected] = useState<string>('');
    const [loading, setLoading] = useState(true);
    /** Los cargos no se pudieron cargar: no hay nada que editar ni que guardar. */
    const [falla, setFalla] = useState<{ sinRed: boolean; mensaje: string } | null>(null);
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);
    const [syncMsg, setSyncMsg] = useState('');

    const [newCargoOpen, setNewCargoOpen] = useState(false);
    const [newCargoLabel, setNewCargoLabel] = useState('');
    const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
    const [cargoToDelete, setCargoToDelete] = useState<TenantCargo | null>(null);
    const [itemToDelete, setItemToDelete] = useState<{ idx: number; label: string } | null>(null);
    const [itemDrawer, setItemDrawer] = useState<{ idx: number | null; draft: Ds44KitItem } | null>(null);
    const [uploadingItem, setUploadingItem] = useState<number | null>(null);
    const [uploadingEmpresaKey, setUploadingEmpresaKey] = useState<string | null>(null);

    // Si la carga falla no se muestra ningún catálogo: guardar reemplaza el de la
    // empresa entero, así que partir del predefinido borraría sus cargos. Cuando la
    // empresa aún no guarda uno, el predefinido lo entrega el propio backend.
    const cargar = async () => {
        if (!tenantId) { setLoading(false); return; }
        setLoading(true); setFalla(null);
        try {
            const res = await tenantsApi.getCargos(tenantId, { conPersonas: true });
            if (!res.success || !Array.isArray(res.data?.cargos)) {
                setFalla({ sinRed: Boolean(res.sinRed), mensaje: res.error || 'El servidor no entregó los cargos.' });
                return;
            }
            const list = normalizeCargos(res.data.cargos.length ? res.data.cargos : buildSeedCargoCatalog());
            const wanted = (location.state as { cargo?: string } | null)?.cargo ?? searchParams.get('cargo');
            setCargos(list);
            setPersonas(res.data.personas || {});
            setSelected((wanted && list.some((c) => c.codigo === wanted) ? wanted : list[0]?.codigo) || '');
        } catch {
            setFalla({ sinRed: false, mensaje: 'El servidor no entregó los cargos.' });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        cargar();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tenantId]);

    // Sin señal: se carga solo cuando vuelve.
    useAlVolverLaSenal(cargar, Boolean(falla?.sinRed));

    const current = useMemo(() => cargos.find((c) => c.codigo === selected) || null, [cargos, selected]);

    // Ítems de empresa: se extraen del primer cargo que los tenga. Son idénticos en todos.
    const empresaItems = useMemo(() => {
        const map = new Map<string, Ds44KitItem>();
        for (const c of cargos) {
            for (const it of c.kit) {
                if (EMPRESA_KEYS.has(it.key) && !map.has(it.key)) map.set(it.key, it);
            }
        }
        return [...map.entries()].map(([key, it]) => ({ key, it }));
    }, [cargos]);

    // Nada se guarda hasta "Guardar cambios": al salir con cambios, el navegador pide confirmar.
    useEffect(() => {
        if (!dirty) return;
        const avisar = (e: BeforeUnloadEvent) => { e.preventDefault(); };
        window.addEventListener('beforeunload', avisar);
        return () => window.removeEventListener('beforeunload', avisar);
    }, [dirty]);

    const mutate = (fn: (draft: TenantCargo[]) => TenantCargo[]) => {
        setCargos((prev) => fn(prev.map((c) => ({ ...c, kit: c.kit.map((i) => ({ ...i })) }))));
        setDirty(true);
        setSaved(false);
    };

    const handleSave = async () => {
        if (!tenantId || falla) return;
        setSaving(true); setError('');
        try {
            const res = await tenantsApi.saveCargos(tenantId, cargos);
            if (res.success) {
                invalidateCargoCatalog();
                setDirty(false); setSaved(true);
                const n = res.data?.documentosSincronizados || 0;
                setSyncMsg(n > 0 ? `Se sincronizó la plantilla a ${plural(n, 'documento', 'documentos')} de trabajadores ya existentes y se les notificó.` : '');
                if (res.data?.cargos) setCargos(res.data.cargos);
            } else {
                setError(res.error || 'No se pudo guardar');
            }
        } catch { setError('Error de conexión al guardar'); }
        finally { setSaving(false); }
    };

    const existeNombre = (nombre: string) => cargos.some((c) => claveCargo(c.label) === claveCargo(nombre));
    const nombreRepetido = Boolean(newCargoLabel.trim()) && existeNombre(newCargoLabel);

    const addCargo = () => {
        const label = newCargoLabel.trim();
        if (!label || existeNombre(label)) return;
        let codigo = codeFromLabel(label);
        const taken = new Set(cargos.map((c) => c.codigo));
        while (taken.has(codigo)) codigo = `${codigo}_2`;
        mutate((d) => [...d, { codigo, label, seed: false, kit: buildBaseCargoKit() }]);
        setSelected(codigo);
        setNewCargoLabel(''); setNewCargoOpen(false);
    };

    const tienen = (c: TenantCargo) => personas[c.codigo] || [];
    // Restablecer también elimina: los cargos propios que no están en el predefinido.
    const enUsoAlRestablecer = useMemo(() => {
        const deFabrica = new Set(buildSeedCargoCatalog().map((c) => c.codigo));
        return cargos.filter((c) => !deFabrica.has(c.codigo) && personas[c.codigo]?.length);
    }, [cargos, personas]);

    const resetCatalog = () => {
        const seed = normalizeCargos(buildSeedCargoCatalog());
        setCargos(seed);
        setSelected(seed[0]?.codigo || '');
        setDirty(true); setSaved(false);
        setResetConfirmOpen(false);
    };

    const duplicateCargo = (c: TenantCargo) => {
        let codigo = `${c.codigo}_COPIA`;
        const taken = new Set(cargos.map((x) => x.codigo));
        while (taken.has(codigo)) codigo = `${codigo}_2`;
        let label = `${c.label} (copia)`;
        for (let n = 2; existeNombre(label); n += 1) label = `${c.label} (copia ${n})`;
        mutate((d) => [...d, { codigo, label, seed: false, kit: c.kit.map((i) => ({ ...i })) }]);
        setSelected(codigo);
    };

    const quienesImpiden = cargoToDelete ? tienen(cargoToDelete) : [];

    const removeCargo = (codigo: string) => {
        const i = cargos.findIndex((c) => c.codigo === codigo);
        mutate((d) => d.filter((c) => c.codigo !== codigo));
        // Queda abierto el que ocupa su lugar en la lista.
        setSelected((s) => (s === codigo ? (cargos[i + 1] ?? cargos[i - 1])?.codigo ?? EMPRESA : s));
    };

    const renameCargo = (codigo: string, label: string) =>
        mutate((d) => d.map((c) => (c.codigo === codigo ? { ...c, label, seed: false } : c)));

    const removeItem = (idx: number) =>
        mutate((d) => d.map((c) => (c.codigo === selected ? { ...c, kit: c.kit.filter((_, i) => i !== idx), seed: false } : c)));

    const setItemPlantilla = (idx: number, plantilla: Ds44KitItem['plantilla']) =>
        mutate((d) => d.map((c) => {
            if (c.codigo !== selected) return c;
            const kit = c.kit.map((it, i) => (i === idx ? { ...it, plantilla } : it));
            return { ...c, kit, seed: false };
        }));

    const uploadPlantilla = async (idx: number, file: File) => {
        setUploadingItem(idx); setError('');
        try {
            const res = await uploadsApi.uploadFile(file, 'plantilla', tenantId, tenantId);
            if (res.success && res.data) {
                setItemPlantilla(idx, { fileKey: res.data.url, nombre: res.data.nombre, tipo: res.data.tipo, subidoEn: res.data.subidoEn || new Date().toISOString() });
            } else {
                setError(res.error || 'No se pudo subir el documento');
            }
        } catch { setError('Error de conexión al subir'); }
        finally { setUploadingItem(null); }
    };

    // Sube un documento de empresa y lo propaga a TODOS los cargos con esa key.
    const uploadEmpresaDoc = async (key: string, file: File) => {
        setUploadingEmpresaKey(key); setError('');
        try {
            const res = await uploadsApi.uploadFile(file, 'plantilla', tenantId, tenantId);
            if (res.success && res.data) {
                const plantilla = { fileKey: res.data.url, nombre: res.data.nombre, tipo: res.data.tipo, subidoEn: res.data.subidoEn || new Date().toISOString() };
                setCargos((prev) => prev.map((c) => ({
                    ...c, seed: false,
                    kit: c.kit.map((it) => it.key === key ? { ...it, plantilla } : it),
                })));
                setDirty(true); setSaved(false);
            } else {
                setError(res.error || 'No se pudo subir el documento');
            }
        } catch { setError('Error de conexión al subir'); }
        finally { setUploadingEmpresaKey(null); }
    };

    const removeEmpresaDoc = (key: string) => {
        setCargos((prev) => prev.map((c) => ({
            ...c, seed: false,
            kit: c.kit.map((it) => it.key === key ? { ...it, plantilla: undefined } : it),
        })));
        setDirty(true); setSaved(false);
    };

    const previewPlantilla = async (fileKey: string) => {
        try {
            const res = await uploadsApi.getDownloadUrl(fileKey);
            if (res.success && res.data?.downloadUrl) window.open(res.data.downloadUrl, '_blank');
            else setError('No se pudo abrir el documento');
        } catch { setError('No se pudo abrir el documento'); }
    };

    const saveItem = () => {
        if (!itemDrawer) return;
        const draft = { ...itemDrawer.draft };
        draft.titulo = draft.titulo.trim() || draft.codigoEbco || 'Documento';
        draft.tipo = (draft.tipo || draft.key || draft.titulo).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
        draft.key = (draft.key || draft.tipo).trim();
        mutate((d) => d.map((c) => {
            if (c.codigo !== selected) return c;
            const kit = [...c.kit];
            if (itemDrawer.idx === null) kit.push(draft); else kit[itemDrawer.idx] = draft;
            return { ...c, kit, seed: false };
        }));
        setItemDrawer(null);
    };

    const enEmpresa = selected === EMPRESA;
    const docsEmpresa = avanceDocs(empresaItems.map(({ it }) => it));
    const kit = current ? itemsDelCargo(current) : [];

    return (
        <>
        <div className="page-content">
            <PageHeader
                banner
                title="Onboarding por cargo"
                description="Lo que recibe cada trabajador nuevo según su cargo. Se carga una sola vez y vale para todas las obras."
            />

            {loading ? <OnboardingCargoSkeleton /> : falla ? (
                falla.sinRed
                    ? <div className="card"><SinConexion detalle="Los cargos se cargan cuando vuelva la señal." /></div>
                    : (
                        <div role="alert">
                            <EmptyState
                                icon={<FiAlertCircle />}
                                title="No se pudieron cargar los cargos"
                                description={`${falla.mensaje} Tus cargos siguen guardados; solo falta volver a pedirlos.`}
                                action={{ label: 'Reintentar', onClick: cargar, icon: <FiRefreshCw /> }}
                            />
                        </div>
                    )
            ) : (
            <div className="co-layout">
                <nav className="co-lateral" aria-label="Cargos">
                {/* La base de todos los cargos: va aparte y destacada, también en el teléfono. */}
                <button type="button" className="co-empresa" aria-current={enEmpresa ? 'true' : undefined}
                    aria-label={`Documentos de empresa: ${textoAvance(docsEmpresa)}`} onClick={() => setSelected(EMPRESA)}>
                    <span className="co-empresa-icono" aria-hidden="true"><FiBriefcase size={18} /></span>
                    <span className="co-empresa-texto">
                        <strong>Documentos de empresa</strong>
                        <span>Para todos los cargos <MarcaAvance avance={docsEmpresa} /></span>
                    </span>
                </button>

                {/* En pantallas angostas, la lista se reemplaza por un selector. */}
                <div className="co-selector">
                    <Select
                        value={enEmpresa ? '' : selected}
                        onChange={setSelected}
                        ariaLabel="Cargo"
                        placeholder="Elegir un cargo"
                        searchable
                        options={cargos.map((c) => ({ value: c.codigo, label: c.label || 'Sin nombre', description: textoAvance(avanceDocs(itemsDelCargo(c))) }))}
                    />
                    <ActionMenu label="Acciones de la lista de cargos" items={[
                        { label: 'Nuevo cargo', icon: FiPlus, onClick: () => setNewCargoOpen(true) },
                        { label: 'Restablecer catálogo', icon: FiRefreshCw, onClick: () => setResetConfirmOpen(true), peligro: true },
                    ]} />
                </div>

                <div className="co-indice">
                    <div className="co-indice-cabeza">
                        <h2>Cargos</h2>
                        <button type="button" className="co-enlace" onClick={() => setNewCargoOpen(true)}><FiPlus size={14} aria-hidden="true" /> Nuevo cargo</button>
                    </div>
                    <div className="co-indice-lista">
                        {cargos.map((c) => (
                            <EntradaIndice key={c.codigo} nombre={c.label || 'Sin nombre'} avance={avanceDocs(itemsDelCargo(c))}
                                activa={selected === c.codigo} onClick={() => setSelected(c.codigo)} />
                        ))}
                    </div>
                    <button type="button" className="co-reset" onClick={() => setResetConfirmOpen(true)}
                        title="Reemplaza todos los cargos por el catálogo predefinido EBCO">
                        <FiRefreshCw size={13} aria-hidden="true" /> Restablecer catálogo
                    </button>
                </div>
                </nav>

                {enEmpresa ? (
                    <section className="co-kit" aria-labelledby="co-empresa-titulo">
                        <div className="co-cabeza">
                            <h2 id="co-empresa-titulo" className="co-nombre">Documentos de empresa</h2>
                            <p className="co-cabeza-nota">Los recibe cada trabajador nuevo, sin importar su cargo ni su obra.</p>
                            <AvanceKit avance={docsEmpresa} />
                        </div>
                        {empresaItems.length === 0 ? (
                            <p className="co-vacio">Aún no hay documentos de empresa. Aparecen al crear el primer cargo.</p>
                        ) : (
                            <ul className="co-filas">
                                {empresaItems.map(({ key, it }) => (
                                    <FilaItem key={key} item={it}
                                        subiendo={uploadingEmpresaKey === key}
                                        onSubir={(file) => uploadEmpresaDoc(key, file)}
                                        onVer={previewPlantilla}
                                        onQuitar={() => removeEmpresaDoc(key)}
                                    />
                                ))}
                            </ul>
                        )}
                    </section>
                ) : !current ? (
                    <p className="co-vacio">Elige un cargo para ver su kit, o crea uno con «Nuevo cargo».</p>
                ) : (
                    <section className="co-kit" aria-label={`Kit de ${current.label}`}>
                        <div className="co-cabeza">
                            <div className="co-cabeza-linea">
                                <label className="co-nombre co-nombre--editable">
                                    <input
                                        value={current.label}
                                        onChange={(e) => renameCargo(current.codigo, e.target.value)}
                                        placeholder="Nombre del cargo"
                                        aria-label="Nombre del cargo"
                                    />
                                    <FiEdit2 size={15} aria-hidden="true" />
                                </label>
                                <button type="button" className="btn btn-secondary btn-sm co-agregar" aria-label="Agregar ítem" onClick={() => setItemDrawer({ idx: null, draft: emptyItem() })}>
                                    <FiPlus size={14} /> <span>Agregar ítem</span>
                                </button>
                                <ActionMenu label="Más acciones del cargo" items={[
                                    { label: 'Duplicar cargo', icon: FiCopy, onClick: () => duplicateCargo(current) },
                                    { label: 'Eliminar cargo', icon: FiTrash2, onClick: () => setCargoToDelete(current), peligro: true, disabled: cargos.length === 1 },
                                ]} />
                            </div>
                            <AvanceKit avance={avanceDocs(kit)} />
                        </div>

                        {kit.length === 0 ? (
                            <p className="co-vacio">Este cargo no exige nada todavía. Empieza por su <b>IRL</b> con «Agregar ítem».</p>
                        ) : GRUPOS_CARGO.map((grupo) => {
                            const items = current.kit
                                .map((it, idx) => ({ it, idx }))
                                .filter(({ it }) => it.naturaleza === grupo.naturaleza && !EMPRESA_KEYS.has(it.key));
                            if (items.length === 0) return null;
                            return (
                                <section key={grupo.naturaleza} className="co-grupo" aria-label={grupo.titulo}>
                                    <h3>{grupo.titulo}</h3>
                                    <p>{grupo.sub}</p>
                                    <ul className="co-filas">
                                        {items.map(({ it, idx }) => (
                                            <FilaItem key={`${current.codigo}-${idx}`} item={it}
                                                subiendo={uploadingItem === idx}
                                                onSubir={(file) => uploadPlantilla(idx, file)}
                                                onVer={previewPlantilla}
                                                onQuitar={() => setItemPlantilla(idx, undefined)}
                                                onEditar={() => setItemDrawer({ idx, draft: { ...it } })}
                                                onEliminar={() => setItemToDelete({ idx, label: it.titulo })}
                                            />
                                        ))}
                                    </ul>
                                </section>
                            );
                        })}

                        {empresaItems.length > 0 && (
                            <p className="co-ademas">
                                Además recibe {empresaItems.length === 1 ? 'el documento' : `los ${empresaItems.length} documentos`} de empresa.{' '}
                                <button type="button" className="co-enlace" onClick={() => { setSelected(EMPRESA); window.scrollTo({ top: 0 }); }}>Verlos</button>
                            </p>
                        )}
                    </section>
                )}
            </div>
            )}

            {/* Modal: nuevo cargo */}
            <Modal
                isOpen={newCargoOpen}
                onClose={() => setNewCargoOpen(false)}
                title="Nuevo cargo"
                subtitle="Después cargas su IRL y sus documentos."
                footer={
                    <>
                        <button className="btn btn-secondary" onClick={() => setNewCargoOpen(false)}>Cancelar</button>
                        <button className="btn btn-primary" disabled={!newCargoLabel.trim() || nombreRepetido} onClick={addCargo}><FiPlus /> Crear cargo</button>
                    </>
                }
            >
                <div className="form-group">
                    <label className="form-label" htmlFor="co-nuevo-cargo">Nombre del cargo *</label>
                    <input
                        id="co-nuevo-cargo"
                        className="form-input" autoFocus
                        value={newCargoLabel}
                        onChange={(e) => setNewCargoLabel(e.target.value)}
                        placeholder="Ej: Enfierrador"
                        onKeyDown={(e) => e.key === 'Enter' && addCargo()}
                    />
                    {nombreRepetido && <div className="form-error" role="alert">Ya existe un cargo con ese nombre.</div>}
                </div>
            </Modal>

            {/* Modal: confirmar restablecer catálogo */}
            <Modal
                isOpen={resetConfirmOpen}
                onClose={() => setResetConfirmOpen(false)}
                title="Restablecer catálogo"
                subtitle="Esta acción reemplaza todos los cargos con el catálogo predefinido EBCO."
                footer={
                    <>
                        <button className="btn btn-secondary" onClick={() => setResetConfirmOpen(false)}>Cancelar</button>
                        {enUsoAlRestablecer.length === 0 && (
                            <button className="btn btn-danger" onClick={resetCatalog}>
                                <FiRefreshCw size={14} /> Restablecer
                            </button>
                        )}
                    </>
                }
            >
                <div className="co-aviso">
                    <FiAlertTriangle aria-hidden="true" />
                    <span>
                        {enUsoAlRestablecer.length > 0
                            ? <>No se puede restablecer: estos cargos propios se eliminarían y hay personas que los tienen. Cámbiales el cargo primero.</>
                            : <>
                                Se eliminarán los cargos personalizados, los demás volverán a su nombre original y los documentos subidos
                                quedarán sin referencia. Nada cambia hasta que toques <strong>Guardar cambios</strong>.
                            </>}
                    </span>
                </div>
                {enUsoAlRestablecer.length > 0 && (
                    <ul className="co-quienes">
                        {enUsoAlRestablecer.map((c) => <li key={c.codigo}>{c.label}: {plural(tienen(c).length, 'persona', 'personas')}</li>)}
                    </ul>
                )}
            </Modal>

            {/* Modal: confirmar eliminar cargo */}
            <Modal
                isOpen={!!cargoToDelete}
                onClose={() => setCargoToDelete(null)}
                title={quienesImpiden.length ? `No se puede eliminar «${cargoToDelete?.label}»` : 'Eliminar cargo'}
                subtitle={cargoToDelete && !quienesImpiden.length ? `Se quitará «${cargoToDelete.label}» del catálogo.` : undefined}
                footer={
                    <>
                        <button className="btn btn-secondary" onClick={() => setCargoToDelete(null)}>{quienesImpiden.length ? 'Cerrar' : 'Cancelar'}</button>
                        {quienesImpiden.length === 0 && (
                            <button className="btn btn-danger" onClick={() => { if (cargoToDelete) removeCargo(cargoToDelete.codigo); setCargoToDelete(null); }}>
                                <FiTrash2 size={14} /> Eliminar cargo
                            </button>
                        )}
                    </>
                }
            >
                <div className="co-aviso">
                    <FiAlertTriangle aria-hidden="true" />
                    <span>
                        {quienesImpiden.length > 0
                            ? <>{quienesImpiden.length === 1 ? '1 persona tiene' : `${quienesImpiden.length} personas tienen`} este cargo. Cámbiaselo en su ficha y en las obras donde lo tenga, y vuelve a intentarlo.</>
                            : <>Se eliminará el cargo con todo su kit de documentos. Nada cambia hasta que toques <strong>Guardar cambios</strong>.</>}
                    </span>
                </div>
                {quienesImpiden.length > 0 && (
                    <ul className="co-quienes">
                        {quienesImpiden.slice(0, 6).map((p) => <li key={p.personaId}>{p.nombre}</li>)}
                        {quienesImpiden.length > 6 && <li>y {quienesImpiden.length - 6} más</li>}
                    </ul>
                )}
            </Modal>

            {/* Modal: confirmar eliminar ítem del kit */}
            <Modal
                isOpen={!!itemToDelete}
                onClose={() => setItemToDelete(null)}
                title="Eliminar ítem"
                subtitle={itemToDelete ? `Se quitará "${itemToDelete.label}" del kit de este cargo.` : undefined}
                footer={
                    <>
                        <button className="btn btn-secondary" onClick={() => setItemToDelete(null)}>Cancelar</button>
                        <button className="btn btn-danger" onClick={() => { if (itemToDelete) removeItem(itemToDelete.idx); setItemToDelete(null); }}>
                            <FiTrash2 size={14} /> Eliminar ítem
                        </button>
                    </>
                }
            >
                <div className="co-aviso">
                    <FiAlertTriangle aria-hidden="true" />
                    <span>
                        Se eliminará este ítem del kit del cargo. Deberás <strong>guardar cambios</strong> después para persistir en la base de datos.
                    </span>
                </div>
            </Modal>

            {/* Panel lateral: agregar o editar un ítem del kit */}
            <Drawer
                isOpen={!!itemDrawer}
                onClose={() => setItemDrawer(null)}
                title={itemDrawer?.idx === null ? 'Agregar ítem' : 'Editar ítem'}
                subtitle="Acción, alcance y condiciones del ítem DS44."
                width={560}
                footer={
                    <>
                        <button className="btn btn-secondary" onClick={() => setItemDrawer(null)}>Cancelar</button>
                        <button
                            className="btn btn-primary"
                            disabled={!itemDrawer?.draft.titulo.trim() && !itemDrawer?.draft.codigoEbco}
                            onClick={saveItem}
                        >
                            Guardar ítem
                        </button>
                    </>
                }
            >
                {itemDrawer && (
                    <ItemEditor
                        draft={itemDrawer.draft}
                        onChange={(draft) => setItemDrawer({ ...itemDrawer, draft })}
                    />
                )}
            </Drawer>

            <style>{styles}</style>
        </div>

        <PageActions className="co-repisa">
            {error ? (
                <p className="co-estado is-error" role="alert">
                    <FiAlertCircle size={16} aria-hidden="true" /> {error}
                    <button type="button" className="co-cerrar" aria-label="Cerrar aviso" onClick={() => setError('')}><FiX size={15} /></button>
                </p>
            ) : (
                <p className={`co-estado${dirty ? ' is-pendiente' : saved ? ' is-guardado' : ''}`} aria-live="polite">
                    {dirty ? 'Cambios sin guardar'
                        : saved ? <><FiCheck size={16} aria-hidden="true" /> <span>Cambios guardados.{syncMsg && ` ${syncMsg}`}</span></>
                            : loading ? '' : falla ? 'No se puede guardar hasta que carguen los cargos' : 'Sin cambios por guardar'}
                </p>
            )}
            <button type="button" className="btn btn-primary" disabled={loading || Boolean(falla) || !dirty || saving} onClick={handleSave}>
                {saving ? 'Guardando…' : 'Guardar cambios'}
            </button>
        </PageActions>
        </>
    );
}

// ── Piezas ───────────────────────────────────────────────────────────────────

type AvanceDocs = ReturnType<typeof avanceDocs>;

const textoAvance = ({ total, cargados }: AvanceDocs) =>
    total === 0 ? 'Sin documentos por cargar'
        : cargados === total ? (total === 1 ? 'Documento cargado' : `Los ${total} documentos cargados`)
            : `${cargados} de ${plural(total, 'documento cargado', 'documentos cargados')}`;

/** "3/8", o un visto cuando están todos. */
function MarcaAvance({ avance }: { avance: AvanceDocs }) {
    if (avance.total === 0) return null;
    return avance.cargados === avance.total
        ? <FiCheck size={15} className="co-entrada-completa" aria-hidden="true" />
        : <span className="co-entrada-n">{avance.cargados}/{avance.total}</span>;
}

/** Una entrada de la lista: su nombre y cuántos de sus documentos están cargados. */
function EntradaIndice({ nombre, avance, activa, onClick }: { nombre: string; avance: AvanceDocs; activa: boolean; onClick: () => void }) {
    return (
        <button type="button" className="co-entrada" aria-current={activa ? 'true' : undefined}
            aria-label={`${nombre}: ${textoAvance(avance)}`} title={textoAvance(avance)} onClick={onClick}>
            <span className="co-entrada-nombre">{nombre}</span>
            <MarcaAvance avance={avance} />
        </button>
    );
}

function AvanceKit({ avance }: { avance: AvanceDocs }) {
    if (avance.total === 0) return null;
    const completo = avance.cargados === avance.total;
    return (
        <div className={`co-avance${completo ? ' is-completo' : ''}`}>
            <span>{textoAvance(avance)}</span>
            <span className="co-avance-barra" aria-hidden="true"><span style={{ width: `${(avance.cargados / avance.total) * 100}%` }} /></span>
        </div>
    );
}

/**
 * Un ítem del kit: qué es, qué exige y su documento. El lugar del documento es
 * siempre el mismo, vacío o lleno, así lo que falta se ve recorriendo la columna.
 * Los de empresa no se editan ni se eliminan: solo cambia su documento.
 */
function FilaItem({ item, subiendo, onSubir, onVer, onQuitar, onEditar, onEliminar }: {
    item: Ds44KitItem;
    subiendo: boolean;
    onSubir: (file: File) => void;
    onVer: (fileKey: string) => void;
    onQuitar: () => void;
    onEditar?: () => void;
    onEliminar?: () => void;
}) {
    const [input, setInput] = useState<HTMLInputElement | null>(null);
    const elegir = () => input?.click();
    const { plantilla } = item;
    const seSubeAqui = item.alcancePlantilla === 'tenant';

    const acciones: ActionMenuItem[] = [
        ...(onEditar ? [{ label: 'Editar ítem', icon: FiEdit2, onClick: onEditar }] : []),
        ...(seSubeAqui && plantilla ? [
            { label: 'Reemplazar documento', icon: FiUpload, onClick: elegir, disabled: subiendo },
            { label: 'Quitar documento', icon: FiX, onClick: onQuitar, disabled: subiendo },
        ] : []),
        ...(onEliminar ? [{ label: 'Eliminar ítem', icon: FiTrash2, onClick: onEliminar, peligro: true }] : []),
    ];
    const detalle = [
        item.codigoEbco,
        ACCION_LABEL[item.accion],
        item.notaMinima && `mínimo ${item.notaMinima}%`,
        item.accion === 'ENTREGA_EPP' && item.matrizEpp && plural(item.matrizEpp.length, 'elemento', 'elementos'),
    ].filter(Boolean).join(' · ');

    return (
        <li className="co-fila">
            <div className="co-fila-main">
                <div className="co-fila-titulo">
                    {onEditar
                        ? <button type="button" aria-label={`Editar ${item.titulo}`} onClick={onEditar}>{item.titulo}</button>
                        : <span>{item.titulo}</span>}
                    {item.bloqueante && (
                        <span className="co-bloq" title="Sin esto, el trabajador no puede entrar a la obra">
                            <FiLock size={12} aria-hidden="true" /> Bloqueante
                        </span>
                    )}
                </div>
                <span className="co-fila-detalle">{detalle}</span>
            </div>
            {!seSubeAqui ? <span className="co-funda-nota">{SIN_SUBIDA[item.alcancePlantilla]}</span> : (
                <>
                    <input
                        ref={setInput} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx"
                        onChange={(e) => { const f = e.target.files?.[0]; if (f) onSubir(f); e.target.value = ''; }}
                    />
                    {plantilla && !subiendo ? (
                        <button type="button" className="co-funda is-llena" title={`Abrir ${plantilla.nombre}`}
                            aria-label={`Abrir ${plantilla.nombre}`} onClick={() => onVer(plantilla.fileKey)}>
                            <FiCheck size={15} aria-hidden="true" /> <span>{plantilla.nombre}</span>
                        </button>
                    ) : (
                        <button type="button" className="co-funda" disabled={subiendo}
                            aria-label={subiendo ? undefined : `Subir documento: ${item.titulo}`} onClick={elegir}>
                            {subiendo ? 'Subiendo…' : <><FiUpload size={14} aria-hidden="true" /> Subir documento</>}
                        </button>
                    )}
                </>
            )}
            <span className="co-fila-menu">
                {acciones.length > 0 && <ActionMenu label={`Acciones de ${item.titulo}`} items={acciones} />}
            </span>
        </li>
    );
}

// ── Esqueleto ────────────────────────────────────────────────────────────────
// Mismas clases que la página cargada: cada bloque cae donde después cae el contenido.
/** El bloque mide la letra; la caja, el renglón que ocupa el texto real. */
const Sk = ({ w, h, lh = h }: { w: number | string; h: number; lh?: number }) => (
    <span style={{ display: 'flex', alignItems: 'center', height: lh }}>
        <span className="ui-skel" style={{ display: 'block', width: w, maxWidth: '100%', height: h }} />
    </span>
);
const GrupoSkel = ({ filas }: { filas: number[] }) => (
    <div className="co-grupo">
        <Sk w={170} h={14} lh={24} />
        <Sk w={300} h={11} lh={21} />
        <ul className="co-filas">
            {filas.map((ancho) => (
                <li key={ancho} className="co-fila">
                    <div className="co-fila-main"><Sk w={ancho} h={14} lh={24} /><Sk w={ancho + 40} h={11} lh={21} /></div>
                    <span className="co-funda co-funda--skel" />
                    <span className="co-fila-menu" />
                </li>
            ))}
        </ul>
    </div>
);
function OnboardingCargoSkeleton() {
    return (
        <div className="co-layout" aria-busy="true" aria-live="polite" aria-label="Cargando el onboarding por cargo">
            <div className="co-lateral">
            <div className="co-empresa">
                <span className="co-empresa-icono" />
                <span className="co-empresa-texto"><Sk w={140} h={12} lh={22} /><Sk w={110} h={10} lh={19} /></span>
            </div>
            <div className="co-selector"><span className="ui-skel" style={{ flex: 1, height: 42 }} /></div>
            <div className="co-indice">
                <div className="co-indice-cabeza"><Sk w={56} h={12} lh={25} /></div>
                <div className="co-indice-lista">
                    {/* El catálogo predefinido trae 14 cargos. */}
                    {[96, 140, 150, 110, 64, 90, 74, 86, 116, 118, 72, 60, 52, 44].map((w, i) => (
                        <div key={i} className="co-entrada"><Sk w={w} h={12} lh={22} /><Sk w={22} h={10} /></div>
                    ))}
                </div>
            </div>
            </div>
            <div className="co-kit">
                <div className="co-cabeza">
                    <div className="co-cabeza-linea"><Sk w={180} h={24} lh={40} /></div>
                    <Sk w={300} h={11} lh={21} />
                </div>
                <GrupoSkel filas={[330]} />
                <GrupoSkel filas={[130, 170, 240, 150]} />
            </div>
        </div>
    );
}

// ── Editor de un ítem del kit ────────────────────────────────────────────────
function ItemEditor({ draft, onChange }: { draft: Ds44KitItem; onChange: (d: Ds44KitItem) => void }) {
    const set = (patch: Partial<Ds44KitItem>) => onChange({ ...draft, ...patch });
    const isCap = draft.accion === 'CAPACITACION_EVALUACION';
    const isEpp = draft.accion === 'ENTREGA_EPP';

    return (
        <div className="co-editor">
            <div className="co-editor-fila co-editor-fila--codigo">
                <div className="form-group">
                    <label className="form-label" htmlFor="co-item-titulo">Título *</label>
                    <input id="co-item-titulo" className="form-input" value={draft.titulo} onChange={(e) => set({ titulo: e.target.value })} placeholder="Ej: Trabajos en altura" />
                </div>
                <div className="form-group">
                    <label className="form-label" htmlFor="co-item-codigo">Código EBCO</label>
                    <input id="co-item-codigo" className="form-input co-mono" value={draft.codigoEbco || ''} onChange={(e) => set({ codigoEbco: e.target.value })} placeholder="PR-PO-08" />
                </div>
            </div>

            <div className="form-group">
                <label className="form-label">Acción de onboarding</label>
                <Select value={draft.accion} onChange={(v) => set({ accion: v as Ds44AccionTipo })} options={ACCION_OPTIONS} ariaLabel="Acción de onboarding" />
            </div>

            <div className="co-editor-fila">
                <div className="form-group">
                    <label className="form-label">Naturaleza</label>
                    <Select value={draft.naturaleza} onChange={(v) => set({ naturaleza: v as any })} options={NATURALEZA_OPTIONS} ariaLabel="Naturaleza" />
                </div>
                <div className="form-group">
                    <label className="form-label">Alcance del documento</label>
                    <Select value={draft.alcancePlantilla} onChange={(v) => set({ alcancePlantilla: v as any })} options={ALCANCE_OPTIONS} ariaLabel="Alcance del documento" />
                </div>
            </div>

            {isCap && (
                <div className="form-group">
                    <label className="form-label">Nota mínima de la evaluación</label>
                    <SegmentedControl
                        value={String(draft.notaMinima || 70)}
                        onChange={(v) => set({ notaMinima: Number(v) as 70 | 90 })}
                        options={[{ value: '70', label: '70% · general' }, { value: '90', label: '90% · altura y SPDC' }]}
                    />
                </div>
            )}

            <label className="checkbox-row co-check">
                <input
                    type="checkbox"
                    className="checkbox-input custom-checkbox"
                    checked={!!draft.bloqueante}
                    onChange={(e) => set({ bloqueante: e.target.checked })}
                />
                <span>
                    <span className="co-check-titulo">Bloqueante para ingresar a la obra</span>
                    <span className="co-hint">No impide registrar al trabajador; sí que entre a la obra hasta completarlo.</span>
                </span>
            </label>

            {isEpp && <EppMatrixEditor matriz={draft.matrizEpp || []} onChange={(matrizEpp) => set({ matrizEpp })} />}
        </div>
    );
}

// ── Editor de la matriz EPP ──────────────────────────────────────────────────
function EppMatrixEditor({ matriz, onChange }: {
    matriz: { descripcion: string; critico?: boolean }[];
    onChange: (m: { descripcion: string; critico?: boolean }[]) => void;
}) {
    const [nuevo, setNuevo] = useState('');
    const add = () => {
        if (nuevo.trim()) { onChange([...matriz, { descripcion: nuevo.trim() }]); setNuevo(''); }
    };
    return (
        <section className="co-matriz" aria-label="Matriz de EPP">
            <div className="co-section-head">
                <h3 className="co-section-title">Matriz de EPP</h3>
                <span className="co-count">{matriz.length}</span>
                <p className="co-section-hint">Un EPP crítico debe entregarse antes de entrar a la obra.</p>
            </div>
            <div className="co-matriz-filas">
                {matriz.map((e, i) => (
                    <div key={i} className="co-matriz-fila">
                        <input
                            className="form-input"
                            aria-label="Elemento de protección"
                            value={e.descripcion}
                            onChange={(ev) => onChange(matriz.map((x, j) => j === i ? { ...x, descripcion: ev.target.value } : x))}
                        />
                        <label className="co-critico">
                            <input
                                type="checkbox"
                                className="checkbox-input custom-checkbox"
                                checked={!!e.critico}
                                onChange={(ev) => onChange(matriz.map((x, j) => j === i ? { ...x, critico: ev.target.checked } : x))}
                            />
                            Crítico
                        </label>
                        <button type="button" className="co-icon-btn danger" aria-label={`Quitar ${e.descripcion || 'EPP'}`}
                            onClick={() => onChange(matriz.filter((_, j) => j !== i))}><FiTrash2 size={15} /></button>
                    </div>
                ))}
            </div>
            <div className="co-matriz-nuevo">
                <input
                    className="form-input"
                    value={nuevo}
                    onChange={(e) => setNuevo(e.target.value)}
                    placeholder="Agregar EPP… (ej: Arnés de cuerpo completo)"
                    aria-label="Nuevo elemento de protección"
                    onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
                />
                <button type="button" className="co-icon-btn co-icon-btn--borde" aria-label="Agregar EPP" onClick={add}><FiPlus size={15} /></button>
            </div>
        </section>
    );
}

// La jerarquía: el cargo elegido es el título, su avance va justo debajo y cada
// ítem es un renglón con su documento a la derecha. El color queda para la acción,
// el documento cargado y lo bloqueante.
const styles = `
.co-layout { display: grid; grid-template-columns: 248px minmax(0, 1fr); gap: var(--space-10); align-items: start; padding-bottom: var(--space-8); }
.co-selector { display: none; }

/* La lista de cargos acompaña el scroll, entre el encabezado y la repisa de guardar. */
.co-lateral {
    position: sticky; top: calc(var(--header-height) + var(--space-6));
    display: flex; flex-direction: column; min-width: 0;
    max-height: calc(100vh - var(--header-height) - 73px - 2 * var(--space-6));
}
/* El único recuadro de la columna: lo que recibe todo trabajador, sea cual sea su cargo. */
.co-empresa {
    display: flex; align-items: center; gap: var(--space-3); flex-shrink: 0;
    padding: var(--space-3); border: 1px solid var(--surface-border); border-radius: var(--radius-md);
    background: var(--surface-elevated); font-family: inherit; text-align: left; color: var(--text-primary);
    transition: background var(--transition-fast), border-color var(--transition-fast);
}
button.co-empresa { cursor: pointer; }
button.co-empresa:hover { border-color: var(--accent); }
.co-empresa[aria-current] { border-color: var(--accent); background: var(--accent-tint); }
.co-empresa-icono { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 36px; height: 36px; border-radius: var(--radius-md); background: var(--accent-tint); color: var(--accent-text); }
.co-empresa-texto { display: flex; flex-direction: column; flex: 1; min-width: 0; font-size: 12px; line-height: 19px; color: var(--text-secondary); }
.co-empresa-texto > span { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.co-empresa-texto .ui-skel { background: var(--surface-hover); }
.co-empresa-texto strong { font-size: var(--text-sm); line-height: 22px; font-weight: 600; color: var(--text-primary); }
.co-indice { display: flex; flex-direction: column; min-height: 0; margin: 0 calc(-1 * var(--space-3)); }
.co-indice-cabeza { display: flex; align-items: center; justify-content: space-between; padding: var(--space-5) var(--space-3) var(--space-1); }
.co-indice-cabeza h2 { margin: 0; font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.co-indice-lista { display: flex; flex-direction: column; flex: 0 1 auto; min-height: 0; overflow-y: auto; scrollbar-width: thin; }
.co-entrada {
    display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); flex-shrink: 0;
    padding: 7px var(--space-3); border: none; border-radius: var(--radius-md); background: none;
    font-family: inherit; font-size: var(--text-sm); line-height: 22px; text-align: left; color: var(--text-secondary);
    cursor: pointer; transition: background var(--transition-fast), color var(--transition-fast);
}
button.co-entrada:hover { color: var(--text-primary); background: color-mix(in srgb, var(--surface-hover) 45%, transparent); }
.co-entrada[aria-current] { background: var(--surface-hover); font-weight: 600; color: var(--text-primary); }
.co-entrada-nombre { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.co-entrada-n { flex-shrink: 0; font-size: 13px; font-weight: 400; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
.co-entrada-completa { flex-shrink: 0; color: var(--success-apagado); }
.co-enlace, .co-reset {
    display: inline-flex; align-items: center; gap: 5px; padding: 5px 0; border: none; border-radius: var(--radius-sm); background: none;
    font-family: inherit; font-size: 13px; font-weight: 500; color: var(--accent-text); cursor: pointer;
}
.co-reset { align-self: flex-start; gap: 7px; margin: var(--space-3) var(--space-3) 0; font-weight: 400; color: var(--text-secondary); }
.co-enlace:hover { text-decoration: underline; }
.co-reset:hover { color: var(--text-primary); }
.co-empresa:focus-visible, .co-entrada:focus-visible, .co-enlace:focus-visible, .co-reset:focus-visible, .co-funda:focus-visible, .co-fila-titulo button:focus-visible, .co-cerrar:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }

/* El cargo elegido */
.co-kit { display: flex; flex-direction: column; gap: var(--space-8); min-width: 0; }
.co-cabeza-linea { display: flex; align-items: center; gap: var(--space-4); }
.co-cabeza-linea > .ui-menu-boton { margin-right: -9px; }
.co-nombre { margin: 0; font-size: 24px; line-height: 40px; font-weight: 700; letter-spacing: -0.015em; color: var(--text-primary); }
.co-nombre--editable { display: flex; align-items: center; gap: var(--space-2); flex: 1; min-width: 0; cursor: text; }
.co-nombre--editable input { field-sizing: content; min-width: 3ch; max-width: 100%; height: 40px; padding: 0; border: none; border-bottom: 1px solid transparent; background: none; font: inherit; letter-spacing: inherit; color: inherit; text-overflow: ellipsis; transition: border-color var(--transition-fast); }
.co-nombre--editable svg { flex-shrink: 0; color: var(--text-muted); transition: color var(--transition-fast); }
.co-nombre--editable:hover input { border-bottom-color: color-mix(in srgb, var(--text-muted) 45%, transparent); }
.co-nombre--editable:hover svg { color: var(--text-primary); }
.co-nombre--editable input:focus { outline: none; border-bottom-color: var(--accent); box-shadow: 0 1px 0 var(--accent); }
.co-cabeza-nota { margin: 0 0 var(--space-2); font-size: var(--text-sm); color: var(--text-secondary); }
.co-avance { display: flex; align-items: center; gap: var(--space-4); font-size: var(--text-sm); line-height: 21px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
.co-avance-barra { flex: 0 1 200px; height: 4px; border-radius: 999px; background: var(--surface-hover); overflow: hidden; }
.co-avance-barra > span { display: block; height: 100%; border-radius: inherit; background: var(--accent); transition: width 400ms cubic-bezier(0.22, 1, 0.36, 1); }
.co-avance.is-completo .co-avance-barra > span { background: var(--success-apagado); }

/* Los ítems */
.co-grupo > h3 { margin: 0; font-size: var(--text-base); line-height: 24px; font-weight: 600; color: var(--text-primary); }
.co-grupo > p { margin: 0; font-size: 13px; line-height: 21px; color: var(--text-secondary); }
.co-filas { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--surface-border); }
.co-grupo .co-filas { margin-top: var(--space-3); }
.co-fila { display: flex; align-items: center; gap: var(--space-4); padding: var(--space-3) 0; }
.co-fila + .co-fila { border-top: 1px solid color-mix(in srgb, var(--surface-border) 65%, transparent); }
.co-fila-main { flex: 1; min-width: 0; }
.co-fila-titulo { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 var(--space-3); font-size: 15px; line-height: 24px; font-weight: 500; color: var(--text-primary); }
.co-fila-titulo button { padding: 0; border: none; border-radius: var(--radius-sm); background: none; font: inherit; text-align: left; color: inherit; cursor: pointer; }
.co-fila-titulo button:hover { text-decoration: underline; text-underline-offset: 3px; }
.co-fila-detalle { display: block; font-size: 13px; line-height: 21px; color: var(--text-secondary); }
.co-bloq { display: inline-flex; align-items: center; gap: var(--space-1); font-size: 12px; font-weight: 400; color: var(--text-secondary); white-space: nowrap; }
.co-bloq svg { color: var(--danger-alerta); }
.co-fila-menu { flex: 0 0 36px; margin-right: -9px; }

/* La funda: el lugar del documento, vacío o lleno. */
.co-funda {
    display: flex; align-items: center; gap: var(--space-2); flex: 0 0 232px; min-width: 0; height: 38px; padding: 0 var(--space-3);
    border: 1px dashed color-mix(in srgb, var(--text-muted) 60%, transparent); border-radius: var(--radius-md); background: none;
    font-family: inherit; font-size: 13px; color: var(--accent-text); cursor: pointer;
    transition: background var(--transition-fast), border-color var(--transition-fast);
}
.co-funda:hover:not(:disabled) { border-color: var(--accent); background: var(--accent-tint); }
.co-funda:disabled { color: var(--text-secondary); cursor: default; }
.co-funda.is-llena { border: 1px solid transparent; background: var(--surface-elevated); color: var(--text-primary); }
.co-funda.is-llena:hover { border-color: var(--surface-border); background: var(--surface-hover); }
.co-funda.is-llena svg { flex-shrink: 0; color: var(--success-apagado); }
.co-funda.is-llena span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.co-funda--skel { border-style: solid; border-color: transparent; background: var(--surface-elevated); }
.co-funda-nota { flex: 0 0 232px; padding: 0 calc(var(--space-3) + 1px); font-size: 13px; color: var(--text-secondary); }

.co-vacio, .co-ademas { margin: 0; font-size: var(--text-sm); color: var(--text-secondary); }
.co-ademas .co-enlace { padding: 0; font-size: inherit; }

/* La repisa de guardar */
.co-estado { display: flex; align-items: center; gap: var(--space-2); flex: 1; min-width: 0; margin: 0; font-size: var(--text-sm); color: var(--text-secondary); }
.co-estado svg { flex-shrink: 0; }
.co-estado.is-pendiente { font-weight: 500; color: var(--text-primary); }
.co-estado.is-pendiente::before { content: ''; flex-shrink: 0; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); }
.co-estado.is-guardado svg { color: var(--success-apagado); }
.co-estado.is-error { color: var(--danger-alerta); }
.co-cerrar { display: inline-flex; padding: 6px; border: none; border-radius: var(--radius-sm); background: none; color: inherit; cursor: pointer; }
/* Alineada con el contenido: el relleno de .main-content más el de .page-content. */
.co-repisa .ui-form-page-actions-inner { padding: 0 calc(2 * var(--space-6)); }
.co-repisa .btn { flex-shrink: 0; }

/* Ventanas y panel del ítem */
.co-section-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; padding-bottom: 9px; border-bottom: 1px solid var(--surface-border); }
.co-section-title { margin: 0; font-size: 14px; font-weight: 600; color: var(--text-primary); }
.co-section-hint { margin: 0; flex: 1 1 320px; font-size: 12px; line-height: 1.5; color: var(--text-secondary); }
.co-count { font-size: 13px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
.co-hint { display: block; margin-top: 4px; font-size: 12px; line-height: 1.5; color: var(--text-secondary); }
.co-mono { font-family: var(--font-mono); }
.co-quienes { margin: 12px 0 0; padding: 0; list-style: none; font-size: 14px; line-height: 1.5; color: var(--text-primary); }
.co-quienes li { padding: 8px 0; border-top: 1px solid var(--surface-border); }
.co-quienes li:last-child { border-bottom: 1px solid var(--surface-border); }
.co-icon-btn {
    display: flex; align-items: center; justify-content: center; flex-shrink: 0;
    width: 30px; height: 30px; padding: 0; border: none; border-radius: 6px;
    background: none; color: var(--text-muted); cursor: pointer;
    transition: background var(--transition-fast), color var(--transition-fast);
}
.co-icon-btn:hover:not(:disabled) { background: var(--surface-hover); color: var(--text-primary); }
.co-icon-btn.danger:hover:not(:disabled) { color: var(--danger-alerta); }
.co-icon-btn--borde { width: 38px; height: 38px; border: 1px solid var(--surface-border); color: var(--text-primary); }

/* Modales de confirmación */
.co-aviso {
    display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px;
    border-radius: var(--radius-md); background: var(--surface-hover); font-size: var(--text-sm); line-height: 1.5;
}
.co-aviso svg { flex-shrink: 0; margin-top: 3px; color: var(--danger-alerta); }

/* Panel lateral del ítem */
.co-editor { display: flex; flex-direction: column; gap: 18px; padding: var(--space-2) 0; }
.co-editor .form-group { margin-bottom: 0; }
.co-editor-fila { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.co-editor-fila--codigo { grid-template-columns: minmax(0, 1fr) 150px; }
.co-check { align-items: flex-start; padding: 10px 12px; cursor: pointer; }
.co-check .custom-checkbox { margin-top: 1px; }
.co-check-titulo { display: block; font-size: 13.5px; font-weight: 500; color: var(--text-primary); }
.co-check .co-hint { margin-top: 2px; }

.co-matriz { display: flex; flex-direction: column; }
.co-matriz .co-section-head { margin-bottom: 10px; }
.co-matriz-filas { display: flex; flex-direction: column; gap: 8px; }
.co-matriz-fila { display: flex; align-items: center; gap: 10px; }
.co-matriz-fila .form-input { flex: 1; min-width: 0; }
.co-critico { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; color: var(--text-primary); white-space: nowrap; cursor: pointer; }
.co-matriz-nuevo { display: flex; gap: 8px; margin-top: 10px; }
.co-matriz-nuevo .form-input { flex: 1; min-width: 0; border-style: dashed; }

@media (max-width: 960px) {
  .co-layout { grid-template-columns: minmax(0, 1fr); gap: var(--space-6); }
  .co-lateral { position: static; max-height: none; gap: var(--space-3); }
  .co-indice { display: none; }
  .co-selector { display: flex; align-items: center; gap: var(--space-2); }
  .co-selector > :first-child { flex: 1; min-width: 0; }
}
@media (max-width: 1024px) {
  .co-repisa .ui-form-page-actions-inner { padding: 0 calc(var(--space-4) + var(--space-6)); }
}
@media (max-width: 768px) {
  .co-repisa .ui-form-page-actions-inner { padding: 0 calc(var(--space-4) + var(--space-2)); }
}
@media (max-width: 480px) {
  .co-repisa .ui-form-page-actions-inner { padding: 0 calc(var(--space-3) + var(--space-2)); }
}
@media (max-width: 640px) {
  .co-cabeza-linea { gap: var(--space-1); }
  .co-nombre { font-size: 22px; }
  .co-agregar { width: 36px; height: 36px; padding: 0; justify-content: center; }
  .co-agregar span { display: none; }
  .co-fila { display: grid; grid-template-columns: minmax(0, 1fr) 36px; gap: var(--space-2) var(--space-2); }
  .co-fila-menu { grid-area: 1 / 2; align-self: start; margin-top: -6px; }
  .co-funda, .co-funda-nota { grid-column: 1 / -1; }
  .co-funda { height: 44px; }
  .co-funda-nota { padding: 0; }
  .co-avance { flex-wrap: wrap; gap: var(--space-2); }
  .co-avance-barra { flex: 1 0 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .co-avance-barra > span { transition: none; }
}
@media (max-width: 560px) {
  .co-editor-fila, .co-editor-fila--codigo { grid-template-columns: minmax(0, 1fr); }
}
`;
