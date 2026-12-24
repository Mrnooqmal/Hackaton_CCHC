/** Las piezas que comparten la lista de encuestas, su detalle y la pantalla de crearlas. */
import { FiCheck } from 'react-icons/fi';
import type { SurveyQuestionType } from '../../api/client';
import { fechaCorta, type EstadoAvance } from '../../utils/encuestas';

/**
 * La fecha de la fila: "19 dic" (con el año si no es el actual), o solo el día cuando el mes ya está al margen.
 * `repetida`: ya está escrita en la fila de arriba; aquí queda solo para el lector de pantalla.
 */
export function FechaIndice({ valor, soloDia = false, repetida = false }: { valor?: string; soloDia?: boolean; repetida?: boolean }) {
    const fecha = fechaCorta(valor);
    const anio = valor ? new Date(valor).getFullYear() : NaN;
    return (
        <time className="survey-row-fecha" dateTime={valor}>
            <span className={repetida ? 'fm-sr' : undefined}>
                {soloDia ? fecha.split(' ')[0] : fecha}
                {!soloDia && Number.isFinite(anio) && anio !== new Date().getFullYear() && <small>{anio}</small>}
            </span>
        </time>
    );
}

/** Cómo va: "25%  12 de 48" y su barra. Siempre del mismo ancho, para comparar una fila con otra. */
export function Avance({ avance }: { avance: EstadoAvance }) {
    const { total, respondidas, pct, completada } = avance;
    if (total === 0) return <span className="survey-row-avance">Sin destinatarios</span>;
    return (
        <span className="survey-row-avance">
            <span className="survey-avance-cifras">
                <strong>
                    {completada ? <><FiCheck size={15} aria-hidden="true" /> Completada</> : `${pct}%`}
                </strong>
                <span>{respondidas} de {total}</span>
            </span>
            <span className="survey-avance-barra" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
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
