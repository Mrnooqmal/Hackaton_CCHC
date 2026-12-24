import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { FiAlertCircle, FiArrowLeft, FiCheck, FiCheckCircle, FiChevronRight, FiEdit3, FiLock, FiSearch, FiTrash2 } from 'react-icons/fi';
import { surveysApi, type Survey, type SurveyAnswer, type SurveyQuestion, type SurveyRecipient } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useObraContext } from '../context/ObraContext';
import { PERMISSIONS } from '../permissions';
import ConfirmModal from '../components/ConfirmModal';
import { PageHeader } from '../components/ui';
import { SurveyDetalleSkeleton } from '../components/surveys/SurveysSkeleton';
import { Avance, FechaIndice, MarcaRespuesta, VistaRespuesta } from '../components/surveys/PiezasEncuesta';
import { useCargoCatalog } from '../hooks/useCargoCatalog';
import { estadoAvance, etiquetaAudiencia, fechaCorta, fechaHora, porcentaje, seEligeOpcion, type EstadoAvance } from '../utils/encuestas';

const idDe = (r: SurveyRecipient) => r.personaId || r.workerId;
const nombreDe = (r: SurveyRecipient) => `${r.nombre} ${r.apellido || ''}`.trim();
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

type Pestana = 'resultados' | 'destinatarios';

/**
 * Detalle de una encuesta.
 *
 * Se pide a `GET /surveys/{id}`: el listado no trae ni las preguntas ni a los
 * destinatarios. Antes el detalle se armaba con la fila del listado, y por eso
 * salía "No hay preguntas registradas".
 *
 * Lo que se ve lo decide el backend: quien gestiona recibe a todos los
 * destinatarios y los resultados (salvo los de la ficha de salud sin permiso de
 * vigilancia), y qué respondió cada quien solo si la encuesta no es anónima; un
 * destinatario recibe solo su propia fila.
 */
export default function SurveyDetalle() {
    const { surveyId = '' } = useParams();
    const { user, hasPermission } = useAuth();
    const [survey, setSurvey] = useState<Survey | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    // De quién se miran las respuestas: en la URL, para que "atrás" vuelva a la lista.
    const [params, setParams] = useSearchParams();
    const personaId = params.get('persona');
    // `?ver=mias`, desde Mis firmas: lo que uno respondió y firmó, sin los resultados
    // de los demás, aunque quien mira gestione encuestas.
    const soloMias = params.get('ver') === 'mias';
    const [pestana, setPestana] = useState<Pestana>(personaId ? 'destinatarios' : 'resultados');
    const irAPestana = (id: string) => {
        setPestana(id as Pestana);
        if (personaId) setParams({}, { replace: true });
    };
    const { nombreCargo } = useCargoCatalog();
    const { obras } = useObraContext();
    const navigate = useNavigate();
    const { toast } = useToast();
    const [confirmando, setConfirmando] = useState(false);
    const [eliminando, setEliminando] = useState(false);

    const eliminar = async () => {
        setConfirmando(false);
        setEliminando(true);
        try {
            const res = await surveysApi.eliminar(surveyId);
            if (res.success) {
                toast.success('Encuesta eliminada');
                window.dispatchEvent(new CustomEvent('surveyResponded')); // el número de pendientes del menú
                navigate('/surveys', { replace: true });
                return;
            }
            toast.error(res.error || 'No se pudo eliminar la encuesta. Inténtalo de nuevo.');
        } catch {
            toast.error('No se pudo eliminar la encuesta. Revisa tu conexión e inténtalo de nuevo.');
        }
        setEliminando(false);
    };

    useEffect(() => {
        let cancelado = false;
        surveysApi.get(surveyId).then((res) => {
            if (cancelado) return;
            if (res.success && res.data) setSurvey(res.data);
            else setError(res.error || 'No encontramos esta encuesta.');
        }).catch(() => {
            if (!cancelado) setError('Error de conexión al cargar la encuesta.');
        }).finally(() => {
            if (!cancelado) setLoading(false);
        });
        return () => { cancelado = true; };
    }, [surveyId]);

    const recipients = useMemo(() => survey?.recipients || [], [survey]);
    const mio = recipients.find((r) => idDe(r) === user?.personaId) || null;
    // El mismo criterio con que el backend decide mandar a todos los destinatarios.
    const gestiona = !soloMias && Boolean(survey) && (hasPermission(PERMISSIONS.ENCUESTAS_CREAR) || survey?.createdBy === user?.personaId);
    const conRespuestas = recipients.some((r) => idDe(r) !== user?.personaId && Array.isArray(r.responses));

    const resultados = useMemo(
        () => (survey?.preguntas || []).map((p) => resumirPregunta(p, survey?.respuestas
            ? survey.respuestas[p.questionId] || []
            : (survey?.recipients || []).map((r) => r.responses?.find((a) => a.questionId === p.questionId)?.value))),
        [survey]
    );

    if (loading) {
        return (
            <div className="page-content">
                {/* Con la descripción y las pestañas en su lugar, para que nada baje al cargar. */}
                <PageHeader
                    banner
                    title="Encuesta"
                    description={<span className="ui-skel ui-skel--linea" style={{ display: 'inline-block', width: 'min(320px, 70%)', height: 11 }} />}
                    tabs={!soloMias && hasPermission(PERMISSIONS.ENCUESTAS_CREAR) ? [
                        { id: 'resultados', label: 'Resultados' },
                        { id: 'destinatarios', label: 'Destinatarios' },
                    ] : undefined}
                    activeTab={pestana}
                    onTabChange={(id) => setPestana(id as Pestana)}
                    tabsLabel="Secciones de la encuesta"
                />
                <SurveyDetalleSkeleton />
            </div>
        );
    }

    if (!survey) {
        return (
            <div className="page-content">
                <PageHeader banner title="Encuesta" />
                <div className="alert alert-danger">
                    <FiAlertCircle size={20} />
                    <div>{error}</div>
                </div>
            </div>
        );
    }

    const avance = estadoAvance(survey);
    const preguntas = survey.preguntas || [];
    // En la ficha de salud, sin el permiso, el backend no manda las respuestas.
    const veResultados = gestiona && avance.respondidas > 0 && (!survey.esFichaSalud || conRespuestas);
    // La ficha de salud se crea sola: se apaga en Mi Empresa, no se elimina.
    const puedeEliminar = !soloMias && hasPermission(PERMISSIONS.ENCUESTAS_ELIMINAR) && !survey.esFichaSalud;
    const enDestinatarios = gestiona && pestana === 'destinatarios';
    const conNombre = gestiona && survey.anonima === false && !survey.esFichaSalud;
    const persona = conNombre && enDestinatarios ? recipients.find((r) => idDe(r) === personaId && r.estado === 'respondida') : undefined;

    return (
        <div className="page-content">
            <PageHeader
                banner
                title={survey.titulo}
                description={survey.descripcion || undefined}
                actions={mio || puedeEliminar ? (
                    <>
                        {puedeEliminar && (
                            <button type="button" className="btn btn-ghost survey-eliminar" onClick={() => setConfirmando(true)} disabled={eliminando}>
                                <FiTrash2 /> {eliminando ? 'Eliminando…' : 'Eliminar'}
                            </button>
                        )}
                        {mio && (
                            <Link to={`/surveys/${survey.surveyId}/responder`} className="btn btn-primary">
                                {mio.estado === 'respondida' ? <><FiEdit3 /> Actualizar respuesta</> : <><FiLock /> Responder ahora</>}
                            </Link>
                        )}
                    </>
                ) : undefined}
                tabs={gestiona ? [
                    { id: 'resultados', label: veResultados ? 'Resultados' : 'Preguntas', badge: preguntas.length || undefined },
                    { id: 'destinatarios', label: 'Destinatarios', badge: recipients.length || undefined },
                ] : undefined}
                activeTab={pestana}
                onTabChange={irAPestana}
                tabsLabel="Secciones de la encuesta"
            />

            <div className="survey-detail">
                {gestiona ? (
                    <div className={`survey-row survey-row--resumen ${avance.tono}`}>
                        <FechaIndice valor={survey.createdAt} />
                        <span className="survey-row-main">
                            <span className="survey-row-title">{fraseAvance(avance)}</span>
                            <span className="survey-row-meta">
                                {etiquetaAudiencia(survey, nombreCargo, obras)}
                                {survey.esFichaSalud ? ' · Ficha de salud, creación automática' : survey.anonima && ' · Anónima'}
                            </span>
                        </span>
                        <Avance avance={avance} />
                    </div>
                ) : (
                    <p className="survey-detail-note">
                        {plural(preguntas.length, 'pregunta', 'preguntas')} · Asignada el {fechaCorta(survey.createdAt)}
                    </p>
                )}

                {mio && !enDestinatarios && (
                    <p className={`survey-detail-note survey-detail-mine ${mio.estado === 'respondida' ? 'is-done' : ''}`}>
                        {mio.estado === 'respondida' ? <FiCheckCircle size={16} /> : <FiAlertCircle size={16} />}
                        {mio.estado === 'respondida'
                            ? `Respondiste esta encuesta el ${fechaHora(mio.respondedAt)}`
                            : 'Tienes esta encuesta pendiente. Se responde y se firma con tu PIN.'}
                    </p>
                )}

                {enDestinatarios ? (
                    <>
                        {persona && (
                            <section className="survey-detail-section" aria-label={`Respuestas de ${nombreDe(persona)}`}>
                                <div className="survey-persona">
                                    <Link to="?" className="survey-persona-volver"><FiArrowLeft size={16} aria-hidden="true" /> Destinatarios</Link>
                                    <h2>{nombreDe(persona)}</h2>
                                    <p>{nombreCargo(persona.cargo) || 'Sin cargo'} · Respondió el {fechaHora(persona.respondedAt)}</p>
                                </div>
                                <ol className="sf-lista">
                                    {preguntas.map((pregunta, i) => (
                                        <Pregunta
                                            key={pregunta.questionId}
                                            numero={i + 1}
                                            pregunta={pregunta}
                                            propia={persona.responses?.find((r) => r.questionId === pregunta.questionId)?.value}
                                            deOtro
                                            resultado={null}
                                        />
                                    ))}
                                </ol>
                            </section>
                        )}
                        {/* Escondida y no desmontada: al volver siguen el filtro y la búsqueda. */}
                        <div hidden={Boolean(persona)}>
                            <Destinatarios recipients={recipients} nombreCargo={nombreCargo} conNombre={conNombre} />
                        </div>
                    </>
                ) : (
                    <section className="survey-detail-section" aria-label="Preguntas">
                        {gestiona && !conRespuestas && survey.esFichaSalud && (
                            <p className="survey-detail-note">
                                <FiLock size={14} /> Las respuestas de la ficha de salud solo las ve quien tiene el permiso de vigilancia de la salud.
                            </p>
                        )}
                        {preguntas.length === 0 ? (
                            <p className="survey-detail-note">Esta encuesta no tiene preguntas.</p>
                        ) : (
                            <ol className="sf-lista">
                                {preguntas.map((pregunta, i) => (
                                    <Pregunta
                                        key={pregunta.questionId}
                                        numero={i + 1}
                                        pregunta={pregunta}
                                        propia={mio?.responses?.find((r) => r.questionId === pregunta.questionId)?.value}
                                        yaRespondio={soloMias && mio?.estado === 'respondida'}
                                        resultado={veResultados ? resultados[i] : null}
                                    />
                                ))}
                            </ol>
                        )}
                    </section>
                )}
            </div>

            <ConfirmModal
                isOpen={confirmando}
                variant="danger"
                title="¿Eliminar esta encuesta?"
                message={`«${survey.titulo}» dejará de verse para todos y quedará en la papelera de Mi Empresa. ${
                    avance.respondidas === 0 ? 'Nadie la ha respondido todavía.'
                        : `${avance.respondidas === 1 ? 'Ya la respondió 1 persona' : `Ya la respondieron ${avance.respondidas} personas`}: no se verán los resultados mientras esté eliminada; las respuestas firmadas se conservan.`
                }`}
                confirmLabel="Eliminar encuesta"
                onConfirm={eliminar}
                onCancel={() => setConfirmando(false)}
            />
        </div>
    );
}

/** Lo que el porcentaje no dice: cuánta gente falta. */
function fraseAvance({ total, respondidas, completada }: EstadoAvance): string {
    const faltan = Math.max(total - respondidas, 0);
    if (total === 0) return 'Esta encuesta no tiene destinatarios';
    if (completada || faltan === 0) return 'Respondieron todos';
    if (respondidas === 0) return 'Nadie ha respondido todavía';
    return faltan === 1 ? 'Falta 1 persona por responder' : `Faltan ${faltan} personas por responder`;
}

function Pregunta({ numero, pregunta, propia, deOtro = false, yaRespondio = deOtro, resultado }: {
    numero: number;
    pregunta: SurveyQuestion;
    /** La respuesta de una persona: quien mira o, con `deOtro`, un destinatario. */
    propia?: string | string[] | number;
    deOtro?: boolean;
    /** La encuesta ya se respondió: lo que falta se dejó sin responder. */
    yaRespondio?: boolean;
    /** null: quien mira no ve resultados, o aún no hay ninguno. */
    resultado: Resultado | null;
}) {
    const esPropia = (op: string) => (Array.isArray(propia) ? propia.includes(op) : propia === op);
    const marca = deOtro ? 'Su respuesta' : 'Tu respuesta';
    const sinResponder = yaRespondio && propia === undefined;
    const conResultado = resultado !== null && resultado.contestaron > 0;
    return (
        <li className="sf-q">
            <span className="sf-q-num" aria-hidden="true">{numero}</span>
            <div className="sf-q-cuerpo">
                <div className="sf-q-titulo">
                    <h2>{pregunta.titulo}</h2>
                    {pregunta.required && <span className="sf-obligatoria">Obligatoria</span>}
                </div>
                {pregunta.descripcion && <p className="sf-q-desc">{pregunta.descripcion}</p>}

                {conResultado ? (
                    <>
                        <p className="sf-q-desc">{plural(resultado.contestaron, 'respuesta', 'respuestas')}</p>
                        <ResultadoPregunta pregunta={pregunta} resultado={resultado} esPropia={esPropia} />
                    </>
                ) : (
                    <>
                        {resultado && <p className="sf-q-desc">Nadie ha respondido esta pregunta.</p>}
                        {(pregunta.tipo !== 'abierta' || (propia === undefined && !yaRespondio)) && (
                            <VistaRespuesta tipo={pregunta.tipo} opciones={pregunta.opciones} escalaMax={pregunta.escalaMax} propia={propia} marca={marca} />
                        )}
                    </>
                )}

                {!seEligeOpcion(pregunta.tipo) && propia !== undefined && (
                    <p className="survey-q-propia">{marca}: <strong>{String(propia)}</strong></p>
                )}
                {sinResponder && <p className="survey-q-propia">Sin responder</p>}
            </div>
        </li>
    );
}

type FiltroDestinatarios = 'todos' | 'pendiente' | 'respondida';

/** Quién respondió y quién falta. Los pendientes van primero: son a quienes hay que recordarles. */
function Destinatarios({ recipients, nombreCargo, conNombre }: {
    recipients: SurveyRecipient[];
    /** La encuesta no es anónima: se puede abrir a quien respondió. */
    conNombre: boolean;
    nombreCargo: (codigo?: string | null) => string;
}) {
    const [filtro, setFiltro] = useState<FiltroDestinatarios>('todos');
    const [busqueda, setBusqueda] = useState('');

    const respondieron = recipients.filter((r) => r.estado === 'respondida').length;
    const filtros: { id: FiltroDestinatarios; label: string; n: number }[] = [
        { id: 'todos', label: 'Todos', n: recipients.length },
        { id: 'pendiente', label: 'Pendientes', n: recipients.length - respondieron },
        { id: 'respondida', label: 'Respondieron', n: respondieron },
    ];
    const q = busqueda.trim().toLowerCase();
    const visibles = recipients
        .filter((r) => filtro === 'todos' || (r.estado === 'respondida') === (filtro === 'respondida'))
        .filter((r) => !q || [nombreDe(r), r.rut, nombreCargo(r.cargo)].some((t) => t?.toLowerCase().includes(q)))
        .sort((a, b) => Number(a.estado === 'respondida') - Number(b.estado === 'respondida')
            || nombreDe(a).localeCompare(nombreDe(b), 'es'));

    return (
        <section className="survey-detail-section" aria-label="Destinatarios">
            <div className="survey-panel-bar">
                <div className="survey-filters" role="group" aria-label="Mostrar">
                    {filtros.map((f) => (
                        <button key={f.id} type="button" aria-pressed={filtro === f.id} onClick={() => setFiltro(f.id)}>
                            {f.label} <small>{f.n}</small>
                        </button>
                    ))}
                </div>
                <div className="tbar-search">
                    <FiSearch size={15} />
                    <input
                        type="search"
                        aria-label="Buscar destinatario"
                        placeholder="Buscar por nombre, RUT o cargo…"
                        value={busqueda}
                        onChange={(e) => setBusqueda(e.target.value)}
                    />
                </div>
            </div>
            {visibles.length === 0 ? (
                <p className="card survey-detail-note survey-dest-vacio">
                    {q ? `Nadie coincide con «${busqueda.trim()}».`
                        : filtro === 'pendiente' ? 'No queda nadie pendiente.'
                            : filtro === 'respondida' ? 'Nadie ha respondido todavía.' : 'Esta encuesta no tiene destinatarios.'}
                </p>
            ) : (
                <ul className="card survey-dest">
                    {visibles.map((r) => (
                        <li key={idDe(r)}>
                            <span className="survey-dest-persona">
                                {conNombre && r.estado === 'respondida'
                                    ? <Link to={`?persona=${encodeURIComponent(idDe(r))}`} aria-label={`Ver respuestas de ${nombreDe(r)}`}>{nombreDe(r)}</Link>
                                    : <strong>{nombreDe(r)}</strong>}
                                <span>{nombreCargo(r.cargo) || 'Sin cargo'}{r.rut && <span className="survey-dest-rut">{r.rut}</span>}</span>
                            </span>
                            {r.estado === 'respondida' ? (
                                <span className="survey-dest-estado is-done">
                                    <span><FiCheck size={14} aria-hidden="true" /> Respondió</span>
                                    {r.respondedAt && <small>{fechaHora(r.respondedAt)}</small>}
                                </span>
                            ) : <span className="survey-dest-estado">Pendiente</span>}
                            {conNombre && (
                                <span className="survey-dest-ver" aria-hidden="true">
                                    {r.estado === 'respondida' && <><span>Ver respuestas</span><FiChevronRight size={16} /></>}
                                </span>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}

interface Resultado {
    contestaron: number;
    conteo: Record<string, number>;
    promedio: number | null;
    abiertas: string[];
}

/** Lo que respondieron todos a una pregunta, agregado. */
function resumirPregunta(pregunta: SurveyQuestion, respuestas: (SurveyAnswer['value'] | undefined)[]): Resultado {
    const valores = respuestas
        .filter((v): v is string | number | string[] => v !== undefined && v !== null && v !== '');
    const conteo: Record<string, number> = {};
    valores.forEach((v) => {
        const clave = String(Array.isArray(v) ? v[0] : v);
        conteo[clave] = (conteo[clave] || 0) + 1;
    });
    const numeros = valores.map(Number).filter((n) => Number.isFinite(n));
    return {
        contestaron: valores.length,
        conteo,
        promedio: pregunta.tipo === 'escala' && numeros.length > 0
            ? Math.round((numeros.reduce((a, b) => a + b, 0) / numeros.length) * 10) / 10
            : null,
        abiertas: pregunta.tipo === 'abierta' ? valores.map(String) : [],
    };
}

/** Hasta esta escala caben las columnas; más larga, basta con el promedio. */
const ESCALA_CON_COLUMNAS = 10;
const ABIERTAS_A_LA_VISTA = 4;

function ResultadoPregunta({ pregunta, resultado, esPropia }: {
    pregunta: SurveyQuestion;
    resultado: Resultado;
    esPropia: (op: string) => boolean;
}) {
    const [verTodas, setVerTodas] = useState(false);

    // Solo se destaca lo más elegido: lo demás queda neutro.
    const mayor = Math.max(...Object.values(resultado.conteo));

    if (seEligeOpcion(pregunta.tipo)) {
        return (
            <ul className="survey-res">
                {(pregunta.opciones || []).map((op) => {
                    const n = resultado.conteo[op] || 0;
                    const pct = porcentaje(n, resultado.contestaron);
                    return (
                        <li key={op} className={n > 0 && n === mayor ? 'is-mayor' : ''}>
                            <span className="survey-res-op">
                                {op}{esPropia(op) && <MarcaRespuesta />}
                            </span>
                            <span className="survey-res-barra" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
                            <span className="survey-res-valor"><strong>{pct}%</strong> {n}</span>
                        </li>
                    );
                })}
            </ul>
        );
    }

    if (pregunta.tipo === 'escala') {
        const max = pregunta.escalaMax || 5;
        return (
            <div className="survey-escala">
                <p>
                    <strong>{resultado.promedio?.toLocaleString('es-CL') ?? '—'}</strong>
                    <span>promedio, de {max}</span>
                </p>
                {max <= ESCALA_CON_COLUMNAS && (
                    <ol aria-label="Respuestas por valor">
                        {Array.from({ length: max }, (_, i) => String(i + 1)).map((valor) => {
                            const n = resultado.conteo[valor] || 0;
                            return (
                                <li
                                    key={valor}
                                    className={n > 0 && n === mayor ? 'is-mayor' : ''}
                                    aria-label={`${valor}: ${plural(n, 'respuesta', 'respuestas')}`}
                                >
                                    <small>{n || ''}</small>
                                    <span className="survey-escala-col" style={{ height: `${mayor ? (n / mayor) * 48 : 0}px` }} />
                                    <span>{valor}</span>
                                </li>
                            );
                        })}
                    </ol>
                )}
            </div>
        );
    }

    const visibles = verTodas ? resultado.abiertas : resultado.abiertas.slice(0, ABIERTAS_A_LA_VISTA);
    const restantes = resultado.abiertas.length - visibles.length;
    return (
        <>
            <ul className="survey-abiertas">
                {visibles.map((texto, i) => <li key={i}>{texto}</li>)}
            </ul>
            {restantes > 0 && (
                <button type="button" className="survey-abiertas-mas" onClick={() => setVerTodas(true)}>
                    {restantes === 1 ? 'Ver 1 respuesta más' : `Ver ${restantes} respuestas más`}
                </button>
            )}
        </>
    );
}
