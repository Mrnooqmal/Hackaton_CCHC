import { useEffect, useState } from 'react';
import { FiArrowDown, FiArrowUp, FiCopy, FiPlus, FiTrash2, FiX } from 'react-icons/fi';
import { LuCircleDot, LuGauge, LuTextCursorInput, LuToggleLeft } from 'react-icons/lu';
import type { SurveyQuestionType } from '../../api/client';
import { Select } from '../ui';
import { VistaRespuesta } from './PiezasEncuesta';
import Renglon from './Renglon';
import { aDuplicar, idTitulo, nuevaOpcion, nuevaPregunta, OPCIONES_VERDADERO_FALSO, type PreguntaBorrador } from '../../utils/borradorEncuesta';

const TIPOS = [
    { value: 'multiple', label: 'Selección múltiple', icon: <LuCircleDot size={16} /> },
    { value: 'verdadero_falso', label: 'Verdadero o falso', icon: <LuToggleLeft size={16} /> },
    { value: 'escala', label: 'Escala', icon: <LuGauge size={16} /> },
    { value: 'abierta', label: 'Respuesta abierta', icon: <LuTextCursorInput size={16} /> },
];

const MAXIMOS = [2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ value: String(n), label: String(n) }));

const idOpcion = (opcionId: string) => `opcion-${opcionId}`;

interface Props {
    preguntas: PreguntaBorrador[];
    onChange: (preguntas: PreguntaBorrador[]) => void;
    /** La que se está editando; las demás se ven como las verá quien responda. */
    activa: string;
    onActivar: (id: string) => void;
}

/**
 * Las preguntas de una encuesta, al modo de Google Forms: cada una se ve como
 * la verá quien responda, y al tocarla se edita ahí mismo.
 */
export default function EditorPreguntas({ preguntas, onChange, activa, onActivar }: Props) {
    // El foco se mueve después de pintar: el campo puede no existir todavía. Va en
    // un objeto para que pedir dos veces el mismo campo también lo enfoque.
    const [enfocar, pedirFoco] = useState<{ campo: string } | null>(null);
    const setEnfocar = (campo: string) => pedirFoco({ campo });
    useEffect(() => {
        if (!enfocar) return;
        const el = document.getElementById(enfocar.campo);
        el?.focus();
        el?.closest('.sf-q')?.scrollIntoView({ block: 'nearest' });
    }, [enfocar]);

    const cambiar = (id: string, cambios: Partial<PreguntaBorrador>) =>
        onChange(preguntas.map((p) => (p.id === id ? { ...p, ...cambios } : p)));

    const abrir = (id: string) => { onActivar(id); setEnfocar(idTitulo(id)); };

    const insertar = (indice: number, pregunta: PreguntaBorrador) => {
        onChange([...preguntas.slice(0, indice), pregunta, ...preguntas.slice(indice)]);
        abrir(pregunta.id);
    };

    const mover = (indice: number, paso: 1 | -1) => {
        const orden = [...preguntas];
        [orden[indice], orden[indice + paso]] = [orden[indice + paso], orden[indice]];
        onChange(orden);
    };

    const eliminar = (indice: number) => {
        const quedan = preguntas.filter((_, i) => i !== indice);
        onChange(quedan);
        abrir(quedan[Math.min(indice, quedan.length - 1)].id);
    };

    const agregarOpcion = (p: PreguntaBorrador, indice: number) => {
        const opcion = nuevaOpcion();
        cambiar(p.id, { opciones: [...p.opciones.slice(0, indice), opcion, ...p.opciones.slice(indice)] });
        setEnfocar(idOpcion(opcion.id));
    };

    const quitarOpcion = (p: PreguntaBorrador, indice: number) => {
        const quedan = p.opciones.filter((_, i) => i !== indice);
        cambiar(p.id, { opciones: quedan });
        setEnfocar(idOpcion(quedan[Math.max(0, indice - 1)].id));
    };

    return (
        <>
            <ol className="sf-lista">
                {preguntas.map((p, i) => p.id !== activa ? (
                    <li key={p.id} className="sf-q">
                        <span className="sf-q-num" aria-hidden="true">{i + 1}</span>
                        <div className="sf-q-cuerpo">
                            <button type="button" className="sf-q-abrir" onClick={() => abrir(p.id)} aria-label={`Editar pregunta ${i + 1}: ${p.titulo || 'sin título'}`}>
                                {p.titulo || <em>Pregunta sin título</em>}
                                {p.required && <span className="sf-obligatoria">Obligatoria</span>}
                            </button>
                            {p.descripcion && <p className="sf-q-desc">{p.descripcion}</p>}
                            <VistaBorrador pregunta={p} />
                        </div>
                    </li>
                ) : (
                    <li key={p.id} className="sf-q is-activa">
                        <span className="sf-q-num" aria-hidden="true">{i + 1}</span>
                        <div className="sf-q-cuerpo">
                            <div className="sf-q-cabeza">
                                <Renglon
                                    id={idTitulo(p.id)}
                                    className="sf-campo sf-campo--pregunta"
                                    placeholder="Escribe la pregunta"
                                    aria-label={`Pregunta ${i + 1}`}
                                    value={p.titulo}
                                    onChange={(e) => cambiar(p.id, { titulo: e.target.value })}
                                    onEnter={() => p.tipo === 'multiple' && setEnfocar(idOpcion(p.opciones[0].id))}
                                />
                                <Select
                                    className="sf-tipo"
                                    ariaLabel="Tipo de respuesta"
                                    value={p.tipo}
                                    onChange={(v) => cambiar(p.id, { tipo: v as SurveyQuestionType })}
                                    options={TIPOS}
                                />
                            </div>

                            {p.conDescripcion ? (
                                <Renglon
                                    id={`${idTitulo(p.id)}-desc`}
                                    className="sf-campo"
                                    placeholder="Descripción: contexto, instrucciones o ejemplos"
                                    aria-label="Descripción de la pregunta"
                                    value={p.descripcion}
                                    onChange={(e) => cambiar(p.id, { descripcion: e.target.value })}
                                />
                            ) : (
                                <button type="button" className="sf-enlace" onClick={() => { cambiar(p.id, { conDescripcion: true }); setEnfocar(`${idTitulo(p.id)}-desc`); }}>
                                    Agregar descripción
                                </button>
                            )}

                            {p.tipo === 'multiple' && (
                                <ul className="sf-opciones">
                                    {p.opciones.map((o, j) => (
                                        <li key={o.id}>
                                            <span className="sf-circulo" aria-hidden="true" />
                                            <input
                                                id={idOpcion(o.id)}
                                                className="sf-campo"
                                                placeholder={`Opción ${j + 1}`}
                                                aria-label={`Opción ${j + 1}`}
                                                value={o.texto}
                                                onChange={(e) => cambiar(p.id, { opciones: p.opciones.map((x) => (x.id === o.id ? { ...x, texto: e.target.value } : x)) })}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); agregarOpcion(p, j + 1); }
                                                    if (e.key === 'Backspace' && !o.texto && p.opciones.length > 2) { e.preventDefault(); quitarOpcion(p, j); }
                                                }}
                                            />
                                            {p.opciones.length > 2 && (
                                                <button type="button" className="sf-icono" aria-label={`Quitar opción ${j + 1}`} onClick={() => quitarOpcion(p, j)}>
                                                    <FiX size={16} />
                                                </button>
                                            )}
                                        </li>
                                    ))}
                                    <li>
                                        <span className="sf-circulo" aria-hidden="true" />
                                        <button type="button" className="sf-enlace" onClick={() => agregarOpcion(p, p.opciones.length)}>Agregar opción</button>
                                    </li>
                                </ul>
                            )}

                            {p.tipo === 'escala' && (
                                <div className="sf-escala">
                                    <span>De 1 a</span>
                                    <Select ariaLabel="Valor máximo de la escala" value={String(p.escalaMax)} onChange={(v) => cambiar(p.id, { escalaMax: Number(v) })} options={MAXIMOS} />
                                    <VistaBorrador pregunta={p} />
                                </div>
                            )}

                            {(p.tipo === 'abierta' || p.tipo === 'verdadero_falso') && <VistaBorrador pregunta={p} />}

                            <div className="sf-q-pie">
                                {preguntas.length > 1 && (
                                    <>
                                        <button type="button" className="sf-icono" aria-label="Subir pregunta" title="Subir" disabled={i === 0} onClick={() => mover(i, -1)}><FiArrowUp size={17} /></button>
                                        <button type="button" className="sf-icono" aria-label="Bajar pregunta" title="Bajar" disabled={i === preguntas.length - 1} onClick={() => mover(i, 1)}><FiArrowDown size={17} /></button>
                                    </>
                                )}
                                <button type="button" className="sf-icono sf-q-pie-der" aria-label="Duplicar pregunta" title="Duplicar" onClick={() => insertar(i + 1, aDuplicar(p))}><FiCopy size={16} /></button>
                                {preguntas.length > 1 && (
                                    <button type="button" className="sf-icono" aria-label="Eliminar pregunta" title="Eliminar" onClick={() => eliminar(i)}><FiTrash2 size={16} /></button>
                                )}
                                <label className="sf-interruptor">
                                    Obligatoria
                                    <input type="checkbox" role="switch" checked={p.required} onChange={(e) => cambiar(p.id, { required: e.target.checked })} />
                                </label>
                            </div>
                        </div>
                    </li>
                ))}
            </ol>
            <button type="button" className="sf-agregar" onClick={() => insertar(preguntas.length, nuevaPregunta())}>
                <span className="sf-q-num" aria-hidden="true"><FiPlus size={16} /></span> Agregar pregunta
            </button>
        </>
    );
}

/** Las opciones en blanco no se envían: solo se muestran si aún faltan por escribir. */
function VistaBorrador({ pregunta: p }: { pregunta: PreguntaBorrador }) {
    if (p.tipo === 'verdadero_falso') return <VistaRespuesta tipo={p.tipo} opciones={OPCIONES_VERDADERO_FALSO} />;
    const escritas = p.opciones.filter((o) => o.texto.trim());
    return <VistaRespuesta tipo={p.tipo} escalaMax={p.escalaMax} opciones={(escritas.length >= 2 ? escritas : p.opciones).map((o) => o.texto)} />;
}
