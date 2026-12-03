import { useCallback, useEffect, useState } from 'react';
import {
    ETIQUETA_TICKET, fechaHora,
    type EstadoTicket, type PropsPantalla, type TicketDetalle, type TicketResumen,
} from '../datos';
import { pedir, ErrorSesion, API } from '../sesion';
import { Chip, Estado404 } from '../ui';

/**
 * Los tickets de soporte.
 *
 * Es la única pantalla de la consola que muestra datos personales: todo lo
 * demás son conteos. Por eso se comporta distinto:
 *
 *   - La lista trae un resumen. El texto completo y el contexto (IP,
 *     dispositivo) hay que pedirlos, y pedirlos **deja traza** de quién los
 *     leyó. La pantalla lo dice, para que abrir un ticket sea una decisión y
 *     no un reflejo.
 *   - Los tickets se guardan 12 meses desde que se cierran, no mientras dure
 *     el vínculo de la persona.
 */

const ESTADOS: EstadoTicket[] = ['recibido', 'en_curso', 'resuelto'];

/** A dónde puede pasar cada estado. Igual que en lib/soporte/estados.js. */
const SIGUIENTES: Record<EstadoTicket, EstadoTicket[]> = {
    recibido: ['en_curso', 'resuelto'],
    en_curso: ['resuelto'],
    resuelto: ['en_curso'],
};

const TONO: Record<EstadoTicket, 'mal' | 'aviso' | 'bien'> = {
    recibido: 'mal', en_curso: 'aviso', resuelto: 'bien',
};

const BLOQUEO: Record<string, string> = {
    nadie_trabaja: 'Nadie puede trabajar',
    funcion_caida: 'Esta función no deja seguir',
    con_rodeo: 'Se puede, dando una vuelta',
    sin_falla: 'Duda o idea',
};

const ALCANCE: Record<string, string> = {
    obra_completa: 'toda la obra', varias_personas: 'varias personas', solo_yo: 'una persona',
};

/** Horas que faltan para el compromiso; negativo = ya se pasó. */
function paraElPlazo(iso: string) {
    const h = (new Date(iso).getTime() - Date.now()) / 3600000;
    if (!Number.isFinite(h)) return null;
    return h;
}

export default function Tickets({ sesion, alCaducar }: PropsPantalla) {
    const [lista, setLista] = useState<TicketResumen[] | null>(null);
    const [fallo, setFallo] = useState<string | null>(null);
    const [filtro, setFiltro] = useState<EstadoTicket | 'todos'>('todos');
    const [abierto, setAbierto] = useState<TicketDetalle | null>(null);
    const [cargandoDetalle, setCargandoDetalle] = useState<string | null>(null);
    const [cambiando, setCambiando] = useState(false);

    const traer = useCallback(async () => {
        setFallo(null);
        try {
            const r = await pedir<{ tickets: TicketResumen[] }>('/consola/tickets', sesion);
            setLista(r.tickets);
        } catch (err) {
            if (err instanceof ErrorSesion) { alCaducar(); return; }
            setFallo(err instanceof Error ? err.message : 'No se pudieron cargar.');
            setLista([]);
        }
    }, [sesion, alCaducar]);

    useEffect(() => { void traer(); }, [traer]);

    async function abrir(id: string) {
        setCargandoDetalle(id);
        setFallo(null);
        try {
            const r = await pedir<{ ticket: TicketDetalle }>(`/consola/tickets/${encodeURIComponent(id)}`, sesion);
            setAbierto(r.ticket);
        } catch (err) {
            if (err instanceof ErrorSesion) { alCaducar(); return; }
            setFallo(err instanceof Error ? err.message : 'No se pudo abrir el ticket.');
        } finally {
            setCargandoDetalle(null);
        }
    }

    async function cambiar(id: string, estado: EstadoTicket) {
        setCambiando(true);
        setFallo(null);
        try {
            const r = await fetch(`${API ?? ''}/consola/tickets/${encodeURIComponent(id)}`, {
                method: 'PATCH',
                headers: { Authorization: `Bearer ${sesion.token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ estado }),
            });
            const cuerpo = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(cuerpo?.error || `El servidor respondió ${r.status}.`);
            // Se recarga en vez de parchear en memoria: si otra persona cambió
            // algo mientras tanto, la pantalla tiene que mostrar la verdad.
            await traer();
            if (abierto?.ticketId === id) await abrir(id);
        } catch (err) {
            setFallo(err instanceof Error ? err.message : 'No se pudo cambiar el estado.');
        } finally {
            setCambiando(false);
        }
    }

    if (lista === null) return <><h1 className="cs-titulo">Soporte</h1><p className="cs-nd">Cargando tickets…</p></>;

    if (!lista.length && !fallo) {
        return (
            <>
                <h1 className="cs-titulo">Soporte</h1>
                <Estado404
                    carga={{ estado: 'sin-datos' }}
                    queEs="tickets"
                    comoSeGenera={<>Los crea quien usa la aplicación desde <strong>Pedir ayuda</strong>. Si no hay ninguno, nadie reportó nada todavía.</>}
                />
            </>
        );
    }

    const visibles = filtro === 'todos' ? lista : lista.filter((t) => t.estado === filtro);
    const sinResolver = lista.filter((t) => t.estado !== 'resuelto');
    const vencidos = sinResolver.filter((t) => (paraElPlazo(t.venceRespuesta) ?? 1) < 0);

    return (
        <>
            <h1 className="cs-titulo">Soporte</h1>
            <p className="cs-sub">
                {sinResolver.length} sin resolver de {lista.length}
                {vencidos.length > 0 && <> · <span className="aviso">{vencidos.length} con el plazo de respuesta vencido</span></>}
            </p>

            {fallo && <p className="cs-ingreso-error" role="alert">{fallo}</p>}

            <div className="cs-filtros">
                {(['todos', ...ESTADOS] as const).map((f) => (
                    <button
                        key={f}
                        type="button"
                        className={filtro === f ? 'activo' : undefined}
                        onClick={() => setFiltro(f)}
                    >
                        {f === 'todos' ? 'Todos' : ETIQUETA_TICKET[f]}
                        <small>{f === 'todos' ? lista.length : lista.filter((t) => t.estado === f).length}</small>
                    </button>
                ))}
            </div>

            <article className="cs-tarjeta">
                <table>
                    <thead>
                        <tr>
                            <th>Reporte</th>
                            <th>Estado</th>
                            <th className="n">Prioridad</th>
                            <th>Responder antes de</th>
                            <th />
                        </tr>
                    </thead>
                    <tbody>
                        {visibles.map((t) => {
                            const horas = paraElPlazo(t.venceRespuesta);
                            const vencido = t.estado !== 'resuelto' && horas !== null && horas < 0;
                            return (
                                <tr key={t.ticketId}>
                                    <td>
                                        <strong>{t.resumen}{t.recortado && '…'}</strong>
                                        <small>
                                            {BLOQUEO[t.bloqueo] || t.bloqueo}
                                            {t.alcance && ` · afecta a ${ALCANCE[t.alcance] || t.alcance}`}
                                            {' · '}{fechaHora(t.recibidoEl)}
                                        </small>
                                    </td>
                                    <td><Chip estado={TONO[t.estado]} texto={ETIQUETA_TICKET[t.estado]} /></td>
                                    <td className="n">{t.prioridad}</td>
                                    <td>
                                        <small className={vencido ? 'aviso' : undefined}>
                                            {t.estado === 'resuelto' ? '—' : fechaHora(t.venceRespuesta)}
                                            {vencido && ' · vencido'}
                                        </small>
                                    </td>
                                    <td>
                                        <button
                                            type="button"
                                            className="cs-enlace"
                                            disabled={cargandoDetalle === t.ticketId}
                                            onClick={() => void abrir(t.ticketId)}
                                        >
                                            {cargandoDetalle === t.ticketId ? 'Abriendo…' : 'Abrir'}
                                        </button>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </article>

            {abierto && (
                <article className="cs-tarjeta cs-detalle">
                    <header>
                        <h3>{abierto.prioridad} · {ETIQUETA_TICKET[abierto.estado]}</h3>
                        <button type="button" className="cs-enlace" onClick={() => setAbierto(null)}>Cerrar</button>
                    </header>

                    <p className="cs-traza">
                        Esta lectura quedó registrada: la consola anota quién abre un ticket y cuándo.
                    </p>

                    <blockquote className="cs-mensaje">{abierto.mensaje}</blockquote>

                    <table className="cs-pares">
                        <tbody>
                            <tr><th>Empresa</th><td className="mono">{abierto.tenantId}</td></tr>
                            <tr><th>Puede trabajar</th><td>{BLOQUEO[abierto.bloqueo] || abierto.bloqueo}</td></tr>
                            <tr><th>A quiénes afecta</th><td>{abierto.alcance ? ALCANCE[abierto.alcance] : '—'}</td></tr>
                            <tr><th>Pantalla</th><td className="mono">{abierto.contexto?.ruta || '—'}</td></tr>
                            <tr><th>Señal</th><td>{abierto.contexto?.conSenal === false ? 'sin señal' : abierto.contexto?.conSenal ? 'sí' : '—'}</td></tr>
                            <tr><th>Recibido</th><td>{fechaHora(abierto.recibidoEl)}</td></tr>
                            <tr><th>Responder antes de</th><td>{fechaHora(abierto.venceRespuesta)}</td></tr>
                            <tr><th>Resolver antes de</th><td>{fechaHora(abierto.venceResolucion)}</td></tr>
                            {abierto.estadoPor && (
                                <tr><th>Último cambio</th><td>{abierto.estadoPor} · {fechaHora(abierto.estadoEl ?? null)}</td></tr>
                            )}
                            {abierto.cerradoEl && (
                                <tr>
                                    <th>Cerrado</th>
                                    <td>{fechaHora(abierto.cerradoEl)} <small>se conserva 12 meses desde esta fecha</small></td>
                                </tr>
                            )}
                        </tbody>
                    </table>

                    <footer className="cs-acciones">
                        {SIGUIENTES[abierto.estado].map((e) => (
                            <button
                                key={e}
                                type="button"
                                className="cs-boton"
                                disabled={cambiando}
                                onClick={() => void cambiar(abierto.ticketId, e)}
                            >
                                {e === 'resuelto' ? 'Marcar resuelto' : e === 'en_curso' && abierto.estado === 'resuelto' ? 'Reabrir' : 'Tomar'}
                            </button>
                        ))}
                    </footer>
                </article>
            )}
        </>
    );
}
