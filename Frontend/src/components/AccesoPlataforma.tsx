import { useState } from 'react';
import { LuKeyRound, LuCircleAlert, LuCheck, LuMail } from 'react-icons/lu';
import { Modal } from './ui';
import { personasApi } from '../api/personas.api';
import { DIAS_ACCESO_INICIAL, estadoAcceso, fechaCorta, horaCorta, reactivable, textoEstadoAcceso, type DatosAcceso } from '../utils/accesoPersona';

interface PersonaAcceso extends DatosAcceso {
    personaId: string;
    nombre?: string;
    rut?: string;
    email?: string | null;
}

interface ModalProps {
    tenantId: string;
    persona: PersonaAcceso | null;
    onCerrar: (huboCambio: boolean) => void;
}

export function ModalActivacion({ tenantId, persona, onCerrar }: ModalProps) {
    const [paso, setPaso] = useState<'confirmar' | 'mostrar'>('confirmar');
    const [enviando, setEnviando] = useState(false);
    const [error, setError] = useState('');
    const [temporal, setTemporal] = useState<{ password: string; vence: string } | null>(null);

    const nombre = persona?.nombre || 'la persona';

    const cerrar = () => {
        if (enviando) return;
        const hubo = Boolean(temporal);
        setTemporal(null);
        setPaso('confirmar');
        setError('');
        onCerrar(hubo);
    };

    const activar = async () => {
        if (!persona) return;
        setEnviando(true);
        setError('');
        try {
            const r = await personasApi.activarAcceso(tenantId, persona.personaId);
            if (r.success && r.data) {
                setTemporal({ password: r.data.password, vence: r.data.vence });
                setPaso('mostrar');
            } else {
                setError(r.error || 'No se pudo activar el acceso.');
            }
        } catch {
            setError('Error de conexión con el servidor.');
        } finally {
            setEnviando(false);
        }
    };

    return (
        <Modal
            isOpen={Boolean(persona)}
            onClose={cerrar}
            title={paso === 'mostrar' ? `Contraseña temporal de ${nombre}` : `Activar el acceso de ${nombre}`}
            size="md"
            footer={
                <div className="acceso-web__pie">
                    {paso === 'mostrar' ? (
                        <button className="btn btn-primary" onClick={cerrar}>Listo, ya entró</button>
                    ) : (
                        <>
                            <button className="btn btn-secondary" onClick={cerrar} disabled={enviando}>Cancelar</button>
                            <button className="btn btn-primary" onClick={activar} disabled={enviando}>
                                {enviando ? 'Activando…' : `${nombre} está aquí: activar`}
                            </button>
                        </>
                    )}
                </div>
            }
        >
            {paso === 'mostrar' && temporal ? (
                <div className="acceso-web__mostrar">
                    <p className="acceso-web__texto">Díctasela o muéstrale la pantalla. Se ve una sola vez.</p>
                    <div className="acceso-web__clave" aria-label="Contraseña temporal">{temporal.password}</div>
                    <p className="acceso-web__vence">Vence a las {horaCorta(temporal.vence)}.</p>
                    <ol className="acceso-web__pasos">
                        <li>En su teléfono, abre <strong>buildandserve.cl</strong>.</li>
                        <li>Entra con su RUT{persona?.rut ? ` (${persona.rut})` : ''} y esta contraseña, con los guiones.</li>
                        <li>Elige su propia contraseña y crea su PIN de firma.</li>
                    </ol>
                </div>
            ) : (
                <div className="acceso-web__form">
                    {error && (
                        <div className="acceso-web__error" role="alert">
                            <LuCircleAlert size={15} aria-hidden /><span>{error}</span>
                        </div>
                    )}
                    <ul className="acceso-web__consecuencias">
                        <li>Se genera una contraseña temporal que vence en 2 horas.</li>
                        {persona?.credencialInicial && <li>Los cuatro primeros dígitos de su RUT dejan de servir.</li>}
                        <li>{nombre} tiene que entrar ahora, desde su teléfono, y elegir su propia contraseña.</li>
                        <li>Queda registrado que tú activaste su acceso, y recibe un aviso con tu nombre.</li>
                        <li>Actívalo solo con {nombre} presente: quien tenga la temporal puede entrar como {nombre}.</li>
                    </ul>
                </div>
            )}
        </Modal>
    );
}

interface Props {
    tenantId: string;
    persona: PersonaAcceso;
    puedeActivar: boolean;
    esLaMisma: boolean;
    onCambio: () => void;
}

export default function AccesoPlataforma({ tenantId, persona, puedeActivar, esLaMisma, onCambio }: Props) {
    const [abierto, setAbierto] = useState(false);
    const [enlace, setEnlace] = useState<{ estado: 'enviando' | 'enviado' | 'error'; texto?: string } | null>(null);
    const [reactivacion, setReactivacion] = useState<{ estado: 'confirmar' | 'enviando' | 'hecho' | 'error'; texto?: string } | null>(null);
    const estado = estadoAcceso(persona);
    const activable = estado !== 'sin-acceso' && estado !== 'activo';

    const reactivar = async () => {
        setReactivacion({ estado: 'enviando' });
        try {
            const r = await personasApi.reactivarInicial(tenantId, persona.personaId);
            if (r.success && r.data) {
                setReactivacion({ estado: 'hecho', texto: `Puede entrar con los cuatro primeros dígitos de su RUT hasta el ${fechaCorta(r.data.vence)}.` });
                onCambio();
            } else {
                setReactivacion({ estado: 'error', texto: r.error || 'No se pudo reactivar su acceso inicial.' });
            }
        } catch {
            setReactivacion({ estado: 'error', texto: 'Error de conexión con el servidor.' });
        }
    };

    const enviarEnlace = async () => {
        setEnlace({ estado: 'enviando' });
        try {
            const r = await personasApi.enviarActivacion(tenantId, persona.personaId);
            if (r.success && r.data?.correo === 'enviado') setEnlace({ estado: 'enviado' });
            else setEnlace({ estado: 'error', texto: r.error || 'No se pudo enviar el enlace a su correo. Activa su acceso en terreno.' });
        } catch {
            setEnlace({ estado: 'error', texto: 'Error de conexión con el servidor.' });
        }
    };

    return (
        // Una fila de la lista de Administración de la ficha: qué es, en qué
        // estado está y qué se puede hacer. Las notas caen bajo el texto.
        <div className="pd-adm-fila" role="group" aria-labelledby="acceso-web-titulo">
            <span className={`pd-tipo${estado === 'activo' ? ' pd-tipo--ok' : ''}`} aria-hidden>
                {estado === 'activo' ? <LuCheck size={15} /> : <LuKeyRound size={15} />}
            </span>
            <span className="pd-fila-texto">
                <span className="pd-fila-titulo" id="acceso-web-titulo">Acceso a la plataforma</span>
                <span className="pd-fila-meta">{textoEstadoAcceso(persona)}</span>
            </span>
            {activable && puedeActivar && !esLaMisma && reactivacion?.estado !== 'confirmar' && (
                <span className="pd-adm-acciones">
                    {persona.email && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={enviarEnlace} disabled={enlace?.estado === 'enviando'}>
                            <LuMail size={14} aria-hidden /> {enlace?.estado === 'enviando' ? 'Enviando…' : 'Enviar enlace'}
                        </button>
                    )}
                    {reactivable(estado) && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReactivacion({ estado: 'confirmar' })} disabled={reactivacion?.estado === 'enviando'}>
                            {reactivacion?.estado === 'enviando' ? 'Reactivando…' : 'Reactivar acceso inicial'}
                        </button>
                    )}
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAbierto(true)}>
                        {estado === 'temporal-vigente' || estado === 'temporal-vencida' ? 'Activar de nuevo' : 'Activar acceso'}
                    </button>
                </span>
            )}
            {reactivacion?.estado === 'confirmar' && (
                <div className="pd-adm-nota pd-adm-confirmar" role="group" aria-label="Confirmar reactivación">
                    <p>
                        Durante {DIAS_ACCESO_INICIAL} días podrá entrar con los cuatro primeros dígitos de su RUT, y cualquiera que conozca su RUT también.
                        Queda registrado que tú lo reactivaste, y recibe un aviso con tu nombre.
                    </p>
                    <span className="pd-adm-acciones">
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReactivacion(null)}>Cancelar</button>
                        <button type="button" className="btn btn-primary btn-sm" onClick={reactivar}>Reactivar por {DIAS_ACCESO_INICIAL} días</button>
                    </span>
                </div>
            )}
            {reactivacion?.estado === 'hecho' && <p className="pd-adm-nota">{reactivacion.texto}</p>}
            {reactivacion?.estado === 'error' && <p className="pd-adm-nota pd-adm-nota--alerta" role="alert">{reactivacion.texto}</p>}
            {enlace?.estado === 'enviado' && <p className="pd-adm-nota">Enviamos a su correo un enlace para que elija su contraseña. Vence en 72 horas.</p>}
            {enlace?.estado === 'error' && <p className="pd-adm-nota pd-adm-nota--alerta" role="alert">{enlace.texto}</p>}

            <ModalActivacion
                tenantId={tenantId}
                persona={abierto ? persona : null}
                onCerrar={(hubo) => { setAbierto(false); if (hubo) onCambio(); }}
            />

            <style>{ESTILOS_ACCESO}</style>
        </div>
    );
}

export const ESTILOS_ACCESO = `
    .acceso-web__pie { display: flex; justify-content: flex-end; gap: var(--space-2); width: 100%; flex-wrap: wrap; }
    .acceso-web__form, .acceso-web__mostrar { display: flex; flex-direction: column; gap: var(--space-3); }
    .acceso-web__texto { margin: 0; font-size: 0.9rem; color: var(--text-primary); }
    .acceso-web__clave {
        font-family: 'Courier New', Courier, monospace; font-size: clamp(1.6rem, 7vw, 2.4rem); font-weight: 700;
        letter-spacing: 0.08em; text-align: center; padding: 18px 12px; border-radius: 12px;
        background: var(--surface-2, rgba(0,0,0,0.04)); color: var(--text-primary); user-select: all; word-break: break-all;
    }
    .acceso-web__vence { margin: 0; text-align: center; font-size: 0.9rem; color: var(--text-secondary); }
    .acceso-web__pasos, .acceso-web__consecuencias { margin: 0; padding-left: 1.2rem; font-size: 0.88rem; line-height: 1.6; color: var(--text-primary); }
    .acceso-web__error {
        display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: var(--radius-md);
        background: rgba(239, 68, 68, 0.08); border: 1px solid rgba(239, 68, 68, 0.25);
        color: var(--danger-600, #b91c1c); font-size: 0.82rem;
    }
`;
