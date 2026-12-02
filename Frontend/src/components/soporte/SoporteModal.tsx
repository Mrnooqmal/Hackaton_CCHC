import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiAlertTriangle, FiCheckCircle, FiLifeBuoy, FiPhone, FiSend } from 'react-icons/fi';
import { Modal, Badge } from '../ui';
import { useAuth } from '../../context/AuthContext';
import { useObraContext } from '../../context/ObraContext';
import { useToast } from '../../context/ToastContext';
import { haySenal } from '../../utils/conexion';
import { mensajeDeError } from '../../api/client';
import {
    soporteApi, PRIORIDAD_COMPROMISO,
    type Alcance, type Bloqueo, type Prioridad, type TicketCreado,
} from '../../api/soporte.api';

/**
 * Formulario de soporte.
 *
 * ── Quien reporta no elige la prioridad ──────────────────────────────────────
 *
 * Responde dos preguntas y el servidor la deriva. Si se pudiera elegir, todo
 * sería P1 y la tabla de plazos no significaría nada. La pantalla muestra la
 * prioridad que salió **después** de enviar, junto con el plazo comprometido.
 *
 * ── El P1 de verdad no llega por acá ─────────────────────────────────────────
 *
 * Un formulario dentro de la aplicación no sirve para avisar que la aplicación
 * no abre. Por eso, cuando alguien marca "nadie puede trabajar", antes de enviar
 * se le muestran los canales directos: ese es el camino que funciona cuando el
 * sistema no.
 */

const CANAL_CORREO = 'soporte@buildandserve.cl';
const CANAL_WHATSAPP = '+56 9 4977 1376';

const BLOQUEOS: Array<{ valor: Bloqueo; titulo: string; detalle: string }> = [
    { valor: 'nadie_trabaja', titulo: 'No, y creo que nadie más tampoco', detalle: 'La aplicación no abre, nadie puede entrar o nadie puede firmar.' },
    { valor: 'funcion_caida', titulo: 'No, esta función no me deja seguir', detalle: 'El resto del sistema funciona, pero esta tarea no se puede hacer.' },
    { valor: 'con_rodeo', titulo: 'Sí, dando una vuelta más larga', detalle: 'Hay otra forma de hacerlo, aunque cueste más.' },
    { valor: 'sin_falla', titulo: 'No hay falla: es una duda o una idea', detalle: 'Quiero preguntar algo o proponer una mejora.' },
];

const ALCANCES: Array<{ valor: Alcance; titulo: string }> = [
    { valor: 'obra_completa', titulo: 'A toda la obra' },
    { valor: 'varias_personas', titulo: 'A varias personas' },
    { valor: 'solo_yo', titulo: 'Solo a mí' },
];

/** Las dos respuestas que hacen falta preguntar por el alcance. */
const pideAlcance = (b: Bloqueo | null) => b === 'nadie_trabaja' || b === 'funcion_caida';

export interface SoporteModalProps {
    abierto: boolean;
    onCerrar: () => void;
    /** Se llama cuando el ticket quedó registrado, para que la lista se entere. */
    onEnviado?: () => void;
}

export default function SoporteModal({ abierto, onCerrar, onEnviado }: SoporteModalProps) {
    const { user } = useAuth();
    const { selectedObra, modoEmpresa } = useObraContext();
    const { toast } = useToast();
    const navigate = useNavigate();

    const [mensaje, setMensaje] = useState('');
    const [bloqueo, setBloqueo] = useState<Bloqueo | null>(null);
    const [alcance, setAlcance] = useState<Alcance | null>(null);
    const [enviando, setEnviando] = useState(false);
    const [enviado, setEnviado] = useState<TicketCreado | null>(null);

    const faltaAlcance = pideAlcance(bloqueo) && !alcance;
    const puedeEnviar = Boolean(mensaje.trim() && bloqueo && !faltaAlcance && !enviando);

    /** Lo que el sistema captura solo. Vale más que cualquier pregunta. */
    const contexto = useMemo(() => ({
        ruta: window.location.pathname,
        obraId: modoEmpresa ? null : (selectedObra?.obraId ?? null),
        obraNombre: modoEmpresa ? null : (selectedObra?.nombre ?? null),
        version: typeof __COMMIT__ === 'string' ? __COMMIT__ : '',
        conSenal: haySenal(),
        personaNombre: `${user?.nombre || ''} ${user?.apellido || ''}`.trim() || null,
    }), [modoEmpresa, selectedObra, user]);

    const limpiar = () => {
        setMensaje(''); setBloqueo(null); setAlcance(null); setEnviado(null);
    };

    const cerrar = () => { limpiar(); onCerrar(); };

    const enviar = async () => {
        if (!puedeEnviar || !bloqueo) return;
        setEnviando(true);
        try {
            const r = await soporteApi.crear({
                mensaje: mensaje.trim(),
                bloqueo,
                alcance: pideAlcance(bloqueo) ? alcance : null,
                ...contexto,
            });
            if (!r.success || !r.data) throw new Error(r.error || 'No se pudo enviar');
            setEnviado(r.data);
            onEnviado?.();
        } catch (err) {
            toast.error(mensajeDeError(err, 'No pudimos enviar tu reporte. Escríbenos directamente.'));
        } finally {
            setEnviando(false);
        }
    };

    const fecha = (iso: string) => new Date(iso).toLocaleString('es-CL', {
        weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
    });

    /* ── Confirmación ── */
    if (enviado) {
        return (
            <Modal isOpen={abierto} onClose={cerrar} title="Recibimos tu reporte" icon={<FiCheckCircle />}>
                <div className="sop-confirmacion">
                    <Badge variant={enviado.prioridad === 'P1' ? 'danger' : enviado.prioridad === 'P2' ? 'warning' : 'info'}>
                        {enviado.prioridad}
                    </Badge>
                    <p className="sop-promesa">
                        Te respondemos antes del <strong>{fecha(enviado.venceRespuesta)}</strong>.
                    </p>
                    <p className="sop-nota">
                        {PRIORIDAD_COMPROMISO[enviado.prioridad as Prioridad]} Los plazos se cuentan
                        en horario hábil, de lunes a viernes de 8 a 18, sin feriados.
                    </p>
                    <p className="sop-nota">
                        La prioridad la calculamos con tus respuestas, no la elegiste tú: así un caso
                        que detiene una obra no queda detrás de una consulta.
                    </p>
                    <div className="sop-acciones">
                        <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => { cerrar(); navigate('/soporte'); }}
                        >
                            Ver mis reportes
                        </button>
                        <button type="button" className="btn btn-primary" onClick={cerrar}>Listo</button>
                    </div>
                </div>
            </Modal>
        );
    }

    /* ── Formulario ── */
    return (
        <Modal
            isOpen={abierto}
            onClose={cerrar}
            title="Pedir ayuda"
            subtitle="Cuéntanos qué pasó y respondemos según la urgencia."
            icon={<FiLifeBuoy />}
        >
            <div className="sop-form">
                <label className="sop-label" htmlFor="sop-mensaje">¿Qué pasó?</label>
                <textarea
                    id="sop-mensaje"
                    className="sop-textarea"
                    rows={4}
                    maxLength={2000}
                    value={mensaje}
                    onChange={(e) => setMensaje(e.target.value)}
                    placeholder="Por ejemplo: al firmar la charla de hoy la pantalla queda cargando y no pasa nada."
                />

                <fieldset className="sop-grupo">
                    <legend className="sop-label">¿Puedes seguir trabajando?</legend>
                    {BLOQUEOS.map((o) => (
                        <label key={o.valor} className={`sop-opcion ${bloqueo === o.valor ? 'sop-opcion--activa' : ''}`}>
                            <input
                                type="radio"
                                name="sop-bloqueo"
                                value={o.valor}
                                checked={bloqueo === o.valor}
                                onChange={() => { setBloqueo(o.valor); if (!pideAlcance(o.valor)) setAlcance(null); }}
                            />
                            <span className="sop-opcion-texto">
                                <span className="sop-opcion-titulo">{o.titulo}</span>
                                <span className="sop-opcion-detalle">{o.detalle}</span>
                            </span>
                        </label>
                    ))}
                </fieldset>

                {pideAlcance(bloqueo) && (
                    <fieldset className="sop-grupo">
                        <legend className="sop-label">¿A quiénes afecta?</legend>
                        <div className="sop-alcances">
                            {ALCANCES.map((o) => (
                                <label key={o.valor} className={`sop-chip ${alcance === o.valor ? 'sop-chip--activo' : ''}`}>
                                    <input
                                        type="radio"
                                        name="sop-alcance"
                                        value={o.valor}
                                        checked={alcance === o.valor}
                                        onChange={() => setAlcance(o.valor)}
                                    />
                                    {o.titulo}
                                </label>
                            ))}
                        </div>
                    </fieldset>
                )}

                {bloqueo === 'nadie_trabaja' && (
                    <div className="sop-urgente" role="note">
                        <FiAlertTriangle aria-hidden="true" />
                        <div>
                            <strong>Si la aplicación no carga, escríbenos directo.</strong>
                            <p>
                                Este formulario vive dentro de la aplicación, así que no sirve para avisar
                                que la aplicación no abre. Envíalo igual, y además:
                            </p>
                            <p className="sop-canales">
                                <FiPhone aria-hidden="true" /> {CANAL_WHATSAPP} · {CANAL_CORREO}
                            </p>
                        </div>
                    </div>
                )}

                <p className="sop-nota">
                    Enviamos también la obra, la pantalla donde estás y si tenías señal, para no tener
                    que preguntártelo.
                    {!contexto.conSenal && ' Ahora mismo no hay señal: tu reporte sale cuando vuelva.'}
                </p>

                <div className="sop-acciones">
                    <button type="button" className="btn btn-secondary" onClick={cerrar}>Cancelar</button>
                    <button type="button" className="btn btn-primary" onClick={() => void enviar()} disabled={!puedeEnviar}>
                        <FiSend /> {enviando ? 'Enviando…' : 'Enviar'}
                    </button>
                </div>
            </div>
        </Modal>
    );
}
