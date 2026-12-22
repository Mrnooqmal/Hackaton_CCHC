import { useId, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { FiChevronDown, FiSearch } from 'react-icons/fi';
import { LuBuilding2, LuHardHat, LuIdCard, LuUserRoundCheck, LuUsersRound } from 'react-icons/lu';
import type { SurveyAudienceType, Worker } from '../../api/client';
import { plural } from '../../utils/plural';
import { coincide, palabrasDe, tramos } from '../../utils/buscarPersonas';
import {
    alternarGrupo, alternarPersona, buscarEnGrupos, nombrar, nombrePersona, personasElegidas, resumenParcial,
    type GrupoDestino, type GrupoEncontrado, type SeleccionGrupos, type TipoGrupo,
} from '../../utils/audienciaEncuesta';

const modos = (conObra: boolean): { value: SurveyAudienceType; label: string; icon: React.ReactNode }[] => [
    // Sin una obra elegida (vista de empresa) no hay "la obra".
    conObra
        ? { value: 'obra', label: 'Toda la obra', icon: <LuBuilding2 size={20} /> }
        : { value: 'todos', label: 'Toda la empresa', icon: <LuBuilding2 size={20} /> },
    { value: 'rol', label: 'Por rol', icon: <LuIdCard size={20} /> },
    { value: 'cargo', label: 'Por cargo', icon: <LuHardHat size={20} /> },
    { value: 'cuadrilla', label: 'Por cuadrilla', icon: <LuUsersRound size={20} /> },
    { value: 'personalizado', label: 'Personas específicas', icon: <LuUserRoundCheck size={20} /> },
];

type NombreCargo = (codigo?: string | null) => string;

interface Props {
    workers: Worker[];
    /** Nombre de la obra en la que se está trabajando; `workers` son las suyas. */
    obra: string | null;
    tipo: SurveyAudienceType | null;
    onTipo: (tipo: SurveyAudienceType) => void;
    grupos: Record<TipoGrupo, GrupoDestino[]>;
    seleccion: Record<TipoGrupo, SeleccionGrupos>;
    onSeleccion: (tipo: TipoGrupo, seleccion: SeleccionGrupos) => void;
    personas: string[];
    onPersonas: (personaIds: string[]) => void;
    nombreCargo: NombreCargo;
}

/** Por qué no hay grupos que mostrar. */
const sinGrupos = (tipo: TipoGrupo, workers: Worker[]): string => {
    // Sin el permiso de ver personas, el listado no trae el rol ni la cuadrilla de cada una.
    if (tipo === 'rol') return 'Para elegir roles necesitas el permiso de ver personas.';
    if (tipo === 'cargo') return 'Nadie tiene un cargo asignado todavía. Asígnalo en la ficha de cada persona.';
    return workers.length > 0 && workers.every((w) => !w.asignaciones)
        ? 'Para elegir cuadrillas necesitas el permiso de ver personas.'
        : 'No hay cuadrillas todavía. Se arman en el Equipo de la obra, asignando trabajadores a un supervisor.';
};

export default function SelectorDestinatarios({
    workers, obra, tipo, onTipo, grupos: porTipo, seleccion, onSeleccion, personas, onPersonas, nombreCargo,
}: Props) {
    // Una sola búsqueda para todas las listas: al cambiar de una a otra se conserva.
    const [busqueda, setBusqueda] = useState('');
    const buscador = useRef<HTMLInputElement>(null);
    const obraVacia = !!obra && workers.length === 0;
    const tipoGrupo = tipo === 'rol' || tipo === 'cargo' || tipo === 'cuadrilla' ? tipo : null;
    const hayLista = tipoGrupo ? porTipo[tipoGrupo].length > 0 : tipo === 'personalizado' && workers.length > 0;

    return (
        <>
            <fieldset className="sd-modos">
                <legend>¿A quién le llega?</legend>
                {modos(!!obra).map((m) => (
                    <label key={m.value} className="sd-modo">
                        <input type="radio" name="destinatarios" value={m.value} checked={tipo === m.value} onChange={() => onTipo(m.value)} />
                        {m.icon}
                        <span>{m.label}</span>
                    </label>
                ))}
            </fieldset>

            {obraVacia && <p className="sd-nota">{obra} todavía no tiene personas asignadas. Se agregan en el Equipo de la obra.</p>}

            {tipo === 'obra' && !obraVacia && (
                <p className="sd-nota">Le llega a {workers.length === 1 ? 'la única persona' : `las ${workers.length} personas`} de {obra}.</p>
            )}

            {tipo === 'todos' && (
                <p className="sd-nota">Le llega a {workers.length === 1 ? 'la única persona' : `las ${workers.length} personas`} de la empresa, de todas las obras.</p>
            )}

            {!obraVacia && tipoGrupo && !hayLista && <p className="sd-nota">{sinGrupos(tipoGrupo, workers)}</p>}

            {!obraVacia && hayLista && (
                <div className="sd-caja">
                    <Buscador ref={buscador} etiqueta={tipo === 'rol' ? 'Buscar por nombre, RUT, cargo o rol' : 'Buscar por nombre, RUT o cargo'} valor={busqueda} onChange={setBusqueda} />
                    {tipoGrupo ? (
                        <ListaGrupos
                            key={tipoGrupo}
                            tipo={tipoGrupo}
                            grupos={porTipo[tipoGrupo]}
                            workers={workers}
                            seleccion={seleccion[tipoGrupo]}
                            onSeleccion={(s) => onSeleccion(tipoGrupo, s)}
                            busqueda={busqueda}
                            onIrAPersonas={() => { onTipo('personalizado'); buscador.current?.focus(); }}
                            nombreCargo={nombreCargo}
                        />
                    ) : (
                        <ListaPersonas
                            workers={workers}
                            titulo={obra ? `Todas las personas de ${obra}` : 'Todas las personas de la empresa'}
                            elegidas={personas}
                            onElegidas={onPersonas}
                            busqueda={busqueda}
                            nombreCargo={nombreCargo}
                        />
                    )}
                </div>
            )}
        </>
    );
}

/**
 * Los roles, los cargos o las cuadrillas: se marca el grupo entero o, al desplegarlo, a cada
 * persona. El que se marca se despliega y sube con los ya elegidos, en el orden
 * en que se eligieron.
 */
function ListaGrupos({ tipo, grupos, workers, seleccion, onSeleccion, busqueda, onIrAPersonas, nombreCargo }: {
    tipo: TipoGrupo;
    grupos: GrupoDestino[];
    workers: Worker[];
    seleccion: SeleccionGrupos;
    onSeleccion: (s: SeleccionGrupos) => void;
    busqueda: string;
    onIrAPersonas: () => void;
    nombreCargo: NombreCargo;
}) {
    const [abiertos, setAbiertos] = useState<string[]>([]);
    // Los que van arriba. No sigue a cada cambio de `seleccion`: al elegir solo a
    // algunas personas, el grupo no se mueve bajo el cursor y sube con la acción siguiente.
    const [arriba, setArriba] = useState({ busqueda, ids: seleccion.elegidos });
    if (arriba.busqueda !== busqueda) setArriba({ busqueda, ids: seleccion.elegidos });
    // Al buscar se despliegan solos los grupos de quienes coinciden. Lo que se abre
    // o cierra a mano vale para esa búsqueda; al borrarla vuelve lo de antes.
    const [aMano, setAMano] = useState<{ busqueda: string; ids: string[] }>({ busqueda: '', ids: [] });

    const palabras = useMemo(() => palabrasDe(busqueda), [busqueda]);
    const { encontrados, sueltas } = useMemo(
        () => buscarEnGrupos(grupos, workers, palabras, nombreCargo),
        [grupos, workers, palabras, nombreCargo],
    );
    const reciben = useMemo(
        () => new Set(personasElegidas(grupos, seleccion.elegidos, seleccion.excluidos)),
        [grupos, seleccion],
    );

    const buscando = palabras.length > 0;
    const cambiados = aMano.busqueda === busqueda ? aMano.ids : [];
    const alternar = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
    const desplegar = (id: string) => (buscando
        ? setAMano({ busqueda, ids: alternar(cambiados, id) })
        : setAbiertos(alternar(abiertos, id)));

    const puesto = (id: string) => { const i = arriba.ids.indexOf(id); return i < 0 ? arriba.ids.length : i; };
    const enOrden = [...encontrados].sort((a, b) => puesto(a.grupo.id) - puesto(b.grupo.id));

    const { lista, antesDeMover } = useMovimiento();
    const mover = ({ grupo: g, coinciden }: GrupoEncontrado, siguiente: SeleccionGrupos) => {
        const queda = siguiente.elegidos.includes(g.id);
        antesDeMover(g.id, queda);
        onSeleccion(siguiente);
        setArriba({ busqueda, ids: siguiente.elegidos });
        // Marcado se despliega, desmarcado se pliega; también para cuando se borre la búsqueda.
        setAbiertos([...abiertos.filter((id) => id !== g.id), ...(queda ? [g.id] : [])]);
        if (buscando) {
            const otros = cambiados.filter((id) => id !== g.id);
            setAMano({ busqueda, ids: queda && coinciden.length === 0 ? [...otros, g.id] : otros });
        }
    };
    // De a una persona, el grupo se mueve al completarse o al quedar sin nadie: lo
    // mismo que habría hecho su casilla.
    const marcarPersona = (encontrado: GrupoEncontrado, personaId: string) => {
        const { id, personas } = encontrado.grupo;
        const siguiente = alternarPersona(grupos, seleccion, personaId, encontrado.grupo);
        const elegido = siguiente.elegidos.includes(id);
        const completo = elegido && !personas.some((w) => siguiente.excluidos.includes(w.personaId));
        const vacio = !elegido && seleccion.elegidos.includes(id);
        if (vacio || (completo && !arriba.ids.includes(id))) mover(encontrado, siguiente);
        else onSeleccion(siguiente);
    };

    return (
        <>
            <ul className="sd-grupos" ref={lista}>
                {enOrden.map((encontrado) => {
                    const { grupo: g, coinciden } = encontrado;
                    const elegido = seleccion.elegidos.includes(g.id);
                    const dentro = g.personas.filter((w) => reciben.has(w.personaId));
                    const fuera = g.personas.filter((w) => !reciben.has(w.personaId));
                    const parcial = elegido && fuera.length > 0;
                    const desplegado = buscando ? (coinciden.length > 0) !== cambiados.includes(g.id) : abiertos.includes(g.id);
                    return (
                        <li key={g.id} data-grupo={g.id} className={`sd-grupo${elegido ? ' is-elegido' : ''}${desplegado ? ' is-abierto' : ''}`}>
                            <div className="sd-grupo-fila">
                                <Casilla
                                    enFilaDesplegable
                                    nombre={<Resaltado texto={g.nombre} palabras={palabras} />}
                                    detalle={[g.detalle, parcial && resumenParcial(dentro, fuera)].filter(Boolean).join(' · ')}
                                    marcada={elegido && !parcial}
                                    parcial={parcial}
                                    onChange={() => mover(encontrado, alternarGrupo(grupos, seleccion, g))}
                                />
                                <button
                                    type="button"
                                    className="sd-desplegar"
                                    aria-expanded={desplegado}
                                    aria-label={`${desplegado ? 'Ocultar' : 'Ver'} personas de ${g.nombre}`}
                                    onClick={() => desplegar(g.id)}
                                >
                                    <span>{parcial && `${dentro.length} de `}{plural(g.personas.length, 'persona', 'personas')}</span>
                                    <FiChevronDown size={18} aria-hidden="true" />
                                </button>
                            </div>
                            {desplegado && (
                                <Personas
                                    etiqueta={`Personas de ${g.nombre}`}
                                    personas={coinciden.length > 0 ? coinciden : g.personas}
                                    elegidas={reciben}
                                    onAlternar={(id) => marcarPersona(encontrado, id)}
                                    palabras={palabras}
                                    // Con el cargo de título, no se repite en cada persona.
                                    nombreCargo={tipo === 'cargo' ? undefined : nombreCargo}
                                    supervisorId={g.supervisorId}
                                />
                            )}
                        </li>
                    );
                })}
            </ul>
            {sueltas.length > 0 ? (
                <p className="sd-vacio" role="status">
                    {nombrar(sueltas)} {sueltas.length === 1 ? 'no tiene' : 'no tienen'} {tipo}.{' '}
                    <button type="button" className="sf-enlace" onClick={onIrAPersonas}>Buscar en Personas específicas</button>
                </p>
            ) : encontrados.length === 0 && (
                <p className="sd-vacio" role="status">Ningún cargo{tipo !== 'cargo' && `, ${tipo}`} ni persona coincide con «{busqueda.trim()}».</p>
            )}
        </>
    );
}

/**
 * Desliza los grupos desde donde estaban hasta su nuevo lugar y, si el que se
 * marcó quedó fuera de la vista, lleva la página hasta él.
 */
function useMovimiento() {
    const lista = useRef<HTMLUListElement>(null);
    const antes = useRef<{ grupo: string; seguir: boolean; lugares: Map<HTMLElement, number> } | null>(null);
    const filas = () => [...(lista.current?.children || [])] as HTMLElement[];

    useLayoutEffect(() => {
        if (!antes.current) return;
        const { grupo, seguir, lugares } = antes.current;
        antes.current = null;
        const quieto = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        // El destino se calcula con los grupos ya en su lugar: sin el movimiento que
        // siga en curso (dos marcados muy seguidos) y antes de empezar el nuevo.
        filas().forEach((fila) => fila.getAnimations().forEach((a) => a.cancel()));
        const suya = filas().find((f) => f.dataset.grupo === grupo);
        if (seguir) suya?.scrollIntoView({ block: 'nearest', behavior: quieto ? 'auto' : 'smooth' });
        // Al plegarse con el foco en una persona, el foco pasa a la casilla del grupo.
        if (document.activeElement === document.body) suya?.querySelector('input')?.focus({ preventScroll: true });
        filas().forEach((fila) => {
            const esMarcado = seguir && fila === suya;
            const salto = (lugares.get(fila) ?? fila.offsetTop) - fila.offsetTop;
            if (salto !== 0 && !quieto) {
                const zIndex = esMarcado ? 1 : 0;
                fila.animate(
                    [{ transform: `translateY(${salto}px)`, zIndex }, { transform: 'none', zIndex }],
                    { duration: 260, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
                );
            }
        });
    });

    return {
        lista,
        /** Se llama justo antes del cambio; `seguir` lleva la página hasta donde quede el grupo. */
        antesDeMover: (grupo: string, seguir: boolean) => {
            antes.current = { grupo, seguir, lugares: new Map(filas().map((f) => [f, f.offsetTop])) };
        },
    };
}

/** Todas las personas, como un grupo siempre abierto: se marcan todas y se quita a quien no va, o al revés. */
function ListaPersonas({ workers, titulo, elegidas, onElegidas, busqueda, nombreCargo }: {
    workers: Worker[];
    titulo: string;
    elegidas: string[];
    onElegidas: (personaIds: string[]) => void;
    busqueda: string;
    nombreCargo: NombreCargo;
}) {
    const palabras = useMemo(() => palabrasDe(busqueda), [busqueda]);
    const ordenadas = useMemo(() => [...workers].sort((a, b) => nombrePersona(a).localeCompare(nombrePersona(b), 'es')), [workers]);
    const visibles = useMemo(
        () => ordenadas.filter((w) => coincide(palabras, [nombrePersona(w), w.rut, nombreCargo(w.cargo)])),
        [ordenadas, palabras, nombreCargo],
    );
    const marcadas = useMemo(() => new Set(elegidas), [elegidas]);

    if (visibles.length === 0) return <p className="sd-vacio" role="status">Nadie coincide con «{busqueda.trim()}».</p>;

    const dentro = visibles.filter((w) => marcadas.has(w.personaId));
    const fuera = visibles.filter((w) => !marcadas.has(w.personaId));
    // Con una búsqueda, la casilla marca solo a quienes se ven.
    const alternarTodas = () => {
        const next = new Set(marcadas);
        visibles.forEach((w) => (fuera.length > 0 ? next.add(w.personaId) : next.delete(w.personaId)));
        onElegidas([...next]);
    };

    return (
        <div className={`sd-grupo is-abierto${dentro.length > 0 ? ' is-elegido' : ''}`}>
            <div className="sd-grupo-fila">
                <Casilla
                    nombre={palabras.length === 0 ? titulo : visibles.length === 1 ? 'La persona que coincide' : `Las ${visibles.length} personas que coinciden`}
                    detalle={resumenParcial(dentro, fuera)}
                    marcada={fuera.length === 0}
                    parcial={dentro.length > 0 && fuera.length > 0}
                    onChange={alternarTodas}
                />
                <span className="sd-grupo-total">{elegidas.length > 0 && `${elegidas.length} de `}{plural(workers.length, 'persona', 'personas')}</span>
            </div>
            <Personas
                larga
                etiqueta="Personas"
                personas={visibles}
                elegidas={marcadas}
                onAlternar={(id) => onElegidas(marcadas.has(id) ? elegidas.filter((x) => x !== id) : [...elegidas, id])}
                palabras={palabras}
                nombreCargo={nombreCargo}
            />
        </div>
    );
}

/** La casilla que marca a un grupo entero; `parcial` si solo va una parte. */
function Casilla({ nombre, detalle, marcada, parcial, onChange, enFilaDesplegable = false }: {
    nombre: React.ReactNode;
    detalle: string;
    marcada: boolean;
    parcial: boolean;
    onChange: () => void;
    /** El resto de la fila despliega el grupo: marca solo la casilla, no su nombre. */
    enFilaDesplegable?: boolean;
}) {
    const idTexto = useId();
    const casilla = (
        <input
            type="checkbox"
            className="checkbox-input custom-checkbox"
            checked={marcada}
            ref={(el) => { if (el) el.indeterminate = parcial; }}
            onChange={onChange}
            aria-labelledby={idTexto}
        />
    );
    const texto = (
        <span className="sd-grupo-texto" id={idTexto}>
            <span className="sd-grupo-nombre">{nombre}</span>
            {detalle && <small>{detalle}</small>}
        </span>
    );
    return enFilaDesplegable
        ? <><label className="sd-casilla">{casilla}</label>{texto}</>
        : <label>{casilla}{texto}</label>;
}

/** Las personas de un grupo, con una casilla cada una. Es la misma lista en todos los casos. */
function Personas({ etiqueta, personas, elegidas, onAlternar, palabras, nombreCargo, supervisorId, larga = false }: {
    etiqueta: string;
    personas: Worker[];
    elegidas: Set<string>;
    onAlternar: (personaId: string) => void;
    palabras: string[];
    /** Para mostrar el cargo de cada persona; sin esto, solo el RUT. */
    nombreCargo?: NombreCargo;
    supervisorId?: string;
    /** Es la única lista de la pantalla: puede ocupar más alto. */
    larga?: boolean;
}) {
    return (
        <ul className={`sd-personas${larga ? ' sd-personas--larga' : ''}`} role="group" aria-label={etiqueta}>
            {personas.map((w) => (
                <li key={w.personaId}>
                    <label>
                        <input
                            type="checkbox"
                            className="checkbox-input custom-checkbox"
                            checked={elegidas.has(w.personaId)}
                            onChange={() => onAlternar(w.personaId)}
                        />
                        <span className="sd-persona">
                            <span><Resaltado texto={nombrePersona(w)} palabras={palabras} /></span>
                            <small>
                                <Resaltado
                                    texto={[w.personaId === supervisorId && 'Supervisor', nombreCargo?.(w.cargo), w.rut].filter(Boolean).join(' · ')}
                                    palabras={palabras}
                                />
                            </small>
                        </span>
                    </label>
                </li>
            ))}
        </ul>
    );
}

function Resaltado({ texto, palabras }: { texto: string; palabras: string[] }) {
    if (palabras.length === 0) return texto;
    return tramos(texto, palabras).map((t, i) => (t.marcado ? <mark key={i}>{t.texto}</mark> : t.texto));
}

function Buscador({ etiqueta, valor, onChange, ref }: { etiqueta: string; valor: string; onChange: (v: string) => void; ref: Ref<HTMLInputElement> }) {
    return (
        <div className="sd-buscar">
            <FiSearch size={18} aria-hidden="true" />
            <input
                ref={ref}
                type="search"
                placeholder={etiqueta}
                aria-label={etiqueta}
                value={valor}
                onChange={(e) => onChange(e.target.value)}
                // Enter buscaría "enviar el formulario" y crearía la encuesta.
                onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
            />
        </div>
    );
}
