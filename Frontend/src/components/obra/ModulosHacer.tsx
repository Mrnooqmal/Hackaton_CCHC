import type { Document } from '../../api/documents.api';
import type { Activity } from '../../api/activities.api';
import { DS44_DO_EVENTOS, type Ds44DoElemento, type Ds44DoEvento } from '../../utils/ds44';
import { plural } from '../../utils/plural';
import { revisionVencida } from '../../utils/vigenciaDocumento';
import { fechaCorta } from '../../utils/fechaCorta';
import { Renglon, Ver } from './Renglon';

/** Cómo va el ensayo anual (Art. 19): uno programado todavía no es uno hecho. */
const ensayoAnual = (actividades: Activity[]): { dato: string; falta: boolean } => {
    const simulacros = actividades.filter((a) => (a.tipo as string) === 'SIMULACRO' && a.estado !== 'cancelada' && a.estado !== 'borrador')
        .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    const hecho = simulacros.find((a) => a.estado === 'completada' && !revisionVencida(a.fecha, 12));
    if (hecho) return { dato: `Hecho el ${fechaCorta(hecho.fecha)}`, falta: false };
    const programado = simulacros.find((a) => a.estado !== 'completada');
    if (programado) return { dato: `Programado para el ${fechaCorta(programado.fecha)}`, falta: false };
    return { dato: 'Sin ensayo en los últimos 12 meses', falta: true };
};

/** Registros que salen de los datos de otros módulos: cómo van y por dónde se entra. */
export function RegistrosGestion({ registros, incidentes, investigacionesPendientes, enVigilancia, actividades, onAbrir, onReportar, onProgramarSimulacro }: {
    registros: Ds44DoElemento[];
    incidentes: number;
    investigacionesPendientes: number;
    enVigilancia: number;
    actividades: Activity[];
    onAbrir: (destino: 'incidentes' | 'investigaciones' | 'personas') => void;
    onReportar: () => void;
    onProgramarSimulacro: () => void;
}) {
    const ensayo = ensayoAnual(actividades);
    return (
        <div className="pm-lista">
            {registros.map((el) => {
                const comun = { titulo: el.titulo, articulo: el.articulo };
                switch (el.key) {
                    case 'REG_INCIDENTES': return (
                        <Renglon key={el.key} {...comun} dato={incidentes > 0 ? plural(incidentes, 'incidente', 'incidentes') : 'Sin incidentes'}>
                            <Ver que="incidentes" onClick={() => onAbrir('incidentes')} />
                            <button type="button" className="ob-btn" onClick={onReportar}>Reportar</button>
                        </Renglon>
                    );
                    case 'REG_INVESTIGACIONES': return (
                        <Renglon key={el.key} {...comun} falta={investigacionesPendientes > 0}
                            dato={investigacionesPendientes > 0 ? plural(investigacionesPendientes, 'pendiente', 'pendientes') : 'Ninguna pendiente'}>
                            <Ver que="investigaciones" onClick={() => onAbrir('investigaciones')} />
                        </Renglon>
                    );
                    case 'REG_ENSAYO_EMERGENCIA': return (
                        <Renglon key={el.key} {...comun} {...ensayo}>
                            <button type="button" className="ob-btn" aria-label="Programar simulacro" onClick={onProgramarSimulacro}>Programar</button>
                        </Renglon>
                    );
                    case 'REG_VIGILANCIA': return (
                        <Renglon key={el.key} {...comun} dato={enVigilancia > 0 ? plural(enVigilancia, 'persona', 'personas') : 'Nadie en vigilancia'}>
                            <Ver que="personas en vigilancia" onClick={() => onAbrir('personas')} />
                        </Renglon>
                    );
                    // Las actas se cargan en la ficha del comité, no en Actividades.
                    default: return <Renglon key={el.key} {...comun} dato="Se registran en la ficha del comité, en Estructura preventiva" />;
                }
            })}
        </div>
    );
}

/** Lo que se registra solo si ocurre, con lo ya registrado debajo de cada tipo. */
export function EventosSobrevinientes({ documentos, onRegistrar, onVerDocumento }: {
    documentos: Document[];
    onRegistrar: (evento: Ds44DoEvento) => void;
    onVerDocumento: (doc: Document) => void;
}) {
    return (
        <div className="pm-lista">
            {DS44_DO_EVENTOS.map((ev) => {
                const suyos = documentos.filter((d) => d.tipo === ev.tipo)
                    .sort((a, b) => String(b.fecha || b.createdAt).localeCompare(String(a.fecha || a.createdAt)));
                return (
                    <section key={ev.key} aria-label={ev.titulo}>
                        <Renglon titulo={ev.titulo} articulo={ev.articulo} dato={suyos.length > 0 ? plural(suyos.length, 'registro', 'registros') : 'Sin registros'}>
                            <button type="button" className="ob-btn" aria-label={`Registrar: ${ev.titulo}`} onClick={() => onRegistrar(ev)}>Registrar</button>
                        </Renglon>
                        {suyos.length > 0 && (
                            <ul className="pm-registros">
                                {suyos.map((d) => (
                                    <li key={d.documentId}>
                                        <span className="pm-fecha">{fechaCorta(d.fecha || d.createdAt)}</span>
                                        <span className="pm-texto">
                                            <span className="pm-registro">{d.titulo}</span>
                                            {d.descripcion && <span className="pm-dato">{d.descripcion}</span>}
                                        </span>
                                        {(d.s3Key || d.archivoUrl) && <Ver que={d.titulo} onClick={() => onVerDocumento(d)} />}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                );
            })}
        </div>
    );
}
