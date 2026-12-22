import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiAlertTriangle, FiCheckCircle, FiImage, FiLifeBuoy, FiPhone, FiSend, FiX } from 'react-icons/fi';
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
import { problemaDeCaptura, imagenDe, TIPOS_CAPTURA } from '../../utils/capturaSoporte';

// Formulario de soporte: docs/soporte-tickets.md.

const CANAL_CORREO = 'soporte@buildandserve.cl';
const CANAL_WHATSAPP = '+56 9 4977 1376';

const BLOQUEOS: Array<{ valor: Bloqueo; titulo: string; detalle: string }> = [
    { valor: 'nadie_trabaja', titulo: 'No, y creo que nadie más tampoco', detalle: 'La aplicación no abre, nadie puede entrar o nadie puede firmar.' },
    { valor: 'funcion_caida', titulo: 'No, esta función no me deja seguir', detalle: 'El resto del sistema funciona, pero esta tarea no se puede hacer.' },
    { valor: 'con_rodeo', titulo: 'Sí, dando una vuelta más larga', detalle: 'Hay otra forma de hacerlo, aunque cueste más.' },
    { valor: 'sin_falla', titulo: 'Sí, puedo: no es una falla', detalle: 'Es una duda o una idea, no algo que esté roto.' },
];

const ALCANCES: Array<{ valor: Alcance; titulo: string }> = [
    { valor: 'obra_completa', titulo: 'A toda la obra' },
    { valor: 'varias_personas', titulo: 'A varias personas' },
    { valor: 'solo_yo', titulo: 'Solo a mí' },
];

/** Las dos respuestas tras las que hace falta preguntar por el alcance. */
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
    const [captura, setCaptura] = useState<File | null>(null);
    // La clave que devolvió S3. Se recuerda para que un reintento tras un envío
    // fallido no vuelva a subir la misma imagen: el archivo de la primera subida
    // quedaría en el bucket sin ticket que lo nombre, y la retención borra las
    // capturas a través del ticket, así que un huérfano no se borra nunca.
    const [claveSubida, setClaveSubida] = useState<string | null>(null);
    const [encima, setEncima] = useState(false);
    const archivoRef = useRef<HTMLInputElement>(null);

    // La vista previa es una URL de objeto: hay que soltarla a mano o el navegador
    // se queda con la imagen en memoria mientras dure la sesión.
    const vistaPrevia = useMemo(() => (captura ? URL.createObjectURL(captura) : null), [captura]);
    useEffect(() => () => { if (vistaPrevia) URL.revokeObjectURL(vistaPrevia); }, [vistaPrevia]);

    const faltaAlcance = pideAlcance(bloqueo) && !alcance;
    const puedeEnviar = Boolean(mensaje.trim() && bloqueo && !faltaAlcance && !enviando);

    /** Lo que el sistema captura solo. */
    const contexto = useMemo(() => ({
        ruta: window.location.pathname,
        obraId: modoEmpresa ? null : (selectedObra?.obraId ?? null),
        obraNombre: modoEmpresa ? null : (selectedObra?.nombre ?? null),
        version: typeof __COMMIT__ === 'string' ? __COMMIT__ : '',
        conSenal: haySenal(),
        personaNombre: `${user?.nombre || ''} ${user?.apellido || ''}`.trim() || null,
    }), [modoEmpresa, selectedObra, user]);

    /** Una sola imagen. La regla vive en utils/capturaSoporte.ts. */
    const elegirCaptura = (archivo: File | undefined | null) => {
        if (!archivo) return;
        const problema = problemaDeCaptura(archivo);
        if (problema) { toast.error(problema); return; }
        setCaptura(archivo);
        setClaveSubida(null);
    };

    /** Ctrl+V sobre el texto: una captura recién tomada llega como archivo. */
    const pegar = (e: ClipboardEvent) => {
        const imagen = imagenDe(e.clipboardData?.files);
        if (!imagen) return;
        // Solo se interrumpe el pegado cuando hay imagen: pegar texto sigue igual.
        e.preventDefault();
        elegirCaptura(imagen);
    };

    const soltar = (e: DragEvent) => {
        e.preventDefault();
        setEncima(false);
        elegirCaptura(imagenDe(e.dataTransfer?.files));
    };

    const limpiar = () => {
        setMensaje(''); setBloqueo(null); setAlcance(null); setEnviado(null);
        setCaptura(null); setClaveSubida(null);
    };

    const cerrar = () => { limpiar(); onCerrar(); };

    const enviar = async () => {
        if (!puedeEnviar || !bloqueo) return;
        setEnviando(true);
        try {
            // La captura se sube antes, pero no manda: si falla, el reporte sale
            // igual sin imagen. Perder el aviso por una captura sería peor que
            // atenderlo sin ella.
            let capturaClave: string | null = claveSubida;
            if (captura && !capturaClave) {
                try {
                    capturaClave = await soporteApi.subirCaptura(captura);
                    setClaveSubida(capturaClave);
                } catch {
                    toast.error('No pudimos subir la captura. Enviamos tu reporte sin ella.');
                }
            }

            const r = await soporteApi.crear({
                mensaje: mensaje.trim(),
                bloqueo,
                alcance: pideAlcance(bloqueo) ? alcance : null,
                capturaClave,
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
            size="lg"
        >
            {/* Dos columnas en escritorio, una en móvil: el formulario entra
                entero sin scroll en pantalla grande, que es donde sobraba
                ancho y faltaba alto. El CSS lo decide, no el componente. */}
            <div className="sop-form">
                <div className="sop-col">
                <label className="sop-label" htmlFor="sop-mensaje">¿Qué pasó?</label>
                <textarea
                    id="sop-mensaje"
                    className="sop-textarea"
                    rows={3}
                    maxLength={2000}
                    value={mensaje}
                    onChange={(e) => setMensaje(e.target.value)}
                    placeholder="Por ejemplo: al firmar la charla de hoy la pantalla queda cargando y no pasa nada."
                    onPaste={pegar}
                />

                {/* La captura: pegar con Ctrl+V sobre el texto, arrastrarla acá o
                    elegir el archivo. Las tres terminan en `elegirCaptura`. */}
                {captura && vistaPrevia ? (
                    <figure className="sop-captura">
                        <img src={vistaPrevia} alt={`Captura adjunta: ${captura.name || 'imagen'}`} />
                        <figcaption>
                            <span>{captura.name || 'Captura pegada'}</span>
                            <button
                                type="button"
                                className="sop-captura-quitar"
                                onClick={() => { setCaptura(null); setClaveSubida(null); }}
                                aria-label="Quitar la captura"
                            >
                                <FiX aria-hidden="true" /> Quitar
                            </button>
                        </figcaption>
                    </figure>
                ) : (
                    <div
                        className={`sop-adjuntar ${encima ? 'sop-adjuntar--encima' : ''}`}
                        onDragOver={(e) => { e.preventDefault(); setEncima(true); }}
                        onDragLeave={() => setEncima(false)}
                        onDrop={soltar}
                    >
                        <FiImage aria-hidden="true" />
                        <p>
                            <button type="button" className="sop-adjuntar-boton" onClick={() => archivoRef.current?.click()}>
                                Adjunta una captura
                            </button>
                            {' '}o pégala con Ctrl+V sobre el texto.
                        </p>
                        <input
                            ref={archivoRef}
                            type="file"
                            accept={TIPOS_CAPTURA.join(',')}
                            hidden
                            onChange={(e) => { elegirCaptura(e.target.files?.[0]); e.target.value = ''; }}
                        />
                    </div>
                )}
                <p className="sop-nota sop-nota--aviso">
                    Una captura suele mostrar nombres y RUT de otras personas. Adjúntala solo si
                    ayuda a entender la falla: la guardamos 12 meses y se borra con el ticket.
                </p>

                </div>

                <div className="sop-col">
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

                </div>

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
