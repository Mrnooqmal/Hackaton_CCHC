import { useRef } from 'react';
import type { Worker } from '../../api/client';
import type { SeleccionPersonas } from '../../hooks/useSeleccionPersonas';
import { equipoDe, nombrePersona } from '../../utils/gruposPersonas';
import SelectorPersonas from '../SelectorPersonas';

/**
 * A quiénes se convoca a una actividad: el selector de personas, más un atajo
 * para la gente del relator, que es a quien se convoca casi siempre.
 */
export default function SelectorAsistentes({ seleccion, workers, relatorId, yaConvocada, onCambio }: {
    /** De `useSeleccionPersonas`, con el relator en `sinPersonas`. */
    seleccion: SeleccionPersonas;
    /** Todas las de la obra, con el relator. */
    workers: Worker[];
    relatorId: string;
    /** Nombre de quien va convocado de todas formas y no está en la lista. */
    yaConvocada?: string;
    onCambio?: () => void;
}) {
    const caja = useRef<HTMLDivElement>(null);
    const relator = workers.find((w) => w.personaId === relatorId);
    const elegibles = new Set(seleccion.workers.map((w) => w.personaId));
    const equipo = equipoDe(workers, seleccion.obraId, relatorId).map((w) => w.personaId).filter((id) => elegibles.has(id));
    const faltaEquipo = equipo.some((id) => !seleccion.ids.includes(id));

    // El botón que se tocó desaparece: el foco pasa a las formas de elegir.
    const enfocar = (valor?: string) => caja.current?.querySelector<HTMLInputElement>(`input[type=radio]${valor ? `[value=${valor}]` : ''}`)?.focus();
    const convocarEquipo = () => {
        seleccion.setPersonas([...new Set([...seleccion.ids, ...equipo])]);
        seleccion.setModo('personalizado');
        onCambio?.();
        enfocar('personalizado');
    };
    const quitar = () => { seleccion.reiniciar(); onCambio?.(); enfocar(); };

    return (
        <div ref={caja}>
            {seleccion.carga === 'lista' && (seleccion.modo || (relator && faltaEquipo)) && (
                <div className="sp-acciones">
                    {relator && faltaEquipo && (
                        <button type="button" className="sp-enlace" onClick={convocarEquipo}>
                            Convocar al equipo de {nombrePersona(relator)} ({equipo.length})
                        </button>
                    )}
                    {seleccion.modo && <button type="button" className="sp-enlace sp-quitar" aria-label="Quitar a los convocados" onClick={quitar}>Quitar</button>}
                </div>
            )}
            <SelectorPersonas
                seleccion={seleccion}
                pregunta="¿A quiénes se convoca?"
                preguntaOculta
                resumenTodas={(quienes) => `${yaConvocada ? `Además de ${yaConvocada}, se` : 'Se'} convoca a ${quienes}${relator ? ', sin contar a quien la dicta' : ''}.`}
                onCambio={onCambio}
            />
        </div>
    );
}
