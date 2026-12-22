import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { surveysApi, workersApi, type CreateSurveyPayload, type SurveyAudienceType, type Worker } from '../api/client';
import { useToast } from '../context/ToastContext';
import { useObraContext } from '../context/ObraContext';
import { useCargoCatalog } from '../hooks/useCargoCatalog';
import { FormPage, PageHeader } from '../components/ui';
import EditorPreguntas from '../components/surveys/EditorPreguntas';
import Renglon from '../components/surveys/Renglon';
import SelectorDestinatarios from '../components/surveys/SelectorDestinatarios';
import { armarPreguntas, idTitulo, nuevaPregunta, problemaDePreguntas } from '../utils/borradorEncuesta';
import { gruposPorCargo, gruposPorCuadrilla, gruposPorRol, personasElegidas, type SeleccionGrupos, type TipoGrupo } from '../utils/audienciaEncuesta';
import { plural } from '../utils/plural';

type Pestana = 'preguntas' | 'destinatarios';
/** Con qué llega desde el Equipo de la obra ("Asignar encuesta" a una persona). */
interface Prefill { rut?: string; titulo?: string; kitItemKey?: string }

const SIN_GRUPOS: SeleccionGrupos = { elegidos: [], excluidos: [] };
const FALTA_GRUPO: Record<TipoGrupo, string> = { rol: 'Elige al menos un rol.', cargo: 'Elige al menos un cargo.', cuadrilla: 'Elige al menos una cuadrilla.' };
const esGrupo = (tipo: SurveyAudienceType | null): tipo is TipoGrupo => tipo === 'rol' || tipo === 'cargo' || tipo === 'cuadrilla';

/**
 * Crear una encuesta en dos pasos, como se hace en Google Forms: primero las
 * preguntas, después a quién se envía. No hay destinatarios elegidos de
 * entrada: enviarla a toda la obra es una decisión, no un descuido.
 */
export default function SurveyNueva() {
    const navigate = useNavigate();
    const location = useLocation();
    const { toast } = useToast();
    const { obras, selectedObra, selectedObraId } = useObraContext();
    const { nombreCargo } = useCargoCatalog();

    const [pestana, setPestana] = useState<Pestana>('preguntas');
    const [titulo, setTitulo] = useState('');
    const [descripcion, setDescripcion] = useState('');
    const [preguntas, setPreguntas] = useState(() => [nuevaPregunta()]);
    const [activa, setActiva] = useState(preguntas[0].id);
    // Vínculo con un ítem de onboarding (si se asignó desde el Equipo).
    const [kitItemKey, setKitItemKey] = useState('');

    /** Las personas de la obra elegida; mirando la empresa, todas. */
    const [workers, setWorkers] = useState<Worker[]>([]);
    const [carga, setCarga] = useState<'cargando' | 'lista' | 'fallo'>('cargando');
    const [tipo, setTipo] = useState<SurveyAudienceType | null>(null);
    const [seleccion, setSeleccion] = useState<Record<TipoGrupo, SeleccionGrupos>>({ rol: SIN_GRUPOS, cargo: SIN_GRUPOS, cuadrilla: SIN_GRUPOS });
    const [personas, setPersonas] = useState<string[]>([]);

    const [anonima, setAnonima] = useState(false);

    const [creando, setCreando] = useState(false);
    const [error, setError] = useState('');

    const cargarPersonas = () => {
        setCarga('cargando');
        workersApi.list({ obraId: selectedObraId ?? undefined }).then((res) => {
            if (!res.success || !res.data) { setCarga('fallo'); return; }
            const data: Worker[] = res.data;
            setWorkers(data);
            setCarga('lista');

            // El prefill llega por RUT: resolverlo necesita la lista cargada.
            const prefill = (location.state as { prefill?: Prefill } | null)?.prefill;
            if (!prefill?.rut) return;
            const persona = data.find((w) => w.rut === prefill.rut);
            setTipo('personalizado');
            if (persona) setPersonas([persona.personaId]);
            if (prefill.titulo) setTitulo(`Encuesta: ${prefill.titulo}`);
            setKitItemKey(prefill.kitItemKey || '');
            window.history.replaceState({}, ''); // evita reaplicar el prefill al volver
        }).catch(() => setCarga('fallo'));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(cargarPersonas, []);

    const grupos = useMemo(() => ({
        rol: gruposPorRol(workers),
        cargo: gruposPorCargo(workers, nombreCargo),
        // Con una obra elegida, sus cuadrillas; mirando la empresa, las de todas.
        cuadrilla: gruposPorCuadrilla(workers, selectedObraId ? obras.filter((o) => o.obraId === selectedObraId) : obras),
    }), [workers, nombreCargo, obras, selectedObraId]);

    const total = tipo === 'todos' || tipo === 'obra' ? workers.length
        : tipo === 'personalizado' ? personas.length
            : esGrupo(tipo) ? personasElegidas(grupos[tipo], seleccion[tipo].elegidos, seleccion[tipo].excluidos).length
                : 0;

    const irA = (destino: Pestana) => {
        setPestana(destino);
        setError('');
        window.scrollTo({ top: 0 });
    };

    /** Lo que falta en el primer paso; si falta algo, lleva a ese campo. */
    const revisarPreguntas = (): boolean => {
        const problema = !titulo.trim()
            ? { campo: 'encuesta-titulo', mensaje: 'Escribe el título de la encuesta.' }
            : problemaDePreguntas(preguntas);
        if (!problema) return true;
        setPestana('preguntas');
        setError(problema.mensaje);
        if ('id' in problema) setActiva(problema.id);
        const campo = 'id' in problema ? idTitulo(problema.id) : problema.campo;
        requestAnimationFrame(() => document.getElementById(campo)?.focus());
        return false;
    };

    const crear = async () => {
        if (carga !== 'lista') { setError('Espera a que cargue la lista de personas.'); return; }
        if (!tipo) { setError('Elige a quién le llega la encuesta.'); return; }
        if (total === 0) {
            setError(selectedObraId && workers.length === 0 ? 'Esta obra todavía no tiene personas asignadas.' : esGrupo(tipo) ? FALTA_GRUPO[tipo] : 'Elige al menos a una persona.');
            return;
        }

        const payload: CreateSurveyPayload = {
            titulo: titulo.trim(),
            descripcion: descripcion.trim(),
            preguntas: armarPreguntas(preguntas),
            // El backend lee estos campos a nivel raíz (no anidados en `audience`).
            audienceType: tipo,
            anonima,
            kitItemKey: kitItemKey || undefined,
        };
        if (tipo === 'obra' || tipo === 'rol' || tipo === 'cargo') payload.obraDestino = selectedObraId ?? undefined;
        if (tipo === 'rol') payload.rolesDestino = seleccion.rol.elegidos;
        if (tipo === 'cargo') payload.cargosDestino = seleccion.cargo.elegidos;
        if (tipo === 'cuadrilla') {
            payload.cuadrillas = grupos.cuadrilla.filter((g) => seleccion.cuadrilla.elegidos.includes(g.id)).flatMap((g) => g.cuadrilla ?? []);
        }
        if (esGrupo(tipo)) payload.excluidos = seleccion[tipo].excluidos;
        if (tipo === 'personalizado') payload.ruts = workers.filter((w) => personas.includes(w.personaId)).map((w) => w.rut);

        setCreando(true);
        try {
            const response = await surveysApi.create(payload);
            if (response.success && response.data) {
                // El aviso a la bandeja de cada destinatario lo manda el backend
                // al crear (`survey.assigned`).
                toast.success('Encuesta creada');
                window.dispatchEvent(new CustomEvent('surveyResponded'));
                navigate('/surveys');
            } else {
                setError(response.error || 'No se pudo crear la encuesta. Inténtalo de nuevo.');
            }
        } catch (err) {
            console.error('Error creando encuesta', err);
            setError('No se pudo crear la encuesta. Revisa tu conexión e inténtalo de nuevo.');
        } finally {
            setCreando(false);
        }
    };

    const alEnviar = (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        if (!revisarPreguntas()) return;
        if (pestana === 'preguntas') irA('destinatarios');
        else crear();
    };

    return (
        <>
            <div className="page-content">
                <PageHeader
                    banner
                    title="Nueva encuesta"
                    // El título de la encuesta es el de la página: se ve en los dos pasos.
                    heading={
                        <Renglon
                            id="encuesta-titulo"
                            className="sf-campo sf-campo--titulo"
                            placeholder="Título de la encuesta"
                            aria-label="Título de la encuesta"
                            value={titulo}
                            onChange={(e) => setTitulo(e.target.value)}
                            onEnter={() => document.getElementById('encuesta-descripcion')?.focus()}
                        />
                    }
                    description={
                        <Renglon
                            id="encuesta-descripcion"
                            className="sf-campo"
                            placeholder="Para qué sirve (opcional)"
                            aria-label="Descripción de la encuesta"
                            value={descripcion}
                            onChange={(e) => setDescripcion(e.target.value)}
                        />
                    }
                    breadcrumb={[{ label: 'Encuestas', to: '/surveys' }]}
                    tabs={[
                        { id: 'preguntas', label: 'Preguntas', badge: preguntas.length },
                        { id: 'destinatarios', label: 'Destinatarios', badge: total || undefined },
                    ]}
                    activeTab={pestana}
                    onTabChange={(id) => irA(id as Pestana)}
                    tabsLabel="Pasos para crear la encuesta"
                />
            </div>

            <FormPage
                className="sf-form"
                maxWidth="none"
                onSubmit={alEnviar}
                actions={
                    <>
                        {error ? (
                            <p className="sf-pie is-error" role="alert">{error}</p>
                        ) : (
                            <p className="sf-pie" aria-live="polite">
                                {total > 0 ? <>Le llega a <strong>{plural(total, 'persona', 'personas')}</strong></> : pestana === 'destinatarios' ? 'Aún no le llega a nadie' : ''}
                            </p>
                        )}
                        <button type="button" className="btn btn-secondary" onClick={() => (pestana === 'preguntas' ? navigate('/surveys') : irA('preguntas'))}>
                            {pestana === 'preguntas' ? 'Cancelar' : 'Volver'}
                        </button>
                        <button type="submit" className="btn btn-primary" disabled={creando}>
                            {pestana === 'preguntas' ? 'Continuar' : creando ? 'Creando…' : 'Crear encuesta'}
                        </button>
                    </>
                }
            >
                {pestana === 'preguntas' ? (
                    <div className="sf-editor">
                        <EditorPreguntas preguntas={preguntas} onChange={setPreguntas} activa={activa} onActivar={setActiva} />
                    </div>
                ) : (
                    <div className="sd">
                        <label className="sd-anonima">
                            <span>
                                <strong>Respuestas anónimas</strong>
                                <small>
                                    {anonima
                                        ? 'Verás los resultados y quién respondió, pero no qué respondió cada persona.'
                                        : 'Podrás ver qué respondió cada persona. Se les avisa antes de responder.'}
                                </small>
                            </span>
                            <span className="sf-interruptor">
                                <input type="checkbox" role="switch" aria-label="Respuestas anónimas" checked={anonima} onChange={(e) => setAnonima(e.target.checked)} />
                            </span>
                        </label>
                        {carga === 'lista' ? (
                            <SelectorDestinatarios
                                workers={workers}
                                obra={selectedObraId ? selectedObra?.nombre || 'esta obra' : null}
                                tipo={tipo}
                                onTipo={(t) => { setTipo(t); setError(''); }}
                                grupos={grupos}
                                seleccion={seleccion}
                                onSeleccion={(t, s) => { setSeleccion((prev) => ({ ...prev, [t]: s })); setError(''); }}
                                personas={personas}
                                onPersonas={(ids) => { setPersonas(ids); setError(''); }}
                                nombreCargo={nombreCargo}
                            />
                        ) : carga === 'cargando' ? (
                            <p className="sd-nota">Cargando a las personas…</p>
                        ) : (
                            <p className="sd-nota">
                                No se pudo cargar a las personas. Tus preguntas siguen aquí.{' '}
                                <button type="button" className="sf-enlace" onClick={cargarPersonas}>Reintentar</button>
                            </p>
                        )}
                    </div>
                )}
            </FormPage>
        </>
    );
}
