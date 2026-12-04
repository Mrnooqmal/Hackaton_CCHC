import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { personasApi, type PersonaResponse } from '../api/client';
import { tenantsApi, type TenantRole } from '../api/tenants.api';
import { useAuth } from '../context/AuthContext';
import { useObraContext } from '../context/ObraContext';
import { AlertBanner, PageHeader, CollectionView, DataTable, Badge } from '../components/ui';
import type { CollectionMode, DataTableColumn } from '../components/ui';
import { PERMISSIONS } from '../permissions';
import { FiUserPlus, FiUsers, FiUpload, FiMoreVertical, FiKey } from 'react-icons/fi';
import { getCargoLabel } from '../utils/ds44';
import { useCargoCatalog } from '../hooks/useCargoCatalog';
import { Select } from '../components/ui';
import ConfirmModal from '../components/ConfirmModal';
import ObraEquipoPanel from '../components/ObraEquipoPanel';
import { DirectorioSkeleton } from '../components/ui/Skeletons';

// ── helpers ──────────────────────────────────────────────────────────────────

const AVATAR_TINT = { bg: 'rgba(0, 110, 220, 0.12)', fg: '#4d9fff', border: 'rgba(0, 110, 220, 0.25)' };

/** Tamaño de tanda del directorio (rejilla y tabla). */
const PAGINA = 24;

function PersonaAvatar({ p, size = 40 }: { p: PersonaResponse; size?: number }) {
    return (
        <div style={{
            width: size, height: size, borderRadius: '50%', flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontWeight: 700, fontSize: size * 0.38, textTransform: 'uppercase',
            overflow: 'hidden',
            ...(p.fotoPerfil
                ? { border: `1.5px solid ${AVATAR_TINT.border}` }
                : { background: AVATAR_TINT.bg, color: AVATAR_TINT.fg, border: `1.5px solid ${AVATAR_TINT.border}` })
        }}>
            {p.fotoPerfil
                ? <img src={p.fotoPerfil} alt={p.nombre} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : <>{p.nombre[0]}{p.apellido?.[0] ?? p.nombre[1] ?? ''}</>
            }
        </div>
    );
}

export default function PersonasManagement() {
    const { user, hasPermission } = useAuth();
    const { selectedObraId, selectedObra, puedeGestionarEmpresa } = useObraContext();
    const { options: cargoOptions } = useCargoCatalog();
    const navigate = useNavigate();

    const tenantId = user?.tenantId || user?.empresaId || localStorage.getItem('tenant_id') || '';
    // Con una obra activa la página es el equipo de esa obra, sea cual sea el rol:
    // al entrar se eligió trabajar en ella, y el equipo se organiza por cuadrillas.
    // El directorio completo de la empresa —donde se da de alta gente nueva— vive
    // en la vista de empresa: sumar a alguien a una obra es elegirlo de ahí.
    const isObraScoped = Boolean(user && selectedObraId);
    // Sin obra y sin poder administrar la empresa no hay nada que listar: esa
    // persona entró a operar, y su plantel es el de una obra que aún no eligió.
    const isMissingObra = !selectedObraId && !puedeGestionarEmpresa;
    const canCreatePersonas = hasPermission(PERMISSIONS.PERSONAS_CREAR);
    const canBulkUpload = hasPermission(PERMISSIONS.PERSONAS_CREAR);
    const canVerDetalle = hasPermission(PERMISSIONS.PERSONAS_DETALLE);
    const canActivarAccesos = hasPermission(PERMISSIONS.PERSONA_ACTIVAR_ACCESO);
    const botonActivar = canActivarAccesos && (
        <button className="btn btn-secondary" onClick={() => navigate('/personas/activacion')}>
            <FiKey /> Activar accesos
        </button>
    );

    const [personas, setPersonas] = useState<PersonaResponse[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [searchTerm, setSearchTerm] = useState('');
    const [filterRol, setFilterRol] = useState('');
    const [filterCargo, setFilterCargo] = useState('');
    const [mode, setMode] = useState<CollectionMode>('grid');
    // El directorio de una empresa mediana son cientos de personas: la rejilla
    // muestra una tanda y el pie dice cuánto falta, en vez de pintarlas todas.
    const [visibles, setVisibles] = useState(PAGINA);

    const [tenantRoles, setTenantRoles] = useState<TenantRole[]>([]);

    // Unused locally but kept for WorkerDetail-triggered confirm flows
    const [confirmModal, setConfirmModal] = useState<{ isOpen: boolean; title: string; message: string }>({ isOpen: false, title: '', message: '' });
    const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
    // Posición del menú "⋯" en la pantalla. Va en un portal con posición fija:
    // dentro de la tabla (que tiene scroll propio) quedaba recortado con pocas
    // filas (H-19). Si no cabe hacia abajo, se abre hacia arriba.
    const [menuPos, setMenuPos] = useState<{ top: number; right: number; arriba: boolean } | null>(null);
    useEffect(() => {
        if (!menuOpenId) return;
        const cerrar = () => setMenuOpenId(null);
        window.addEventListener('scroll', cerrar, true);
        window.addEventListener('resize', cerrar);
        return () => { window.removeEventListener('scroll', cerrar, true); window.removeEventListener('resize', cerrar); };
    }, [menuOpenId]);

    // Los roles solo se usan en el filtro y la columna del directorio de empresa;
    // el panel de obra trae los suyos.
    useEffect(() => {
        if (!tenantId || isObraScoped) return;
        tenantsApi.get(tenantId).then(res => {
            if (res.success && res.data?.roles?.length) setTenantRoles(res.data.roles);
        }).catch(() => {});
    }, [tenantId, isObraScoped]);

    const fetchPersonas = async () => {
        // En ámbito obra el listado lo trae ObraEquipoPanel (necesita asignaciones
        // y cuadrillas, no solo el plantel): pedirlo aquí sería la misma llamada
        // por duplicado.
        if (!tenantId || isMissingObra || isObraScoped) { setPersonas([]); setLoading(false); return; }
        setLoading(true);
        try {
            const res = await personasApi.list(tenantId);
            if (res.success && res.data) setPersonas(res.data.personas || []);
            else setError(res.error || 'Error al cargar personas');
        } catch { setError('Error de conexión'); }
        finally { setLoading(false); }
    };

    useEffect(() => { fetchPersonas(); }, [tenantId, selectedObraId, isObraScoped]);

    useEffect(() => { setVisibles(PAGINA); }, [searchTerm, filterRol, filterCargo]);

    const filtered = personas.filter(p => {
        const s = searchTerm.toLowerCase().replace(/[.-]/g, '');
        const rut = p.rut.toLowerCase().replace(/[.-]/g, '');
        const matchesSearch = p.nombre.toLowerCase().includes(searchTerm.toLowerCase()) ||
            (p.apellido || '').toLowerCase().includes(searchTerm.toLowerCase()) || rut.includes(s);
        const matchesRol = !filterRol || p.rol === filterRol;
        const matchesCargo = !filterCargo || p.cargo === filterCargo;
        return matchesSearch && matchesRol && matchesCargo;
    });

    const obraNombre = selectedObra?.nombre || selectedObra?.codigo || 'la obra activa';
    // La obra y su comuna encabezan la descripción: quien entró a trabajar en
    // una obra necesita confirmar en cuál está antes de leer el resto.
    const obraLugar = [obraNombre, selectedObra?.comuna].filter(Boolean).join(', ');
    const pageTitle = isObraScoped ? 'Equipo de obra' : 'Personas';
    const pageDescription = isObraScoped
        ? `${obraLugar} · Cuadrillas, cargos y onboarding`
        : 'Directorio de personas, roles y accesos de la empresa';

    // DataTable columns
    const columns: DataTableColumn<PersonaResponse>[] = [
        {
            key: 'nombre',
            header: 'Persona',
            sortable: true,
            sortValue: (p) => p.nombre,
            render: (p) => (
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                    <PersonaAvatar p={p} size={32} />
                    <div>
                        <div style={{ fontWeight: 600 }}>{p.nombre} {p.apellido}</div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', fontFamily: 'monospace' }}>{p.rut}</div>
                    </div>
                </div>
            ),
        },
        {
            key: 'cargo',
            header: 'Cargo',
            hideOnMobile: true,
            render: (p) => <span style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>{getCargoLabel(p.cargo) || '—'}</span>,
        },
        {
            key: 'rol',
            header: 'Rol',
            width: '130px',
            render: (p) => {
                const v = (p.rol === 'admin' || p.rol === 'jefe_obra') ? 'warning' : (p.rol === 'trabajador' ? 'neutral' : 'success');
                const label = tenantRoles.find(r => r.id === p.rol)?.nombre || p.rol || '—';
                return <Badge variant={v as any} size="sm">{label}</Badge>;
            },
        },
        {
            key: 'acciones',
            header: '',
            width: '44px',
            render: (p) => {
                const isOpen = menuOpenId === p.personaId;
                return (
                    <div style={{ position: 'relative' }} onClick={(e) => e.stopPropagation()}>
                        <button
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '4px 6px', color: 'var(--text-muted)' }}
                            aria-label={`Acciones de ${p.nombre}`}
                            aria-expanded={isOpen}
                            onClick={(e) => {
                                if (isOpen) { setMenuOpenId(null); return; }
                                const r = e.currentTarget.getBoundingClientRect();
                                const ALTO_MENU = 140;
                                const arriba = window.innerHeight - r.bottom < ALTO_MENU + 8 && r.top > ALTO_MENU + 8;
                                setMenuPos({ top: arriba ? r.top - 4 : r.bottom + 4, right: window.innerWidth - r.right, arriba });
                                setMenuOpenId(p.personaId);
                            }}
                        >
                            <FiMoreVertical size={16} />
                        </button>
                        {isOpen && menuPos && createPortal(
                            <>
                                <div style={{ position: 'fixed', inset: 0, zIndex: 999 }} onClick={() => setMenuOpenId(null)} />
                                <div role="menu" style={{
                                    position: 'fixed', right: menuPos.right, top: menuPos.top, zIndex: 1000,
                                    transform: menuPos.arriba ? 'translateY(-100%)' : undefined,
                                    background: 'var(--surface-card)', border: '1px solid var(--surface-border)',
                                    borderRadius: 'var(--radius-md)', boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
                                    minWidth: 180, overflow: 'hidden',
                                }}>
                                    {[
                                        { label: 'Ver datos', href: `/personas/${encodeURIComponent(p.rut)}` },
                                        { label: 'Ver asignaciones', href: `/personas/${encodeURIComponent(p.rut)}?tab=asignaciones` },
                                        { label: 'Cumplimiento', href: `/personas/${encodeURIComponent(p.rut)}?tab=cumplimiento` },
                                    ].map((item) => (
                                        <button
                                            key={item.label}
                                            className="btn btn-ghost"
                                            style={{ width: '100%', justifyContent: 'flex-start', padding: '9px 14px', fontSize: 'var(--text-sm)', borderRadius: 0 }}
                                            onClick={() => { setMenuOpenId(null); navigate(item.href); }}
                                        >
                                            {item.label}
                                        </button>
                                    ))}
                                </div>
                            </>,
                            document.body,
                        )}
                    </div>
                );
            },
        },
    ];

    // Card grid view
    const cardGrid = (
        <div className="pdir-grid">
            {filtered.length === 0 ? (
                <div style={{ gridColumn: '1/-1', padding: 'var(--space-10)', textAlign: 'center', color: 'var(--text-muted)' }}>
                    No hay personas que coincidan con los filtros.
                </div>
            ) : filtered.slice(0, visibles).map((p, i) => {
                const rolLabel = tenantRoles.find(r => r.id === p.rol)?.nombre || p.rol || '—';
                const cardInner = (
                    <>
                        <PersonaAvatar p={p} size={52} />
                        <span className="pdir-body">
                            <span className="pdir-name">{p.nombre} {p.apellido}</span>
                            <span className="pdir-rut">{p.rut}</span>
                            <span className="pdir-cargo">{getCargoLabel(p.cargo) || '—'}</span>
                        </span>
                        <span className="pdir-rol">{rolLabel}</span>
                    </>
                );
                const style = { animationDelay: `${Math.min(i * 20, 400)}ms` };
                return canVerDetalle ? (
                    <Link key={p.personaId} to={`/personas/${p.rut}`} className="pdir-card" style={style}>{cardInner}</Link>
                ) : (
                    <div key={p.personaId} className="pdir-card" style={{ ...style, cursor: 'default' }}>{cardInner}</div>
                );
            })}
        </div>
    );

    const tableList = (
        <DataTable
            columns={columns}
            rows={filtered.slice(0, visibles)}
            rowKey={(p) => p.personaId}
            loading={loading}
            onRowClick={canVerDetalle ? (p) => navigate(`/personas/${p.rut}`) : undefined}
            emptyState={
                <div className="empty-state" style={{ padding: 'var(--space-10) 0' }}>
                    <FiUsers size={36} className="empty-state-icon" />
                    <p className="empty-state-description">
                        {isMissingObra ? 'Selecciona una obra para ver el equipo.' : 'No hay personas registradas.'}
                    </p>
                </div>
            }
        />
    );

    if (isObraScoped && selectedObraId) {
        return (
            <div className="page-content">
                <PageHeader banner title={pageTitle} description={pageDescription} actions={botonActivar || undefined} />
                <ObraEquipoPanel obraId={selectedObraId} />
            </div>
        );
    }

    return (
        <>
            <div className="page-content">
                <PageHeader
                    banner
                    title={pageTitle}
                    description={pageDescription}
                    actions={
                        <>
                            {botonActivar}
                            {canBulkUpload && (
                                <button
                                    className="btn btn-secondary"
                                    onClick={() => navigate('/personas/carga-masiva')}
                                >
                                    <FiUpload /> Carga masiva
                                </button>
                            )}
                            {canCreatePersonas && (
                                <button className="btn btn-primary" onClick={() => navigate('/personas/nueva')}>
                                    <FiUserPlus /> Nueva persona
                                </button>
                            )}
                        </>
                    }
                />

                {isMissingObra && (
                    <AlertBanner variant="warning" message="No hay una obra activa. Para ver y gestionar el equipo asignado, usa «Cambiar de obra», en el botón de sesión al final del menú lateral." />
                )}

                {error && <AlertBanner variant="error" message={error} onDismiss={() => setError('')} />}

                {!isMissingObra && (
                    <CollectionView
                        searchValue={searchTerm}
                        onSearchChange={setSearchTerm}
                        searchPlaceholder="Buscar por nombre o RUT…"
                        count={loading ? undefined : filtered.length}
                        total={loading ? undefined : personas.length}
                        mode={mode}
                        onModeChange={setMode}
                        filters={
                            <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                                <div style={{ width: 164 }}>
                                    <Select
                                        ariaLabel="Filtrar por rol"
                                        value={filterRol}
                                        onChange={setFilterRol}
                                        options={[
                                            { value: '', label: 'Todos los roles' },
                                            ...tenantRoles.map(r => ({ value: r.id, label: r.nombre })),
                                        ]}
                                    />
                                </div>
                                <div style={{ width: 180 }}>
                                    <Select
                                        ariaLabel="Filtrar por cargo"
                                        value={filterCargo}
                                        onChange={setFilterCargo}
                                        options={[
                                            { value: '', label: 'Todos los cargos' },
                                            ...cargoOptions,
                                        ]}
                                    />
                                </div>
                            </div>
                        }
                        countNoun="persona"
                        footer={!loading && filtered.length > 0 && (
                            <>
                                <span>Mostrando {Math.min(visibles, filtered.length)} de {filtered.length}</span>
                                {visibles < filtered.length && (
                                    <button
                                        type="button"
                                        className="btn btn-secondary btn-sm"
                                        onClick={() => setVisibles(v => v + PAGINA)}
                                    >
                                        Cargar más
                                    </button>
                                )}
                            </>
                        )}
                        list={loading ? <DirectorioSkeleton vista="list" /> : tableList}
                        grid={loading ? <DirectorioSkeleton vista="grid" /> : cardGrid}
                    />
                )}
            </div>

            <ConfirmModal
                isOpen={confirmModal.isOpen}
                title={confirmModal.title}
                message={confirmModal.message}
                confirmLabel="Confirmar"
                variant="warning"
                onConfirm={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
                onCancel={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
            />

            <style>{`
                .pdir-grid {
                    display: grid;
                    grid-template-columns: repeat(4, minmax(0, 1fr));
                    gap: 12px;
                }
                /* Sin obra activa no hay cuadrillas, así que no hay nada que
                   agrupar: todas las personas valen lo mismo y van en una sola
                   rejilla de tarjetas, la única caja de la página. */
                .pdir-card {
                    display: flex; flex-direction: column; align-items: center; text-align: center;
                    gap: 9px; padding: 20px 14px 14px;
                    border-radius: 12px; border: 1px solid var(--surface-border);
                    background: none;
                    text-decoration: none; color: inherit;
                    transition: transform 0.18s ease, border-color 0.18s;
                    animation: pdirIn 0.3s ease both;
                }
                @keyframes pdirIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
                .pdir-card:hover { transform: translateY(-2px); border-color: var(--accent); }
                .pdir-body { display: flex; flex-direction: column; gap: 3px; width: 100%; }
                .pdir-name {
                    font-size: 13.5px; font-weight: 600; color: var(--text-primary);
                    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
                }
                .pdir-rut { font-family: var(--font-mono); font-size: 11px; color: var(--text-muted); }
                .pdir-cargo {
                    font-size: 11.5px; color: var(--text-secondary);
                    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
                }
                /* El rol es lo que la persona puede hacer en el sistema; el cargo,
                   lo que hace en la obra. Separarlos evita leer uno por el otro. */
                .pdir-rol {
                    padding: 2px 9px; border: 1px solid var(--surface-border); border-radius: 9999px;
                    font-size: 10.5px; color: var(--text-primary); max-width: 100%;
                    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
                }
                @media (max-width: 900px) { .pdir-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
                @media (max-width: 580px) { .pdir-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
            `}</style>
        </>
    );
}
