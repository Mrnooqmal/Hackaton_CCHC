import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { FiAlertCircle, FiClipboard, FiEye, FiEyeOff, FiLock, FiWifiOff } from 'react-icons/fi';
import { surveysApi, type SurveyQuestion } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useOfflineSignature } from '../hooks/useOfflineSignature';
import FirmaModal, { FichaFirma } from '../components/firmas/FirmaModal';
import { FormPage, PageHeader } from '../components/ui';
import Renglon from '../components/surveys/Renglon';
import { SurveyResponderSkeleton } from '../components/surveys/SurveysSkeleton';
import {
    armarRespuestas,
    guardarPreguntasEnCache,
    leerPreguntasEnCache,
    obligatoriasSinResponder,
    valoresIniciales,
    type EncuestaEnCache,
    type ValoresRespuesta,
} from '../utils/encuestas';

/**
 * Responder una encuesta asignada y firmarla con el PIN.
 *
 * Sin red, la respuesta queda en el equipo con un vale de un solo uso y se
 * sincroniza al volver la conexión (`useOfflineSignature`). Para poder mostrar
 * las preguntas sin red, se usan las que se guardaron la última vez que se
 * vieron con conexión.
 */
export default function SurveyResponder() {
    const { surveyId = '' } = useParams();
    const navigate = useNavigate();
    const { user } = useAuth();
    const { toast } = useToast();
    const { isOnline, signSurvey } = useOfflineSignature();

    const [encuesta, setEncuesta] = useState<EncuestaEnCache | null>(null);
    const [workerId, setWorkerId] = useState<string | null>(null);
    const [yaRespondida, setYaRespondida] = useState(false);
    const [valores, setValores] = useState<ValoresRespuesta>({});
    const [loading, setLoading] = useState(true);
    const [errorCarga, setErrorCarga] = useState('');
    const [faltantes, setFaltantes] = useState<Set<string>>(new Set());
    const [firmando, setFirmando] = useState(false);
    const [mostrarFirma, setMostrarFirma] = useState(false);
    const [errorFirma, setErrorFirma] = useState('');

    useEffect(() => {
        let cancelado = false;
        const desdeCache = () => {
            const cache = leerPreguntasEnCache(surveyId);
            if (cache && user?.personaId) {
                setEncuesta(cache);
                setWorkerId(user.personaId);
                return true;
            }
            return false;
        };

        surveysApi.get(surveyId).then((res) => {
            if (cancelado) return;
            if (!res.success || !res.data) {
                if (!desdeCache()) setErrorCarga(res.error || 'No encontramos esta encuesta.');
                return;
            }
            const mio = (res.data.recipients || []).find((r) => (r.personaId || r.workerId) === user?.personaId);
            if (!mio) {
                setErrorCarga('Esta encuesta no está asignada a ti.');
                return;
            }
            guardarPreguntasEnCache(res.data);
            setEncuesta({
                surveyId: res.data.surveyId,
                titulo: res.data.titulo,
                descripcion: res.data.descripcion,
                preguntas: res.data.preguntas || [],
                esFichaSalud: res.data.esFichaSalud,
                obraId: res.data.obraId ?? null,
                anonima: res.data.anonima,
            });
            setWorkerId(mio.workerId || mio.personaId || null);
            setYaRespondida(mio.estado === 'respondida');
            setValores(valoresIniciales(mio.responses));
        }).catch(() => {
            if (!cancelado && !desdeCache()) setErrorCarga('Sin conexión y sin una copia guardada de esta encuesta.');
        }).finally(() => {
            if (!cancelado) setLoading(false);
        });
        return () => { cancelado = true; };
    }, [surveyId, user?.personaId]);

    const cambiar = (questionId: string, valor: string | number) => {
        setValores((prev) => ({ ...prev, [questionId]: valor }));
        setFaltantes((prev) => {
            if (!prev.has(questionId)) return prev;
            const nuevo = new Set(prev);
            nuevo.delete(questionId);
            return nuevo;
        });
    };

    const pedirFirma = (e: React.FormEvent) => {
        e.preventDefault();
        if (!encuesta) return;
        const sinResponder = obligatoriasSinResponder(encuesta.preguntas, valores);
        if (sinResponder.length > 0) {
            setFaltantes(new Set(sinResponder.map((p) => p.questionId)));
            // Lleva a la primera que falta y deja el foco en su respuesta.
            const primera = document.getElementById(`pregunta-${sinResponder[0].questionId}`);
            primera?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true });
            primera?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        setErrorFirma('');
        setMostrarFirma(true);
    };

    const firmar = async (pin: string) => {
        if (!encuesta || !workerId) return;
        // La Ficha Básica de Salud se responde solo con señal (el servidor también
        // lo exige): sin red sus respuestas quedarían en el equipo, en claro.
        if (encuesta.esFichaSalud && !navigator.onLine) {
            setErrorFirma('La Ficha Básica de Salud se responde con señal. Vuelve a intentarlo cuando tengas conexión.');
            return;
        }
        setFirmando(true);
        setErrorFirma('');
        try {
            const resultado = await signSurvey(
                encuesta.surveyId,
                encuesta.titulo,
                workerId,
                user?.nombre || 'Trabajador',
                armarRespuestas(encuesta.preguntas, valores),
                pin,
                encuesta.obraId ?? null,
            );
            if (!resultado.success) {
                setErrorFirma(resultado.error || 'No fue posible enviar tus respuestas.');
                return;
            }
            setMostrarFirma(false);
            if (resultado.offline) {
                toast.info('Respuesta guardada en este equipo. Se envía sola cuando vuelva la conexión.');
            } else {
                toast.success('Encuesta respondida y firmada');
                window.dispatchEvent(new CustomEvent('surveyResponded'));
            }
            navigate('/surveys', { state: { pestana: 'assigned' } });
        } catch (err) {
            console.error('Error enviando respuestas de encuesta', err);
            setErrorFirma('Ocurrió un error al enviar tus respuestas. Intenta nuevamente.');
        } finally {
            setFirmando(false);
        }
    };

    const migas = [{ label: 'Encuestas', to: '/surveys' }];
    const respondidas = encuesta ? armarRespuestas(encuesta.preguntas, valores) : [];

    if (loading) {
        return (
            <div className="page-content">
                <PageHeader banner title="Responder encuesta" breadcrumb={migas} />
                <SurveyResponderSkeleton />
            </div>
        );
    }

    if (!encuesta) {
        return (
            <div className="page-content">
                <PageHeader banner title="Responder encuesta" breadcrumb={migas} />
                <div className="alert alert-danger">
                    <FiAlertCircle size={20} />
                    <div>{errorCarga} <Link to="/surveys">Volver a Encuestas</Link></div>
                </div>
            </div>
        );
    }

    return (
        <>
            <div className="page-content">
                <PageHeader
                    banner
                    title={encuesta.titulo}
                    breadcrumb={[...migas, { label: 'Detalle', to: `/surveys/${encuesta.surveyId}` }]}
                    description={encuesta.descripcion || 'Responde cada pregunta y firma con tu PIN al final.'}
                />
            </div>

            <FormPage
                className="sf-form"
                maxWidth="none"
                onSubmit={pedirFirma}
                actions={
                    <>
                        <p className={`sf-pie ${faltantes.size > 0 ? 'is-error' : ''}`} aria-live="polite">
                            {faltantes.size > 0
                                ? `${faltantes.size === 1 ? 'Falta' : 'Faltan'} ${faltantes.size} pregunta${faltantes.size === 1 ? '' : 's'} obligatoria${faltantes.size === 1 ? '' : 's'}.`
                                : !isOnline
                                    ? (encuesta?.esFichaSalud
                                        ? <><FiWifiOff size={13} /> Sin conexión: la Ficha Básica de Salud se responde con señal.</>
                                        : <><FiWifiOff size={13} /> Sin conexión: se guarda en este equipo y se envía sola.</>)
                                    : yaRespondida
                                        ? 'Ya respondiste: al firmar, reemplazas tu respuesta anterior.'
                                        : <><strong>{respondidas.length} de {encuesta.preguntas.length}</strong> respondidas · Se firman con tu PIN</>}
                        </p>
                        <button type="button" className="btn btn-secondary" onClick={() => navigate(-1)}>
                            Cancelar
                        </button>
                        <button type="submit" className="btn btn-primary" disabled={firmando}>
                            <FiLock /> Firmar y enviar
                        </button>
                    </>
                }
            >
                {/* Se dice antes de responder, no después. La ficha de salud tiene sus propias reglas. */}
                {encuesta.anonima !== undefined && !encuesta.esFichaSalud && (
                    <p className="survey-detail-note">
                        {encuesta.anonima
                            ? <><FiEyeOff size={16} /> Es anónima: quien la gestiona ve que respondiste y los resultados del grupo, sin tu nombre.</>
                            : <><FiEye size={16} /> No es anónima: quien la gestiona puede ver qué respondiste.</>}
                    </p>
                )}
                <ol className="sf-lista sf-lista--responder">
                    {encuesta.preguntas.map((pregunta, i) => {
                        const id = `pregunta-${pregunta.questionId}`;
                        const falta = faltantes.has(pregunta.questionId);
                        const respondida = respondidas.some((r) => r.questionId === pregunta.questionId);
                        return (
                            <li key={pregunta.questionId} id={id} className={`sf-q${respondida ? ' is-respondida' : ''}${falta ? ' is-falta' : ''}`}>
                                <span className="sf-q-num" aria-hidden="true">{i + 1}</span>
                                <div className="sf-q-cuerpo">
                                    <div className="sf-q-titulo">
                                        <h2 id={`${id}-titulo`}>{pregunta.titulo}</h2>
                                        {pregunta.required && <span className="sf-obligatoria">Obligatoria</span>}
                                    </div>
                                    {pregunta.descripcion && <p className="sf-q-desc">{pregunta.descripcion}</p>}
                                    <CampoRespuesta
                                        pregunta={pregunta}
                                        valor={valores[pregunta.questionId]}
                                        onChange={cambiar}
                                        tituloId={`${id}-titulo`}
                                        falta={falta}
                                    />
                                    {falta && <p className="sf-falta">Falta responder esta pregunta.</p>}
                                </div>
                            </li>
                        );
                    })}
                </ol>
            </FormPage>

            {/* El mismo modal de "Mis firmas": qué se firma a la izquierda; PIN y
                declaración a la derecha. */}
            <FirmaModal
                isOpen={mostrarFirma}
                onClose={() => setMostrarFirma(false)}
                onConfirm={firmar}
                firmando={firmando}
                error={errorFirma}
                titulo="Firmar encuesta"
                subtitulo={encuesta.titulo}
                icono={<FiClipboard size={22} />}
                declaracion="Declaro que mis respuestas son veraces y que las respondí yo"
                aviso={!isOnline
                    ? <>Sin conexión: la respuesta queda guardada en este equipo y se envía sola cuando vuelva la señal. Una vez enviada, <strong>no se puede deshacer</strong>.</>
                    : undefined}
            >
                <FichaFirma items={[
                    { label: 'Tipo', valor: encuesta.esFichaSalud ? 'Ficha de salud' : 'Encuesta' },
                    { label: 'Respondidas', valor: `${respondidas.length} de ${encuesta.preguntas.length}` },
                    {
                        label: 'Tus respuestas',
                        full: true,
                        valor: (
                            <ol className="survey-firma-resumen">
                                {encuesta.preguntas.map((p) => (
                                    <li key={p.questionId}>
                                        <span>{p.titulo}</span>
                                        <strong>{textoRespuesta(valores[p.questionId])}</strong>
                                    </li>
                                ))}
                            </ol>
                        ),
                    },
                ]} />
            </FirmaModal>
        </>
    );
}

/** Lo mismo que se ve al crear la encuesta (`VistaRespuesta`), para contestar. */
function CampoRespuesta({ pregunta, valor, onChange, tituloId, falta }: {
    pregunta: SurveyQuestion;
    valor: string | number | undefined;
    onChange: (questionId: string, valor: string | number) => void;
    tituloId: string;
    falta: boolean;
}) {
    if (pregunta.tipo === 'abierta') {
        return (
            <Renglon
                multilinea
                className="sf-campo sf-campo--respuesta"
                value={typeof valor === 'string' ? valor : ''}
                onChange={(e) => onChange(pregunta.questionId, e.target.value)}
                placeholder="Escribe tu respuesta"
                aria-labelledby={tituloId}
                aria-required={pregunta.required}
                aria-invalid={falta}
            />
        );
    }
    const escala = pregunta.tipo === 'escala';
    const opciones: Array<string | number> = escala
        ? Array.from({ length: pregunta.escalaMax || 5 }, (_, i) => i + 1)
        : pregunta.opciones || [];
    return (
        <div
            className={escala ? 'sf-puntos' : 'sf-opciones'}
            role="radiogroup"
            aria-labelledby={tituloId}
            aria-required={pregunta.required}
            aria-invalid={falta}
        >
            {opciones.map((op) => (
                <label key={op}>
                    <input
                        type="radio"
                        name={pregunta.questionId}
                        checked={escala ? Number(valor) === op : valor === op}
                        onChange={() => onChange(pregunta.questionId, op)}
                    />
                    {!escala && <span className="sf-circulo" aria-hidden="true" />}
                    <span>{op}</span>
                </label>
            ))}
        </div>
    );
}

/** Cómo se lee una respuesta en el resumen que se firma. */
function textoRespuesta(valor: string | number | undefined): string {
    if (valor === undefined || valor === null || String(valor).trim() === '') return 'Sin responder';
    return String(valor).trim();
}
