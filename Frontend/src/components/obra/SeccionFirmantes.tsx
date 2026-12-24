import { useRef } from 'react';
import type { useSeleccionPersonas } from '../../hooks/useSeleccionPersonas';
import { plural } from '../../utils/plural';
import SelectorPersonas from '../SelectorPersonas';

type Seleccion = ReturnType<typeof useSeleccionPersonas>;

export interface SeccionFirmantesProps {
    firmantes: Seleccion;
    /** Se puede guardar sin elegir a nadie: lo dice, y deja quitar a los elegidos. */
    opcional: boolean;
    /** «Asistentes» en una capacitación. */
    rotulo?: string;
    pregunta?: string;
    /** Al tocar la elección, para retirar el aviso de lo que faltaba. */
    onCambio: () => void;
}

/**
 * Quiénes firman el documento que se está subiendo. La misma sección en «Cargar
 * documento» (DS 44) y en «Subir documento» (Repositorio).
 */
export default function SeccionFirmantes({ firmantes, opcional, rotulo = 'Firmantes', pregunta = '¿Quiénes deben firmarlo?', onCambio }: SeccionFirmantesProps) {
    const seccion = useRef<HTMLElement | null>(null);
    const quitar = () => {
        firmantes.reiniciar();
        onCambio();
        // El botón desaparece: el foco sigue en las formas de elegir.
        seccion.current?.querySelector<HTMLInputElement>('input[type=radio]')?.focus();
    };

    return (
        <section className="ce-firman" aria-label={rotulo} ref={seccion}>
            <div className="ce-renglon">
                <span className="ce-renglon__texto">
                    <span className="ce-renglon__titulo">
                        <strong>{rotulo}</strong>
                        {opcional && <span className="ce-opcional">Opcional</span>}
                    </span>
                    <small>Cada persona lo recibe en Mis firmas y lo firma con su PIN.</small>
                </span>
                {opcional && firmantes.modo && (
                    <button type="button" className="sp-enlace ce-quitar" aria-label={`Quitar a los ${rotulo.toLowerCase()}`} onClick={quitar}>Quitar</button>
                )}
            </div>
            <SelectorPersonas
                seleccion={firmantes}
                pregunta={pregunta}
                preguntaOculta
                resumenTodas={(quienes, total) => `${total === 1 ? 'Firma' : 'Firman'} ${quienes}.`}
                onCambio={onCambio}
                notaPersona={(w) => w.habilitado === false && 'Sin enrolar'}
            />
        </section>
    );
}

/** El pie del panel, junto a los botones: qué falta, o a cuántas personas se les pedirá la firma. */
export function PieFirmantes({ error, total }: { error: string | null; total: number }) {
    if (error) return <p className="sf-pie ce-pie is-error" role="alert">{error}</p>;
    return (
        <p className="sf-pie ce-pie" aria-live="polite">
            {total > 0 && <>{total === 1 ? 'Lo firma' : 'Lo firman'} <strong>{plural(total, 'persona', 'personas')}</strong></>}
        </p>
    );
}
