/** Las piezas que comparten la lista de encuestas, su detalle y la pantalla de crearlas. */
import { FiCheck } from 'react-icons/fi';
import type { SurveyQuestionType } from '../../api/client';
import { fechaCorta, type EstadoAvance } from '../../utils/encuestas';

/** La fecha que encabeza cada fila, como hoja de calendario; el año solo si no es el actual. */
export function FechaIndice({ valor }: { valor?: string }) {
    const [dia, mes] = fechaCorta(valor).split(' ');
    const anio = valor ? new Date(valor).getFullYear() : NaN;
    return (
        <time className="survey-row-fecha" dateTime={valor}>
            <strong>{dia}</strong>{' '}
            <span>{mes}{Number.isFinite(anio) && anio !== new Date().getFullYear() && ` ${anio}`}</span>
        </time>
    );
}

/** El fondo de la fila, que se llena según las respuestas. */
export function Llenado({ avance }: { avance: EstadoAvance }) {
    if (avance.pct <= 0) return null;
    return <span className="survey-row-llenado" style={{ width: `${avance.pct}%` }} aria-hidden="true" />;
}

/** El estado y cuántos van: "25% / 12 de 48", "Completada / 20 de 20". */
export function Avance({ avance }: { avance: EstadoAvance }) {
    const { total, respondidas, pct, completada, sinRespuestas } = avance;
    return (
        <span className="survey-row-avance">
            {total > 0 ? (
                <>
                    <strong>
                        {completada ? <><FiCheck size={16} aria-hidden="true" /> Completada</>
                            : sinRespuestas ? 'Sin respuestas' : `${pct}%`}
                    </strong>
                    <span>{respondidas} de {total}</span>
                </>
            ) : <span>Sin destinatarios</span>}
        </span>
    );
}

export function MarcaRespuesta({ texto = 'Tu respuesta' }: { texto?: string }) {
    return <small className="survey-tu-respuesta"><FiCheck size={13} aria-hidden="true" /> {texto}</small>;
}

/** Cómo se ve la respuesta para quien la contesta; `propia` marca lo elegido y `marca` dice por quién. */
export function VistaRespuesta({ tipo, opciones = [], escalaMax = 5, propia, marca }: {
    tipo: SurveyQuestionType;
    opciones?: string[];
    escalaMax?: number;
    propia?: string | string[] | number;
    marca?: string;
}) {
    if (tipo === 'abierta') return <p className="sf-libre">Respuesta con sus palabras</p>;
    if (tipo === 'escala') {
        return (
            <ol className="sf-puntos" aria-label={`Escala de 1 a ${escalaMax}`}>
                {Array.from({ length: escalaMax }, (_, i) => <li key={i} className={Number(propia) === i + 1 ? 'is-mia' : undefined}>{i + 1}</li>)}
            </ol>
        );
    }
    const esMia = (op: string) => op !== '' && (Array.isArray(propia) ? propia.includes(op) : propia === op);
    return (
        <ul className="sf-opciones sf-opciones--vista">
            {opciones.map((op, j) => (
                <li key={j} className={esMia(op) ? 'is-mia' : undefined}>
                    <span className="sf-circulo" aria-hidden="true" />{op || <em>Opción {j + 1}</em>}{esMia(op) && <MarcaRespuesta texto={marca} />}
                </li>
            ))}
        </ul>
    );
}
