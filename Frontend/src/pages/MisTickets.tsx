import { useCallback, useEffect, useState } from 'react';
import { FiLifeBuoy, FiPlus, FiRefreshCw } from 'react-icons/fi';
import { PageHeader, Badge, EmptyState } from '../components/ui';
import { useSoporte } from '../context/SoporteContext';
import { mensajeDeError } from '../api/client';
import { soporteApi, PRIORIDAD_LABEL, type Prioridad, type Ticket } from '../api/soporte.api';

// Los reportes de la persona, y de su empresa si la administra. Sin columna de
// estado, a propósito: docs/soporte-tickets.md §1.

const variante = (p: Prioridad) => (p === 'P1' ? 'danger' : p === 'P2' ? 'warning' : p === 'P3' ? 'info' : 'neutral');

const cuando = (iso: string) => new Date(iso).toLocaleString('es-CL', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
});

export default function MisTickets() {
    const [tickets, setTickets] = useState<Ticket[] | null>(null);
    const [cargando, setCargando] = useState(true);
    const [fallo, setFallo] = useState<string | null>(null);
    const { abrirSoporte, ticketsEnviados } = useSoporte();

    const cargar = useCallback(async () => {
        setCargando(true);
        setFallo(null);
        try {
            const r = await soporteApi.listar();
            setTickets(r?.data?.tickets || []);
        } catch (err) {
            setFallo(mensajeDeError(err, 'No se pudieron cargar tus reportes.'));
        } finally {
            setCargando(false);
        }
    }, []);

    // Se recarga también al enviar un ticket, que ocurre fuera de esta página.
    useEffect(() => { void cargar(); }, [cargar, ticketsEnviados]);

    return (
        <div className="page">
            <PageHeader
                title="Soporte"
                description="Lo que has reportado y hasta cuándo nos comprometimos a responder."
                actions={
                    <>
                        <button type="button" className="btn btn-secondary" onClick={() => void cargar()} disabled={cargando}>
                            <FiRefreshCw /> Actualizar
                        </button>
                        <button type="button" className="btn btn-primary" onClick={abrirSoporte}>
                            <FiPlus /> Pedir ayuda
                        </button>
                    </>
                }
            />

            {fallo && <div className="alert alert-danger" role="alert">{fallo}</div>}

            {!cargando && tickets && tickets.length === 0 && (
                <EmptyState
                    icon={<FiLifeBuoy />}
                    title="No has reportado nada todavía"
                    description="Si algo no funciona o tienes una duda, cuéntanos y te respondemos según la urgencia."
                />
            )}

            {Boolean(tickets?.length) && (
                <section className="card">
                    {tickets?.map((t) => (
                        <article key={t.ticketId} className="sop-fila">
                            <div className="sop-fila-texto">
                                <p className="sop-fila-mensaje">{t.mensaje}</p>
                                <p className="sop-fila-meta">
                                    Enviado el {cuando(t.recibidoEl)}
                                    {t.ruta ? ` · desde ${t.ruta}` : ''}
                                </p>
                            </div>
                            <div className="sop-fila-estado">
                                <span title={PRIORIDAD_LABEL[t.prioridad]}>
                                    <Badge variant={variante(t.prioridad)}>{t.prioridad}</Badge>
                                </span>
                                <span className="sop-fila-plazo">
                                    Respuesta antes del {cuando(t.venceRespuesta)}
                                </span>
                            </div>
                        </article>
                    ))}
                </section>
            )}

            <p className="sop-nota sop-nota--pie">
                Los plazos se cuentan en horario hábil, de lunes a viernes de 8 a 18, sin feriados.
                Te respondemos por correo: revisa también la carpeta de no deseados.
            </p>

        </div>
    );
}
