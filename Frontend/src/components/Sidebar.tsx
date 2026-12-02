import { useEffect, useMemo, useRef, useState } from 'react';
import type { IconType } from 'react-icons';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import ConfirmModal from './ConfirmModal';
import {
    FiHome,
    FiUsers,
    FiFileText,
    FiCalendar,
    FiEdit3,
    FiLifeBuoy,
    FiSettings,
    FiBriefcase,
    FiAlertTriangle,
    FiCheckSquare,
    FiLogOut,
    FiList,
    FiClipboard,
    FiShield,
    FiMapPin,
    FiRepeat,
    FiMoreHorizontal
} from 'react-icons/fi';
import { surveysApi } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useObraContext } from '../context/ObraContext';
import { useSoporte } from '../context/SoporteContext';
import { PERMISSIONS } from '../permissions';
import { ancla } from '../ayuda/registro';
import { resumenDelEquipo } from '../utils/colaFirmas';
import { contarFirmasPendientes, EVENTO_FIRMAS_CAMBIARON } from '../utils/firmasPendientes';

interface SidebarProps {
    isOpen?: boolean;
    onClose?: () => void;
}

interface NavItem {
    path: string;
    icon: IconType;
    label: string;
    permission?: string;
    badge?: number;
}

interface NavSection {
    section: string;
    items: NavItem[];
}

// El menú depende del ámbito con el que se entró: administrar la empresa y
// operar una obra son dos trabajos distintos, y mezclar ambos menús fue lo que
// hizo confuso el diseño anterior.
//
// Cada ítem declara el permiso de vista que lo habilita; el render filtra por
// hasPermission y oculta secciones vacías. Los módulos sin permiso (Inicio,
// Firmas, Incidentes, Encuestas) son siempre visibles; sus subacciones se
// gatean dentro de la página. El admin tiene bypass total en hasPermission,
// por lo que ve todos los ítems.
//
// Configuración no está en el menú: es una acción sobre la propia cuenta, no un
// módulo de trabajo, y vive en el pie junto a cambiar de obra y cerrar sesión.

/** Vista de empresa: solo administración, ninguna operación de obra. */
const NAV_EMPRESA: NavSection[] = [
    {
        section: 'Principal',
        items: [
            { path: '/', icon: FiHome, label: 'Inicio' },
        ]
    },
    {
        section: 'Gestión',
        items: [
            { path: '/obras', icon: FiMapPin, label: 'Obras', permission: PERMISSIONS.OBRAS_VER },
            // El alta de personas es un acto de empresa: aquí está el plantel
            // completo. Dentro de una obra el mismo módulo muestra solo su equipo
            // y solo deja sumar gente que ya existe a este nivel.
            { path: '/personas', icon: FiUsers, label: 'Personas', permission: PERMISSIONS.PERSONAS_VER },
        ]
    },
    {
        section: 'Sistema',
        items: [
            { path: '/mi-empresa', icon: FiBriefcase, label: 'Mi Empresa', permission: PERMISSIONS.EMPRESA_VER },
            { path: '/cargos-onboarding', icon: FiCheckSquare, label: 'Onboarding', permission: PERMISSIONS.CARGOS_GESTIONAR },
            { path: '/catalogos-actividad', icon: FiList, label: 'Catálogos', permission: PERMISSIONS.CARGOS_GESTIONAR },
        ]
    }
];

/**
 * Dentro de una obra: su operación diaria. Los módulos de empresa (Mi Empresa,
 * Onboarding, Catálogos) viven en la otra vista. `obraId` puede faltar cuando
 * alguien sin obras asignadas entra igual a la plataforma; ahí el primer ítem
 * cae al listado y el permiso lo oculta si no corresponde.
 */
const navObra = (obraId: string | null): NavSection[] => [
    {
        section: 'Principal',
        items: [
            { path: '/', icon: FiHome, label: 'Inicio' },
        ]
    },
    {
        section: 'Gestión',
        items: [
            obraId
                ? { path: `/obras/${obraId}`, icon: FiMapPin, label: 'Detalle de obra', permission: PERMISSIONS.OBRAS_DETALLE }
                : { path: '/obras', icon: FiMapPin, label: 'Obras', permission: PERMISSIONS.OBRAS_VER },
            { path: '/personas', icon: FiUsers, label: 'Personas', permission: PERMISSIONS.PERSONAS_VER },
            { path: '/documents-repository', icon: FiFileText, label: 'Repositorio', permission: PERMISSIONS.REPOSITORIO_VER },
            { path: '/activities', icon: FiCalendar, label: 'Actividades', permission: PERMISSIONS.ACTIVIDADES_VER },
            { path: '/surveys', icon: FiClipboard, label: 'Encuestas' },
        ]
    },
    {
        section: 'Cumplimiento',
        items: [
            { path: '/my-signatures', icon: FiEdit3, label: 'Mis firmas' },
            { path: '/firmas/revision', icon: FiCheckSquare, label: 'Firmas en revisión', permission: PERMISSIONS.FIRMAS_CREAR },
            { path: '/incidents', icon: FiAlertTriangle, label: 'Incidentes' },
            { path: '/prescripciones', icon: FiShield, label: 'Prescripciones', permission: PERMISSIONS.REPOSITORIO_VER },
        ]
    },
];

export default function Sidebar({ isOpen = false, onClose }: SidebarProps = {}) {
    const location = useLocation();
    const navigate = useNavigate();
    const { user, hasPermission, logout } = useAuth();
    const { abrirSoporte } = useSoporte();
    const { selectedObraId, selectedObra, modoEmpresa, puedeGestionarEmpresa, puedeCambiarDeObra, cambiarDeObra } = useObraContext();
    const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

    /**
     * Cerrar sesión borra los vales de firma sin conexión del equipo (no las
     * firmas por enviar, que se quedan). Si hay algo de eso, se dice con cuántos
     * son, para que el supervisor no deje a su cuadrilla sin poder firmar por un
     * toque equivocado.
     */
    // Los vales se renuevan solos y sin ellos se firma igual: no hay nada que avisar
    // de ellos. Las firmas por enviar no se pierden, pero conviene saberlo.
    const mensajeCierre = () => {
        const { firmas } = resumenDelEquipo();
        if (firmas === 0) return '¿Estás seguro de que quieres cerrar sesión?';
        return `En este equipo ${firmas === 1 ? 'hay 1 firma por enviar' : `hay ${firmas} firmas por enviar`}: no se pierden, y se envían la próxima vez que alguien de la empresa entre con señal en este equipo. ¿Cerrar sesión igual?`;
    };
    const [showObraConfirm, setShowObraConfirm] = useState(false);
    const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
    const [pendingSurveyCount, setPendingSurveyCount] = useState(0);
    const [pendingFirmasCount, setPendingFirmasCount] = useState(0);
    const sessionMenuRef = useRef<HTMLDivElement | null>(null);
    const sessionTriggerRef = useRef<HTMLButtonElement | null>(null);
    const pendingBadgeLabel = pendingSurveyCount > 99 ? '99+' : String(pendingSurveyCount);

    // Las notificaciones viven en el Header (campana con badge), no en el sidebar.

    // Encuestas por responder. Cualquiera con sesión puede tenerlas: antes solo
    // se contaban para `trabajador` y `prevencionista`, y se buscaba a la persona
    // en `recipients`, que el listado ya no trae. `miAsignacion` lo resuelve el
    // backend para quien pregunta.
    const personaId = user?.personaId;
    useEffect(() => {
        // Sin persona no se consulta; el badge se oculta abajo (sin poner el
        // contador en 0 desde el efecto, que fuerza un render de más).
        if (!personaId) return;

        let cancelled = false;

        const loadPendingSurveys = async () => {
            try {
                const response = await surveysApi.list();
                if (cancelled) return;
                const surveys = response.success ? response.data?.surveys || [] : [];
                setPendingSurveyCount(surveys.filter((s) => s.miAsignacion?.estado === 'pendiente').length);
            } catch {
                if (!cancelled) setPendingSurveyCount(0);
            }
        };

        loadPendingSurveys();
        // Cada minuto: el listado lee también la tabla (preguntas y asignación),
        // y responder ya refresca al instante con el evento de abajo.
        const intervalId = window.setInterval(loadPendingSurveys, 60000);
        const handleSurveyResponded = () => {
            loadPendingSurveys();
        };
        window.addEventListener('surveyResponded', handleSurveyResponded);

        return () => {
            cancelled = true;
            window.clearInterval(intervalId);
            window.removeEventListener('surveyResponded', handleSurveyResponded);
        };
    }, [personaId]);

    // Firmas por hacer, igual que las encuestas. Se recuenta cada minuto, al
    // firmar o sincronizar (evento) y al volver la señal. Sin señal se queda
    // el último número: un 0 diría "al día" sin saberlo.
    useEffect(() => {
        if (!personaId) return;
        let cancelled = false;
        const cargar = async () => {
            const n = await contarFirmasPendientes(personaId).catch(() => null);
            if (!cancelled && n !== null) setPendingFirmasCount(n);
        };
        cargar();
        const intervalId = window.setInterval(cargar, 60000);
        window.addEventListener(EVENTO_FIRMAS_CAMBIARON, cargar);
        window.addEventListener('online', cargar);
        return () => {
            cancelled = true;
            window.clearInterval(intervalId);
            window.removeEventListener(EVENTO_FIRMAS_CAMBIARON, cargar);
            window.removeEventListener('online', cargar);
        };
    }, [personaId]);


    // Solo quien entró a administrar la empresa ve el menú de empresa: alguien
    // sin obras asignadas también queda sin obra activa, y ahí lo que necesita
    // es su operación (firmas, encuestas), no la administración.
    const navSections = useMemo(
        () => (modoEmpresa && puedeGestionarEmpresa ? NAV_EMPRESA : navObra(selectedObraId)),
        [modoEmpresa, puedeGestionarEmpresa, selectedObraId]
    );

    useEffect(() => {
        if (!sessionMenuOpen) return;
        const handleClickOutside = (event: MouseEvent) => {
            if (sessionMenuRef.current && !sessionMenuRef.current.contains(event.target as Node)) {
                setSessionMenuOpen(false);
            }
        };
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            setSessionMenuOpen(false);
            // Sin esto el foco se queda en el vacío que dejó el menú.
            sessionTriggerRef.current?.focus();
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleEscape);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleEscape);
        };
    }, [sessionMenuOpen]);

    const handleLinkClick = () => {
        if (onClose) {
            onClose();
        }
    };

    // Cambiar de obra devuelve al paso de selección posterior al login.
    const handleCambiarDeObra = () => {
        setShowObraConfirm(false);
        setSessionMenuOpen(false);
        if (onClose) onClose();
        cambiarDeObra();
        navigate('/seleccionar-obra');
    };

    const handleIrAConfiguracion = () => {
        setSessionMenuOpen(false);
        if (onClose) onClose();
        navigate('/configuracion');
    };

    // Nombrar el ámbito del que se sale es lo que vuelve útil la confirmación:
    // sin eso solo pregunta si de verdad se pulsó el botón.
    const ambitoActual = modoEmpresa
        ? 'la gestión de la empresa'
        : selectedObra?.nombre
            ? `«${selectedObra.nombre}»`
            : 'la obra actual';

    return (
        <>
            {/* Overlay for mobile */}
            {isOpen && onClose && (
                <div
                    className={`sidebar-overlay ${isOpen ? 'active' : ''}`}
                    onClick={onClose}
                />
            )}

            <ConfirmModal
                isOpen={showObraConfirm}
                title="Cambiar de obra"
                message={`¿Estás seguro de que quieres cambiar de obra? Saldrás de ${ambitoActual} y volverás a elegir dónde trabajar.`}
                confirmLabel="Cambiar de obra"
                cancelLabel="Cancelar"
                variant="primary"
                icon={<FiRepeat size={32} />}
                onConfirm={handleCambiarDeObra}
                onCancel={() => setShowObraConfirm(false)}
            />

            <ConfirmModal
                isOpen={showLogoutConfirm}
                title="Cerrar sesión"
                message={mensajeCierre()}
                confirmLabel="Cerrar sesión"
                cancelLabel="Cancelar"
                variant="danger"
                onConfirm={() => { setShowLogoutConfirm(false); logout(); }}
                onCancel={() => setShowLogoutConfirm(false)}
            />

            <aside className={`sidebar ${isOpen ? 'mobile-open' : ''}`}>
                <nav className="sidebar-nav" {...ancla('global.menu-lateral')}>
                    {navSections.map((section: NavSection) => {
                        // Permissions are already filtered by role, but keep this for double-checking
                        const visibleItems = section.items.filter((item: NavItem) =>
                            !item.permission || hasPermission(item.permission)
                        );

                        if (visibleItems.length === 0) return null;

                        return (
                            <div key={section.section} className="nav-section">
                                <div className="nav-section-title">{section.section}</div>
                                {visibleItems.map((item: NavItem) => {
                                    const Icon = item.icon;
                                    const isActive = location.pathname === item.path;
                                    const showSurveyBadge = item.path === '/surveys' && !!personaId && pendingSurveyCount > 0;
                                    const showFirmasBadge = item.path === '/my-signatures' && !!personaId && pendingFirmasCount > 0;
                                    const showStaticBadge = !showSurveyBadge && !showFirmasBadge && typeof item.badge === 'number' && item.badge > 0;

                                    return (
                                        <Link
                                            key={item.path}
                                            to={item.path}
                                            className={`nav-item ${isActive ? 'active' : ''}`}
                                            onClick={handleLinkClick}
                                        >
                                            <span className="nav-item-icon">
                                                <Icon />
                                            </span>
                                            <span>{item.label}</span>
                                            {showSurveyBadge && (
                                                <span className="nav-item-badge survey-badge">
                                                    {pendingBadgeLabel}
                                                </span>
                                            )}
                                            {showFirmasBadge && (
                                                <span
                                                    className="nav-item-badge survey-badge"
                                                    aria-label={`${pendingFirmasCount} ${pendingFirmasCount === 1 ? 'firma pendiente' : 'firmas pendientes'}`}
                                                >
                                                    {pendingFirmasCount > 99 ? '99+' : pendingFirmasCount}
                                                </span>
                                            )}
                                            {showStaticBadge && (
                                                <span className="nav-item-badge">
                                                    {item.badge}
                                                </span>
                                            )}
                                        </Link>
                                    );
                                })}
                            </div>
                        );
                    })}
                </nav>
                {user && (() => {
                    const initials = [user.nombre, user.apellido]
                        .filter(Boolean)
                        .map((s) => s[0].toUpperCase())
                        .join('');
                    const roleLabels: Record<string, string> = {
                        admin: 'Administrador',
                        jefe_obra: 'Jefe de Obra',
                        supervisor: 'Supervisor',
                        prevencionista: 'Prevencionista',
                        trabajador: 'Trabajador',
                    };
                    const roleLabel = roleLabels[user.rol] ?? user.rol;
                    return (
                        <div className="sidebar-footer">
                            <div className="sidebar-user">
                                <button
                                    type="button"
                                    className="sidebar-user-link"
                                    onClick={handleIrAConfiguracion}
                                    title="Ir a la configuración de tu cuenta"
                                >
                                    <span className="sidebar-user-avatar">
                                        {user.fotoPerfil
                                            ? <img src={user.fotoPerfil} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
                                            : initials}
                                    </span>
                                    <span className="sidebar-user-meta">
                                        <span className="sidebar-user-name">
                                            {user.nombre} {user.apellido}
                                        </span>
                                        <span className="sidebar-user-role">{roleLabel}</span>
                                    </span>
                                </button>

                                <div className="sidebar-session" ref={sessionMenuRef}>
                                    <button
                                        type="button"
                                        ref={sessionTriggerRef}
                                        className="sidebar-menu-trigger"
                                        {...ancla('global.menu-sesion')}
                                        onClick={() => setSessionMenuOpen((prev) => !prev)}
                                        title="Más opciones"
                                        aria-label="Más opciones"
                                        aria-haspopup="menu"
                                        aria-expanded={sessionMenuOpen}
                                    >
                                        <FiMoreHorizontal />
                                    </button>

                                    {sessionMenuOpen && (
                                        <div className="sidebar-session-menu" role="menu">
                                            <button
                                                type="button"
                                                role="menuitem"
                                                className="sidebar-session-item"
                                                onClick={handleIrAConfiguracion}
                                            >
                                                <FiSettings />
                                                <span>Configurar mi perfil</span>
                                            </button>
                                            {/* Soporte va acá y no en el menú de
                                                trabajo: pedir ayuda no es un
                                                módulo, es una acción sobre la
                                                propia sesión, como configurar el
                                                perfil o cambiar de obra. */}
                                            <button
                                                type="button"
                                                role="menuitem"
                                                className="sidebar-session-item"
                                                onClick={() => { setSessionMenuOpen(false); abrirSoporte(); }}
                                            >
                                                <FiLifeBuoy />
                                                <span>Pedir ayuda</span>
                                            </button>
                                            {puedeCambiarDeObra && (
                                                <button
                                                    type="button"
                                                    role="menuitem"
                                                    className="sidebar-session-item"
                                                    onClick={() => { setSessionMenuOpen(false); setShowObraConfirm(true); }}
                                                >
                                                    <FiRepeat />
                                                    <span>Cambiar de obra</span>
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                role="menuitem"
                                                className="sidebar-session-item sidebar-session-item--danger"
                                                onClick={() => { setSessionMenuOpen(false); setShowLogoutConfirm(true); }}
                                            >
                                                <FiLogOut />
                                                <span>Cerrar sesión</span>
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    );
                })()}

                <style>{`
                /* Attention badge styles */
                .inbox-badge,
                .survey-badge {
                    background: var(--danger-500) !important;
                    animation: pulse-badge 2s infinite;
                }
                @keyframes pulse-badge {
                    0%, 100% { transform: scale(1); }
                    50% { transform: scale(1.1); }
                }

                /* Notification FAB (Floating Action Button) */
                .notification-fab {
                    position: fixed;
                    bottom: var(--space-6);
                    right: var(--space-6);
                    width: 56px;
                    height: 56px;
                    border-radius: 50%;
                    background: linear-gradient(135deg, var(--primary-500), var(--primary-600));
                    color: white;
                    border: none;
                    cursor: pointer;
                    box-shadow: var(--shadow-lg);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-size: 24px;
                    transition: transform 0.2s, box-shadow 0.2s;
                    z-index: 1000;
                }
                .notification-fab:hover {
                    transform: scale(1.1);
                    box-shadow: var(--shadow-xl);
                }
                .notification-fab-badge {
                    position: absolute;
                    top: -4px;
                    right: -4px;
                    background: var(--danger-500);
                    color: white;
                    font-size: 11px;
                    font-weight: 700;
                    padding: 2px 6px;
                    border-radius: 10px;
                    min-width: 20px;
                    text-align: center;
                }

                /* Notification Popup */
                .notification-popup {
                    position: fixed;
                    bottom: calc(var(--space-6) + 70px);
                    right: var(--space-6);
                    width: 360px;
                    max-height: 400px;
                    background: var(--surface-card);
                    border-radius: var(--radius-xl);
                    box-shadow: var(--shadow-2xl);
                    border: 1px solid var(--surface-border);
                    z-index: 1001;
                    overflow: hidden;
                    animation: slideUp 0.3s ease;
                }
                @keyframes slideUp {
                    from { opacity: 0; transform: translateY(20px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                .notification-popup-header {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    padding: var(--space-4);
                    border-bottom: 1px solid var(--surface-border);
                    font-weight: 600;
                }
                .notification-popup-header span {
                    display: flex;
                    align-items: center;
                    gap: var(--space-2);
                }
                .notification-popup-header button {
                    background: none;
                    border: none;
                    color: var(--text-muted);
                    cursor: pointer;
                    padding: var(--space-1);
                    display: flex;
                }
                .notification-popup-header button:hover {
                    color: var(--text-primary);
                }
                .notification-popup-list {
                    max-height: 280px;
                    overflow-y: auto;
                }
                .notification-popup-item {
                    display: flex;
                    align-items: flex-start;
                    gap: var(--space-3);
                    padding: var(--space-3) var(--space-4);
                    text-decoration: none;
                    color: inherit;
                    transition: background 0.2s;
                }
                .notification-popup-item:hover {
                    background: var(--surface-hover);
                }
                .notification-popup-icon {
                    width: 36px;
                    height: 36px;
                    border-radius: 50%;
                    background: var(--primary-100);
                    color: var(--primary-600);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    flex-shrink: 0;
                }
                .notification-popup-content {
                    flex: 1;
                    min-width: 0;
                }
                .notification-popup-title {
                    font-size: var(--text-sm);
                    font-weight: 500;
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                }
                .notification-popup-meta {
                    font-size: var(--text-xs);
                    color: var(--text-muted);
                }
                .notification-popup-footer {
                    display: block;
                    text-align: center;
                    padding: var(--space-3);
                    border-top: 1px solid var(--surface-border);
                    color: var(--primary-500);
                    text-decoration: none;
                    font-weight: 500;
                    font-size: var(--text-sm);
                }
                .notification-popup-footer:hover {
                    background: var(--surface-hover);
                }

                /* Hide FAB on small screens */
                @media (max-width: 1024px) {
                    .notification-fab,
                    .notification-popup {
                        display: none;
                    }
                }

                .sidebar-theme-toggle {
                    margin: var(--space-4);
                }
                .sidebar-theme-toggle .btn {
                    width: 100%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    gap: var(--space-2);
                }
            `}</style>
            </aside>
        </>
    );
}
