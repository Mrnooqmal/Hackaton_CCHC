import { useEffect, useState } from 'react';
import { LuCalendarPlus, LuChevronDown } from 'react-icons/lu';
import { Modal, Select, SegmentedControl } from '../ui';
import WorkerPicker from '../actividades/WorkerPicker';
import PlanificacionDiariaForm from '../actividades/PlanificacionDiariaForm';
import PermisosTrabajoForm from '../actividades/PermisosTrabajoForm';
import { useNuevaActividad, formActividadInicial, TIPOS_CON_PLANIFICACION, TIPOS_CON_PERMISOS } from '../../hooks/useNuevaActividad';
import { ACTIVITY_TYPES, CAPACITACION_SUBTIPOS, FRECUENCIA_OPCIONES, labelFrecuencia } from '../../utils/actividadCatalogos';
import { useCargoCatalog } from '../../hooks/useCargoCatalog';
import PersonaAsignada from './PersonaAsignada';

// Actividad desde la ficha de una persona: los mismos campos y el mismo envío
// que "Nueva actividad", en la obra de la ficha. La persona entra ya
// asignada, como asistente convocada o como relatora (quien la dicta). Lo
// poco frecuente —más convocados, repetición, permisos de trabajo— queda
// plegado para no cargar el formulario.

type Participa = 'asistente' | 'relator';

interface Props {
    isOpen: boolean;
    onClose: () => void;
    persona: { personaId: string; nombre: string; apellido?: string; cargo?: string; fotoPerfil?: string | null; habilitado?: boolean };
    obraId: string;
    obraNombre?: string | null;
    onCreada: (resumen: { serie: boolean; count: number }) => void;
}

export default function ProgramarActividadModal({ isOpen, onClose, persona, obraId, obraNombre, onCreada }: Props) {
    const { nombreCargo } = useCargoCatalog();
    const act = useNuevaActividad(isOpen ? obraId : null);
    const { form, setForm, workers, cargandoWorkers, catalogos, permisosDef, enviando } = act;
    const [participa, setParticipa] = useState<Participa>('asistente');
    const [error, setError] = useState('');
    const [busqueda, setBusqueda] = useState('');
    const [verTodaLaObra, setVerTodaLaObra] = useState(false);
    const [abierto, setAbierto] = useState<{ convocados: boolean; mas: boolean }>({ convocados: false, mas: false });

    // Cada apertura parte de cero, con la persona ya convocada.
    useEffect(() => {
        if (!isOpen) return;
        setForm({ ...formActividadInicial(), asistentesRequeridos: [persona.personaId] });
        setParticipa('asistente');
        setError('');
        setBusqueda('');
        setVerTodaLaObra(false);
        setAbierto({ convocados: false, mas: false });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, persona.personaId]);

    // Cambiar cómo participa mantiene el formulario coherente: la persona es
    // relatora o está convocada, nunca las dos cosas ni ninguna.
    const cambiarParticipa = (p: Participa) => {
        setParticipa(p);
        setForm((prev) => {
            const otros = prev.asistentesRequeridos.filter((id) => id !== persona.personaId);
            return p === 'relator'
                ? { ...prev, relatorId: persona.personaId, asistentesRequeridos: otros }
                : { ...prev, relatorId: prev.relatorId === persona.personaId ? '' : prev.relatorId, asistentesRequeridos: [persona.personaId, ...otros] };
        });
    };

    const enviar = async () => {
        setError('');
        const r = await act.crear();
        if (!r.ok) { setError(r.error); return; }
        onCreada(r);
    };

    const nombre = (id: string) => {
        const w = workers.find((x) => x.personaId === id);
        return w ? `${w.nombre} ${w.apellido || ''}`.trim() : '';
    };
    const otrosConvocados = form.asistentesRequeridos.filter((id) => id !== persona.personaId);
    const conPlanificacion = Boolean(catalogos) && TIPOS_CON_PLANIFICACION.includes(form.tipo);
    const conPermisos = TIPOS_CON_PERMISOS.includes(form.tipo) && Object.keys(permisosDef).length > 0;
    const permisosElegidos = form.permisosTrabajo.length;

    // Para convocar a más: el grupo del relator (o toda la obra), sin la
    // persona de la ficha ni el relator.
    const grupo = act.grupoDelRelator(form.relatorId);
    const candidatos = (verTodaLaObra || !grupo.scoped ? workers : grupo.list)
        .filter((w) => w.personaId !== persona.personaId && w.personaId !== form.relatorId);

    const resumenFrecuencia = form.frecuencia === 'unica' ? 'Una sola vez' : `Se repite ${labelFrecuencia(form.frecuencia)}${form.repetirHasta ? ` hasta el ${form.repetirHasta}` : ''}`;
    const resumenMas = [resumenFrecuencia, conPermisos ? (permisosElegidos ? `${permisosElegidos} ${permisosElegidos === 1 ? 'permiso' : 'permisos'} de trabajo` : 'sin permisos de trabajo') : null].filter(Boolean).join(' · ');

    const plegable = (clave: 'convocados' | 'mas', titulo: string, sub: string, cuerpo: React.ReactNode) => (
        <div className={`asg-plegable${abierto[clave] ? ' asg-plegable--abierto' : ''}`}>
            <button type="button" className="asg-plegable-boton" aria-expanded={abierto[clave]}
                onClick={() => setAbierto((a) => ({ ...a, [clave]: !a[clave] }))}>
                <span className="asg-persona-texto">
                    <span className="asg-plegable-titulo">{titulo}</span>
                    <span className="asg-plegable-sub">{sub}</span>
                </span>
                <LuChevronDown size={16} className="asg-plegable-chevron" aria-hidden="true" />
            </button>
            {abierto[clave] && <div className="asg-plegable-cuerpo">{cuerpo}</div>}
        </div>
    );

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Programar actividad"
            subtitle={obraNombre ? `En ${obraNombre}` : undefined}
            icon={<LuCalendarPlus size={18} />}
            size="lg"
            preventClose={enviando}
            footer={
                <div className="asg-pie">
                    {error
                        ? <span className="asg-pie-estado asg-pie-estado--error" role="alert">{error}</span>
                        : <span className="asg-pie-estado">Cada convocado recibe el aviso al programarse.</span>}
                    <button type="button" className="btn btn-secondary" onClick={onClose} disabled={enviando}>Cancelar</button>
                    <button type="button" className="btn btn-primary" onClick={enviar} disabled={enviando}>
                        {enviando ? 'Programando…' : 'Programar actividad'}
                    </button>
                </div>
            }
        >
            <div className="asg-modal">
                <PersonaAsignada
                    persona={persona}
                    nota={participa === 'relator'
                        ? 'Dicta la actividad y la firma al cerrarla.'
                        : 'Recibe la convocatoria y firma su asistencia.'}
                >
                    <span className="form-label">Participa como</span>
                    <SegmentedControl
                        ariaLabel="Cómo participa"
                        value={participa}
                        onChange={(v) => cambiarParticipa(v as Participa)}
                        options={[{ value: 'asistente', label: 'Asistente' }, { value: 'relator', label: 'Relator' }]}
                    />
                </PersonaAsignada>

                <section className="asg-seccion" aria-label="Qué actividad">
                    <div className="asg-seccion-cabeza"><h3>Qué actividad</h3></div>
                    <div className="asg-rejilla">
                        <div className="asg-campo">
                            <span className="form-label">Tipo <span className="asg-requerido">*</span></span>
                            <Select
                                ariaLabel="Tipo de actividad"
                                value={form.tipo}
                                onChange={(v) => setForm((prev) => ({ ...prev, tipo: v }))}
                                options={Object.entries(ACTIVITY_TYPES).map(([key, { label, icon }]) => ({ value: key, label, icon }))}
                            />
                        </div>
                        {form.tipo === 'CAPACITACION' ? (
                            <div className="asg-campo">
                                <span className="form-label">Tipo de capacitación (DS44) <span className="asg-requerido">*</span></span>
                                <Select
                                    ariaLabel="Tipo de capacitación DS44"
                                    placeholder="Selecciona el tipo"
                                    searchable
                                    value={form.subtipo}
                                    onChange={(v) => setForm((prev) => ({ ...prev, subtipo: v }))}
                                    options={Object.entries(CAPACITACION_SUBTIPOS).map(([key, label]) => ({ value: key, label }))}
                                />
                            </div>
                        ) : null}
                        {/* Sin subtipo, el título sube junto al tipo. */}
                        <label className={`asg-campo${form.tipo === 'CAPACITACION' ? ' asg-ancho' : ''}`}>
                            <span className="form-label">Título <span className="asg-requerido">*</span></span>
                            <input className="form-input" value={form.titulo} placeholder="Ej: Uso correcto de EPP"
                                onChange={(e) => setForm((prev) => ({ ...prev, titulo: e.target.value }))} />
                        </label>
                        <label className="asg-campo asg-ancho">
                            <span className="form-label">Descripción <span className="asg-opcional">· opcional</span></span>
                            <textarea className="form-input" rows={2} style={{ resize: 'vertical' }} value={form.descripcion}
                                placeholder="De qué trata la actividad"
                                onChange={(e) => setForm((prev) => ({ ...prev, descripcion: e.target.value }))} />
                        </label>
                        {form.tipo === 'CAPACITACION' && (
                            <div className="asg-ancho" style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                                <label className="asg-check">
                                    <input type="checkbox" className="checkbox-input custom-checkbox" checked={form.evaluacionExigida}
                                        onChange={(e) => setForm((prev) => ({ ...prev, evaluacionExigida: e.target.checked }))} />
                                    <span>Con evaluación de aprendizaje</span>
                                </label>
                                {form.evaluacionExigida && (
                                    <SegmentedControl
                                        ariaLabel="Nota mínima de aprobación"
                                        value={String(form.evaluacionNotaMinima)}
                                        onChange={(v) => setForm((prev) => ({ ...prev, evaluacionNotaMinima: Number(v) as 70 | 90 }))}
                                        options={[{ value: '70', label: '70% general' }, { value: '90', label: '90% altura / SPDC' }]}
                                    />
                                )}
                            </div>
                        )}
                    </div>
                </section>

                <section className="asg-seccion" aria-label="Cuándo y quién la dicta">
                    <div className="asg-seccion-cabeza"><h3>Cuándo{participa === 'asistente' ? ' y quién la dicta' : ''}</h3></div>
                    <div className="asg-rejilla asg-rejilla--4">
                        <label className="asg-campo">
                            <span className="form-label">{form.frecuencia === 'unica' ? 'Fecha' : 'Fecha de inicio'} <span className="asg-requerido">*</span></span>
                            <input className="form-input" type="date" value={form.fecha}
                                onChange={(e) => setForm((prev) => ({ ...prev, fecha: e.target.value }))} />
                        </label>
                        <label className="asg-campo">
                            <span className="form-label">Inicio <span className="asg-requerido">*</span></span>
                            <input className="form-input" type="time" value={form.horaInicio}
                                onChange={(e) => setForm((prev) => ({ ...prev, horaInicio: e.target.value }))} />
                        </label>
                        <label className="asg-campo">
                            <span className="form-label">Término</span>
                            <input className="form-input" type="time" value={form.horaFin}
                                onChange={(e) => setForm((prev) => ({ ...prev, horaFin: e.target.value }))} />
                        </label>
                        <label className="asg-campo">
                            <span className="form-label">Ubicación</span>
                            <input className="form-input" value={form.ubicacion} placeholder="Frente de obra, sala…"
                                onChange={(e) => setForm((prev) => ({ ...prev, ubicacion: e.target.value }))} />
                        </label>
                        {participa === 'asistente' && (
                            <div className="asg-campo asg-ancho">
                                <span className="form-label">Relator <span className="asg-requerido">*</span></span>
                                <Select
                                    ariaLabel="Relator"
                                    placeholder={cargandoWorkers ? 'Cargando personas de la obra…' : 'Quién dicta la actividad'}
                                    searchable
                                    value={form.relatorId}
                                    onChange={(v) => setForm((prev) => ({
                                        ...prev, relatorId: v,
                                        // Quien dicta no queda además convocado.
                                        asistentesRequeridos: prev.asistentesRequeridos.filter((id) => id !== v),
                                    }))}
                                    options={workers
                                        .filter((w) => w.personaId !== persona.personaId)
                                        .map((w) => ({ value: w.personaId, label: `${w.nombre} ${w.apellido || ''}`.trim(), description: nombreCargo(w.cargo) || undefined }))}
                                />
                            </div>
                        )}
                    </div>
                </section>

                {/* Exigida por el DS 44 para charlas, ART y comité: no se pliega. */}
                {conPlanificacion && catalogos && (
                    <section className="asg-seccion" aria-label="Planificación del día">
                        <div className="asg-seccion-cabeza"><h3>Planificación del día</h3><span>Exigida por el DS 44 para este tipo</span></div>
                        <div className="ui-field-section-body ui-field-section-body--cols-3">
                            <PlanificacionDiariaForm
                                value={form.planificacion}
                                onChange={(planificacion) => setForm((prev) => ({ ...prev, planificacion }))}
                                catalogos={catalogos}
                                tipoActividad={form.tipo}
                            />
                        </div>
                    </section>
                )}

                {plegable('convocados',
                    'Convocar a más personas',
                    otrosConvocados.length
                        ? `${otrosConvocados.length} más: ${otrosConvocados.slice(0, 3).map(nombre).filter(Boolean).join(', ')}${otrosConvocados.length > 3 ? '…' : ''}`
                        : participa === 'relator' ? `Nadie convocado aún · ${persona.nombre} dicta la actividad` : `Solo ${persona.nombre} por ahora`,
                    <WorkerPicker
                        label="Convocados"
                        variant="flat"
                        workers={candidatos}
                        selected={form.asistentesRequeridos}
                        onToggle={act.alternarAsistente}
                        search={busqueda}
                        onSearchChange={setBusqueda}
                        maxHeight={220}
                        emptyMessage={workers.length <= 1 ? 'No hay más personas asignadas a esta obra.' : 'El grupo de este relator no tiene más personas. Usa «Ver toda la obra».'}
                        headerActions={grupo.scoped ? (
                            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setVerTodaLaObra((v) => !v)}>
                                {verTodaLaObra ? 'Ver solo su grupo' : 'Ver toda la obra'}
                            </button>
                        ) : undefined}
                    />,
                )}

                {plegable('mas',
                    conPermisos ? 'Repetición y permisos de trabajo' : 'Repetición',
                    resumenMas,
                    <>
                        <div className="asg-rejilla">
                            <div className="asg-campo">
                                <span className="form-label">Periodicidad</span>
                                <Select
                                    ariaLabel="Periodicidad"
                                    value={form.frecuencia}
                                    onChange={(v) => setForm((prev) => ({ ...prev, frecuencia: v as typeof prev.frecuencia }))}
                                    options={Object.entries(FRECUENCIA_OPCIONES).map(([value, label]) => ({ value, label }))}
                                />
                            </div>
                            {form.frecuencia !== 'unica' && (
                                <label className="asg-campo">
                                    <span className="form-label">Repetir hasta <span className="asg-requerido">*</span></span>
                                    <input className="form-input" type="date" value={form.repetirHasta} min={form.fecha}
                                        onChange={(e) => setForm((prev) => ({ ...prev, repetirHasta: e.target.value }))} />
                                </label>
                            )}
                        </div>
                        {conPermisos && (
                            <PermisosTrabajoForm
                                value={form.permisosTrabajo}
                                onChange={(permisosTrabajo) => setForm((prev) => ({ ...prev, permisosTrabajo }))}
                                permisosDef={permisosDef}
                                workers={workers}
                            />
                        )}
                    </>,
                )}
            </div>
        </Modal>
    );
}
