import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { mensajeDeError } from '../api/client';
import { plural } from '../utils/plural';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
    FiBriefcase, FiShield, FiTag, FiPlus, FiTrash2, FiSave, FiLock,
    FiUpload, FiX, FiUsers, FiAlertTriangle, FiChevronRight,
    FiCheck, FiFile, FiFileText, FiEye, FiEdit3, FiHeart, FiSearch, FiList,
    FiMapPin, FiCalendar, FiClipboard, FiFolder,
} from 'react-icons/fi';
import type { IconType } from 'react-icons';
import CatalogosActividad from './CatalogosActividad';
import Papelera from '../components/papelera/Papelera';
import { LuHardHat } from 'react-icons/lu';
import {
    AlertBanner, Modal, Select, PageHeader, CollectionView,
    SgsstSkeleton, EstructuraPreventivaSkeleton, CompletitudFufSkeleton,
} from '../components/ui';
import type { CollectionMode } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useBrand, DEFAULT_PRIMARY_COLOR } from '../context/BrandContext';
import { SUGGESTED_COLORS } from '../utils/identidadEmpresa';
import { MIN_NOMBRE_EMPRESA, nombreEmpresaValido } from '../utils/nombreEmpresa';
import LogoModos from '../components/LogoModos';
import type { LogosValor } from '../components/LogoModos';
import { useToast } from '../context/ToastContext';
import { tenantsApi, type Tenant, type TenantRole, type TenantCargo, type PersonasPorCargo } from '../api/tenants.api';
import { claveCargo } from '../utils/ds44';
import { eppApi, CERTIFICADO_TIPO_LABEL, type EppElemento, type EppAdjunto, type CertificadoTipo } from '../api/epp.api';
import { uploadsApi } from '../api/uploads.api';
import { personasApi } from '../api/personas.api';
import { authApi } from '../api/auth.api';
import type { PersonaResponse } from '../api/types';
import { PERMISSION_GROUPS, ALL_PERMISSION_KEYS, PERMISSIONS, type PermissionGroup } from '../permissions';
import DocumentPreviewModal from '../components/DocumentPreviewModal';
import EstructuraPreventivaPanel from '../components/EstructuraPreventivaPanel';
import CompletitudFufPanel from '../components/CompletitudFufPanel';
import SgsstPanel from '../components/SgsstPanel';
import OrganizacionesSindicales from '../components/OrganizacionesSindicales';
import SolicitudesTitularesPanel from '../components/gobernanza/SolicitudesTitularesPanel';
import LotesSupresionPanel from '../components/gobernanza/LotesSupresionPanel';
import AuditoriaPanel from '../components/gobernanza/AuditoriaPanel';
import { AMBITO } from '../utils/estructuraPreventiva';

// ── Helpers ──────────────────────────────────────────────────────────────────
const normalize = (s: string) =>
    String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

const slug = (s: string) =>
    normalize(s).replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');


const isAdminRole = (r: { id?: string; nombre?: string }) =>
    r.id === 'admin' || ['admin', 'administrador'].includes(normalize(r.nombre || ''));

// Una persona pertenece a un rol si su `rol` coincide con el id o el nombre del rol.
const personaEnRol = (p: PersonaResponse, r: { id?: string; nombre?: string }) =>
    normalize(p.rol) === normalize(r.id || '') || normalize(p.rol) === normalize(r.nombre || '');

const personaActiva = (p: PersonaResponse) => p.estado !== 'desvinculado';

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!m) return null;
    return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
}

// Luminancia relativa (WCAG) y ratio de contraste contra blanco — para validar
// que el texto blanco sobre el color de marca sea legible (botones, banners).
function relativeLuminance({ r, g, b }: { r: number; g: number; b: number }): number {
    const ch = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

// La franja institucional del header (--cchc-navy) es el color de marca oscurecido.
// El factor debe coincidir con `darken(0.22)` de BrandContext.applyPrimaryColor.
const NAVY_DARKEN = 0.22;

function darkenHex(hex: string, t: number): string | null {
    const rgb = hexToRgb(hex);
    if (!rgb) return null;
    const ch = (n: number) => Math.max(0, Math.min(255, Math.round(n * t))).toString(16).padStart(2, '0');
    return `#${ch(rgb.r)}${ch(rgb.g)}${ch(rgb.b)}`;
}

function contrastVsWhite(hex: string): number | null {
    const rgb = hexToRgb(hex);
    if (!rgb) return null;
    const l = relativeLuminance(rgb);
    return (1 + 0.05) / (l + 0.05);
}

interface RoleDraft { _id: string; id: string; nombre: string; descripcion: string; permisos: string[]; locked?: boolean; tipo?: string | null; protegido?: boolean; }

type TabKey = 'identidad' | 'ds44' | 'roles' | 'cargos' | 'catalogos' | 'epp' | 'salud' | 'datos' | 'supresiones' | 'auditoria' | 'papelera';

export default function MiEmpresa() {
    const { user, hasPermission, updateUser } = useAuth();
    const { setLogo, setPrimaryColor } = useBrand();
    const { toast } = useToast();
    const tenantId = (user as any)?.tenantId as string | undefined;

    const can = {
        identidad: hasPermission(PERMISSIONS.EMPRESA_IDENTIDAD),
        roles: hasPermission(PERMISSIONS.EMPRESA_ROLES),
        cargos: hasPermission(PERMISSIONS.EMPRESA_CARGOS),
        catalogos: hasPermission(PERMISSIONS.CARGOS_GESTIONAR),
        epp: hasPermission(PERMISSIONS.EMPRESA_EPP),
        salud: hasPermission(PERMISSIONS.EMPRESA_FICHA_SALUD),
        datos: hasPermission(PERMISSIONS.EMPRESA_DERECHOS_TITULARES),
        supresiones: hasPermission(PERMISSIONS.EMPRESA_SUPRESION_DATOS),
        auditoria: hasPermission(PERMISSIONS.EMPRESA_AUDITORIA),
        papelera: hasPermission(PERMISSIONS.EMPRESA_VER) && (
            (hasPermission(PERMISSIONS.INCIDENTES_ELIMINAR) && hasPermission(PERMISSIONS.INCIDENTES_HISTORIAL))
            || [PERMISSIONS.REPOSITORIO_SUBIR, PERMISSIONS.OBRA_SUBIR_DOCUMENTOS, PERMISSIONS.ENCUESTAS_ELIMINAR].some((p) => hasPermission(p))
        ),
    };
    const tabs: { key: TabKey; label: string; icon: any }[] = [
        ...(can.identidad ? [{ key: 'identidad' as const, label: 'Identidad', icon: FiBriefcase }] : []),
        ...(can.identidad ? [{ key: 'ds44' as const, label: 'DS44', icon: FiFileText }] : []),
        ...(can.roles ? [{ key: 'roles' as const, label: 'Roles y permisos', icon: FiShield }] : []),
        ...(can.cargos ? [{ key: 'cargos' as const, label: 'Cargos', icon: FiTag }] : []),
        ...(can.catalogos ? [{ key: 'catalogos' as const, label: 'Catálogos', icon: FiList }] : []),
        ...(can.epp ? [{ key: 'epp' as const, label: 'EPP', icon: LuHardHat }] : []),
        ...(can.salud ? [{ key: 'salud' as const, label: 'Ficha de salud', icon: FiHeart }] : []),
        ...(can.datos ? [{ key: 'datos' as const, label: 'Datos personales', icon: FiLock }] : []),
        ...(can.supresiones ? [{ key: 'supresiones' as const, label: 'Supresiones', icon: FiTrash2 }] : []),
        ...(can.auditoria ? [{ key: 'auditoria' as const, label: 'Auditoría', icon: FiEye }] : []),
        ...(can.papelera ? [{ key: 'papelera' as const, label: 'Papelera', icon: FiTrash2 }] : []),
    ];
    // `?tab=ds44` deja enlazar directo a una pestaña (p. ej. desde el repositorio DS 44).
    const [searchParams, setSearchParams] = useSearchParams();
    const tabPedida = searchParams.get('tab');
    const [tab, setTab] = useState<TabKey>(
        tabs.find((t) => t.key === tabPedida)?.key ?? tabs[0]?.key ?? 'identidad');
    // La acción principal de EPP vive en el encabezado; el modal, en la pestaña.
    const [eppNuevo, setEppNuevo] = useState(0);

    const [tenant, setTenant] = useState<Tenant | null>(null);
    const [personas, setPersonas] = useState<PersonaResponse[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');

    useEffect(() => {
        if (!tenantId) { setLoading(false); return; }
        let alive = true;
        Promise.all([tenantsApi.get(tenantId), personasApi.list(tenantId)])
            .then(([tRes, pRes]) => {
                if (!alive) return;
                if (tRes.success && tRes.data) setTenant(tRes.data);
                else setLoadError(tRes.error || 'No se pudo cargar la empresa');
                if (pRes.success && pRes.data) setPersonas(pRes.data.personas);
            })
            .catch(() => alive && setLoadError('Error de conexión al cargar la empresa'))
            .finally(() => alive && setLoading(false));
        return () => { alive = false; };
    }, [tenantId]);

    if (!tenantId) {
        return <div style={{ padding: 24 }}><AlertBanner variant="error" message="No hay una empresa asociada a tu sesión." /></div>;
    }

    return (
        <div className="mi-empresa-page" style={{ padding: '0 24px 40px' }}>
            {/* Las secciones de la empresa son pestañas del encabezado, como en
                el resto de páginas con contenido alternable. */}
            <PageHeader
                banner
                title="Mi Empresa"
                description="Identidad, DS44, roles, cargos, catálogos de actividades, elementos de protección, ficha de salud y papelera de la empresa."
                tabs={tabs.map((t) => {
                    const Icon = t.icon;
                    return { id: t.key, label: t.label, icon: <Icon size={15} /> };
                })}
                activeTab={tab}
                onTabChange={(id) => { setTab(id as TabKey); setSearchParams({ tab: id }, { replace: true }); }}
                tabsLabel="Secciones de la empresa"
                actions={
                    tab === 'cargos' && can.cargos ? (
                        <Link to="/cargos-onboarding" className="btn btn-primary">
                            <FiUsers size={15} /> Onboarding por cargo
                        </Link>
                    ) : tab === 'epp' && can.epp ? (
                        <button className="btn btn-primary" onClick={() => setEppNuevo((n) => n + 1)}>
                            <FiPlus size={15} /> Nuevo elemento
                        </button>
                    ) : undefined
                }
            />

            {loadError && <AlertBanner variant="error" message={loadError} onDismiss={() => setLoadError('')} />}

            {/* Mientras llega la empresa, cada pestaña que depende de ella muestra su
                esqueleto. Cargos y EPP no la necesitan: arrancan su propia carga
                en paralelo y se encargan de su esqueleto. */}
            {loading && tab === 'identidad' && can.identidad && <IdentidadSkeleton />}
            {loading && tab === 'ds44' && can.identidad && <Ds44Skeleton />}
            {loading && tab === 'roles' && can.roles && <RolesSkeleton />}
            {loading && tab === 'salud' && can.salud && <FichaSaludSkeleton />}

            {!loading && tab === 'identidad' && can.identidad && tenant && (
                <IdentidadTab
                    tenant={tenant}
                    personas={personas}
                    onSaved={(t) => setTenant(t)}
                    brand={{ setLogo, setPrimaryColor }}
                    auth={{ user, updateUser }}
                    toast={toast}
                />
            )}
            {!loading && tab === 'ds44' && can.identidad && tenant && (
                <Ds44Tab tenant={tenant} personaId={user?.personaId || null} />
            )}
            {!loading && tab === 'roles' && can.roles && tenant && (
                <RolesTab
                    tenantId={tenantId}
                    tenant={tenant}
                    personas={personas}
                    setPersonas={setPersonas}
                    onSaved={(t) => setTenant(t)}
                    toast={toast}
                />
            )}
            {tab === 'cargos' && can.cargos && (
                <CargosTab
                    tenantId={tenantId}
                />
            )}
            {tab === 'catalogos' && can.catalogos && <CatalogosActividad />}
            {tab === 'epp' && can.epp && (
                <EppTab tenantId={tenantId} toast={toast} nuevo={eppNuevo} />
            )}
            {!loading && tab === 'salud' && can.salud && tenant && (
                <FichaSaludTab tenant={tenant} onSaved={(t) => setTenant(t)} toast={toast} />
            )}
            {tab === 'datos' && can.datos && <SolicitudesTitularesPanel puedeSuprimir={can.supresiones} />}
            {tab === 'supresiones' && can.supresiones && <LotesSupresionPanel />}
            {tab === 'auditoria' && can.auditoria && <AuditoriaPanel />}
            {!loading && tab === 'papelera' && can.papelera && <Papelera personas={personas} />}

            <style>{styles}</style>
        </div>
    );
}

// ── Ficha de salud ────────────────────────────────────────────────────────────
//
// Encender la Ficha Básica de Salud es decidir que se recolectan datos de salud
// de todo el plantel, y la empresa tiene que poder demostrar que lo decidió. Por
// eso el registro no se edita desde acá: lo escribe el backend con la persona y
// la hora de la sesión, y aquí solo se muestra.
function FichaSaludTab({ tenant, onSaved, toast }: {
    tenant: Tenant;
    onSaved: (t: Tenant) => void;
    toast: ReturnType<typeof useToast>['toast'];
}) {
    const [pendiente, setPendiente] = useState<boolean | null>(null);
    const [saving, setSaving] = useState(false);
    const [err, setErr] = useState('');

    const habilitada = tenant.fichaSaludHabilitada === true;
    const historial = [...(tenant.fichaSaludHistorial || [])].reverse();

    const fecha = (iso: string) => new Date(iso).toLocaleString('es-CL', {
        timeZone: 'America/Santiago', dateStyle: 'long', timeStyle: 'short',
    });

    const aplicar = async () => {
        if (pendiente === null) return;
        setSaving(true);
        setErr('');
        try {
            const res = await tenantsApi.setFichaSalud(tenant.tenantId, pendiente);
            if (res.success && res.data) {
                onSaved(res.data.tenant);
                toast.success(pendiente ? 'Ficha Básica de Salud habilitada' : 'Ficha Básica de Salud deshabilitada');
                setPendiente(null);
            } else {
                setErr(res.error || 'No se pudo guardar el cambio.');
            }
        } catch {
            setErr('Error de conexión al guardar el cambio.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="me-stack">
            {err && <AlertBanner variant="error" message={err} onDismiss={() => setErr('')} />}

            <section className="me-section">
                <div className="me-section-head">
                    <h3 className="me-section-title">Ficha Básica de Salud</h3>
                    <p className="me-section-hint">
                        Cuestionario de antecedentes de salud para cada persona de la empresa. Se
                        envía a todo el plantel y se mantiene al día con las altas nuevas.
                    </p>
                </div>
                <div className="me-fs-estado">
                    <span className={`me-pill ${habilitada ? 'ok' : ''}`}>
                        <span className="me-pill-dot" aria-hidden="true" />
                        {habilitada ? 'Habilitada' : 'Deshabilitada'}
                    </span>
                    <p className="me-fs-estado-texto">
                        {habilitada
                            ? 'Las personas de la empresa la reciben en Encuestas. Las respuestas se guardan cifradas.'
                            : 'No se recolectan datos de salud a través de esta ficha.'}
                    </p>
                    <button
                        className={`btn ${habilitada ? 'me-btn-alerta' : 'btn-primary'}`}
                        disabled={saving}
                        onClick={() => setPendiente(!habilitada)}
                    >
                        {habilitada ? 'Deshabilitar' : 'Habilitar'}
                    </button>
                </div>
            </section>

            <section className="me-section">
                <div className="me-section-head">
                    <h3 className="me-section-title">Historial</h3>
                    <p className="me-section-hint">
                        Quién la habilitó o deshabilitó, y cuándo. Lo registra el sistema y no se
                        puede editar.
                    </p>
                </div>
                {historial.length === 0 ? (
                    <p className="me-field-hint">Nunca se ha habilitado.</p>
                ) : (
                    <ol className="me-fs-historial">
                        {historial.map((e, i) => (
                            <li key={`${e.en}-${i}`} className="me-fs-evento">
                                {e.habilitada
                                    ? <FiCheck size={15} className="me-fs-icono ok" aria-hidden="true" />
                                    : <FiX size={15} className="me-fs-icono" aria-hidden="true" />}
                                <span className="me-fs-quien">
                                    {e.habilitada ? 'Habilitada' : 'Deshabilitada'} por{' '}
                                    <strong>{e.nombre || 'una persona sin nombre registrado'}</strong>
                                </span>
                                <time className="me-fs-cuando" dateTime={e.en}>{fecha(e.en)}</time>
                            </li>
                        ))}
                    </ol>
                )}
            </section>

            <Modal
                isOpen={pendiente !== null}
                onClose={() => !saving && setPendiente(null)}
                title={pendiente ? 'Habilitar la Ficha Básica de Salud' : 'Deshabilitar la Ficha Básica de Salud'}
                subtitle={tenant.nombre}
                icon={pendiente ? <FiHeart size={20} /> : <FiAlertTriangle size={20} />}
                footer={
                    <>
                        <button className="btn btn-secondary" disabled={saving} onClick={() => setPendiente(null)}>Cancelar</button>
                        <button className="btn btn-primary" disabled={saving} onClick={aplicar}>
                            {saving ? 'Guardando…' : pendiente ? 'Habilitar' : 'Deshabilitar'}
                        </button>
                    </>
                }
            >
                {pendiente ? (
                    <p className="me-fs-modal-texto">
                        Todas las personas de la empresa van a recibir la ficha en Encuestas, y las
                        que se incorporen después también. La decisión queda registrada a tu nombre,
                        con la fecha y la hora.
                    </p>
                ) : (
                    <p className="me-fs-modal-texto">
                        La ficha deja de enviarse a las altas nuevas. Lo ya respondido se conserva:
                        deshabilitarla no borra datos de salud. La decisión queda registrada a tu
                        nombre, con la fecha y la hora.
                    </p>
                )}
            </Modal>
        </div>
    );
}

// ── Identidad ─────────────────────────────────────────────────────────────────
// ── DS 44 ─────────────────────────────────────────────────────────────────────
//
// Lo que la entidad empleadora debe acreditar ante la fiscalización del DS 44.
// Antes vivía en Identidad, que es solo personalización (nombre, logo y color).
function Ds44Tab({ tenant, personaId }: { tenant: Tenant; personaId: string | null }) {
    const navigate = useNavigate();
    return (
        <div className="me-identity me-identity--solo">
            <div className="me-stack">
                {/* Art. 57 inc. 2: las organizaciones sindicales son destinatarias
                    del Reglamento Interno. Va acá y no en el repositorio porque es
                    un dato de la empresa, no del documento. */}
                <section className="me-section">
                    <div className="me-section-head">
                        <h3 className="me-section-title">Organizaciones sindicales</h3>
                        <p className="me-section-hint">
                            A quiénes hay que remitir el Reglamento Interno además de las personas
                            trabajadoras y del comité. Si no hay ninguna, declararlo evita que el
                            requisito quede pendiente sin forma de cerrarse.
                        </p>
                    </div>
                    {tenant?.tenantId ? (
                        <OrganizacionesSindicales
                            tenantId={tenant.tenantId}
                            reglas={tenant.reglas}
                            personaId={personaId}
                        />
                    ) : null}
                </section>

                {/* Art. 22: el SGSST es de la entidad empleadora, no de cada obra,
                    así que vive acá y no en la obra. Va antes que la estructura
                    preventiva porque ésta es uno de sus cinco componentes. */}
                <section className="me-section">
                    <div className="me-section-head">
                        <h3 className="me-section-title">Sistema de Gestión de Seguridad y Salud en el Trabajo</h3>
                        <p className="me-section-hint">
                            Los cinco componentes que el Art. 22 exige como contenido mínimo.
                            Tres se acreditan con un documento propio; los otros dos se
                            acreditan en su módulo y aquí solo se enlazan.
                        </p>
                    </div>
                    {tenant?.tenantId ? (
                        <SgsstPanel
                            tenantId={tenant.tenantId}
                            onIrA={(enlace) => {
                                if (enlace === 'estructura-preventiva') {
                                    document.getElementById('estructura-preventiva')
                                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                                } else {
                                    navigate('/documents-repository');
                                }
                            }}
                        />
                    ) : null}
                </section>

                {/* Estructura preventiva (DS 44 Arts. 23, 50, 65, 66). No bloquea nada:
                    muestra qué corresponde según la dotación de la entidad y deja
                    constituir también lo que no es obligatorio, como voluntario. */}
                <section className="me-section" id="estructura-preventiva">
                    <div className="me-section-head">
                        <h3 className="me-section-title">Estructura preventiva</h3>
                        <p className="me-section-hint">
                            Órganos que corresponden a la entidad empleadora según su dotación.
                            El comité paritario y el delegado de cada obra se gestionan en la obra.
                        </p>
                    </div>
                    {tenant?.tenantId ? (
                        <EstructuraPreventivaPanel
                            tenantId={tenant.tenantId}
                            ambito={AMBITO.EMPRESA}
                            onConstituir={(tipo) => navigate(`/estructura/constituir?ambito=empresa&tipo=${tipo}`)}
                            onVerOrgano={(organoId) => navigate(`/estructura/organos/${organoId}`)}
                            onVerObra={(obraId) => navigate(`/obras/${obraId}`)}
                        />
                    ) : null}
                </section>

                {/* Completitud del FUF a nivel entidad empleadora. El porcentaje se
                    calcula sobre los requisitos EXIGIBLES: lo que no aplica sale del
                    denominador en vez de penalizar. */}
                <section className="me-section">
                    <div className="me-section-head">
                        <h3 className="me-section-title">Cumplimiento del Formulario Único de Fiscalización</h3>
                        <p className="me-section-hint">
                            Estado de los requisitos que cubre el módulo de estructura preventiva.
                        </p>
                    </div>
                    {tenant?.tenantId ? (
                        <CompletitudFufPanel tenantId={tenant.tenantId} ambito={AMBITO.EMPRESA} />
                    ) : null}
                </section>
            </div>
        </div>
    );
}

function IdentidadTab({ tenant, personas, onSaved, brand, auth, toast }: {
    tenant: Tenant;
    personas: PersonaResponse[];
    onSaved: (t: Tenant) => void;
    brand: { setLogo: (l: string | null, o?: string | null) => void; setPrimaryColor: (c: string) => void };
    auth: { user: any; updateUser: (u: any) => void };
    toast: ReturnType<typeof useToast>['toast'];
}) {
    const [nombre, setNombre] = useState(tenant.nombre || '');
    const [color, setColor] = useState(tenant.preferencias?.colorPrimario || DEFAULT_PRIMARY_COLOR);
    // Logos: lo guardado llega presignado vía branding; uno nuevo es un data URL.
    const logosGuardados = (): LogosValor => ({
        mismo: !auth.user?.branding?.logoOscuroUrl,
        claro: auth.user?.branding?.logoUrl || null,
        oscuro: auth.user?.branding?.logoOscuroUrl || null,
    });
    const [logos, setLogos] = useState<LogosValor>(logosGuardados);
    const [saving, setSaving] = useState(false);
    const [err, setErr] = useState('');

    const [repLegalId, setRepLegalId] = useState(tenant.reglas?.representanteLegal?.personaId || '');
    const [savingRepLegal, setSavingRepLegal] = useState(false);

    // Se guarda al elegir, no al enviar el formulario: es un solo campo y el botón
    // de abajo es el de la identidad visual (nombre, color, logo).
    const guardarRepLegal = async (personaId: string) => {
        const anterior = repLegalId;
        setRepLegalId(personaId);
        setSavingRepLegal(true);
        try {
            const persona = personas.find((p) => p.personaId === personaId);
            const res = await tenantsApi.updateRepresentanteLegal(
                tenant.tenantId,
                personaId
                    ? {
                        personaId,
                        nombre: persona ? `${persona.nombre} ${persona.apellido || ''}`.trim() : null,
                    }
                    : null,
            );
            if (res.success && res.data) {
                onSaved(res.data.tenant);
                // Designarlo le asigna lo que tiene que firmar (el Programa de
                // Trabajo Preventivo de cada obra). Se dice, para que no parezca
                // que no pasó nada.
                const asignados = res.data.firmasRepresentante?.asignados || 0;
                toast.success(!personaId
                    ? 'Representante legal quitado.'
                    : asignados > 0
                        ? `Representante legal designado. Se le pidió firmar ${plural(asignados, 'documento', 'documentos')}; los verá en "Mis firmas".`
                        : 'Representante legal designado.');
            } else {
                setRepLegalId(anterior);
                toast.error(res.error || 'No se pudo guardar el representante legal.');
            }
        } catch {
            setRepLegalId(anterior);
            toast.error('Error de conexión al guardar el representante legal.');
        } finally {
            setSavingRepLegal(false);
        }
    };

    const rgb = hexToRgb(color);
    const colorValido = !!rgb;

    // Qué mandar al servidor por cada logo: un data URL si es nuevo, '' si se
    // quitó, nada si sigue igual. Con "mismo logo" no hay variante oscura.
    const cambioLogo = (actual: string | null, guardado: string | null) =>
        actual === guardado ? undefined
            : actual?.startsWith('data:') ? actual : (!actual && guardado ? '' : undefined);
    const guardados = logosGuardados();
    const oscuroFinal = logos.mismo ? null : logos.oscuro;
    const logoBase64 = cambioLogo(logos.claro, guardados.claro);
    const logoOscuroBase64 = cambioLogo(oscuroFinal, guardados.oscuro);

    const dirty = nombre.trim() !== (tenant.nombre || '')
        || color.toLowerCase() !== (tenant.preferencias?.colorPrimario || DEFAULT_PRIMARY_COLOR).toLowerCase()
        || logoBase64 !== undefined || logoOscuroBase64 !== undefined;

    const descartar = () => {
        setNombre(tenant.nombre || '');
        setColor(tenant.preferencias?.colorPrimario || DEFAULT_PRIMARY_COLOR);
        setLogos(logosGuardados());
        setErr('');
    };

    const save = async () => {
        if (!nombre.trim()) { setErr('La razón social no puede quedar vacía.'); return; }
        if (!nombreEmpresaValido(nombre)) { setErr(`La razón social debe tener al menos ${MIN_NOMBRE_EMPRESA} caracteres.`); return; }
        if (!colorValido) { setErr('El color principal no es un hexadecimal válido (ej. #006edc).'); return; }
        setSaving(true); setErr('');
        try {
            const res = await tenantsApi.updateBranding(tenant.tenantId, {
                nombre: nombre.trim(), colorPrimario: color, logoBase64, logoOscuroBase64,
            });
            if (res.success && res.data) {
                // Aplicar identidad en vivo y reflejarla en la sesión. Si el logo
                // no se tocó, se deja el que ya está en el encabezado: antes un
                // `null` aquí lo borraba hasta recargar (H-09).
                const quitoLogo = logoBase64 === '';
                const claroFinal = logos.claro || (quitoLogo ? null : guardados.claro);
                brand.setPrimaryColor(color);
                if (claroFinal || quitoLogo) brand.setLogo(claroFinal, oscuroFinal);
                auth.updateUser({
                    branding: {
                        ...(auth.user?.branding || {}),
                        colorPrimario: color,
                        logoUrl: claroFinal,
                        logoOscuroUrl: oscuroFinal,
                    },
                });
                onSaved(res.data.tenant);
                toast.success('Identidad de la empresa actualizada.');
                // Un logo nuevo queda como data URL en memoria: se cambia por la
                // URL firmada del servidor, que es la que sobrevive al recargar.
                if (logoBase64 || logoOscuroBase64) {
                    const token = localStorage.getItem('auth_token');
                    const me = token ? await authApi.me(token).catch(() => null) : null;
                    const branding = (me?.data?.user as { branding?: { logoUrl?: string | null; logoOscuroUrl?: string | null; colorPrimario?: string | null } } | undefined)?.branding;
                    if (branding?.logoUrl) {
                        brand.setLogo(branding.logoUrl, branding.logoOscuroUrl || null);
                        auth.updateUser({ branding: { ...(auth.user?.branding || {}), ...branding, colorPrimario: color } });
                        setLogos({ mismo: !branding.logoOscuroUrl, claro: branding.logoUrl, oscuro: branding.logoOscuroUrl || null });
                    }
                }
            } else {
                setErr(res.error || 'No se pudo guardar la identidad.');
            }
        } catch { setErr('Error de conexión al guardar.'); }
        finally { setSaving(false); }
    };

    const ratio = colorValido ? contrastVsWhite(color) : null;
    const contrasteOk = ratio != null && ratio >= 4.5;
    const tint = rgb ? `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.12)` : 'var(--surface-hover)';
    const navy = (colorValido && darkenHex(color, NAVY_DARKEN)) || 'var(--cchc-navy)';

    return (
        <div className="me-identity">
            <div className="me-stack">
                <section className="me-section">
                    <div className="me-section-head">
                        <h3 className="me-section-title">Datos de la empresa</h3>
                        <p className="me-section-hint">El nombre con el que tu empresa aparece en la plataforma y en los documentos.</p>
                    </div>
                    <div className="me-datos">
                        <div className="form-group me-datos-nombre">
                            <label className="form-label" htmlFor="me-nombre">Razón social</label>
                            <input id="me-nombre" className="form-input" value={nombre}
                                onChange={(e) => setNombre(e.target.value)} placeholder="Constructora Demo SpA" />
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="me-rut">RUT</label>
                            <div className="me-field-locked">
                                <input id="me-rut" className="form-input" value={tenant.rutEmpresa} disabled readOnly
                                    title="El RUT no se puede modificar." />
                                <FiLock size={13} aria-hidden="true" />
                            </div>
                        </div>
                        {/* Representante legal (DS 44 Art. 8 inc. 1): aprueba el Programa de
                            Trabajo Preventivo y firma la Política SST. Se guarda solo, sin
                            depender del botón de identidad, porque es un dato normativo y no
                            de marca. */}
                        <div className="form-group me-datos-full">
                            <label className="form-label" htmlFor="me-repleg">Representante legal</label>
                            <select
                                id="me-repleg"
                                className="form-input"
                                value={repLegalId}
                                disabled={savingRepLegal}
                                onChange={(e) => guardarRepLegal(e.target.value)}
                            >
                                <option value="">Sin designar</option>
                                {personas.map((p) => (
                                    <option key={p.personaId} value={p.personaId}>
                                        {`${p.nombre} ${p.apellido || ''}`.trim()}{p.rut ? ` · ${p.rut}` : ''}
                                    </option>
                                ))}
                            </select>
                            <span className="me-field-hint">
                                Aprueba el Programa de Trabajo Preventivo (Art. 8) y firma la Política SST.
                                Sin designarlo, el programa no se puede aprobar. Se guarda al elegirlo.
                            </span>
                        </div>
                    </div>
                </section>

                <section className="me-section">
                    <div className="me-section-head">
                        <h3 className="me-section-title">Logo</h3>
                        <p className="me-section-hint">Reemplaza el nombre Build &amp; Serve en la barra superior.</p>
                    </div>
                    <LogoModos valor={logos} onChange={setLogos} onError={setErr} />
                </section>

                <section className="me-section">
                    <div className="me-section-head">
                        <h3 className="me-section-title">Color principal</h3>
                        <p className="me-section-hint">Se aplica a los botones, enlaces y elementos activos de toda la plataforma.</p>
                    </div>
                    <div className="me-color-row">
                        <button type="button" className="me-swatch" style={{ background: colorValido ? color : 'var(--surface-hover)' }}
                            onClick={() => document.getElementById('me-color-input')?.click()}
                            aria-label="Abrir el selector de color" />
                        <input id="me-color-input" type="color" className="me-color-native" tabIndex={-1}
                            value={colorValido ? color : DEFAULT_PRIMARY_COLOR} onChange={(e) => setColor(e.target.value)} />
                        <input className="form-input me-hex" value={color} maxLength={7} spellCheck={false}
                            aria-label="Código del color" onChange={(e) => setColor(e.target.value)} />
                        <span className="me-color-sep" aria-hidden="true" />
                        <div className="me-suggested-row" role="group" aria-label="Colores sugeridos">
                            {SUGGESTED_COLORS.map((s) => {
                                const active = color.toLowerCase() === s.hex.toLowerCase();
                                return (
                                    <button key={s.hex} type="button" title={s.label} aria-label={s.label}
                                        aria-pressed={active}
                                        className={`me-suggested-dot ${active ? 'active' : ''}`}
                                        style={{ background: s.hex }}
                                        onClick={() => setColor(s.hex)}>
                                        {active && <FiCheck size={12} aria-hidden="true" />}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </section>

                {err && <AlertBanner variant="error" message={err} onDismiss={() => setErr('')} />}
                {/* Fija al pie de la ventana: los cambios se hacen arriba y no hay que
                    bajar hasta el final del formulario para guardarlos. */}
                <div className={`me-save-bar${dirty ? ' dirty' : ''}`}>
                    <span className="me-field-hint">
                        {dirty && !saving ? 'Tienes cambios sin guardar.' : 'Razón social, logo y color se guardan con este botón.'}
                    </span>
                    <button className="btn btn-secondary" disabled={!dirty || saving} onClick={descartar}>
                        Descartar
                    </button>
                    <button className="btn btn-primary" disabled={!dirty || saving} onClick={save}>
                        {saving ? <div className="spinner" /> : <><FiSave /> Guardar identidad</>}
                    </button>
                </div>
            </div>

            {/* Fija bajo el header mientras se recorre el formulario: el logo y el
                color se editan arriba, pero se sigue viendo el resultado abajo. */}
            <aside className="me-preview">
                <span className="me-preview-eyebrow">Vista previa</span>

                {(['claro', 'oscuro'] as const).map((modo) => {
                    const logoModo = modo === 'claro' ? logos.claro : (logos.mismo ? logos.claro : logos.oscuro || logos.claro);
                    return (
                        <div className="me-mock-modo" key={modo}>
                            <span className="me-mock-modo-label">Modo {modo}</span>
                        <div className={`me-mock me-mock--${modo}`} aria-hidden="true">
                            <div className="me-mock-topbar" style={{ background: navy }}>
                                Cámara Chilena de la Construcción
                            </div>
                            <div className="me-mock-top">
                                {logoModo
                                    ? <img src={logoModo} alt="" className="me-mock-logo" />
                                    : <span className="me-mock-wordmark">Build<i>&amp;</i>Serve</span>}
                                <span className="me-mock-divider" />
                                <span className="me-mock-crumb">{nombre.trim() || 'Tu empresa'}</span>
                            </div>
                            <div className="me-mock-body">
                                <div className="me-mock-nav">
                                    <span className="me-mock-nav-item active"
                                        style={{ background: tint, borderColor: colorValido ? color : 'var(--surface-border)' }}>Obras</span>
                                    <span className="me-mock-nav-item">Personas</span>
                                    <span className="me-mock-nav-item">Documentos</span>
                                </div>
                                <div className="me-mock-lines">
                                    <span /><span /><span />
                                </div>
                                <div className="me-mock-actions">
                                    <span className="me-mock-btn" style={{ background: colorValido ? color : 'var(--surface-hover)' }}>
                                        Guardar
                                    </span>
                                    <span className="me-mock-link" style={{ color: colorValido ? color : 'var(--text-muted)' }}>
                                        Ver detalle
                                    </span>
                                </div>
                            </div>
                        </div>
                        </div>
                    );
                })}

                {ratio != null && (
                    <div className={`me-contrast ${contrasteOk ? 'ok' : 'warn'}`}>
                        {contrasteOk
                            ? <FiCheck size={15} aria-hidden="true" />
                            : <FiAlertTriangle size={15} aria-hidden="true" />}
                        <strong>{contrasteOk ? 'Buen contraste' : 'Contraste bajo'}</strong>
                    </div>
                )}
            </aside>
        </div>
    );
}

// ── Roles y permisos ────────────────────────────────────────────────────────
// Los mismos íconos con que cada módulo aparece en el menú lateral.
const ICONO_MODULO: Record<string, IconType> = {
    'Obras': FiMapPin,
    'Personas': FiUsers,
    'Repositorio': FiFileText,
    'Firma electrónica': FiEdit3,
    'Incidentes': FiAlertTriangle,
    'Encuestas': FiClipboard,
    'Actividades': FiCalendar,
    'Mi Empresa': FiBriefcase,
};

/** Firma comparable de un rol: el orden en que se marcaron los permisos no es un cambio. */
const firmaRol = (r: RoleDraft) =>
    JSON.stringify([r.id, r.nombre.trim(), r.descripcion.trim(), [...r.permisos].sort()]);

/**
 * Permisos de un rol, un módulo a la vez: el índice de módulos a la izquierda
 * y, a la derecha, solo los permisos del módulo elegido.
 */
function PermisosConsola({ permisos, onToggle, onToggleModulo }: {
    permisos: string[];
    onToggle: (key: string) => void;
    onToggleModulo: (keys: string[], on: boolean) => void;
}) {
    const [modulo, setModulo] = useState(PERMISSION_GROUPS[0].grupo);
    const panelId = useId();
    const activo = PERMISSION_GROUPS.find((g) => g.grupo === modulo) ?? PERMISSION_GROUPS[0];
    const marcadosDe = (g: PermissionGroup) => g.permisos.filter((p) => permisos.includes(p.key)).length;
    const marcados = marcadosDe(activo);
    const total = activo.permisos.length;
    const todos = marcados === total;

    return (
        <div className="me-consola">
            <nav className="me-consola-nav" aria-label="Módulos">
                {PERMISSION_GROUPS.map((g) => {
                    const Icono = ICONO_MODULO[g.grupo] ?? FiFolder;
                    const n = marcadosDe(g);
                    return (
                        <button key={g.grupo} type="button" className="me-consola-mod"
                            aria-current={g.grupo === activo.grupo ? 'true' : undefined}
                            aria-controls={panelId} onClick={() => setModulo(g.grupo)}>
                            <Icono size={15} aria-hidden="true" />
                            <span className="me-consola-mod-nombre">{g.grupo}</span>
                            <span className={`me-consola-mod-n${n === 0 ? ' vacio' : ''}`}
                                aria-label={`${n} de ${g.permisos.length} permisos`}>{n}/{g.permisos.length}</span>
                        </button>
                    );
                })}
            </nav>
            <div className="me-consola-panel" id={panelId} role="group" aria-label={`Permisos de ${activo.grupo}`}>
                <label className="me-permiso me-permiso--modulo">
                    <input type="checkbox" className="checkbox-input custom-checkbox" checked={todos}
                        ref={(el) => { if (el) el.indeterminate = marcados > 0 && !todos; }}
                        aria-label={`Todos los permisos de ${activo.grupo}`}
                        onChange={() => onToggleModulo(activo.permisos.map((p) => p.key), !todos)} />
                    <span className="me-permiso-label">{activo.grupo}</span>
                    <span className="me-permiso-nota">{todos ? 'Todos los permisos' : `${marcados} de ${total} permisos`}</span>
                </label>
                {activo.permisos.map((perm) => (
                    <label key={perm.key} className="me-permiso">
                        <input type="checkbox" className="checkbox-input custom-checkbox"
                            checked={permisos.includes(perm.key)} onChange={() => onToggle(perm.key)} />
                        <span className="me-permiso-label">{perm.label}</span>
                        {perm.nota && <span className="me-permiso-nota">{perm.nota}</span>}
                    </label>
                ))}
            </div>
        </div>
    );
}

function RolesTab({ tenantId, tenant, personas, setPersonas, onSaved, toast }: {
    tenantId: string;
    tenant: Tenant;
    personas: PersonaResponse[];
    setPersonas: React.Dispatch<React.SetStateAction<PersonaResponse[]>>;
    onSaved: (t: Tenant) => void;
    toast: ReturnType<typeof useToast>['toast'];
}) {
    const toDraft = (roles: TenantRole[]): RoleDraft[] => {
        const list = roles.map((r, i) => {
            const tipo = r.tipo || (isAdminRole(r) ? 'admin' : null);
            const locked = tipo === 'admin';
            return {
                _id: `r-${i}-${r.id || r.nombre}`,
                id: r.id || slug(r.nombre),
                tipo,
                // Roles con `tipo` son mínimos: no eliminables, descripción no editable.
                protegido: !!tipo,
                nombre: r.nombre,
                descripcion: r.descripcion || '',
                permisos: locked ? ALL_PERMISSION_KEYS : (r.permisos || []),
                locked,
            };
        });
        // Roles mínimos (protegidos) primero; el Administrador a la cabeza.
        return list.sort((a, b) => {
            if (a.locked !== b.locked) return a.locked ? -1 : 1;
            if (a.protegido !== b.protegido) return a.protegido ? -1 : 1;
            return 0;
        });
    };

    const [roles, setRoles] = useState<RoleDraft[]>(() => toDraft(tenant.roles || []));
    const [saving, setSaving] = useState(false);
    const [err, setErr] = useState('');
    const [reassign, setReassign] = useState<{ role: RoleDraft; affected: PersonaResponse[] } | null>(null);

    // Un solo rol abierto a la vez; al entrar, todos contraídos.
    const [abierto, setAbierto] = useState<string | null>(null);
    const filaAbierta = useRef<HTMLElement>(null);
    // Al abrir un rol se cierra el anterior y la lista se corre: la fila queda a la vista.
    useEffect(() => { filaAbierta.current?.scrollIntoView({ block: 'nearest' }); }, [abierto]);

    const baseline = useMemo(() => toDraft(tenant.roles || []).map(firmaRol), [tenant.roles]);
    const guardados = new Set(baseline);
    const dirty = roles.length !== baseline.length || roles.some((r) => !guardados.has(firmaRol(r)));

    const update = (id: string, patch: Partial<RoleDraft>) =>
        setRoles((p) => p.map((r) => {
            if (r._id !== id) return r;
            // En roles protegidos la descripción es fija (solo el nombre es editable).
            if (r.protegido && 'descripcion' in patch) {
                const { descripcion, ...rest } = patch;
                return { ...r, ...rest };
            }
            return { ...r, ...patch };
        }));

    const togglePerm = (id: string, key: string) =>
        setRoles((p) => p.map((r) => {
            if (r._id !== id || r.locked) return r;
            const has = r.permisos.includes(key);
            return { ...r, permisos: has ? r.permisos.filter((k) => k !== key) : [...r.permisos, key] };
        }));

    // Marca o quita de una vez todos los permisos de un módulo.
    const setGroupPerms = (id: string, keys: string[], on: boolean) =>
        setRoles((p) => p.map((r) => {
            if (r._id !== id || r.locked) return r;
            const resto = r.permisos.filter((k) => !keys.includes(k));
            return { ...r, permisos: on ? [...resto, ...keys] : resto };
        }));

    // Solo cuentan las claves vigentes: un rol puede arrastrar permisos retirados.
    const activos = (r: RoleDraft) => ALL_PERMISSION_KEYS.filter((k) => r.permisos.includes(k)).length;

    const addRole = () => {
        const _id = `new-${Date.now()}`;
        setRoles((p) => [...p, { _id, id: '', nombre: '', descripcion: '', permisos: [] }]);
        setAbierto(_id);
    };

    // Construye la lista de roles para persistir (ids estables; admin con acceso total).
    const buildRolesPayload = (list: RoleDraft[]): TenantRole[] => {
        const taken = new Set<string>();
        return list.map((r) => {
            // El id de un rol protegido lo fija su `tipo` (estable ante renombres).
            let id = r.protegido ? (r.tipo as string) : (r.id || slug(r.nombre) || `rol_${taken.size + 1}`);
            while (taken.has(id)) id = `${id}_2`;
            taken.add(id);
            return {
                id,
                tipo: r.tipo ?? null,
                nombre: r.nombre.trim(),
                descripcion: r.descripcion.trim(),
                permisos: r.locked ? ALL_PERMISSION_KEYS : r.permisos,
            };
        });
    };

    const validate = (list: RoleDraft[]): string | null => {
        if (list.length === 0) return 'Debe existir al menos un rol.';
        if (list.some((r) => !r.nombre.trim())) return 'Cada rol debe tener un nombre.';
        const names = list.map((r) => normalize(r.nombre));
        if (new Set(names).size !== names.length) return 'Hay roles con nombres duplicados.';
        if (!list.some((r) => r.locked)) return 'El rol Administrador no puede eliminarse.';
        return null;
    };

    const persist = async (list: RoleDraft[]): Promise<boolean> => {
        const payload = buildRolesPayload(list);
        const res = await tenantsApi.updateRoles(tenantId, payload);
        if (res.success && res.data) {
            // Un rol recién creado recibe su id al guardar: sin esto seguiría "sin guardar".
            const ids = new Map(list.map((r, i) => [r._id, payload[i].id]));
            setRoles((p) => p.map((r) => ({ ...r, id: ids.get(r._id) ?? r.id })));
            onSaved(res.data.tenant);
            return true;
        }
        setErr(res.error || 'No se pudieron guardar los roles.');
        return false;
    };

    const save = async () => {
        const v = validate(roles);
        if (v) {
            setErr(v);
            // El campo que falta está dentro de un rol contraído: se abre.
            const sinNombre = roles.find((r) => !r.nombre.trim());
            if (sinNombre) setAbierto(sinNombre._id);
            return;
        }
        setSaving(true); setErr('');
        try { if (await persist(roles)) toast.success('Roles y permisos actualizados.'); }
        catch { setErr('Error de conexión al guardar.'); }
        finally { setSaving(false); }
    };

    // Eliminar un rol: si tiene personas, exige reasignarlas antes de borrarlo.
    const requestDelete = (role: RoleDraft) => {
        if (role.protegido) return;
        if (roles.filter((r) => !r.locked).length <= 0) { setErr('Debe quedar al menos un rol.'); return; }
        const affected = personas.filter((p) => personaActiva(p) && personaEnRol(p, role));
        if (affected.length > 0) { setReassign({ role, affected }); return; }
        // Sin personas: eliminar directamente (queda pendiente de guardar).
        setRoles((p) => p.filter((r) => r._id !== role._id));
    };

    // Confirmación de reasignación: mueve a las personas al rol destino y elimina el rol.
    const confirmReassign = async (targetId: string) => {
        if (!reassign) return;
        const { role, affected } = reassign;
        const target = roles.find((r) => r.id === targetId || r._id === targetId);
        if (!target) return;
        setSaving(true); setErr('');
        try {
            for (const p of affected) {
                const res = await personasApi.update(tenantId, p.personaId, { rol: target.id });
                if (!res.success) throw new Error(res.error || `No se pudo reasignar a ${p.nombre}`);
            }
            setPersonas((prev) => prev.map((p) =>
                affected.some((a) => a.personaId === p.personaId) ? { ...p, rol: target.id } : p));
            const nextRoles = roles.filter((r) => r._id !== role._id);
            if (await persist(nextRoles)) {
                setRoles(nextRoles);
                toast.success(`Rol "${role.nombre}" eliminado. ${plural(affected.length, 'persona reasignada', 'personas reasignadas')} a "${target.nombre}".`);
            }
            setReassign(null);
        } catch (e: any) { setErr(mensajeDeError(e, 'Error al reasignar las personas.')); }
        finally { setSaving(false); }
    };

    const countByRole = (r: RoleDraft) => personas.filter((p) => personaActiva(p) && personaEnRol(p, r)).length;

    return (
        <div className="me-stack">
            {err && <AlertBanner variant="error" message={err} onDismiss={() => setErr('')} />}

            <div className="me-roles">
                {roles.map((r) => {
                    const count = countByRole(r);
                    const open = !r.locked && abierto === r._id;
                    const cuerpoId = `rol-${r._id}`;
                    const fila = (
                        <>
                            <FiChevronRight size={16} className="me-rol-chevron" aria-hidden="true" />
                            <span className="me-rol-id">
                                <span className="me-rol-nombre">
                                    {r.nombre.trim() || 'Rol sin nombre'}
                                    {r.protegido && <FiLock size={12} role="img" aria-label="Rol base" />}
                                    {!guardados.has(firmaRol(r)) && <span className="me-rol-cambio">Sin guardar</span>}
                                </span>
                                {r.descripcion && <span className="me-rol-desc">{r.descripcion}</span>}
                            </span>
                            <span className="me-rol-personas">{plural(count, 'persona', 'personas')}</span>
                            <span className="me-rol-permisos">
                                {r.locked ? 'Acceso total' : `${activos(r)} de ${ALL_PERMISSION_KEYS.length} permisos`}
                            </span>
                        </>
                    );
                    return (
                        <section key={r._id} ref={open ? filaAbierta : undefined} className={`me-rol${open ? ' abierto' : ''}`}>
                            {/* El Administrador no tiene nada que decidir: la fila no se abre. */}
                            {r.locked ? (
                                <div className="me-rol-fila me-rol-fila--fija">{fila}</div>
                            ) : (
                                <button type="button" className="me-rol-fila" aria-expanded={open} aria-controls={cuerpoId}
                                    onClick={() => setAbierto(open ? null : r._id)}>{fila}</button>
                            )}
                            {open && (
                                <div className="me-rol-cuerpo" id={cuerpoId}>
                                    <div className="me-rol-datos">
                                        <div className="form-group">
                                            <label className="form-label" htmlFor={`${cuerpoId}-nombre`}>Nombre</label>
                                            <input id={`${cuerpoId}-nombre`} className="form-input" value={r.nombre}
                                                autoFocus={!r.nombre}
                                                onChange={(e) => update(r._id, { nombre: e.target.value })} />
                                        </div>
                                        {!r.protegido && (
                                            <>
                                                <div className="form-group me-rol-datos-desc">
                                                    <label className="form-label" htmlFor={`${cuerpoId}-desc`}>Descripción (opcional)</label>
                                                    <input id={`${cuerpoId}-desc`} className="form-input" value={r.descripcion}
                                                        onChange={(e) => update(r._id, { descripcion: e.target.value })} />
                                                </div>
                                                <button type="button" className="btn me-btn-alerta" disabled={saving}
                                                    onClick={() => requestDelete(r)}>
                                                    <FiTrash2 size={14} /> Eliminar rol
                                                </button>
                                            </>
                                        )}
                                    </div>
                                    <PermisosConsola permisos={r.permisos}
                                        onToggle={(key) => togglePerm(r._id, key)}
                                        onToggleModulo={(keys, on) => setGroupPerms(r._id, keys, on)} />
                                </div>
                            )}
                        </section>
                    );
                })}
            </div>

            <button type="button" className="me-add" onClick={addRole}><FiPlus size={14} /> Añadir rol</button>

            <div className={`me-save-bar${dirty ? ' dirty' : ''}`}>
                <span className="me-field-hint">
                    {dirty ? 'Tienes cambios sin guardar.' : (
                        <>Los roles con <FiLock size={11} role="img" aria-label="candado" style={{ verticalAlign: -1 }} /> son los roles base: puedes ajustarlos, pero no eliminarlos.</>
                    )}
                </span>
                <button className="btn btn-primary" disabled={!dirty || saving} onClick={save}>
                    {saving ? <div className="spinner" /> : <><FiSave /> Guardar cambios</>}
                </button>
            </div>

            <ReassignModal
                open={!!reassign}
                title={`Eliminar rol "${reassign?.role.nombre}"`}
                noun="rol"
                affected={(reassign?.affected || []).map((p) => ({
                    id: p.personaId,
                    label: `${p.nombre} ${p.apellido || ''}`.trim(),
                    sub: p.rut,
                }))}
                options={roles.filter((r) => r._id !== reassign?.role._id && r.id).map((r) => ({ value: r.id, label: r.nombre }))}
                busy={saving}
                onCancel={() => setReassign(null)}
                onConfirm={confirmReassign}
            />
        </div>
    );
}

// ── Cargos (solo lectura + toggle lista/grilla) ───────────────────────────────
function CargosTab({ tenantId }: { tenantId: string }) {
    const [cargos, setCargos] = useState<TenantCargo[]>([]);
    const [personas, setPersonas] = useState<PersonasPorCargo>({});
    const [loading, setLoading] = useState(true);
    const [err, setErr] = useState('');
    const [mode, setMode] = useState<CollectionMode>('list');
    const [search, setSearch] = useState('');

    useEffect(() => {
        let alive = true;
        tenantsApi.getCargos(tenantId, { conPersonas: true })
            .then((res) => {
                if (!alive) return;
                if (res.success && res.data) { setCargos(res.data.cargos); setPersonas(res.data.personas || {}); }
                else setErr(res.error || 'No se pudo cargar el catálogo de cargos.');
            })
            .catch(() => alive && setErr('No se pudo cargar el catálogo de cargos.'))
            .finally(() => alive && setLoading(false));
        return () => { alive = false; };
    }, [tenantId]);

    const countByCargo = (codigo: string) => personas[codigo]?.length || 0;

    const filtered = cargos.filter((c) => {
        if (!search) return true;
        return claveCargo(c.label).includes(claveCargo(search));
    });

    const tipo = (c: TenantCargo) => c.legacy
        ? { label: 'Heredado', cls: 'heredado' }
        : c.seed ? { label: 'Predefinido', cls: 'predefinido' } : { label: 'Personalizado', cls: 'personalizado' };
    const personasLabel = (n: number) => `${n} persona${n === 1 ? '' : 's'}`;
    const kitLabel = (c: TenantCargo) => {
        const n = c.kit?.length || 0;
        return `${n} elemento${n === 1 ? '' : 's'} de kit`;
    };

    const sinResultados = <div className="me-vacio">No hay cargos que coincidan.</div>;

    const listView = filtered.length === 0 ? sinResultados : (
        <div className="me-cargos-list">
            {filtered.map((c) => {
                const t = tipo(c);
                return (
                    <Link key={c.codigo} to="/cargos-onboarding" state={{ cargo: c.codigo }} className="me-cargo-row">
                        <span className="me-cargo-row-name">{c.label}</span>
                        <span className={`me-tipo ${t.cls}`}>{t.label}</span>
                        <span className="me-cargo-row-meta me-cargo-row-kit">{kitLabel(c)}</span>
                        <span className="me-cargo-row-meta">{personasLabel(countByCargo(c.codigo))}</span>
                        <FiChevronRight size={15} className="me-cargo-row-chevron" aria-hidden="true" />
                    </Link>
                );
            })}
        </div>
    );

    const gridView = filtered.length === 0 ? sinResultados : (
        <div className="me-cargos-grid2">
            {filtered.map((c) => {
                const t = tipo(c);
                return (
                    <Link key={c.codigo} to="/cargos-onboarding" state={{ cargo: c.codigo }} className="me-cargo-card">
                        <span className="me-cargo-card-top">
                            <span className="me-cargo-card-name">{c.label}</span>
                            <span className={`me-tipo ${t.cls}`}>{t.label}</span>
                        </span>
                        <span className="me-cargo-card-footer">
                            <span>{kitLabel(c)}</span>
                            <span>{personasLabel(countByCargo(c.codigo))}</span>
                        </span>
                    </Link>
                );
            })}
        </div>
    );

    return (
        <div className="me-stack">
            {err && <AlertBanner variant="error" message={err} onDismiss={() => setErr('')} />}

            <CollectionView
                searchValue={search}
                onSearchChange={setSearch}
                searchPlaceholder="Buscar cargo…"
                mode={mode}
                onModeChange={setMode}
                count={loading ? undefined : filtered.length}
                countNoun="cargo"
                list={loading ? <CargosListSkeleton /> : listView}
                grid={loading ? <CargosGridSkeleton /> : gridView}
            />
        </div>
    );
}

// ── Catálogo de EPP (DS44 Art. 13) ────────────────────────────────────────────
// Cada elemento exige dos respaldos obligatorios: el certificado (de calidad o
// registro ISP) y el instructivo de uso/mantención/reposición. Un elemento
// incompleto se puede entregar igual, pero queda marcado en todas las pantallas.
interface EppDraft {
    nombre: string;
    descripcion: string;
    certificado: EppAdjunto | null;
    certificadoTipo: CertificadoTipo;
    instructivo: EppAdjunto | null;
}

const emptyEppDraft: EppDraft = {
    nombre: '',
    descripcion: '',
    certificado: null,
    certificadoTipo: 'certificado_calidad',
    instructivo: null,
};

function EppTab({ tenantId, toast, nuevo }: {
    tenantId: string;
    toast: ReturnType<typeof useToast>['toast'];
    nuevo: number;
}) {
    const [items, setItems] = useState<EppElemento[]>([]);
    const [loading, setLoading] = useState(true);
    const [err, setErr] = useState('');
    const [search, setSearch] = useState('');
    const [modalOpen, setModalOpen] = useState(false);
    const [editing, setEditing] = useState<EppElemento | null>(null);
    const [draft, setDraft] = useState<EppDraft>(emptyEppDraft);
    const [saving, setSaving] = useState(false);
    const [borrar, setBorrar] = useState<EppElemento | null>(null);
    const [preview, setPreview] = useState<{ url: string | null; name: string } | null>(null);

    // Vista previa dentro de la misma página: se abre el modal en estado de
    // carga mientras se resuelve la URL presignada del respaldo.
    const verDocumento = async (adjunto: EppAdjunto) => {
        setPreview({ url: null, name: adjunto.nombre });
        try {
            const res = await uploadsApi.getDownloadUrl(adjunto.fileKey);
            if (res.success && res.data) {
                setPreview((prev) => prev ? { ...prev, url: res.data!.downloadUrl } : prev);
            } else {
                toast.error('No se pudo abrir la vista previa');
                setPreview(null);
            }
        } catch {
            toast.error('No se pudo abrir la vista previa');
            setPreview(null);
        }
    };

    useEffect(() => {
        let alive = true;
        eppApi.list(tenantId)
            .then((res) => {
                if (!alive) return;
                if (res.success && res.data) setItems(res.data.epp);
                else setErr(res.error || 'No se pudo cargar el catálogo de EPP.');
            })
            .catch(() => alive && setErr('Error de conexión al cargar el catálogo de EPP.'))
            .finally(() => alive && setLoading(false));
        return () => { alive = false; };
    }, [tenantId]);

    const incompletos = items.filter((e) => !e.completo).length;

    const filtrados = items.filter((e) => {
        if (!search.trim()) return true;
        const q = search.toLowerCase();
        return e.nombre.toLowerCase().includes(q) || (e.descripcion || '').toLowerCase().includes(q);
    });

    const abrirNuevo = () => {
        setEditing(null);
        setDraft(emptyEppDraft);
        setErr('');
        setModalOpen(true);
    };

    // `nuevo` cambia cuando se pulsa "Nuevo elemento" en el encabezado de la página.
    useEffect(() => { if (nuevo > 0) abrirNuevo(); }, [nuevo]);

    const abrirEdicion = (e: EppElemento) => {
        setEditing(e);
        setDraft({
            nombre: e.nombre,
            descripcion: e.descripcion || '',
            certificado: e.certificado,
            certificadoTipo: e.certificadoTipo || 'certificado_calidad',
            instructivo: e.instructivo,
        });
        setErr('');
        setModalOpen(true);
    };

    const guardar = async () => {
        if (!draft.nombre.trim()) { setErr('El nombre del elemento es obligatorio.'); return; }
        setSaving(true); setErr('');
        try {
            const payload = {
                nombre: draft.nombre.trim(),
                descripcion: draft.descripcion.trim() || null,
                certificado: draft.certificado,
                certificadoTipo: draft.certificado ? draft.certificadoTipo : null,
                instructivo: draft.instructivo,
            };
            const res = editing
                ? await eppApi.update(tenantId, editing.eppId, payload)
                : await eppApi.create(tenantId, payload);
            if (!res.success || !res.data) { setErr(res.error || 'No se pudo guardar el elemento.'); return; }
            const guardado = res.data.epp;
            setItems((prev) => editing
                ? prev.map((e) => e.eppId === guardado.eppId ? guardado : e)
                : [...prev, guardado].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')));
            setModalOpen(false);
            toast.success(editing ? 'Elemento actualizado.' : 'Elemento agregado al catálogo.');
        } catch {
            setErr('Error de conexión al guardar.');
        } finally {
            setSaving(false);
        }
    };

    const eliminar = async () => {
        if (!borrar) return;
        setSaving(true);
        try {
            const res = await eppApi.remove(tenantId, borrar.eppId);
            if (!res.success) { toast.error(res.error || 'No se pudo eliminar el elemento.'); return; }
            setItems((prev) => prev.filter((e) => e.eppId !== borrar.eppId));
            toast.success(`"${borrar.nombre}" eliminado del catálogo.`);
            setBorrar(null);
        } catch {
            toast.error('Error de conexión al eliminar.');
        } finally {
            setSaving(false);
        }
    };

    if (loading) return <EppSkeleton />;

    return (
        <div className="epp-tab">
            {err && !modalOpen && <AlertBanner variant="error" message={err} onDismiss={() => setErr('')} />}

            {incompletos > 0 && (
                <div className="epp-alerta" role="status">
                    <FiAlertTriangle size={16} aria-hidden="true" />
                    <div>
                        <strong>{incompletos} elemento{incompletos === 1 ? '' : 's'} sin respaldo completo</strong>
                        <p>
                            El DS44 exige el certificado de calidad o registro ISP y el instructivo de uso y
                            mantención de cada EPP. Se pueden entregar igual, pero la falta queda registrada.
                        </p>
                    </div>
                </div>
            )}

            <div className="epp-toolbar">
                <label className="epp-search">
                    <FiSearch size={15} aria-hidden="true" />
                    <input
                        type="search"
                        placeholder="Buscar elemento…"
                        aria-label="Buscar elemento"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                </label>
                <span className="epp-count">{items.length} elemento{items.length === 1 ? '' : 's'}</span>
            </div>

            {items.length === 0 ? (
                <div className="epp-empty">
                    <span className="epp-empty-icon"><LuHardHat size={22} /></span>
                    <h3>Todavía no hay elementos de EPP</h3>
                    <p>
                        Agrega los cascos, guantes, arneses y demás elementos que entrega tu empresa.
                        Al registrarlos aquí, quien haga una entrega los elige de la lista en vez de escribirlos.
                    </p>
                    <button className="btn btn-primary" onClick={abrirNuevo}>
                        <FiPlus /> Agregar el primero
                    </button>
                </div>
            ) : filtrados.length === 0 ? (
                <p className="epp-sin-resultados">Ningún elemento coincide con «{search}».</p>
            ) : (
                <ul className="epp-grid">
                    {filtrados.map((e, i) => (
                        <li key={e.eppId} className="epp-tile" style={{ animationDelay: `${Math.min(i * 20, 400)}ms` }}>
                            <div className="epp-tile-top">
                                <span className="epp-tile-icon"><LuHardHat size={18} aria-hidden="true" /></span>
                                <div className="epp-tile-menu">
                                    <button type="button" aria-label={`Editar ${e.nombre}`} title="Editar"
                                        onClick={() => abrirEdicion(e)}>
                                        <FiEdit3 size={13} />
                                    </button>
                                    <button type="button" className="danger" aria-label={`Eliminar ${e.nombre}`} title="Eliminar"
                                        onClick={() => setBorrar(e)}>
                                        <FiTrash2 size={13} />
                                    </button>
                                </div>
                            </div>

                            <div className="epp-tile-body">
                                <h4 className="epp-tile-name" title={e.nombre}>{e.nombre}</h4>
                                {e.descripcion && <p className="epp-tile-desc" title={e.descripcion}>{e.descripcion}</p>}
                            </div>

                            <div className="epp-tile-docs">
                                <EppDocChip
                                    label="Certificado"
                                    title={e.certificado && e.certificadoTipo ? CERTIFICADO_TIPO_LABEL[e.certificadoTipo] : 'Certificado o registro ISP'}
                                    adjunto={e.certificado}
                                    onView={verDocumento}
                                    onMissingClick={() => abrirEdicion(e)}
                                />
                                <EppDocChip
                                    label="Instructivo"
                                    title="Instructivo de uso y mantención"
                                    adjunto={e.instructivo}
                                    onView={verDocumento}
                                    onMissingClick={() => abrirEdicion(e)}
                                />
                            </div>
                        </li>
                    ))}
                </ul>
            )}

            {/* Alta / edición */}
            <Modal
                isOpen={modalOpen}
                onClose={() => !saving && setModalOpen(false)}
                preventClose={saving}
                title={editing ? 'Editar elemento de EPP' : 'Nuevo elemento de EPP'}
                subtitle={editing ? editing.nombre : 'Quedará disponible para todas las entregas de la empresa.'}
                icon={<LuHardHat size={20} />}
                size="lg"
                footer={
                    <>
                        <button className="btn btn-secondary" disabled={saving} onClick={() => setModalOpen(false)}>
                            Cancelar
                        </button>
                        <button className="btn btn-primary" disabled={saving} onClick={guardar}>
                            {saving ? 'Guardando…' : <><FiSave size={14} /> Guardar elemento</>}
                        </button>
                    </>
                }
            >
                <div className="epp-form">
                    {err && <AlertBanner variant="error" message={err} onDismiss={() => setErr('')} />}

                    <div className="form-group">
                        <label className="form-label" htmlFor="epp-nombre">Nombre del elemento *</label>
                        <input id="epp-nombre" className="form-input" value={draft.nombre} maxLength={120}
                            placeholder="Ej: Casco de seguridad clase B"
                            onChange={(e) => setDraft({ ...draft, nombre: e.target.value })} />
                    </div>

                    <div className="form-group">
                        <label className="form-label" htmlFor="epp-desc">Descripción</label>
                        <input id="epp-desc" className="form-input" value={draft.descripcion}
                            placeholder="Marca, modelo o norma que cumple (opcional)"
                            onChange={(e) => setDraft({ ...draft, descripcion: e.target.value })} />
                    </div>

                    <div className="epp-form-docs">
                        <h4 className="epp-form-title">Respaldos obligatorios (DS44)</h4>
                        <p className="epp-form-hint">
                            Puedes guardar el elemento sin ellos, pero quedará marcado como incompleto
                            en el catálogo y en cada entrega que lo incluya.
                        </p>

                        <EppUploader
                            titulo="Certificado de calidad o registro ISP"
                            tenantId={tenantId}
                            adjunto={draft.certificado}
                            onChange={(certificado) => setDraft({ ...draft, certificado })}
                            onError={setErr}
                            onView={verDocumento}
                            extra={draft.certificado ? (
                                <div className="epp-tipo">
                                    <label className="form-label" htmlFor="epp-tipo-cert">Este documento es</label>
                                    <Select
                                        ariaLabel="Tipo de documento de certificación"
                                        value={draft.certificadoTipo}
                                        onChange={(v) => setDraft({ ...draft, certificadoTipo: v as CertificadoTipo })}
                                        options={[
                                            { value: 'certificado_calidad', label: CERTIFICADO_TIPO_LABEL.certificado_calidad },
                                            { value: 'registro_isp', label: CERTIFICADO_TIPO_LABEL.registro_isp },
                                        ]}
                                    />
                                </div>
                            ) : undefined}
                        />

                        <EppUploader
                            titulo="Instructivo de uso y mantención"
                            ayuda="Uso, mantenimiento, reposición o recambio del elemento."
                            tenantId={tenantId}
                            adjunto={draft.instructivo}
                            onChange={(instructivo) => setDraft({ ...draft, instructivo })}
                            onError={setErr}
                            onView={verDocumento}
                        />
                    </div>
                </div>
            </Modal>

            {/* Confirmación de borrado */}
            <Modal
                isOpen={!!borrar}
                onClose={() => !saving && setBorrar(null)}
                title="Eliminar elemento del catálogo"
                subtitle={borrar?.nombre}
                icon={<FiAlertTriangle size={20} />}
                footer={
                    <>
                        <button className="btn btn-secondary" disabled={saving} onClick={() => setBorrar(null)}>Cancelar</button>
                        <button className="btn btn-danger" disabled={saving} onClick={eliminar}>
                            {saving ? 'Eliminando…' : <><FiTrash2 size={14} /> Eliminar</>}
                        </button>
                    </>
                }
            >
                <p className="epp-borrar-texto">
                    Dejará de estar disponible para nuevas entregas. Las entregas ya registradas
                    conservan el elemento tal como se entregó.
                </p>
            </Modal>

            {/* Vista previa de un respaldo, dentro de la misma página */}
            <DocumentPreviewModal
                isOpen={!!preview}
                onClose={() => setPreview(null)}
                url={preview?.url ?? null}
                fileName={preview?.name}
                onDownload={preview?.url ? () => window.open(preview.url as string, '_blank', 'noopener') : undefined}
            />
        </div>
    );
}

/**
 * Acceso compacto a un respaldo dentro de la tarjeta de cuadrícula: un chip
 * ícono + etiqueta. Presente → abre la vista previa. Faltante → lleva a
 * editar el elemento para cargarlo (sin bloques de color, solo trazo discontinuo).
 */
function EppDocChip({ label, title, adjunto, onView, onMissingClick }: {
    label: string;
    title: string;
    adjunto: EppAdjunto | null;
    onView: (a: EppAdjunto) => void;
    onMissingClick: () => void;
}) {
    if (!adjunto) {
        return (
            <button type="button" className="epp-tile-doc missing" onClick={onMissingClick}
                title={`${title}: sin cargar — clic para agregarlo`}
                aria-label={`${title}: falta. Agregarlo`}>
                <FiPlus size={11} aria-hidden="true" />
                <span>{label}</span>
            </button>
        );
    }
    return (
        <button type="button" className="epp-tile-doc" onClick={() => onView(adjunto)}
            title={`Ver ${title.toLowerCase()}: ${adjunto.nombre}`}
            aria-label={`Ver ${title.toLowerCase()}`}>
            <FiCheck size={11} aria-hidden="true" />
            <span>{label}</span>
        </button>
    );
}

/** Slot de subida de un respaldo, con vista previa y reemplazo. */
function EppUploader({ titulo, ayuda, tenantId, adjunto, onChange, onError, onView, extra }: {
    titulo: string;
    ayuda?: string;
    tenantId: string;
    adjunto: EppAdjunto | null;
    onChange: (a: EppAdjunto | null) => void;
    onError: (msg: string) => void;
    onView: (a: EppAdjunto) => void;
    extra?: React.ReactNode;
}) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [subiendo, setSubiendo] = useState(false);

    const subir = async (file: File) => {
        setSubiendo(true);
        try {
            const res = await uploadsApi.uploadFile(file, 'epp', tenantId, tenantId);
            if (!res.success || !res.data) { onError(res.error || 'No se pudo subir el archivo.'); return; }
            // `url` de DocumentoAdjunto es la key de S3, no una URL navegable.
            const d = res.data;
            onChange({
                fileKey: d.url,
                nombre: d.nombre || file.name,
                tipo: d.tipo || file.type,
                subidoEn: d.subidoEn || new Date().toISOString(),
            });
        } catch {
            onError('Error de conexión al subir el archivo.');
        } finally {
            setSubiendo(false);
        }
    };

    return (
        <div className={`epp-slot${adjunto ? ' cargado' : ''}`}>
            <div className="epp-slot-head">
                <span className="epp-slot-title">
                    {adjunto
                        ? <FiCheck size={14} className="epp-slot-ok" aria-hidden="true" />
                        : <FiAlertTriangle size={14} className="epp-slot-falta" aria-hidden="true" />}
                    {titulo}
                </span>
                {!adjunto && <span className="epp-slot-flag">Falta</span>}
            </div>
            {ayuda && <p className="epp-slot-ayuda">{ayuda}</p>}

            <input ref={inputRef} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) subir(f); e.target.value = ''; }} />

            {adjunto ? (
                <div className="epp-slot-file">
                    <span className="epp-slot-name"><FiFile size={13} aria-hidden="true" /> {adjunto.nombre}</span>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => onView(adjunto)}>
                        <FiEye size={13} /> Ver
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={subiendo}
                        onClick={() => inputRef.current?.click()}>
                        {subiendo ? 'Subiendo…' : <><FiUpload size={13} /> Reemplazar</>}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm me-texto-alerta"
                        aria-label={`Quitar ${titulo}`} onClick={() => onChange(null)}>
                        <FiX size={13} />
                    </button>
                </div>
            ) : (
                <button type="button" className="btn btn-secondary btn-sm" disabled={subiendo}
                    onClick={() => inputRef.current?.click()}>
                    {subiendo ? 'Subiendo…' : <><FiUpload size={13} /> Subir documento</>}
                </button>
            )}

            {extra}
        </div>
    );
}

// ── Modal de reasignación (compartido por roles y cargos) ─────────────────────
function ReassignModal({ open, title, noun, affected, options, busy, onCancel, onConfirm }: {
    open: boolean;
    title: string;
    noun: 'rol' | 'cargo';
    affected: { id: string; label: string; sub?: string }[];
    options: { value: string; label: string }[];
    busy: boolean;
    onCancel: () => void;
    onConfirm: (target: string) => void;
}) {
    const [target, setTarget] = useState('');
    useEffect(() => { if (open) setTarget(options[0]?.value ?? ''); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

    const sinDestino = options.length === 0;

    return (
        <Modal isOpen={open} onClose={onCancel} title={title} size="lg"
            subtitle={`${affected.length === 1 ? '1 persona tiene' : `${affected.length} personas tienen`} este ${noun}. ${affected.length === 1 ? 'Reasígnala' : 'Reasígnalas'} para poder eliminarlo.`}
            footer={<>
                <button className="btn btn-secondary" onClick={onCancel}>Cancelar</button>
                <button className="btn btn-danger" disabled={busy || sinDestino || !target} onClick={() => onConfirm(target)}>
                    {busy ? <div className="spinner" /> : <><FiTrash2 /> Reasignar y eliminar</>}
                </button>
            </>}>
            <div className="me-reassign-warn">
                <FiAlertTriangle style={{ flexShrink: 0, color: 'var(--warning-500)' }} />
                <span className="text-sm">
                    Estas personas perderán el {noun} actual. Elige el {noun} de destino antes de continuar.
                </span>
            </div>

            <div className="form-group" style={{ marginTop: 14 }}>
                <label className="form-label">Reasignar al {noun}</label>
                {sinDestino
                    ? <AlertBanner variant="warning" message={`No hay otro ${noun} disponible. Crea uno antes de eliminar este.`} />
                    : <Select value={target} onChange={setTarget} options={options} ariaLabel={`Nuevo ${noun}`} />}
            </div>

            <div className="me-affected">
                {affected.map((a) => (
                    <div key={a.id} className="me-affected-row">
                        <span className="me-affected-name">{a.label}</span>
                        {a.sub && <span className="text-xs text-muted">{a.sub}</span>}
                    </div>
                ))}
            </div>
        </Modal>
    );
}

// ── Esqueletos ───────────────────────────────────────────────────────────────
// Cada pestaña dibuja su retícula con las MISMAS clases que el contenido ya
// cargado (me-section, me-datos, me-rol, epp-tile…): así los bloques caen donde
// después cae el texto, en vez de un spinner centrado que salta al cargar.
// `aria-busy` va una vez por contenedor; los bloques son decorativos.

const Sk = ({ w, h = 12, r, className = '', style }: {
    w?: number | string; h?: number; r?: number; className?: string; style?: React.CSSProperties;
}) => (
    <div className={`ui-skel ${className}`} style={{ width: w, height: h, borderRadius: r, flexShrink: 0, ...style }} />
);

/** Un renglón de texto: el bloque mide la letra, la caja mide el renglón
 *  (line-height), que es lo que ocupa el texto real. */
const Txt = ({ w, h, lh, style }: { w: number | string; h: number; lh: number; style?: React.CSSProperties }) => (
    <div style={{ display: 'flex', alignItems: 'center', height: lh, width: typeof w === 'number' ? w : undefined, flex: typeof w === 'number' ? '0 0 auto' : undefined, ...style }}>
        <Sk w={w} h={h} />
    </div>
);

function SeccionHeadSkel({ titulo, hint }: { titulo: number; hint: number }) {
    return (
        <div className="me-section-head" style={{ alignItems: 'center' }}>
            <Txt w={titulo} h={14} lh={22} />
            <Txt w={hint} h={10} lh={17} />
        </div>
    );
}

const LabelSkel = ({ w }: { w: number }) => <Txt w={w} h={10} lh={17} style={{ marginBottom: 6 }} />;

function CampoSkel({ className, label = 90 }: { className?: string; label?: number }) {
    return (
        <div className={`form-group ${className ?? ''}`}>
            <LabelSkel w={label} />
            <Sk w="100%" h={38} r={8} />
        </div>
    );
}

function Ds44Skeleton() {
    return (
        <div className="me-identity me-identity--solo" aria-busy="true" aria-live="polite" aria-label="Cargando el DS 44 de la empresa">
            <div className="me-stack">
                {/* Organizaciones sindicales llegan con la empresa; se reserva el
                    alto de su forma más común: vacío + formulario para agregar. */}
                <section className="me-section">
                    <SeccionHeadSkel titulo={170} hint={430} />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
                        <Sk w="100%" h={150} r={12} />
                        <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'flex-end' }}>
                            <div style={{ flex: '2 1 200px' }}><LabelSkel w={60} /><Sk w="100%" h={38} r={8} /></div>
                            <div style={{ flex: '2 1 180px' }}><LabelSkel w={64} /><Sk w="100%" h={38} r={8} /></div>
                            <Sk w={104} h={40} r={8} />
                        </div>
                    </div>
                </section>

                <section className="me-section">
                    <SeccionHeadSkel titulo={330} hint={380} />
                    <SgsstSkeleton />
                </section>

                <section className="me-section">
                    <SeccionHeadSkel titulo={160} hint={420} />
                    <EstructuraPreventivaSkeleton />
                </section>

                <section className="me-section">
                    <SeccionHeadSkel titulo={340} hint={300} />
                    <CompletitudFufSkeleton />
                </section>
            </div>
        </div>
    );
}

function IdentidadSkeleton() {
    return (
        <div className="me-identity" aria-busy="true" aria-live="polite" aria-label="Cargando la identidad de la empresa">
            <div className="me-stack">
                <section className="me-section">
                    <SeccionHeadSkel titulo={150} hint={340} />
                    <div className="me-datos">
                        <CampoSkel className="me-datos-nombre" label={84} />
                        <CampoSkel label={32} />
                        <div className="form-group me-datos-full">
                            <LabelSkel w={130} />
                            <Sk w="100%" h={38} r={8} />
                            <Txt w="62%" h={10} lh={18} style={{ marginTop: 6 }} />
                        </div>
                    </div>
                </section>

                <section className="me-section">
                    <SeccionHeadSkel titulo={40} hint={260} />
                    <div className="me-logo">
                        <Sk w={96} h={96} r={14} />
                        <div className="me-logo-info">
                            <Txt w={250} h={13} lh={21} />
                            <Txt w={170} h={10} lh={18} />
                            <div className="me-logo-actions"><Sk w={104} h={32} r={8} /></div>
                        </div>
                    </div>
                </section>

                <section className="me-section">
                    <SeccionHeadSkel titulo={110} hint={330} />
                    <div className="me-color-row">
                        <Sk w={40} h={40} r={10} />
                        <Sk w={110} h={38} r={8} />
                        <span className="me-color-sep" aria-hidden="true" />
                        <div className="me-suggested-row">
                            {Array.from({ length: SUGGESTED_COLORS.length }, (_, i) => <Sk key={i} w={26} h={26} r={8} />)}
                        </div>
                    </div>
                </section>
            </div>

            <aside className="me-preview">
                <Sk w={84} h={10} />
                <div className="me-mock"><Sk w="100%" h={204} r={0} /></div>
                <Sk w="100%" h={40} r={10} />
            </aside>
        </div>
    );
}

function RolesSkeleton() {
    return (
        <div className="me-stack" aria-busy="true" aria-live="polite" aria-label="Cargando los roles">
            <div className="me-roles">
                {[104, 112, 92, 84, 88].map((w, i) => (
                    <div key={i} className="me-rol">
                        <div className="me-rol-fila me-rol-fila--fija">
                            <Sk w={16} h={16} r={4} />
                            <span className="me-rol-id">
                                <Txt w={w} h={12} lh={20} />
                                <Txt w={w * 2.4} h={10} lh={18} />
                            </span>
                            <span className="me-rol-personas"><Sk w={62} h={10} /></span>
                            <span className="me-rol-permisos"><Sk w={104} h={10} style={{ marginLeft: 'auto' }} /></span>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}

function CargosListSkeleton({ filas = 6 }: { filas?: number }) {
    return (
        <div className="me-cargos-list" aria-busy="true" aria-live="polite" aria-label="Cargando los cargos">
            {Array.from({ length: filas }, (_, i) => (
                <div key={i} className="me-cargo-row">
                    <span className="me-cargo-row-name"><Txt w={[140, 110, 170, 96, 150, 124][i % 6]} h={13} lh={22} /></span>
                    <Sk w={[80, 72, 94][i % 3]} h={21} r={999} />
                    <span className="me-cargo-row-meta me-cargo-row-kit"><Sk w={110} h={10} /></span>
                    <span className="me-cargo-row-meta"><Sk w={70} h={10} /></span>
                    <Sk w={15} h={15} r={4} />
                </div>
            ))}
        </div>
    );
}

function CargosGridSkeleton({ tarjetas = 8 }: { tarjetas?: number }) {
    return (
        <div className="me-cargos-grid2" aria-busy="true" aria-live="polite" aria-label="Cargando los cargos">
            {Array.from({ length: tarjetas }, (_, i) => (
                <div key={i} className="me-cargo-card">
                    <span className="me-cargo-card-top">
                        <Txt w={[120, 96, 140, 110][i % 4]} h={13} lh={22} />
                        <Sk w={[80, 72, 94][i % 3]} h={21} r={999} />
                    </span>
                    <span className="me-cargo-card-footer">
                        <Txt w={100} h={10} lh={19} />
                        <Txt w={64} h={10} lh={19} />
                    </span>
                </div>
            ))}
        </div>
    );
}

function EppSkeleton({ tarjetas = 8 }: { tarjetas?: number }) {
    return (
        <div className="epp-tab" aria-busy="true" aria-live="polite" aria-label="Cargando el catálogo de EPP">
            <div className="epp-toolbar">
                <Sk w={300} h={38} r={8} />
                <Sk w={78} h={11} />
            </div>
            <ul className="epp-grid">
                {Array.from({ length: tarjetas }, (_, i) => (
                    <li key={i} className="epp-tile epp-tile--skel">
                        <div className="epp-tile-top">
                            <Sk w={38} h={38} r={10} />
                            <div className="epp-tile-menu"><Sk w={26} h={26} r={6} /><Sk w={26} h={26} r={6} /></div>
                        </div>
                        <div className="epp-tile-body">
                            <Txt w={['72%', '58%', '80%', '64%'][i % 4]} h={13} lh={17.5} />
                            <Txt w={['50%', '66%', '44%', '58%'][i % 4]} h={10} lh={16} />
                        </div>
                        <div className="epp-tile-docs">
                            <Sk w={80} h={23} r={7} />
                            <Sk w={76} h={23} r={7} />
                        </div>
                    </li>
                ))}
            </ul>
        </div>
    );
}

function FichaSaludSkeleton() {
    return (
        <div className="me-stack" aria-busy="true" aria-live="polite" aria-label="Cargando la ficha de salud">
            <section className="me-section">
                <SeccionHeadSkel titulo={150} hint={430} />
                <div className="me-fs-estado">
                    <Sk w={108} h={26} r={999} />
                    <div className="me-fs-estado-texto">
                        <Txt w="96%" h={11} lh={18.75} />
                        <Txt w="60%" h={11} lh={18.75} />
                    </div>
                    <Sk w={120} h={42} r={8} style={{ marginLeft: 'auto' }} />
                </div>
            </section>
            <section className="me-section">
                <SeccionHeadSkel titulo={70} hint={360} />
                <ol className="me-fs-historial">
                    {[0, 1, 2].map((i) => (
                        <li key={i} className="me-fs-evento">
                            <Sk w={15} h={15} r={4} />
                            <Txt w={[230, 250, 210][i]} h={12} lh={21} />
                            <Txt w={170} h={10} lh={19} style={{ marginLeft: 'auto' }} />
                        </li>
                    ))}
                </ol>
            </section>
        </div>
    );
}

const styles = `
/* Traducción del canvas "Mi empresa" (MiEmpresa*.dc.html): secciones sin tarjeta,
   con título + pista sobre una regla; el único recuadro es el de cada elemento. */
.me-stack { display: flex; flex-direction: column; gap: var(--space-6); min-width: 0; }

.me-section-head {
    display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px;
    padding-bottom: 9px; margin-bottom: 14px; border-bottom: 1px solid var(--surface-border);
}
.me-section-title { margin: 0; font-size: 14px; font-weight: 600; color: var(--text-primary); }
.me-section-hint { margin: 0; flex: 1 1 320px; font-size: 11.5px; line-height: 1.5; color: var(--text-secondary); }
.me-field-hint { display: block; font-size: 12px; line-height: 1.5; color: var(--text-secondary); margin-top: 6px; }
.me-texto-alerta { color: var(--danger-alerta) !important; }

.me-pill {
    display: inline-flex; align-items: center; gap: 7px; flex-shrink: 0;
    padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 700;
    background: var(--surface-hover); color: var(--text-secondary);
}
.me-pill-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.me-pill.ok { background: color-mix(in srgb, var(--success-apagado) 16%, transparent); color: var(--success-apagado); }

.me-icon-btn {
    display: flex; align-items: center; justify-content: center; flex-shrink: 0;
    width: 30px; height: 30px; padding: 0; border: none; border-radius: var(--radius-sm);
    background: none; color: var(--text-muted); cursor: pointer;
    transition: background var(--transition-fast), color var(--transition-fast);
}
.me-icon-btn:hover { background: var(--surface-hover); color: var(--text-primary); }
.me-icon-btn.danger:hover { color: var(--danger-alerta); }

/* Acción de agregar: trazo discontinuo, como "Agregar" en Personas. */
.me-add {
    display: inline-flex; align-items: center; gap: 8px; align-self: flex-start;
    padding: 9px 16px; border: 1px dashed var(--gray-500); border-radius: var(--radius-md);
    background: none; color: var(--text-primary); font-family: inherit; font-size: 13px; font-weight: 600;
    cursor: pointer; transition: border-color var(--transition-fast), color var(--transition-fast);
}
.me-add:hover { border-color: var(--accent); color: var(--accent-text); }

/* Paneles legales compartidos (DS44): dentro de Mi empresa, sin relleno, como
   el resto de los recuadros del canvas. */
.me-section .ds44-doc-row { background: none; }

.me-vacio { font-size: var(--text-sm); color: var(--text-secondary); padding: var(--space-3) 0; }

/* ── Identidad ─────────────────────────────────────────────────────────────── */
.me-identity { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 28px; align-items: start; }
.me-identity--solo { grid-template-columns: minmax(0, 1fr); }

.me-datos { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.me-datos .form-group { margin-bottom: 0; }
.me-datos-nombre { grid-column: span 2; }
.me-datos-full { grid-column: 1 / -1; }

.me-field-locked { position: relative; }
.me-field-locked .form-input { padding-right: 34px; }
.me-field-locked svg { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); color: var(--text-muted); pointer-events: none; }

/* Logo */
.me-logo { display: flex; align-items: center; gap: 18px; }
.me-dropzone {
    width: 96px; height: 96px; flex-shrink: 0; padding: 10px;
    display: flex; align-items: center; justify-content: center;
    border: 1.5px dashed var(--gray-500); border-radius: 14px;
    background: none; color: var(--text-muted); cursor: pointer;
    transition: border-color var(--transition-fast), background var(--transition-fast);
}
.me-dropzone:hover, .me-dropzone.dragging { border-color: var(--accent); background: var(--accent-tint); color: var(--accent-text); }
.me-dropzone.has-logo { border: 1px solid var(--surface-border); background: var(--surface-elevated); }
.me-dropzone img { max-width: 100%; max-height: 100%; object-fit: contain; }
.me-logo-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.me-logo-titulo { font-size: 13px; font-weight: 600; color: var(--text-primary); }
.me-logo-info .me-field-hint { margin-top: 0; }
.me-logo-actions { display: flex; align-items: center; gap: var(--space-2); margin-top: 8px; }

/* Color */
.me-color-row { display: flex; align-items: center; flex-wrap: wrap; gap: 14px 20px; }
.me-swatch { width: 40px; height: 40px; flex-shrink: 0; border-radius: var(--radius-md); border: 1px solid var(--surface-border); cursor: pointer; }
.me-color-native { width: 0; height: 0; opacity: 0; position: absolute; pointer-events: none; }
.me-hex { width: 110px; font-family: var(--font-mono); text-transform: uppercase; }
.me-color-sep { width: 1px; height: 28px; background: var(--surface-border); }
.me-suggested-row { display: flex; flex-wrap: wrap; gap: 8px; }
.me-suggested-dot {
    width: 26px; height: 26px; padding: 0; border-radius: 8px; cursor: pointer;
    border: 1.5px solid transparent; color: #fff;
    display: flex; align-items: center; justify-content: center;
    transition: transform var(--transition-fast);
}
.me-suggested-dot:hover { transform: scale(1.1); }
.me-suggested-dot.active { border-color: var(--accent); }

.me-save-bar {
    position: sticky; bottom: 0; z-index: 5;
    display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
    margin-top: calc(-1 * var(--space-2)); padding: 14px 0 16px;
    background: var(--surface-bg); border-top: 1px solid var(--surface-border);
}
.me-save-bar.dirty .me-field-hint { color: var(--text-primary); font-weight: 500; }
.me-save-bar .me-field-hint { flex: 1; margin: 0; }

/* Vista previa: se queda a la vista bajo el header fijo mientras se recorre
   el formulario, que es bastante más largo que ella. */
.me-preview {
    position: sticky; top: calc(var(--header-height) + var(--space-4));
    display: flex; flex-direction: column; gap: 12px;
}
.me-preview-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--text-secondary); }
.me-mock { border: 1px solid var(--surface-border); border-radius: 14px; overflow: hidden; }
/* Cada vista previa fija sus propios colores de superficie: así se ven los dos
   modos a la vez, sin depender del tema que tenga puesto quien edita. */
.me-mock--claro {
    --surface-card: #ffffff; --surface-elevated: #f7f9fc; --surface-hover: #e4ebf4; --surface-border: #d3dde9;
    --text-primary: #0f172a; --text-secondary: #475569; --text-muted: #64748b;
    background: #ffffff;
}
.me-mock--oscuro {
    --surface-card: #131d2a; --surface-elevated: #1a2533; --surface-hover: #212e3d; --surface-border: #2a384a;
    --text-primary: #ffffff; --text-secondary: #cbd5e1; --text-muted: #94a3b8;
    background: #131d2a;
}
.me-mock-modo { display: flex; flex-direction: column; gap: 6px; }
.me-mock-modo-label { font-size: 11px; font-weight: 600; color: var(--text-secondary); }
.me-mock-topbar {
    height: 20px; display: flex; align-items: center; padding: 0 10px;
    font-size: 7.5px; font-weight: 500; letter-spacing: 0.14em; text-transform: uppercase;
    color: rgba(255, 255, 255, 0.92); white-space: nowrap; overflow: hidden;
}
.me-mock-top { display: flex; align-items: center; gap: var(--space-2); padding: 10px 12px; background: var(--surface-card); border-bottom: 1px solid var(--surface-border); }
.me-mock-logo { max-height: 18px; max-width: 90px; object-fit: contain; }
.me-mock-wordmark { font-size: 12px; font-weight: 700; color: var(--text-primary); white-space: nowrap; }
.me-mock-wordmark i { font-style: normal; color: var(--text-muted); margin: 0 1px; }
.me-mock-divider { width: 1px; height: 14px; background: var(--surface-border); }
.me-mock-crumb { font-size: 11px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.me-mock-body { padding: 14px 12px; background: var(--surface-elevated); display: flex; flex-direction: column; gap: 12px; }
.me-mock-nav { display: flex; gap: 6px; }
.me-mock-nav-item { font-size: 10.5px; color: var(--text-muted); padding: 4px 8px; border-radius: var(--radius-sm); border: 1px solid transparent; }
.me-mock-nav-item.active { color: var(--text-primary); font-weight: 600; border-left-width: 2px; border-left-style: solid; }
.me-mock-lines { display: flex; flex-direction: column; gap: 8px; }
.me-mock-lines span { height: 8px; border-radius: 4px; background: var(--surface-hover); }
.me-mock-lines span:nth-child(2) { width: 70%; }
.me-mock-lines span:nth-child(3) { width: 45%; }
.me-mock-actions { display: flex; align-items: center; gap: 10px; }
.me-mock-btn { font-size: 11.5px; font-weight: 600; color: #fff; padding: 6px 14px; border-radius: 7px; }
.me-mock-link { font-size: 11.5px; font-weight: 500; }

.me-contrast {
    display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-radius: var(--radius-md);
    border: 1px solid var(--surface-border);
}
.me-contrast > svg { flex-shrink: 0; }
.me-contrast strong { font-size: 12.5px; font-weight: 600; }
.me-contrast.ok { background: color-mix(in srgb, var(--success-apagado) 8%, transparent); color: var(--success-apagado); }
.me-contrast.warn { background: color-mix(in srgb, var(--danger-alerta) 8%, transparent); color: var(--danger-alerta); }

@media (max-width: 1080px) {
  .me-identity { grid-template-columns: minmax(0, 1fr); }
  /* En una columna la vista previa queda al final: fijarla taparía el formulario. */
  .me-preview { position: static; }
}
@media (max-width: 720px) {
  .me-datos { grid-template-columns: minmax(0, 1fr); }
  .me-datos-nombre { grid-column: auto; }
  .me-color-sep { display: none; }
}

/* ── Ficha de salud ────────────────────────────────────────────────────────── */
.me-fs-estado {
    display: flex; align-items: center; gap: 16px; flex-wrap: wrap;
    padding: 18px 20px; border: 1px solid var(--surface-border); border-radius: 14px;
}
.me-fs-estado-texto { flex: 1 1 280px; margin: 0; max-width: 60ch; font-size: 12.5px; line-height: 1.5; color: var(--text-secondary); }
.me-fs-estado > .btn { margin-left: auto; }
.me-btn-alerta {
    background: none; color: var(--danger-alerta);
    border: 1px solid color-mix(in srgb, var(--danger-alerta) 40%, transparent);
}
.me-btn-alerta:hover:not(:disabled) { background: color-mix(in srgb, var(--danger-alerta) 10%, transparent); }
.me-fs-historial { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.me-fs-evento {
    display: flex; align-items: center; flex-wrap: wrap; gap: 4px 14px;
    padding: 12px 4px; border-bottom: 1px solid var(--surface-hover); font-size: 13px;
}
.me-fs-icono { flex-shrink: 0; color: var(--danger-alerta); }
.me-fs-icono.ok { color: var(--success-apagado); }
.me-fs-quien { color: var(--text-secondary); }
.me-fs-quien strong { font-weight: 600; color: var(--text-primary); }
.me-fs-cuando { margin-left: auto; color: var(--text-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.me-fs-modal-texto { margin: 0; line-height: 1.55; color: var(--text-secondary); max-width: 60ch; }

/* ── Roles y permisos ──────────────────────────────────────────────────────── */
.me-roles { border: 1px solid var(--surface-border); border-radius: 14px; overflow: hidden; }
.me-rol { scroll-margin: calc(var(--header-height) + var(--space-4)) 0 88px; }
.me-rol + .me-rol { border-top: 1px solid var(--surface-border); }

.me-rol-fila {
    display: grid; grid-template-columns: 16px minmax(0, 1fr) 100px 140px; align-items: center; gap: 4px 14px;
    width: 100%; min-height: 64px; padding: 11px 18px; border: none; background: none;
    font-family: inherit; text-align: left; color: inherit; cursor: pointer;
    transition: background var(--transition-fast);
}
.me-rol-fila:hover, .me-rol.abierto > .me-rol-fila { background: var(--surface-elevated); }
.me-rol-fila--fija, .me-rol-fila--fija:hover { background: none; cursor: default; }
.me-rol-fila:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.me-rol-chevron { color: var(--text-secondary); transition: transform var(--transition-fast); }
.me-rol.abierto .me-rol-chevron { transform: rotate(90deg); }
.me-rol-fila--fija .me-rol-chevron { visibility: hidden; }
.me-rol-id { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.me-rol-nombre { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 8px; font-size: 14px; line-height: 20px; font-weight: 600; color: var(--text-primary); overflow-wrap: anywhere; }
.me-rol-nombre svg { flex-shrink: 0; color: var(--text-muted); }
.me-rol-cambio { font-size: 11.5px; font-weight: 500; color: var(--accent-text); }
.me-rol-desc { font-size: 12px; line-height: 18px; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.me-rol.abierto .me-rol-desc { white-space: normal; }
.me-rol-personas, .me-rol-permisos { font-size: 12.5px; color: var(--text-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.me-rol-permisos { text-align: right; }

.me-rol-cuerpo { border-top: 1px solid var(--surface-border); }
.me-rol-datos { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 14px; padding: 16px 18px; }
.me-rol-datos .form-group { flex: 0 1 260px; min-width: 0; margin: 0; }
.me-rol-datos .me-rol-datos-desc { flex: 1 1 280px; }

/* Consola: índice de módulos y, al lado, solo los permisos del elegido. */
.me-consola { display: grid; grid-template-columns: 232px minmax(0, 1fr); border-top: 1px solid var(--surface-border); }
.me-consola-nav { display: flex; flex-direction: column; gap: 2px; padding: 10px; border-right: 1px solid var(--surface-border); background: var(--surface-elevated); }
.me-consola-mod {
    display: flex; align-items: center; gap: 10px; min-height: 38px; padding: 0 10px;
    border: none; border-radius: var(--radius-sm); background: none; cursor: pointer;
    font-family: inherit; font-size: 13px; text-align: left; color: var(--text-secondary); white-space: nowrap;
    transition: background var(--transition-fast), color var(--transition-fast);
}
.me-consola-mod > svg { flex-shrink: 0; }
.me-consola-mod:hover { background: var(--surface-hover); color: var(--text-primary); }
.me-consola-mod[aria-current] { background: var(--accent-tint); color: var(--accent-text); font-weight: 600; }
.me-consola-mod:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.me-consola-mod-nombre { flex: 1; }
.me-consola-mod-n { font-size: 12px; font-weight: 500; font-variant-numeric: tabular-nums; }
.me-consola-mod-n.vacio { opacity: .6; }

.me-consola-panel { padding: 10px 12px 14px; min-width: 0; }
.me-permiso {
    display: grid; grid-template-columns: 18px minmax(0, 250px) minmax(0, 1fr); align-items: start; gap: 2px 12px;
    padding: 10px; border-radius: var(--radius-sm); cursor: pointer; transition: background var(--transition-fast);
}
.me-permiso:hover { background: var(--surface-hover); }
.me-permiso-label { font-size: 13px; line-height: 18px; color: var(--text-primary); }
.me-permiso-nota { font-size: 12px; line-height: 18px; color: var(--text-secondary); max-width: 62ch; }
.me-permiso--modulo { margin-bottom: 6px; border-bottom: 1px solid var(--surface-border); border-radius: var(--radius-sm) var(--radius-sm) 0 0; }
.me-permiso--modulo .me-permiso-label { font-weight: 600; }

@media (max-width: 900px) {
  .me-permiso { grid-template-columns: 18px minmax(0, 1fr); }
  .me-permiso-nota { grid-column: 2; }
}
@media (max-width: 720px) {
  .me-rol-fila { grid-template-columns: 16px minmax(0, 1fr) auto; padding: 12px 14px; }
  .me-rol-id { grid-column: 2 / -1; }
  .me-rol-personas { grid-column: 2; }
  .me-rol-datos { padding: 14px; }
  .me-rol-datos .form-group, .me-rol-datos .me-rol-datos-desc { flex: 1 1 100%; }
  .me-consola { grid-template-columns: minmax(0, 1fr); }
  .me-consola-nav { display: grid; grid-template-columns: 1fr 1fr; border-right: none; border-bottom: 1px solid var(--surface-border); }
  .me-consola-mod { min-height: 42px; padding: 0 8px; gap: 8px; min-width: 0; }
  .me-consola-mod-nombre { overflow: hidden; text-overflow: ellipsis; }
  .me-permiso { padding: 12px 8px; }
}
@media (prefers-reduced-motion: reduce) {
  .me-rol-chevron { transition: none; }
}

/* ── Cargos ────────────────────────────────────────────────────────────────── */
.me-tipo { padding: 2px 9px; border-radius: 999px; font-size: 10.5px; font-weight: 600; white-space: nowrap; flex-shrink: 0; }
.me-tipo.predefinido { color: var(--success-apagado); background: color-mix(in srgb, var(--success-apagado) 16%, transparent); }
.me-tipo.heredado { color: var(--accent-text); background: var(--accent-tint); }
.me-tipo.personalizado { color: #c4b5fd; background: rgba(167, 139, 250, 0.16); }
:root.theme-light .me-tipo.personalizado { color: #6d28d9; }

.me-cargos-list { display: flex; flex-direction: column; border: 1px solid var(--surface-border); border-radius: 14px; overflow: hidden; }
.me-cargo-row {
    display: flex; align-items: center; gap: 14px; padding: 13px 16px;
    border-bottom: 1px solid var(--surface-border); text-decoration: none; color: inherit;
    transition: background var(--transition-fast);
}
.me-cargo-row:last-child { border-bottom: none; }
.me-cargo-row:hover { background: var(--surface-hover); }
.me-cargo-row-name { flex: 2 1 0; min-width: 0; font-size: 13.5px; font-weight: 600; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.me-cargo-row .me-tipo { flex: 0 0 104px; box-sizing: border-box; text-align: center; }
.me-cargo-row-meta { flex: 1 1 0; font-size: 12px; color: var(--text-secondary); white-space: nowrap; }
.me-cargo-row-chevron { flex-shrink: 0; color: var(--text-muted); }

.me-cargos-grid2 { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
.me-cargo-card {
    display: flex; flex-direction: column; gap: 6px; padding: 16px;
    border: 1px solid var(--surface-border); border-radius: 14px;
    text-decoration: none; color: inherit; transition: border-color var(--transition-fast);
}
.me-cargo-card:hover { border-color: var(--accent); }
.me-cargo-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.me-cargo-card-name { font-size: 13.5px; font-weight: 600; color: var(--text-primary); }
.me-cargo-card-footer { display: flex; justify-content: space-between; gap: 8px; margin-top: 6px; font-size: 12px; color: var(--text-secondary); }

@media (max-width: 720px) {
  .me-cargo-row-kit { display: none; }
}

/* ── Catálogo de EPP ─────────────────────────────────────────────────────── */
.epp-tab { display: flex; flex-direction: column; gap: var(--space-5); }

/* Aviso de incumplimiento DS44: el único tono de alerta de la interfaz. */
.epp-alerta {
    display: flex; align-items: flex-start; gap: 12px; padding: 12px 16px; border-radius: var(--radius-md);
    background: color-mix(in srgb, var(--danger-alerta) 8%, transparent);
    border: 1px solid color-mix(in srgb, var(--danger-alerta) 30%, transparent);
    color: var(--danger-alerta);
}
.epp-alerta > svg { flex-shrink: 0; margin-top: 1px; }
.epp-alerta strong { display: block; font-size: 13px; font-weight: 600; color: var(--text-primary); }
.epp-alerta p { margin: 3px 0 0; font-size: 12px; line-height: 1.55; color: var(--text-secondary); }

.epp-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.epp-search {
    display: flex; align-items: center; gap: 9px; flex: 0 1 300px; height: 38px; padding: 0 12px;
    border: 1px solid var(--surface-border); border-radius: 8px; color: var(--text-muted);
}
.epp-search:focus-within { border-color: var(--accent); }
.epp-search input {
    flex: 1; min-width: 0; border: none; outline: none; background: none;
    color: var(--text-primary); font-family: inherit; font-size: 13.5px;
}
.epp-count { font-size: 13px; color: var(--text-secondary); }

.epp-grid {
    list-style: none; margin: 0; padding: 0;
    display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px;
}
.epp-tile {
    display: flex; flex-direction: column; gap: 12px; padding: 16px;
    border: 1px solid var(--surface-border); border-radius: 14px;
    transition: border-color var(--transition-fast);
    animation: eppTileIn 0.3s ease both;
}
.epp-tile--skel, .epp-tile--skel:hover { animation: none; border-color: var(--surface-border); }
@keyframes eppTileIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
.epp-tile:hover, .epp-tile:focus-within { border-color: var(--accent); }
@media (max-width: 900px) { .epp-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 580px) { .epp-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }

.epp-tile-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.epp-tile-icon {
    width: 38px; height: 38px; border-radius: var(--radius-md); flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    background: var(--surface-hover); color: var(--text-secondary);
}
.epp-tile-menu { display: flex; gap: 2px; }
.epp-tile-menu button {
    width: 26px; height: 26px; display: flex; align-items: center; justify-content: center;
    border: none; background: none; color: var(--text-muted); border-radius: 6px; cursor: pointer;
}
.epp-tile-menu button:hover { background: var(--surface-hover); color: var(--text-primary); }
.epp-tile-menu button.danger:hover { color: var(--danger-alerta); }

.epp-tile-body { display: flex; flex-direction: column; gap: 3px; }
.epp-tile-name {
    margin: 0; font-size: 13.5px; font-weight: 600; color: var(--text-primary); line-height: 1.3;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.epp-tile-desc {
    margin: 0; font-size: 11.5px; color: var(--text-secondary); line-height: 1.4;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}

/* Respaldos: cargado = relleno con check (abre la vista previa);
   faltante = trazo discontinuo (lleva a editar para cargarlo). */
.epp-tile-docs { display: flex; flex-wrap: wrap; gap: 6px; margin-top: auto; }
.epp-tile-doc {
    display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px; border-radius: 7px;
    border: 1px solid transparent; font-family: inherit; font-size: 10.5px; font-weight: 600; cursor: pointer;
    background: color-mix(in srgb, var(--success-apagado) 16%, transparent); color: var(--success-apagado);
    transition: filter var(--transition-fast), border-color var(--transition-fast);
}
.epp-tile-doc:hover { filter: brightness(1.15); }
.epp-tile-doc:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.epp-tile-doc.missing {
    background: none; font-weight: 500; color: var(--text-secondary);
    border: 1px dashed color-mix(in srgb, var(--danger-alerta) 45%, transparent);
}
.epp-tile-doc.missing:hover { filter: none; border-color: var(--danger-alerta); color: var(--danger-alerta); }

.epp-empty { text-align: center; padding: var(--space-10) var(--space-6); border: 1.5px dashed var(--gray-500); border-radius: 14px; }
.epp-empty-icon {
    width: 52px; height: 52px; border-radius: 50%; border: 1.5px solid var(--surface-border); color: var(--text-muted);
    display: inline-flex; align-items: center; justify-content: center; margin-bottom: var(--space-3);
}
.epp-empty h3 { font-size: 14px; font-weight: 600; margin: 0 0 4px; }
.epp-empty p { font-size: 12.5px; color: var(--text-secondary); margin: 0 auto var(--space-5); max-width: 420px; line-height: 1.55; }
.epp-sin-resultados { font-size: var(--text-sm); color: var(--text-secondary); padding: var(--space-4) 0; margin: 0; }

/* Formulario (modal) */
.epp-form { display: flex; flex-direction: column; }
.epp-form-docs { display: flex; flex-direction: column; gap: var(--space-3); }
.epp-form-title { font-size: 14px; font-weight: 600; margin: 0; }
.epp-form-hint { font-size: 12px; color: var(--text-secondary); margin: -6px 0 0; line-height: 1.55; }
.epp-slot {
    display: flex; flex-direction: column; gap: var(--space-2);
    padding: 12px 14px; border-radius: var(--radius-md); border: 1px dashed var(--gray-500);
}
.epp-slot.cargado { border-style: solid; border-color: var(--surface-border); }
.epp-slot-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.epp-slot-title { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 500; }
.epp-slot-ok { color: var(--success-apagado); }
.epp-slot-falta { color: var(--danger-alerta); }
.epp-slot-flag { font-size: 10px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--danger-alerta); }
.epp-slot-ayuda { font-size: 12px; color: var(--text-secondary); margin: -4px 0 0; }
.epp-slot-file { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.epp-slot-name {
    display: inline-flex; align-items: center; gap: 6px; min-width: 0; flex: 1;
    font-size: 12.5px; color: var(--text-primary);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.epp-tipo { display: flex; flex-direction: column; gap: 4px; padding-top: var(--space-2); border-top: 1px solid var(--surface-border); }
.epp-tipo .form-label { margin-bottom: 0; }
.epp-borrar-texto { font-size: var(--text-sm); color: var(--text-secondary); line-height: 1.6; margin: 0; }

.me-reassign-warn { display: flex; align-items: center; gap: 10px; background: var(--surface-hover); padding: 10px 12px; border-radius: var(--radius-md); }
.me-affected { margin-top: 14px; max-height: 220px; overflow-y: auto; border: 1px solid var(--surface-border); border-radius: var(--radius-md); }
.me-affected-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--surface-border); }
.me-affected-row:last-child { border-bottom: none; }
.me-affected-name { font-size: var(--text-sm); font-weight: 500; }
`;
