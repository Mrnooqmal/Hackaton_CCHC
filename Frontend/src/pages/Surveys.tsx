import { useEffect, useMemo, useState, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { surveysApi, type SurveyListItem } from '../api/client';
import {
    FiPlus,
    FiCheckCircle,
    FiAlertCircle,
    FiArrowDown,
    FiChevronRight,
    FiClipboard,
    FiSearch,
} from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useObraContext } from '../context/ObraContext';
import { PERMISSIONS } from '../permissions';
import { useOfflineSignature } from '../hooks/useOfflineSignature';
import { useAlVolverLaSenal, useHaySenal } from '../hooks/useSenal';
import SinConexion from '../components/SinConexion';
import { PageHeader } from '../components/ui';
import { SurveyRowsSkeleton } from '../components/surveys/SurveysSkeleton';
import { Avance, FechaIndice, Llenado } from '../components/surveys/PiezasEncuesta';
import { useCargoCatalog } from '../hooks/useCargoCatalog';
import { antiguedadAsignacion, estadoAvance, etiquetaAudiencia, fechaCorta, guardarPreguntasEnCache, leerPreguntasEnCache, porcentaje } from '../utils/encuestas';

type Pestana = 'created' | 'assigned';

const coincideBusqueda = (survey: SurveyListItem, busqueda: string) => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return true;
    return survey.titulo.toLowerCase().includes(q) || (survey.descripcion || '').toLowerCase().includes(q);
};

const fechaMs = (survey: SurveyListItem) => new Date(survey.createdAt || 0).getTime() || 0;

/**
 * Encuestas: las que gestiono y las que me asignaron.
 *
 * "Mis encuestas asignadas" sale de `miAsignacion`, que el backend calcula por
 * persona. Antes se buscaba a la persona en `survey.recipients`, que el listado
 * dejó de traer el 23 de septiembre de 2026 (el índice no proyecta el RUT de
 * los destinatarios): desde ahí a nadie le aparecía nada. Y además solo se
 * buscaba para los roles `trabajador` y `prevencionista`, así que un admin al
 * que se le asignaba una encuesta nunca la veía. Ahora a cualquiera con sesión
 * le aparece lo que tenga asignado.
 */
export default function Surveys() {
    const navigate = useNavigate();
    const location = useLocation();
    const { user, hasPermission } = useAuth();
    const { pendingCount } = useOfflineSignature();
    const hay = useHaySenal();
    const { nombreCargo } = useCargoCatalog();
    const { obras } = useObraContext();
    const canManageSurveys = hasPermission(PERMISSIONS.ENCUESTAS_CREAR);
    const [surveys, setSurveys] = useState<SurveyListItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    // Al volver de responder, se cae en "Mis encuestas asignadas".
    const [activeTab, setActiveTab] = useState<Pestana>(
        (location.state as { pestana?: Pestana } | null)?.pestana || 'created'
    );
    const [showOnlyMine, setShowOnlyMine] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    // La fecha de creación es el índice de la lista: lo último creado va primero.
    const [masRecientes, setMasRecientes] = useState(true);
    // La lista no se pudo cargar por falta de señal: no se muestran ceros.
    const [sinDatos, setSinDatos] = useState(false);

    const loadData = async () => {
        setLoading(true);
        setError('');
        try {
            const res = await surveysApi.list();
            if (res.success && res.data) {
                setSurveys(res.data.surveys || []);
                setSinDatos(false);
                precargarPendientes(res.data.surveys || []);
            } else if (res.sinRed) {
                // Lo ya cargado sigue valiendo; si no había nada, se dice que no
                // está disponible sin conexión (el aviso de "sin señal" es el del layout).
                setSinDatos(true);
            } else {
                setError(res.error || 'No fue posible cargar las encuestas');
            }
        } catch (err) {
            console.error(err);
            setError('Error de conexión al cargar encuestas');
        } finally {
            setLoading(false);
        }
    };

    // Las preguntas de lo pendiente se guardan ahora, con red, para poder
    // responder en terreno sin ella. Son pocas y solo las que faltan.
    const precargarPendientes = (lista: SurveyListItem[]) => {
        if (!navigator.onLine) return;
        lista
            .filter((s) => s.miAsignacion?.estado === 'pendiente' && !leerPreguntasEnCache(s.surveyId))
            .forEach((s) => {
                surveysApi.get(s.surveyId)
                    .then((res) => { if (res.success && res.data) guardarPreguntasEnCache(res.data); })
                    .catch(() => {});
            });
    };

    // Carga inicial; después se recarga a mano (al sincronizar lo pendiente).
    useEffect(() => {
        loadData();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Sin datos por falta de señal: se cargan solos cuando vuelve.
    useAlVolverLaSenal(loadData, sinDatos);

    // Lo respondido sin red lo envía SincronizadorFirmas. Cuando baja la cola, se recarga.
    const pendientesAntes = useRef(pendingCount);
    useEffect(() => {
        if (pendingCount < pendientesAntes.current) loadData();
        pendientesAntes.current = pendingCount;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pendingCount]);

    const mySurveys = useMemo(
        () => surveys.filter((s) => s.createdBy === user?.personaId),
        [surveys, user?.personaId]
    );

    const createdVisible = useMemo(
        () => (showOnlyMine ? mySurveys : surveys)
            .filter((s) => coincideBusqueda(s, searchQuery))
            .sort((a, b) => (masRecientes ? 1 : -1) * (fechaMs(b) - fechaMs(a))),
        [showOnlyMine, mySurveys, surveys, searchQuery, masRecientes]
    );

    const asignadas = useMemo(
        () => surveys.filter((s) => s.miAsignacion).sort((a, b) => fechaMs(b) - fechaMs(a)),
        [surveys]
    );
    const pendientesTotal = asignadas.filter((s) => s.miAsignacion?.estado !== 'respondida').length;

    // Quien no gestiona encuestas no tiene pestañas: solo ve lo suyo.
    const pestana: Pestana = canManageSurveys ? activeTab : 'assigned';

    /** Nada cargado y sin señal: ni ceros ni "Estás al día". */
    const noDisponible = sinDatos && surveys.length === 0;
    const buscando = searchQuery.trim() !== '';

    const renderFilaAsignada = (survey: SurveyListItem) => {
        const respondida = survey.miAsignacion?.estado === 'respondida';
        const meta = respondida
            ? `Respondida el ${fechaCorta(survey.miAsignacion?.respondedAt)}`
            : survey.esFichaSalud
                ? 'Asignada automáticamente al ingresar a la obra'
                : '';
        const antiguedad = antiguedadAsignacion(survey.createdAt);
        return (
            <li key={survey.surveyId}>
                <Link
                    to={respondida ? `/surveys/${survey.surveyId}` : `/surveys/${survey.surveyId}/responder`}
                    className={`survey-row ${respondida ? 'is-respondida' : ''}`}
                    aria-label={respondida ? `Ver ${survey.titulo}` : `Responder ${survey.titulo}`}
                >
                    <FechaIndice valor={survey.createdAt} />
                    <span className="survey-row-main">
                        <span className="survey-row-title">{survey.titulo}</span>
                        {survey.descripcion && <span className="survey-row-desc">{survey.descripcion}</span>}
                        <span className="survey-row-meta">
                            {survey.totalPreguntas} pregunta{survey.totalPreguntas === 1 ? '' : 's'}{meta && ` · ${meta}`}
                        </span>
                    </span>
                    {!respondida && (
                        antiguedad === 'Nueva'
                            ? <span className="badge badge-accent">Nueva</span>
                            : <span className="survey-row-espera">Hace {antiguedad}</span>
                    )}
                    {!respondida && <span className="survey-row-accion">Responder</span>}
                    <FiChevronRight size={16} className="survey-row-chevron" aria-hidden="true" />
                </Link>
            </li>
        );
    };

    /**
     * Una encuesta creada: cuál es y cuánta gente ha respondido. La fila es la
     * barra: su fondo se llena según las respuestas, así la lista se lee como un
     * gráfico. Las preguntas y los resultados están en su detalle.
     */
    const renderFilaCreada = (survey: SurveyListItem) => {
        const avance = estadoAvance(survey);
        return (
            <li key={survey.surveyId}>
                <Link to={`/surveys/${survey.surveyId}`} className={`survey-row ${avance.tono}`}>
                    <Llenado avance={avance} />
                    <FechaIndice valor={survey.createdAt} />
                    <span className="survey-row-main">
                        <span className="survey-row-heading">
                            <span className="survey-row-title">{survey.titulo}</span>
                            {survey.esFichaSalud && <span className="badge badge-neutral">Ficha de salud</span>}
                        </span>
                        {survey.descripcion && <span className="survey-row-desc">{survey.descripcion}</span>}
                        <span className="survey-row-meta">
                            {etiquetaAudiencia(survey, nombreCargo, obras)}{survey.esFichaSalud && ' · Creación automática'}
                        </span>
                    </span>
                    <Avance avance={avance} />
                    <FiChevronRight size={16} className="survey-row-chevron" aria-hidden="true" />
                </Link>
            </li>
        );
    };

    const sinCoincidencias = (
        <div className="card empty-state">
            <div className="empty-state-icon"><FiSearch /></div>
            <h3 className="empty-state-title">Ninguna encuesta coincide</h3>
            <p className="empty-state-description">No encontramos encuestas que coincidan con «{searchQuery}».</p>
        </div>
    );

    const renderAsignadas = () => {
        if (asignadas.length === 0) {
            return (
                <div className="card empty-state">
                    <div className="empty-state-icon"><FiCheckCircle /></div>
                    <h3 className="empty-state-title">Estás al día</h3>
                    <p className="empty-state-description">
                        No tienes encuestas asignadas. Cuando te asignen una, te llega un aviso a la bandeja y aparece aquí.
                    </p>
                </div>
            );
        }
        const visibles = asignadas.filter((s) => coincideBusqueda(s, searchQuery));
        if (visibles.length === 0) return sinCoincidencias;

        const pendientes = visibles.filter((s) => s.miAsignacion?.estado !== 'respondida');
        const respondidas = visibles.filter((s) => s.miAsignacion?.estado === 'respondida');
        return (
            <>
                {pendientes.length > 0 && (
                    <section aria-label="Pendientes">
                        <div className="survey-group"><h2>Pendientes</h2></div>
                        <ul className="survey-row-list">{pendientes.map(renderFilaAsignada)}</ul>
                    </section>
                )}
                {respondidas.length > 0 && (
                    <section aria-label="Respondidas">
                        <div className="survey-group"><h2>Respondidas</h2><span>{respondidas.length}</span></div>
                        <ul className="survey-row-list">{respondidas.map(renderFilaAsignada)}</ul>
                    </section>
                )}
            </>
        );
    };

    const renderCreadas = () => {
        if (createdVisible.length === 0) {
            if (buscando) return sinCoincidencias;
            return (
                <div className="card empty-state">
                    <div className="empty-state-icon"><FiClipboard /></div>
                    <h3 className="empty-state-title">{showOnlyMine ? 'No has creado encuestas' : 'Aún no hay encuestas'}</h3>
                    <p className="empty-state-description">
                        Crea una encuesta para recoger la opinión de los trabajadores de la obra.
                    </p>
                    {hay && (
                        <button className="btn btn-primary" onClick={() => navigate('/surveys/nueva')}>
                            <FiPlus /> Nueva encuesta
                        </button>
                    )}
                </div>
            );
        }

        return <ul className="survey-row-list">{createdVisible.map(renderFilaCreada)}</ul>;
    };

    // La tasa es por asignación (respondidas / asignadas) de lo que se está viendo.
    const tasaVisible = porcentaje(
        createdVisible.reduce((acc, s) => acc + (s.stats?.responded || 0), 0),
        createdVisible.reduce((acc, s) => acc + (s.stats?.totalRecipients || 0), 0)
    );

    // Sin encuestas no hay nada que filtrar ni buscar.
    const conBarra = loading || (pestana === 'created' ? surveys : asignadas).length > 0;

    return (
        <div className="page-content">
            <PageHeader
                banner
                title="Encuestas"
                description="Charlas de opinión, evaluaciones y fichas de salud respondidas por los trabajadores de la obra."
                tabs={canManageSurveys ? [
                    {
                        id: 'created', label: 'Encuestas creadas',
                        badge: !noDisponible && surveys.length > 0 ? surveys.length : undefined,
                    },
                    {
                        id: 'assigned', label: 'Mis encuestas asignadas',
                        badge: !noDisponible && pendientesTotal > 0 ? pendientesTotal : undefined,
                    },
                ] : undefined}
                activeTab={pestana}
                onTabChange={(id) => { setActiveTab(id as Pestana); setSearchQuery(''); }}
                tabsLabel="Vista de las encuestas"
                // Crear una encuesta necesita conexión: sin señal no se ofrece.
                actions={canManageSurveys && hay ? (
                    <button className="btn btn-primary" onClick={() => navigate('/surveys/nueva')}>
                        <FiPlus /> Nueva encuesta
                    </button>
                ) : undefined}
            />

            {error && (
                <div className="alert alert-danger">
                    <FiAlertCircle size={20} />
                    <div>{error}</div>
                </div>
            )}

            {noDisponible && !loading ? (
                <div className="card">
                    <SinConexion detalle={pestana === 'created'
                        ? 'Las encuestas se cargan cuando vuelva la señal.'
                        : 'Tus encuestas se cargan cuando vuelva la señal.'} />
                </div>
            ) : (
                <div className="survey-panel" aria-busy={loading}>
                    {conBarra && (
                        <div className="survey-panel-bar">
                            {pestana === 'created' ? (
                                <div className="survey-filters" role="group" aria-label="Mostrar">
                                    <button type="button" aria-pressed={!showOnlyMine} onClick={() => setShowOnlyMine(false)}>
                                        Todas
                                    </button>
                                    <button type="button" aria-pressed={showOnlyMine} onClick={() => setShowOnlyMine(true)}>
                                        Creadas por mí
                                    </button>
                                </div>
                            ) : (
                                <span className="survey-panel-resumen">
                                    {loading ? '' : pendientesTotal > 0 ? `${pendientesTotal} por responder` : 'Estás al día'}
                                </span>
                            )}
                            <div className="tbar-search">
                                <FiSearch size={15} />
                                <input
                                    type="search"
                                    aria-label="Buscar encuesta"
                                    placeholder="Buscar encuesta…"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                />
                            </div>
                        </div>
                    )}
                    {pestana === 'created' && (loading || createdVisible.length > 0) && (
                        <div className="survey-index">
                            <button
                                type="button"
                                className={masRecientes ? '' : 'is-asc'}
                                onClick={() => setMasRecientes((v) => !v)}
                                aria-label={`Fecha de creación, ${masRecientes ? 'más recientes' : 'más antiguas'} primero`}
                                title={masRecientes ? 'Ver primero las más antiguas' : 'Ver primero las más recientes'}
                            >
                                Fecha de creación <FiArrowDown size={14} aria-hidden="true" />
                            </button>
                            {!loading && <span>{tasaVisible}% de respuesta en total</span>}
                        </div>
                    )}
                    {loading ? <SurveyRowsSkeleton avance={pestana === 'created'} />
                        : pestana === 'created' ? renderCreadas() : renderAsignadas()}
                </div>
            )}
        </div>
    );
}
