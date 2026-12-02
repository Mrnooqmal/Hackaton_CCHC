import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Sidebar from './components/Sidebar';
import Header from './components/Header';
import Dashboard from './pages/Dashboard';
import InicioEmpresa from './pages/InicioEmpresa';
import { FUNCIONES } from './config/funciones';
import MisTickets from './pages/MisTickets';
import { SoporteProvider } from './context/SoporteContext';
import PersonasManagement from './pages/PersonasManagement';
import PersonaNueva from './pages/PersonaNueva';
import PersonasCargaMasiva from './pages/PersonasCargaMasiva';
import ActivarAccesos from './pages/ActivarAccesos';
import WorkerDetail from './pages/WorkerDetail';
import WorkerEnroll from './pages/WorkerEnroll';
import DocumentsRepository from './pages/DocumentsRepository';
import Activities from './pages/Activities';
import ActivityNueva from './pages/ActivityNueva';
import ActivityPlanificar from './pages/ActivityPlanificar';
import Surveys from './pages/Surveys';
import SurveyNueva from './pages/SurveyNueva';
import SurveyDetalle from './pages/SurveyDetalle';
import SurveyResponder from './pages/SurveyResponder';
import Incidents from './pages/Incidents';
import IncidentReportar from './pages/IncidentReportar';
import IncidentDetalle from './pages/IncidentDetalle';
import Inbox from './pages/Inbox';
import Login from './pages/Login';
import ChangePassword from './pages/ChangePassword';
import SincronizadorFirmas from './components/firmas/SincronizadorFirmas';
import FirmasEnRevision from './pages/FirmasEnRevision';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import Settings from './pages/Settings';
import MisDatos from './pages/MisDatos';
import EnrollMe from './pages/EnrollMe';
import Unauthorized from './pages/Unauthorized';
import RegisterAdmin from './pages/RegisterAdmin';
import Onboarding from './pages/Onboarding';
import SignatureRequests from './pages/SignatureRequests';
import MySignatures from './pages/MySignatures';
import Obras from './pages/Obras';
import SeleccionObra from './pages/SeleccionObra';
import ObraNueva from './pages/ObraNueva';
import ObraDetalle from './pages/ObraDetalle';
import EstructuraConstituir from './pages/EstructuraConstituir';
import EstructuraOrgano from './pages/EstructuraOrgano';
import Prescripciones from './pages/Prescripciones';
import PrescripcionNueva from './pages/PrescripcionNueva';
import PrescripcionImplementar from './pages/PrescripcionImplementar';
import Crear from './pages/Crear';
import CargosOnboarding from './pages/CargosOnboarding';
import CatalogosActividad from './pages/CatalogosActividad';
import MiEmpresa from './pages/MiEmpresa';
import Equipo from './pages/Equipo';
import About from './pages/About';
import SuggestionsWidget from './components/SuggestionsWidget';
import Footer from './components/Footer';
import { useEffect, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';

// El manual (react-markdown + minisearch + contenido) se carga como chunk aparte:
// solo se descarga al visitar /manual, sin engordar el bundle inicial de la app.
const ManualLayout = lazy(() => import('./manual/ManualLayout'));
// Medición de PBKDF2 en el teléfono (solo fuera de producción; ver la página).
const MedicionPin = lazy(() => import('./pages/MedicionPin'));
import { AuthProvider, useAuth } from './context/AuthContext';
import { LayoutProvider, useLayout } from './context/LayoutContext';
import { ToastProvider } from './context/ToastContext';
import { ObraProvider, useObraContext } from './context/ObraContext';
import { BrandProvider, useBrand } from './context/BrandContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { PERMISSIONS } from './permissions';
import RecorridosProvider from './ayuda/RecorridosProvider';
import './css/index.css';
// Estilos globales, por responsabilidad. EL ORDEN IMPORTA: con igual especificidad
// gana el último, y cada archivo va donde estaban sus reglas en el antiguo App.css.
// En particular, responsive.css va después de ds44/encuestas (en móvil se impone a
// ellas) y antes de utilidades.css (que se impone a él).
import './css/layout.css';
import './css/ds44.css';
import './css/base.css';
import './css/encuestas.css';
import './css/responsive.css';
import './css/utilidades.css';
import './css/incidentes.css';
import './css/firmas.css';
import './css/components.css';
import './css/dashboard.css';
import './css/panorama.css';
import './css/soporte.css';

/**
 * Elige el inicio según el ámbito. Va acá y no dentro de cada página para que
 * ninguna de las dos tenga que saber de la otra.
 */
function Inicio() {
  const { modoEmpresa } = useObraContext();
  return modoEmpresa && FUNCIONES.panoramaEmpresa ? <InicioEmpresa /> : <Dashboard />;
}

function SessionExpiredModal() {
  const { sessionExpired, clearSessionExpired } = useAuth();
  if (!sessionExpired) return null;
  const handleGoToLogin = () => {
    clearSessionExpired();
  };
  return createPortal(
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)',
      backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center',
      justifyContent: 'center', zIndex: 9999999, padding: '1rem'
    }}>
      <div style={{
        background: 'var(--surface-card)', border: '1px solid var(--surface-border)',
        borderRadius: 'var(--radius-xl)', maxWidth: 400, width: '100%',
        padding: '2rem 1.5rem 1.5rem', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.5)',
        textAlign: 'center'
      }}>
        <h2 style={{ fontSize: 'var(--text-2xl)', fontWeight: 700, marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
          Tu sesión ha expirado
        </h2>
        <p style={{ color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: '2rem' }}>
          Por seguridad, tu sesión fue cerrada automáticamente. Por favor, inicia sesión nuevamente.
        </p>
        <a href="/login" onClick={handleGoToLogin} className="btn btn-primary" style={{ display: 'block', width: '100%', textAlign: 'center' }}>
          Volver al inicio de sesión
        </a>
      </div>
    </div>,
    document.body
  );
}

// Rutas que no exigen tener un ámbito elegido: flujo público y pasos previos
// al ingreso a la plataforma.
const RUTAS_SIN_AMBITO = new Set([
  '/login', '/recuperar-clave', '/restablecer-clave', '/register-admin',
  '/onboarding', '/unauthorized', '/equipo', '/about',
  '/change-password', '/enroll-me', '/seleccionar-obra', '/medicion-pin',
]);

function AppContent() {
  const { user, loading: authLoading } = useAuth();
  const { scopeElegido } = useObraContext();
  const { isMobileMenuOpen, closeMobileMenu, isSidebarCollapsed } = useLayout();
  const { setLogo, setPrimaryColor } = useBrand();
  const location = useLocation();

  useEffect(() => {
    if (!user?.branding) return;
    if (user.branding.logoUrl)       setLogo(user.branding.logoUrl, user.branding.logoOscuroUrl || null);
    if (user.branding.colorPrimario) setPrimaryColor(user.branding.colorPrimario);
  }, [user?.branding, setLogo, setPrimaryColor]);

  // El enrolamiento es siempre pantalla completa (sin sidebar): durante el paso de
  // perfil el usuario ya queda `habilitado`, pero el flujo aún no termina, así que
  // no debe volver al layout del sistema. El cambio de contraseña solo bloquea en
  // el primer ingreso (después se puede cambiar desde dentro del sistema).
  const isFirstEntryUser = !!user && (user.passwordTemporal === true || user.habilitado === false);
  const isBlockingStep = !!user && (
    location.pathname === '/enroll-me' ||
    (isFirstEntryUser && location.pathname === '/change-password')
  );

  const routes = (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/recuperar-clave" element={<ForgotPassword />} />
      <Route path="/restablecer-clave" element={<ResetPassword />} />
      <Route path="/register-admin" element={<RegisterAdmin />} />
      {/* Alta de una empresa con licencia de un solo uso. Es pública porque quien
          llega todavía no puede tener sesión: su empresa no existe. La credencial
          es el token del enlace que emitió el operador
          (Backend/scripts/emitir-licencia.js, autorización por IAM). */}
      <Route path="/onboarding" element={<Onboarding />} />
      <Route path="/unauthorized" element={<Unauthorized />} />
      <Route path="/equipo" element={<Equipo />} />
      <Route path="/about" element={<About />} />
      <Route path="/medicion-pin" element={<Suspense fallback={null}><MedicionPin /></Suspense>} />
      {/* Manual de uso: sección nativa React (público + dentro del shell) */}
      <Route path="/manual/*" element={
        <Suspense fallback={<div className="route-outlet" style={{ padding: '2rem', color: 'var(--text-secondary)' }}>Cargando manual…</div>}>
          <ManualLayout />
        </Suspense>
      } />

      {/* Dos inicios, uno por ámbito: administrar la empresa y operar una obra
          son trabajos distintos, como ya lo dice el menú (NAV_EMPRESA declaraba
          un "Inicio" que caía en el inicio de obra). */}
      <Route path="/" element={<ProtectedRoute><Inicio /></ProtectedRoute>} />
      {/* Soporte: cualquiera con sesión puede pedir ayuda. No lleva permiso
          porque quien no puede trabajar es justo quien necesita reportarlo. */}
      <Route path="/soporte" element={<ProtectedRoute><MisTickets /></ProtectedRoute>} />
      <Route path="/personas" element={<ProtectedRoute requiredPermission={PERMISSIONS.PERSONAS_VER}><PersonasManagement /></ProtectedRoute>} />
      <Route path="/personas/nueva" element={<ProtectedRoute requiredPermission={PERMISSIONS.PERSONAS_CREAR}><PersonaNueva /></ProtectedRoute>} />
      <Route path="/personas/carga-masiva" element={<ProtectedRoute requiredPermission={PERMISSIONS.PERSONAS_CREAR}><PersonasCargaMasiva /></ProtectedRoute>} />
      <Route path="/personas/activacion" element={<ProtectedRoute requiredPermission={PERMISSIONS.PERSONA_ACTIVAR_ACCESO}><ActivarAccesos /></ProtectedRoute>} />
      <Route path="/personas/:rut" element={<ProtectedRoute requiredPermission={PERMISSIONS.PERSONAS_DETALLE}><WorkerDetail /></ProtectedRoute>} />

      {/* Legacy routes redirect to unified personas */}
      <Route path="/workers" element={<Navigate to="/personas" replace />} />
      <Route path="/users" element={<Navigate to="/personas" replace />} />
      <Route path="/workers/:rut" element={<ProtectedRoute requiredPermission={PERMISSIONS.PERSONAS_DETALLE}><WorkerDetail /></ProtectedRoute>} />

      {/* Paso posterior al login: elegir obra (o la vista de empresa). */}
      <Route path="/seleccionar-obra" element={<ProtectedRoute><SeleccionObra /></ProtectedRoute>} />

      <Route path="/obras" element={<ProtectedRoute requiredPermission={PERMISSIONS.OBRAS_VER}><Obras /></ProtectedRoute>} />
      <Route path="/obras/nueva" element={<ProtectedRoute requiredPermission={PERMISSIONS.OBRAS_CREAR}><ObraNueva /></ProtectedRoute>} />
      <Route path="/obras/:obraId" element={<ProtectedRoute requiredPermission={PERMISSIONS.OBRAS_DETALLE}><ObraDetalle /></ProtectedRoute>} />

      {/* Estructura preventiva (DS 44): órganos de empresa y de obra. Requiere el
          mismo permiso que administrar obras: constituir un órgano es un acto de
          administración, no una investidura preventiva. */}
      <Route path="/prescripciones" element={<ProtectedRoute requiredPermission={PERMISSIONS.REPOSITORIO_VER}><Prescripciones /></ProtectedRoute>} />
      <Route path="/prescripciones/nueva" element={<ProtectedRoute requiredPermission={PERMISSIONS.REPOSITORIO_VER}><PrescripcionNueva /></ProtectedRoute>} />
      <Route path="/prescripciones/:id/implementar" element={<ProtectedRoute requiredPermission={PERMISSIONS.REPOSITORIO_VER}><PrescripcionImplementar /></ProtectedRoute>} />
      <Route path="/estructura/constituir" element={<ProtectedRoute requiredPermission={PERMISSIONS.OBRAS_DETALLE}><EstructuraConstituir /></ProtectedRoute>} />
      <Route path="/estructura/organos/:organoId" element={<ProtectedRoute requiredPermission={PERMISSIONS.OBRAS_DETALLE}><EstructuraOrgano /></ProtectedRoute>} />

      {/* Constructor de cargos de onboarding (catálogo tenant). Admin + jefe de obra. */}
      <Route path="/cargos-onboarding" element={<ProtectedRoute requiredPermission={PERMISSIONS.CARGOS_GESTIONAR}><CargosOnboarding /></ProtectedRoute>} />
      <Route path="/catalogos-actividad" element={<ProtectedRoute requiredPermission={PERMISSIONS.CARGOS_GESTIONAR}><CatalogosActividad /></ProtectedRoute>} />
      <Route path="/workers/enroll" element={<ProtectedRoute requiredPermission={PERMISSIONS.PERSONAS_CREAR}><WorkerEnroll /></ProtectedRoute>} />
      <Route path="/documents-repository" element={<ProtectedRoute requiredPermission={PERMISSIONS.REPOSITORIO_VER}><DocumentsRepository /></ProtectedRoute>} />
      <Route path="/surveys" element={<ProtectedRoute><Surveys /></ProtectedRoute>} />
      {/* Antes era un modal de la lista; ahora es pantalla completa, como
          Actividades → Nueva actividad. */}
      <Route path="/surveys/nueva" element={<ProtectedRoute requiredPermission={PERMISSIONS.ENCUESTAS_CREAR}><SurveyNueva /></ProtectedRoute>} />
      {/* Detalle y respuesta también eran modales. Sin requiredPermission: a
          cualquiera se le puede asignar una encuesta, y qué ve de ella lo
          decide el backend (GET /surveys/{id}). */}
      <Route path="/surveys/:surveyId" element={<ProtectedRoute><SurveyDetalle /></ProtectedRoute>} />
      <Route path="/surveys/:surveyId/responder" element={<ProtectedRoute><SurveyResponder /></ProtectedRoute>} />
      <Route path="/incidents" element={<ProtectedRoute><Incidents /></ProtectedRoute>} />
      {/* Antes era un modal de la lista; ahora es pantalla completa, como
          Actividades → Nueva actividad. Sin requiredPermission: cualquiera
          puede reportar un hallazgo, y el segmentado "Incidente" queda
          deshabilitado dentro de la página si falta INCIDENTES_REPORTAR. */}
      <Route path="/incidents/reportar" element={<ProtectedRoute><IncidentReportar /></ProtectedRoute>} />
      <Route path="/incidents/:id" element={<ProtectedRoute><IncidentDetalle /></ProtectedRoute>} />
      <Route path="/activities" element={<ProtectedRoute requiredPermission={PERMISSIONS.ACTIVIDADES_VER}><Activities /></ProtectedRoute>} />
      {/* Antes eran modales de la lista; ahora son pantallas completas, como
          Personas → Nueva persona. */}
      <Route path="/activities/nueva" element={<ProtectedRoute requiredPermission={PERMISSIONS.ACTIVIDADES_CREAR}><ActivityNueva /></ProtectedRoute>} />
      <Route path="/activities/planificar" element={<ProtectedRoute requiredPermission={PERMISSIONS.ACTIVIDADES_PLANIFICAR}><ActivityPlanificar /></ProtectedRoute>} />
      <Route path="/signature-requests" element={<ProtectedRoute><SignatureRequests /></ProtectedRoute>} />
      <Route path="/my-signatures" element={<ProtectedRoute><MySignatures /></ProtectedRoute>} />
      <Route path="/firmas/revision" element={<ProtectedRoute requiredPermission={PERMISSIONS.FIRMAS_CREAR}><FirmasEnRevision /></ProtectedRoute>} />
      <Route path="/inbox" element={<ProtectedRoute><Inbox /></ProtectedRoute>} />
      <Route path="/change-password" element={<ProtectedRoute><ChangePassword /></ProtectedRoute>} />
      <Route path="/mi-empresa" element={<ProtectedRoute requiredPermission={PERMISSIONS.EMPRESA_VER}><MiEmpresa /></ProtectedRoute>} />
      <Route path="/crear" element={<ProtectedRoute><Crear /></ProtectedRoute>} />
      <Route path="/configuracion" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
      <Route path="/mis-datos" element={<ProtectedRoute><MisDatos /></ProtectedRoute>} />
      <Route path="/settings" element={<Navigate to="/configuracion" replace />} />
      <Route path="/enroll-me" element={<ProtectedRoute><EnrollMe /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );

  // Mientras se revalida el token de una recarga no se sabe aún qué mostrar:
  // una sola pantalla de carga evita que asome el login y luego la app.
  if (authLoading && localStorage.getItem('auth_token')) {
    return (
      <div className="app-boot" role="status" aria-label="Cargando">
        <div className="spinner" />
      </div>
    );
  }

  if (isBlockingStep) {
    return (
      <>
        <SessionExpiredModal />
        <main className="onboarding-content">
          <div className="route-outlet">
            {routes}
          </div>
        </main>
      </>
    );
  }

  // El manual se muestra a pantalla completa, fuera del shell de la app (sin
  // header, sidebar ni footer): es un sitio de documentación con su propia
  // navegación interna, pero mantiene el diseño y el ruteo in-app.
  const isManualRoute = location.pathname === '/manual' || location.pathname.startsWith('/manual/');
  if (isManualRoute) {
    return (
      <div className="manual-standalone">
        <SessionExpiredModal />
        <div className="route-outlet">
          {routes}
        </div>
      </div>
    );
  }

  // La obra se elige una vez al entrar, no con un selector suelto en el header:
  // hasta que haya ámbito (una obra o la vista de empresa) la app no se
  // renderiza y la elección ocupa la pantalla completa, como el login.
  if (user && location.pathname === '/seleccionar-obra') {
    return (
      <>
        <SessionExpiredModal />
        <div className="route-outlet">
          {routes}
        </div>
      </>
    );
  }

  if (user && !scopeElegido && !RUTAS_SIN_AMBITO.has(location.pathname)) {
    return <Navigate to="/seleccionar-obra" state={{ from: location }} replace />;
  }

  const layout = (
    <div className={`app-layout ${!user ? 'auth-mode' : ''} ${user && isSidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <SessionExpiredModal />
      {user && <Sidebar isOpen={isMobileMenuOpen} onClose={closeMobileMenu} />}
      <main className={user ? 'main-content' : 'auth-content'}>
        {user && <Header />}
        {/* Firma sin conexión: envía lo pendiente desde cualquier pantalla y
            ofrece habilitar el turno con señal. */}
        {user && <SincronizadorFirmas />}
        
        <div className="route-outlet">
          {routes}
        </div>
        {user && <SuggestionsWidget />}
        {user && <Footer />}
      </main>
    </div>
  );

  // El formulario de ayuda se monta sobre el layout, no dentro de una ruta: así
  // se abre encima de la pantalla donde está el problema y puede registrar cuál
  // era. Sin sesión no hay a quién atribuir un ticket, así que no se monta.
  return user ? <SoporteProvider>{layout}</SoporteProvider> : layout;
}

function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <ObraProvider>
          <LayoutProvider>
            <BrandProvider>
              <BrowserRouter>
                <RecorridosProvider>
                  <AppContent />
                </RecorridosProvider>
              </BrowserRouter>
            </BrandProvider>
          </LayoutProvider>
        </ObraProvider>
      </ToastProvider>
    </AuthProvider>
  );
}

export default App;