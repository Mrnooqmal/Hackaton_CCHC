import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { FiArrowRight, FiCheck, FiEdit3, FiFileText, FiPause, FiPlay } from 'react-icons/fi';
import { LARGO_PIN } from '../../utils/pin';
import { Modal } from '../ui';
import { LecturaActivaContext, type LecturaActiva } from '../lecturaActiva';
import CampoDeFirma from './CampoDeFirma';

/**
 * El modal de firma de toda la app: documentos, encuestas, asistencia y firma
 * asistida. Se lee de arriba abajo como un papel: qué es, lo que hay que leer,
 * la declaración y, al pie, el campo donde se firma.
 *
 * La declaración va en su propio recuadro (suelta, se pasaba por alto) y el PIN
 * se habilita al marcarla.
 *
 * En el celular (≤ 640 px) es pantalla completa en dos fases, sin scroll:
 *   - Revisar: lo que se firma y la declaración; "Continuar a firmar".
 *   - Firmar: solo el PIN, con teclado propio. El del sistema tapaba media
 *     pantalla y empujaba el botón de firmar fuera de la vista.
 */

export interface FirmaModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** Recibe el PIN de 4 dígitos ya ingresado y la declaración marcada. */
    onConfirm: (pin: string) => void | Promise<void>;
    firmando: boolean;
    error?: string;
    /** Lo que se firma, por su nombre. */
    titulo: string;
    /** Los datos que lo identifican, en una línea bajo el título. Los vacíos se omiten. */
    datos?: ReactNode[];
    declaracion?: string;
    /** Reemplaza el aviso por omisión (p. ej. para decir que se firma sin red). */
    aviso?: ReactNode;
    /** Firma asistida: el nombre de quien firma en este equipo. */
    firmante?: string;
    /** Vuelve al paso anterior: ocupa el lugar de "Cancelar". */
    onVolver?: () => void;
    /** Acción opcional, aparte de las demás (p. ej. "Saltar este trabajador"). */
    accionSecundaria?: { label: string; onClick: () => void };
    /** Lo que hay que leer antes de firmar: los archivos, la descripción o las respuestas. */
    children?: ReactNode;
}

/** Los documentos por leer antes de firmar. */
export function ArchivosPorLeer({ children }: { children: ReactNode }) {
    return <ul className="fm-archivos">{children}</ul>;
}

export function ArchivoPorLeer({ nombre, detalle, onVer, abriendo = false, children }: {
    nombre: string;
    detalle?: string | null;
    onVer: () => void;
    abriendo?: boolean;
    /** Bajo la fila: el reproductor de la lectura en voz. */
    children?: ReactNode;
}) {
    return (
        <li>
            <button type="button" onClick={onVer} disabled={abriendo} aria-label={`Ver documento: ${nombre}`}>
                <FiFileText size={18} aria-hidden="true" />
                <span className="fm-archivo-nombre">{nombre}{detalle && <small>{detalle}</small>}</span>
                <span className="fm-archivo-ver">{abriendo ? 'Abriendo…' : 'Ver documento'}</span>
            </button>
            {children}
        </li>
    );
}

export default function FirmaModal(props: FirmaModalProps) {
    // Montado solo mientras está abierto: cada vez que se abre parte sin PIN y
    // sin la declaración marcada, sin tener que limpiarlos a mano.
    return props.isOpen ? <FirmaModalAbierto {...props} /> : null;
}

const CONSULTA_MOVIL = '(max-width: 640px)';

/** El teclado propio solo va donde la pantalla es de celular. */
function useEsMovil() {
    const [movil, setMovil] = useState(() => typeof window !== 'undefined' && window.matchMedia(CONSULTA_MOVIL).matches);
    useEffect(() => {
        const mq = window.matchMedia(CONSULTA_MOVIL);
        const cambio = () => setMovil(mq.matches);
        mq.addEventListener('change', cambio);
        return () => mq.removeEventListener('change', cambio);
    }, []);
    return movil;
}

function FirmaModalAbierto({
    onClose,
    onConfirm,
    firmando,
    error,
    titulo,
    datos = [],
    declaracion = 'Declaro haber leído conscientemente la solicitud de firma',
    aviso = <>Queda registrada con fecha, hora e identidad verificada. <strong>No se puede deshacer.</strong></>,
    firmante,
    onVolver,
    accionSecundaria,
    children,
}: FirmaModalProps) {
    const esMovil = useEsMovil();
    const [fase, setFase] = useState<'revisar' | 'firmar'>('revisar');
    const [pin, setPin] = useState('');
    const [declarado, setDeclarado] = useState(false);
    const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
    const [audioSonando, setAudioSonando] = useState(false);
    /** El error es del intento anterior: al volver a escribir deja de mostrarse. */
    const [reescribiendo, setReescribiendo] = useState(false);

    // PIN rechazado: se limpia para volver a escribirlo.
    useEffect(() => { if (error) { setPin(''); setReescribiendo(false); } }, [error]);
    // El mismo error dos veces seguidas no cambia `error`: al terminar cada intento se vuelve a mirar.
    useEffect(() => { if (!firmando && error) { setPin(''); setReescribiendo(false); } }, [firmando, error]);

    const lectura = useMemo<LecturaActiva>(() => ({
        registrar: (a) => setAudio((previo) => {
            if (previo && previo !== a) previo.pause();
            return a;
        }),
        soltar: (a) => setAudio((previo) => (previo === a ? null : previo)),
    }), []);

    useEffect(() => {
        if (!audio) { setAudioSonando(false); return; }
        const sincronizar = () => setAudioSonando(!audio.paused);
        sincronizar();
        audio.addEventListener('play', sincronizar);
        audio.addEventListener('pause', sincronizar);
        audio.addEventListener('ended', sincronizar);
        return () => {
            audio.removeEventListener('play', sincronizar);
            audio.removeEventListener('pause', sincronizar);
            audio.removeEventListener('ended', sincronizar);
        };
    }, [audio]);

    const listo = declarado && pin.length === LARGO_PIN && !firmando;
    const visibles = datos.filter(Boolean);

    return (
        <LecturaActivaContext.Provider value={lectura}>
            <Modal
                isOpen
                onClose={onClose}
                title={titulo}
                subtitle={visibles.length > 0 ? <span className="fm-datos">{visibles.map((d, i) => <span key={i}>{d}</span>)}</span> : undefined}
                size="md"
                className="fm-modal"
                preventClose={firmando}
                footer={
                    <div className="fm-acciones" data-fase={fase}>
                        {accionSecundaria && (
                            <button type="button" className="btn btn-ghost fm-secundaria" onClick={accionSecundaria.onClick} disabled={firmando}>
                                {accionSecundaria.label}
                            </button>
                        )}
                        <button type="button" className={`btn btn-secondary ${onVolver ? 'fm-volver' : 'fm-cancelar'}`} onClick={onVolver ?? onClose} disabled={firmando}>
                            {onVolver ? 'Volver' : 'Cancelar'}
                        </button>
                        <button type="button" className="btn btn-primary fm-continuar" onClick={() => setFase('firmar')} disabled={!declarado}>
                            Continuar a firmar <FiArrowRight size={17} />
                        </button>
                        <button type="submit" form="fm-firmar" className="btn btn-primary fm-confirmar" disabled={!listo}>
                            {firmando
                                ? <><span className="spinner" style={{ width: 16, height: 16 }} /> Firmando…</>
                                : <><FiEdit3 size={16} /> Confirmar firma</>}
                        </button>
                    </div>
                }
            >
                <form id="fm-firmar" className="fm" data-fase={fase} onSubmit={(e) => { e.preventDefault(); if (listo) onConfirm(pin); }}>
                    {/* Avance en dos tramos: solo en el celular */}
                    <ol className="fm-tramos" aria-label="Pasos para firmar">
                        <li className={fase === 'revisar' ? 'is-actual' : 'is-hecho'} aria-current={fase === 'revisar' ? 'step' : undefined}>Revisar</li>
                        <li className={fase === 'firmar' ? 'is-actual' : undefined} aria-current={fase === 'firmar' ? 'step' : undefined}>Firmar</li>
                    </ol>

                    {children && <div className="fm-contenido">{children}</div>}

                    <label className={`fm-declaracion${declarado ? ' is-marcada' : ''}`}>
                        <input type="checkbox" checked={declarado} onChange={(e) => setDeclarado(e.target.checked)} disabled={firmando} />
                        <span className="fm-declaracion-caja" aria-hidden="true">{declarado && <FiCheck size={14} strokeWidth={3.2} />}</span>
                        <span>{declaracion}</span>
                    </label>

                    <div className="fm-firmar">
                        {/* Celular: lo revisado, plegado */}
                        <p className="fm-revisado">
                            <span><FiCheck size={14} strokeWidth={3} aria-hidden="true" /> Declaración aceptada</span>
                            <button type="button" onClick={() => setFase('revisar')} disabled={firmando}>Revisar de nuevo</button>
                            {audio && (
                                <button
                                    type="button"
                                    className="fm-revisado-play"
                                    onClick={() => (audio.paused ? audio.play().catch(() => undefined) : audio.pause())}
                                    aria-label={audioSonando ? 'Pausar lectura' : 'Seguir escuchando'}
                                >
                                    {audioSonando ? <FiPause size={16} fill="currentColor" /> : <FiPlay size={16} fill="currentColor" style={{ marginLeft: 2 }} />}
                                </button>
                            )}
                        </p>
                        <CampoDeFirma
                            pin={pin}
                            onChange={(v) => { setPin(v); setReescribiendo(true); }}
                            firmante={firmante}
                            error={reescribiendo ? undefined : error}
                            disabled={firmando}
                            espera={declarado ? undefined : 'Se habilita al marcar la declaración'}
                            conTeclado={esMovil}
                            activo={!esMovil || fase === 'firmar'}
                        />
                        <p className="fm-aviso">{aviso}</p>
                    </div>
                </form>
            </Modal>
        </LecturaActivaContext.Provider>
    );
}
