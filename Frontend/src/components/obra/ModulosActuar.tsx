import { useState } from 'react';
import { incidentsApi, mensajeDeError } from '../../api/client';
import type { Ds44ActActualizacion } from '../../utils/ds44';
import { fechaCorta } from '../../utils/fechaCorta';
import { tiempoRelativo } from '../../utils/vigenciaDocumento';
import { NoCargo, Renglon, RenglonesSkeleton, Ver } from './Renglon';

type EstadoMedida = 'pendiente' | 'en_proceso' | 'completada' | 'verificada';

/** Una medida de GET /obras/{id}/medidas-correctivas. */
export interface Medida {
    incidentId: string;
    numero: string | number;
    medida?: string;
    causaRaiz?: string;
    responsableNombre?: string;
    fechaMaxEjecucion?: string | null;
    estado: EstadoMedida;
    vencida?: boolean;
}

const ESTADO: Record<EstadoMedida, string> = { pendiente: 'Pendiente', en_proceso: 'En proceso', completada: 'Implementada', verificada: 'Verificada' };
const SIGUIENTE: Partial<Record<EstadoMedida, { estado: EstadoMedida; accion: string }>> = {
    pendiente: { estado: 'en_proceso', accion: 'Marcar en proceso' },
    en_proceso: { estado: 'completada', accion: 'Marcar implementada' },
    completada: { estado: 'verificada', accion: 'Marcar verificada' },
};

/** Medidas registradas en los casos antes de que existiera el plan de medidas (Art. 71). */
export function MedidasCorrectivas({ medidas, cargando, casoCerrado, puedeAvanzar, onVer, onRecargar }: {
    /** null mientras no se hayan podido cargar. */
    medidas: Medida[] | null;
    cargando: boolean;
    /** Las medidas de un caso cerrado solo pueden quedar implementadas o verificadas. */
    casoCerrado: (incidentId: string) => boolean;
    puedeAvanzar: boolean;
    onVer: (incidentId: string) => void;
    onRecargar: () => Promise<void>;
}) {
    const [guardando, setGuardando] = useState<string | null>(null);
    const [error, setError] = useState<{ id: string; mensaje: string } | null>(null);

    if (!medidas) {
        return cargando ? <RenglonesSkeleton filas={3} /> : <NoCargo mensaje="No se pudieron cargar las medidas correctivas." onReintentar={onRecargar} />;
    }
    if (medidas.length === 0) {
        return <p className="pm-aviso">No hay medidas registradas aquí. El plan de medidas de cada caso está en su página de Incidentes.</p>;
    }

    const avanzar = async (m: Medida, id: string, estado: EstadoMedida) => {
        setGuardando(id);
        setError(null);
        try {
            const res = await incidentsApi.updateMedidaEstado(m.incidentId, m.numero, estado);
            if (!res.success) throw new Error(res.error || 'No se pudo actualizar la medida.');
            await onRecargar();
        } catch (e) {
            setError({ id, mensaje: mensajeDeError(e, 'No se pudo actualizar la medida.') });
        } finally {
            setGuardando(null);
        }
    };

    return (
        <div className="pm-lista">
            {medidas.map((m) => {
                const id = `${m.incidentId}:${m.numero}`;
                const nombre = m.medida || 'Medida sin descripción';
                const vencida = !!m.vencida && m.estado !== 'verificada';
                const paso = SIGUIENTE[m.estado === 'pendiente' && casoCerrado(m.incidentId) ? 'en_proceso' : m.estado];
                const plazo = m.fechaMaxEjecucion && (m.estado === 'pendiente' || m.estado === 'en_proceso') ? `${vencida ? 'Venció' : 'Plazo'} el ${fechaCorta(m.fechaMaxEjecucion)}` : null;
                return (
                    <Renglon key={id} amplio titulo={nombre}
                        dato={(
                            <>
                                <span className={vencida ? 'pm-falta' : m.estado === 'verificada' ? 'pm-bien' : undefined}>{[ESTADO[m.estado], plazo].filter(Boolean).join(' · ')}</span>
                                {m.responsableNombre && ` · ${m.responsableNombre}`}
                            </>
                        )}
                        nota={error?.id === id ? <span className="pm-falta" role="alert">{error.mensaje}</span> : m.causaRaiz && `Causa: ${m.causaRaiz}`}>
                        <Ver que={`caso de: ${nombre}`} onClick={() => onVer(m.incidentId)} />
                        {puedeAvanzar && paso && (
                            <button type="button" className="ob-btn" aria-label={`${paso.accion}: ${nombre}`} disabled={!!guardando} onClick={() => avanzar(m, id, paso.estado)}>
                                {guardando === id ? 'Guardando…' : paso.accion}
                            </button>
                        )}
                    </Renglon>
                );
            })}
        </div>
    );
}

export interface ActualizacionPendiente<D> {
    act: Ds44ActActualizacion;
    doc: D | null;
    estado: 'sin_documento' | 'vencida' | 'al_dia';
    actualizadoEn?: string | null;
    aprobacionPendiente: boolean;
    /** Por qué quedó atrás, si no es por el paso del tiempo. */
    detalle: string | null;
}

/** Documentos base que se revisan para cerrar el ciclo: si están al día se ven; si no, se resuelven en Planificar. */
export function Actualizaciones<D>({ filas, onVerDocumento, onIrAPlanificar }: {
    filas: ActualizacionPendiente<D>[];
    onVerDocumento: (doc: D) => void;
    onIrAPlanificar: () => void;
}) {
    return (
        <div className="pm-lista">
            {filas.map(({ act, doc, estado, actualizadoEn, aprobacionPendiente, detalle }) => {
                const falta = estado !== 'al_dia' || aprobacionPendiente;
                const hace = tiempoRelativo(actualizadoEn);
                const revisado = hace ? `Actualizado ${hace}` : 'Cargado';
                const dato = estado === 'sin_documento' ? 'Sin documento cargado'
                    : detalle || (estado === 'vencida' ? `Toca revisarlo: ${revisado.toLowerCase()}`
                        : aprobacionPendiente ? 'Falta la firma del representante legal' : revisado);
                return (
                    <Renglon key={act.key} titulo={act.titulo} articulo={act.articulo} falta={falta} dato={dato}
                        nota={detalle && aprobacionPendiente && <span className="pm-falta">Falta la firma del representante legal</span>}>
                        {falta || !doc
                            ? <Ver texto="Ir a Planificar" que={`por ${act.titulo}`} onClick={onIrAPlanificar} />
                            : <Ver que={act.titulo} onClick={() => onVerDocumento(doc)} />}
                    </Renglon>
                );
            })}
        </div>
    );
}
