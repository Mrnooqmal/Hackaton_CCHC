import { useState } from 'react';
import { FiChevronDown, FiSearch } from 'react-icons/fi';
import { LuBuilding2, LuHardHat, LuUserRoundCheck, LuUsersRound } from 'react-icons/lu';
import type { SurveyAudienceType, Worker } from '../../api/client';
import { plural } from '../../utils/plural';
import {
    alternarGrupo, alternarPersona, nombrePersona, resumenExcluidos,
    type GrupoDestino, type SeleccionGrupos,
} from '../../utils/audienciaEncuesta';
import WorkerPicker from '../actividades/WorkerPicker';

const modos = (conObra: boolean): { value: SurveyAudienceType; label: string; icon: React.ReactNode }[] => [
    // Sin una obra elegida (vista de empresa) no hay "la obra".
    conObra
        ? { value: 'obra', label: 'Toda la obra', icon: <LuBuilding2 size={20} /> }
        : { value: 'todos', label: 'Toda la empresa', icon: <LuBuilding2 size={20} /> },
    { value: 'cargo', label: 'Por cargo', icon: <LuHardHat size={20} /> },
    { value: 'cuadrilla', label: 'Por cuadrilla', icon: <LuUsersRound size={20} /> },
    { value: 'personalizado', label: 'Personas específicas', icon: <LuUserRoundCheck size={20} /> },
];

const buscable = (texto: string) => texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

interface Props {
    workers: Worker[];
    /** Nombre de la obra en la que se está trabajando; `workers` son las suyas. */
    obra: string | null;
    tipo: SurveyAudienceType | null;
    onTipo: (tipo: SurveyAudienceType) => void;
    cargos: GrupoDestino[];
    cuadrillas: GrupoDestino[];
    seleccion: { cargo: SeleccionGrupos; cuadrilla: SeleccionGrupos };
    onSeleccion: (tipo: 'cargo' | 'cuadrilla', seleccion: SeleccionGrupos) => void;
    personas: string[];
    onPersona: (personaId: string) => void;
    nombreCargo: (codigo?: string | null) => string;
}

export default function SelectorDestinatarios({
    workers, obra, tipo, onTipo, cargos, cuadrillas, seleccion, onSeleccion, personas, onPersona, nombreCargo,
}: Props) {
    const [busqueda, setBusqueda] = useState('');
    const obraVacia = !!obra && workers.length === 0;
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

            {!obraVacia && (tipo === 'cargo' || tipo === 'cuadrilla') && (
                <ListaGrupos
                    key={tipo}
                    tipo={tipo}
                    grupos={tipo === 'cargo' ? cargos : cuadrillas}
                    seleccion={seleccion[tipo]}
                    onSeleccion={(s) => onSeleccion(tipo, s)}
                    nombreCargo={nombreCargo}
                    sinAsignaciones={workers.length > 0 && workers.every((w) => !w.asignaciones)}
                />
            )}

            {!obraVacia && tipo === 'personalizado' && (
                <WorkerPicker
                    variant="flat"
                    workers={workers}
                    selected={personas}
                    onToggle={onPersona}
                    search={busqueda}
                    onSearchChange={setBusqueda}
                    maxHeight={420}
                    emptyMessage="No hay personas para elegir."
                />
            )}
        </>
    );
}

/** Los cargos o las cuadrillas, para marcar varios y, dentro de cada uno, quitar a alguien. */
function ListaGrupos({ tipo, grupos, seleccion, onSeleccion, nombreCargo, sinAsignaciones }: {
    tipo: 'cargo' | 'cuadrilla';
    grupos: GrupoDestino[];
    seleccion: SeleccionGrupos;
    onSeleccion: (s: SeleccionGrupos) => void;
    nombreCargo: (codigo?: string | null) => string;
    /** Sin el permiso de ver personas, el listado no dice quién está en cada cuadrilla. */
    sinAsignaciones: boolean;
}) {
    const [busqueda, setBusqueda] = useState('');
    const [abierto, setAbierto] = useState<string | null>(null);

    if (grupos.length === 0) {
        return (
            <p className="sd-nota">
                {tipo === 'cargo'
                    ? 'Nadie tiene un cargo asignado todavía. Asígnalo en la ficha de cada persona.'
                    : sinAsignaciones ? 'Para elegir cuadrillas necesitas el permiso de ver personas.'
                    : 'No hay cuadrillas todavía. Se arman en el Equipo de la obra, asignando trabajadores a un supervisor.'}
            </p>
        );
    }

    const q = buscable(busqueda.trim());
    const visibles = q ? grupos.filter((g) => buscable(`${g.nombre} ${g.detalle || ''}`).includes(q)) : grupos;

    return (
        <div className="sd-caja">
            {grupos.length > 8 && (
                <Buscador valor={busqueda} onChange={setBusqueda} etiqueta={tipo === 'cargo' ? 'Buscar cargo' : 'Buscar cuadrilla'} />
            )}
            <ul className="sd-grupos">
                {visibles.map((g) => {
                    const elegido = seleccion.elegidos.includes(g.id);
                    const fuera = elegido ? g.personas.filter((w) => seleccion.excluidos.includes(w.personaId)) : [];
                    const desplegado = elegido && abierto === g.id;
                    return (
                        <li key={g.id} className={`sd-grupo${elegido ? ' is-elegido' : ''}${desplegado ? ' is-abierto' : ''}`}>
                            <div className="sd-grupo-fila">
                                <label>
                                    <input
                                        type="checkbox"
                                        className="checkbox-input custom-checkbox"
                                        checked={elegido && fuera.length === 0}
                                        ref={(el) => { if (el) el.indeterminate = fuera.length > 0; }}
                                        onChange={() => onSeleccion(alternarGrupo(grupos, seleccion, g))}
                                    />
                                    <span className="sd-grupo-texto">
                                        <span className="sd-grupo-nombre">{g.nombre}</span>
                                        {(g.detalle || fuera.length > 0) && (
                                            <small>{[g.detalle, resumenExcluidos(fuera)].filter(Boolean).join(' · ')}</small>
                                        )}
                                    </span>
                                </label>
                                {elegido ? (
                                    <button
                                        type="button"
                                        className="sd-personas-btn"
                                        aria-expanded={desplegado}
                                        aria-label={`${desplegado ? 'Ocultar' : 'Ver'} personas de ${g.nombre}`}
                                        onClick={() => setAbierto(desplegado ? null : g.id)}
                                    >
                                        {fuera.length > 0 ? `${g.personas.length - fuera.length} de ${g.personas.length}` : plural(g.personas.length, 'persona', 'personas')}
                                        <FiChevronDown size={16} />
                                    </button>
                                ) : (
                                    <span className="sd-grupo-total">{plural(g.personas.length, 'persona', 'personas')}</span>
                                )}
                            </div>
                            {desplegado && (
                                <PersonasDelGrupo
                                    grupo={g}
                                    excluidos={seleccion.excluidos}
                                    onAlternar={(id) => onSeleccion(alternarPersona(grupos, seleccion, id))}
                                    detalleDe={(w) => (w.personaId === g.supervisorId ? 'Supervisor' : tipo === 'cuadrilla' ? nombreCargo(w.cargo) : w.rut)}
                                />
                            )}
                        </li>
                    );
                })}
            </ul>
            {visibles.length === 0 && <p className="sd-vacio">Nada coincide con «{busqueda}».</p>}
        </div>
    );
}

function PersonasDelGrupo({ grupo, excluidos, onAlternar, detalleDe }: {
    grupo: GrupoDestino;
    excluidos: string[];
    onAlternar: (personaId: string) => void;
    detalleDe: (w: Worker) => string;
}) {
    const [busqueda, setBusqueda] = useState('');
    const q = buscable(busqueda.trim());
    const visibles = q ? grupo.personas.filter((w) => buscable(nombrePersona(w)).includes(q)) : grupo.personas;
    return (
        <div className="sd-personas" role="group" aria-label={`Personas de ${grupo.nombre}`}>
            <p>Desmarca a quien no deba recibirla.</p>
            {grupo.personas.length > 12 && <Buscador valor={busqueda} onChange={setBusqueda} etiqueta="Buscar persona" />}
            <ul>
                {visibles.map((w) => (
                    <li key={w.personaId}>
                        <label>
                            <input
                                type="checkbox"
                                className="checkbox-input custom-checkbox"
                                checked={!excluidos.includes(w.personaId)}
                                onChange={() => onAlternar(w.personaId)}
                            />
                            <span className="sd-persona">
                                <span>{nombrePersona(w)}</span>
                                <small>{detalleDe(w)}</small>
                            </span>
                        </label>
                    </li>
                ))}
            </ul>
            {visibles.length === 0 && <p>Nadie coincide con «{busqueda}».</p>}
        </div>
    );
}

function Buscador({ valor, onChange, etiqueta }: { valor: string; onChange: (v: string) => void; etiqueta: string }) {
    return (
        <div className="sd-buscar">
            <FiSearch size={15} aria-hidden="true" />
            <input type="search" placeholder={`${etiqueta}…`} aria-label={etiqueta} value={valor} onChange={(e) => onChange(e.target.value)} />
        </div>
    );
}
