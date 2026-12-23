import { useState } from 'react';
import { obrasApi } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { esHallazgo } from '../../utils/casos';
import { fechaCorta } from '../../utils/fechaCorta';
import { plural } from '../../utils/plural';
import FirmarConPin from './FirmarConPin';
import { NoCargo, Renglon, RenglonesSkeleton, Ver } from './Renglon';

/** Lo que devuelve GET /obras/{id}/check/consolidado (RegistroService.consolidarCheck). */
export interface Consolidado {
    generadoEn?: string;
    periodo?: { desde?: string; hasta?: string };
    indicadores?: { numeroAccidentes?: number; tasaFrecuencia?: number; diasPerdidos?: number };
    investigacionesATEP?: { pendientes?: number; cerradas?: number };
    medidasCorrectivas?: { total?: number; implementadas?: number; verificadas?: number; vencidas?: number };
    vigilancia?: { enVigilancia?: number; totalActivos?: number };
    causasRecurrentes?: { descripcion: string; incidentes: number }[];
}

/** Una cifra del período: qué cuenta y su detalle a la izquierda, el número a la derecha. */
function Cifra({ titulo, valor, dato, falta }: {
    titulo: string;
    valor: number;
    dato?: string;
    /** Lo que pide hacer algo, antes del dato. */
    falta?: string | false;
}) {
    return (
        <div className="pm-fila">
            <div className="pm-texto">
                <dt className="pm-titulo">{titulo}</dt>
                <dd className="pm-dato">{falta && <span className="pm-falta">{falta}</span>}{falta && dato && ' · '}{dato}</dd>
            </div>
            <dd className="pm-cifra">{valor.toLocaleString('es-CL')}</dd>
        </div>
    );
}

export function ConsolidadoPeriodo({ consolidado, cargando, fallo, onActualizar }: {
    consolidado: Consolidado | null;
    cargando: boolean;
    fallo: boolean;
    onActualizar: () => void;
}) {
    if (!consolidado) {
        return fallo && !cargando
            ? <NoCargo mensaje="No se pudo cargar el consolidado del período." onReintentar={onActualizar} />
            : <RenglonesSkeleton filas={4} />;
    }
    const { indicadores: ind = {}, investigacionesATEP: inv = {}, medidasCorrectivas: med = {}, vigilancia: vig = {}, causasRecurrentes: causas = [] } = consolidado;
    const pendientes = inv.pendientes ?? 0;
    const vencidas = med.vencidas ?? 0;
    const anio = consolidado.periodo?.desde?.slice(0, 4) || new Date().getFullYear();
    const hora = consolidado.generadoEn && new Date(consolidado.generadoEn).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    return (
        <>
            <div className="pm-resumen pm-resumen--accion">
                <div>
                    <p>Enero a diciembre de {anio}</p>
                    <small role={fallo ? 'alert' : undefined} className={fallo ? 'pm-falta' : undefined}>
                        {fallo ? 'No se pudo actualizar. ' : ''}{hora && `Datos de las ${hora}`}
                    </small>
                </div>
                <button type="button" className="ob-btn" onClick={onActualizar} disabled={cargando}>{cargando ? 'Actualizando…' : 'Actualizar'}</button>
            </div>
            <dl className="pm-lista pm-cifras">
                <Cifra titulo="Accidentes" valor={ind.numeroAccidentes ?? 0} dato={`Tasa de frecuencia ${(ind.tasaFrecuencia ?? 0).toLocaleString('es-CL')} · ${plural(ind.diasPerdidos ?? 0, 'día perdido', 'días perdidos')}`} />
                <Cifra titulo="Investigaciones de graves y fatales" valor={pendientes + (inv.cerradas ?? 0)} falta={pendientes > 0 && plural(pendientes, 'pendiente', 'pendientes')}
                    dato={pendientes > 0 ? undefined : 'Ninguna pendiente'} />
                <Cifra titulo="Medidas correctivas" valor={med.total ?? 0} falta={vencidas > 0 && plural(vencidas, 'vencida', 'vencidas')}
                    dato={!med.total ? 'Sin medidas registradas' : `${plural(med.implementadas ?? 0, 'implementada', 'implementadas')}, ${plural(med.verificadas ?? 0, 'verificada', 'verificadas')}`} />
                <Cifra titulo="Personas en vigilancia de salud" valor={vig.enVigilancia ?? 0} dato={`De ${plural(vig.totalActivos ?? 0, 'persona activa', 'personas activas')} en la obra`} />
            </dl>
            {causas.length > 0 && (
                <section className="pm-causas" aria-label="Causas que se repiten">
                    <h3 className="pm-titulo">Causas que se repiten</h3>
                    <p className="pm-dato">La misma causa raíz en dos o más incidentes apunta a una falla del sistema.</p>
                    <ul className="pm-registros">
                        {causas.map((c) => (
                            <li key={c.descripcion}>
                                <span className="pm-texto pm-registro">{c.descripcion.charAt(0).toUpperCase() + c.descripcion.slice(1)}</span>
                                <span className="pm-dato">{plural(c.incidentes, 'incidente', 'incidentes')}</span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </>
    );
}

export interface CasoPorInvestigar {
    incidentId: string;
    descripcion?: string;
    fecha?: string;
    gravedad?: string;
    esFatal?: boolean;
    medidasCorrectivas?: unknown[];
    clasificacion?: 'incidente' | 'hallazgo';
}

/** Accidentes graves y fatales hasta que se firma su informe (Art. 71). */
export function Investigaciones({ obraId, casos, planPorCaso, puedeCerrar, onVer, onCerrada }: {
    obraId: string;
    casos: CasoPorInvestigar[];
    /** Si el caso ya tiene subido el plan de medidas; sin entrada, no se sabe. */
    planPorCaso: Record<string, boolean>;
    puedeCerrar: boolean;
    onVer: (incidentId: string) => void;
    onCerrada: (incidentId: string) => void | Promise<void>;
}) {
    const { user } = useAuth();
    const [porCerrar, setPorCerrar] = useState<CasoPorInvestigar | null>(null);

    const firmar = async (caso: CasoPorInvestigar, pin: string) => {
        if (!user?.personaId) throw new Error('No se pudo identificar a quien firma. Vuelve a iniciar sesión.');
        const res = await obrasApi.cerrarInvestigacion(obraId, caso.incidentId, { firmante: { personaId: user.personaId, pin }, metodo: 'PIN' });
        if (!res.success || !res.data) throw new Error(res.error || 'No se pudo cerrar la investigación. Verifica tu PIN.');
        try { await onCerrada(caso.incidentId); } catch (e) { console.warn('No se pudo actualizar la obra:', e); }
    };

    return (
        <>
            {casos.length === 0 && <p className="pm-aviso">No hay investigaciones pendientes. Los accidentes graves y fatales aparecen aquí hasta que se firma su informe.</p>}
            <div className="pm-lista">
                {casos.map((caso) => {
                    const medidas = caso.medidasCorrectivas?.length ?? 0;
                    const plan = medidas > 0 ? plural(medidas, 'medida', 'medidas')
                        : caso.incidentId in planPorCaso ? (planPorCaso[caso.incidentId] ? 'Plan de medidas subido' : 'Falta el plan de medidas') : null;
                    return (
                        <Renglon key={caso.incidentId} amplio titulo={caso.descripcion || 'Accidente sin descripción'}
                            dato={`${caso.esFatal || caso.gravedad === 'fatal' ? 'Fatal' : 'Grave'} · ${fechaCorta(caso.fecha)}`}
                            nota={plan && <span className={plan.startsWith('Falta') ? 'pm-falta' : undefined}>{plan}</span>}>
                            <Ver que={`caso: ${caso.descripcion || caso.incidentId}`} onClick={() => onVer(caso.incidentId)} />
                            {puedeCerrar && !esHallazgo(caso) && (
                                <button type="button" className="ob-btn" aria-label={`Cerrar y firmar informe: ${caso.descripcion || caso.incidentId}`} onClick={() => setPorCerrar(caso)}>Cerrar y firmar informe</button>
                            )}
                        </Renglon>
                    );
                })}
            </div>
            {porCerrar && (
                <FirmarConPin titulo="Cerrar investigación" subtitulo={porCerrar.descripcion} accion="Cerrar y firmar informe"
                    onFirmar={(pin) => firmar(porCerrar, pin)} onCerrar={() => setPorCerrar(null)}>
                    Se genera el informe con el árbol de causas y lo que registra el caso, firmado con tu PIN. El caso
                    queda <strong>cerrado</strong> y el informe se guarda en sus archivos.
                </FirmarConPin>
            )}
        </>
    );
}
