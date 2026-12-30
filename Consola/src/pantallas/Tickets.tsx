import { useCallback, useEffect, useState } from 'react';
import {
    ETIQUETA_TICKET, fechaHora,
    type Agregados, type EstadoTicket, type PropsPantalla, type TicketDetalle, type TicketResumen,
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

/**
 * Qué empresa reportó.
 *
 * Quien atiende soporte necesita el nombre, no un UUID: con el identificador
 * hay que ir a cruzarlo a otra pantalla antes de poder contestar. El nombre
 * viene en el ticket desde que el handler lo guarda al crearlo; los tickets
 * anteriores a ese cambio no lo traen, y para esos se usa el nombre que los
 * agregados ya tienen de esa misma empresa. Si tampoco está —una empresa
 * borrada, o los agregados sin corridas— queda el identificador recortado,
 * que al menos sirve para buscarla.
 */
function nombreDeEmpresa(t: { empresa: string | null; tenantId: string }, nombres: Record<string, string>) {
    return t.empresa || nombres[t.tenantId] || null;
}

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
    const [nombres, setNombres] = useState<Record<string, string>>({});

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

    // Los nombres de empresa se piden UNA vez, aparte de los tickets: solo
    // sirven para los tickets anteriores a que el handler guardara el nombre, y
    // no cambian al mover un ticket de estado —que es cuando se recargan los
    // tickets—. Que esto falle no puede dejar sin tickets a quien los atiende.
    useEffect(() => {
        let vigente = true;
        void pedir<Agregados>('/consola/agregados', sesion)
            .then((a) => {
                if (!vigente) return;
                const mapa: Record<string, string> = {};
                for (const e of a.empresas) if (e.empresa) mapa[e.tenantId] = e.empresa;
                setNombres(mapa);
            })
            .catch(() => { /* se queda el identificador */ });
        return () => { vigente = false; };
    }, [sesion]);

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
                    titulo="No hay reportes"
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
                {vencidos.length > 0 && <>, <span className="aviso">{vencidos.length} con el plazo de respuesta vencido</span></>}
            </p>

            {vencidos.length > 0 && (() => {
                // El más viejo, con su empresa y cuántos días lleva. El contador del
                // subtítulo ya decía cuántos son, y durante dos semanas nadie lo miró:
                // cinco tickets de prod llegaron a tener el plazo vencido, uno real con
                // catorce días. Un número no alcanza cuando hay que actuar.
                const peor = [...vencidos].sort((a, b) => String(a.recibidoEl).localeCompare(String(b.recibidoEl)))[0];
                const dias = Math.floor((Date.now() - new Date(peor.recibidoEl).getTime()) / 86400000);
                return (
                    <p className="cs-aviso-fuerte" role="alert">
                        <strong>
                            {vencidos.length === 1 ? 'Hay un ticket' : `Hay ${vencidos.length} tickets`}
                            {' '}con el plazo de respuesta vencido.
                        </strong>{' '}
                        El más antiguo es de {nombreDeEmpresa(peor, nombres) ?? 'una empresa sin nombre'},
                        {' '}{peor.prioridad}, y lleva {dias === 0 ? 'menos de un día' : dias === 1 ? 'un día' : `${dias} días`} sin respuesta.
                    </p>
                );
            })()}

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
                            <th>Empresa</th>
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
                            const empresa = nombreDeEmpresa(t, nombres);
                            return (
                                <tr key={t.ticketId}>
                                    <td>
                                        {empresa
                                            ? <strong>{empresa}</strong>
                                            : <strong className="aviso">sin nombre</strong>}
                                        {/* A quién le toca. Los tickets anteriores al cambio
                                            no lo traen: se avisa en vez de dejar el hueco. */}
                                        <small>{t.responsable || 'sin responsable'}</small>
                                        <small className="mono">{t.tenantId.slice(0, 8)}</small>
                                    </td>
                                    <td>
                                        <strong>{t.resumen}{t.recortado && '…'}</strong>
                                        <small>
                                            {BLOQUEO[t.bloqueo] || t.bloqueo}
                                            {t.alcance && `, afecta a ${ALCANCE[t.alcance] || t.alcance}`}
                                            {', '}{fechaHora(t.recibidoEl)}
                                            {t.conCaptura && ', con captura'}
                                        </small>
                                    </td>
                                    <td><Chip estado={TONO[t.estado]} texto={ETIQUETA_TICKET[t.estado]} /></td>
                                    <td className="n">{t.prioridad}</td>
                                    <td>
                                        <small className={vencido ? 'aviso' : undefined}>
                                            {t.estado === 'resuelto' ? 'sin dato' : fechaHora(t.venceRespuesta)}
                                            {vencido && ', vencido'}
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
                        <h3>{abierto.prioridad}, {ETIQUETA_TICKET[abierto.estado]}</h3>
                        <button type="button" className="cs-enlace" onClick={() => setAbierto(null)}>Cerrar</button>
                    </header>

                    <p className="cs-traza">
                        Esta lectura quedó registrada: la consola anota quién abre un ticket y cuándo.
                    </p>

                    <blockquote className="cs-mensaje">{abierto.mensaje}</blockquote>

                    {/* La captura que adjuntó quien reporta. El enlace se firmó al
                        abrir el ticket y dura cinco minutos: se abre en otra pestaña
                        para verla completa, y al recargar el ticket se firma otro.
                        Si el ticket trae captura pero no hay URL, la firma falló y
                        hay que decirlo en vez de dejar un hueco. */}
                    {abierto.conCaptura && (
                        abierto.capturaUrl ? (
                            <figure className="cs-captura">
                                <a href={abierto.capturaUrl} target="_blank" rel="noreferrer">
                                    <img src={abierto.capturaUrl} alt="Captura adjunta al ticket" />
                                </a>
                                <figcaption>Captura adjunta: el enlace vence en cinco minutos</figcaption>
                            </figure>
                        ) : (
                            <p className="cs-traza aviso">
                                Este ticket trae una captura, pero no se pudo preparar para verla.
                                Vuelve a abrirlo; si sigue igual, está en el registro de fallos.
                            </p>
                        )
                    )}

                    <table className="cs-pares">
                        <tbody>
                            <tr>
                                <th>Empresa</th>
                                <td>
                                    {nombreDeEmpresa(abierto, nombres) ?? <span className="aviso">sin nombre</span>}
                                    {' '}<small className="mono">{abierto.tenantId}</small>
                                </td>
                            </tr>
                            <tr><th>Puede trabajar</th><td>{BLOQUEO[abierto.bloqueo] || abierto.bloqueo}</td></tr>
                            <tr><th>A quiénes afecta</th><td>{abierto.alcance ? ALCANCE[abierto.alcance] : 'sin dato'}</td></tr>
                            <tr><th>Pantalla</th><td className="mono">{abierto.contexto?.ruta || 'sin dato'}</td></tr>
                            <tr><th>Señal</th><td>{abierto.contexto?.conSenal === false ? 'sin señal' : abierto.contexto?.conSenal ? 'sí' : 'sin dato'}</td></tr>
                            <tr><th>Recibido</th><td>{fechaHora(abierto.recibidoEl)}</td></tr>
                            <tr><th>Responder antes de</th><td>{fechaHora(abierto.venceRespuesta)}</td></tr>
                            <tr><th>Resolver antes de</th><td>{fechaHora(abierto.venceResolucion)}</td></tr>
                            {abierto.estadoPor && (
                                <tr><th>Último cambio</th><td>{abierto.estadoPor}, {fechaHora(abierto.estadoEl ?? null)}</td></tr>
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
