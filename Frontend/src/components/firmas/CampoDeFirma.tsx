import { useEffect, useRef, useState } from 'react';
import { FiAlertCircle, FiDelete, FiEye, FiEyeOff } from 'react-icons/fi';
import { useAuth } from '../../context/AuthContext';
import { LARGO_PIN } from '../../utils/pin';

interface CampoDeFirmaProps {
    pin: string;
    onChange: (pin: string) => void;
    /** Quién firma, si no es quien tiene la sesión: firma en un equipo ajeno y su PIN no se puede mostrar. */
    firmante?: string;
    error?: string;
    disabled?: boolean;
    /** Todavía no se puede escribir, y por qué. */
    espera?: string;
    /** Teclado propio en vez del del sistema (el modal a pantalla completa del celular). */
    conTeclado?: boolean;
    /** Si el cursor debe estar aquí. */
    activo?: boolean;
}

/**
 * Donde se firma: el PIN sobre la línea y el nombre debajo, como al pie de un
 * papel. La usan todas las firmas de la app; el detalle de una firma ya hecha
 * (DetalleFirmaModal) muestra el mismo bloque con el nombre sobre la línea.
 *
 * Es UN campo real, transparente y tendido sobre las casillas: tocar cualquier
 * parte abre el teclado, y un lector de pantalla encuentra un campo normal.
 */
export default function CampoDeFirma({ pin, onChange, firmante, error, disabled = false, espera, conTeclado = false, activo = true }: CampoDeFirmaProps) {
    const { user } = useAuth();
    const campo = useRef<HTMLInputElement>(null);
    const [foco, setFoco] = useState(false);
    const [mostrar, setMostrar] = useState(false);
    const bloqueado = disabled || !!espera;
    const n = pin.length;
    const nombre = firmante || [user?.nombre, (user as { apellido?: string } | null)?.apellido].filter(Boolean).join(' ');

    // Apenas se puede firmar, el cursor está en el campo.
    useEffect(() => {
        if (!bloqueado && activo && !conTeclado) campo.current?.focus();
    }, [bloqueado, activo, conTeclado]);

    const escribir = (valor: string) => onChange(valor.replace(/\D/g, '').slice(0, LARGO_PIN));

    const etiquetaOjo = mostrar ? 'Ocultar PIN' : 'Mostrar PIN';
    const ojo = firmante ? null : (
        // Sin quitarle el foco al campo: se sigue escribiendo después de tocarlo.
        <button type="button" className="fm-ver-pin" onMouseDown={(e) => e.preventDefault()} onClick={() => setMostrar((m) => !m)}
            disabled={bloqueado} aria-label={etiquetaOjo} title={etiquetaOjo}>
            {mostrar ? <FiEyeOff size={20} aria-hidden="true" /> : <FiEye size={20} aria-hidden="true" />}
        </button>
    );

    return (
        <>
            <div className={`fm-firma${espera ? ' is-espera' : ''}${error ? ' is-error' : ''}`}>
                <div className="fm-firma-campo">
                    <div className="fm-casillas">
                        {Array.from({ length: LARGO_PIN }, (_, i) => (
                            <span key={i} className={!bloqueado && i === n && (conTeclado || foco) ? 'is-actual' : i < n ? 'is-llena' : undefined} aria-hidden="true">
                                {i < n && (mostrar && !firmante ? pin[i] : <i />)}
                            </span>
                        ))}
                        {conTeclado ? (
                            <span className="fm-sr" aria-live="polite">{n} de {LARGO_PIN} dígitos ingresados</span>
                        ) : (
                            <input
                                ref={campo}
                                type={mostrar && !firmante ? 'text' : 'password'}
                                inputMode="numeric"
                                pattern="[0-9]*"
                                autoComplete="off"
                                data-lpignore="true"
                                data-1p-ignore="true"
                                data-bwignore="true"
                                maxLength={LARGO_PIN}
                                value={pin}
                                onChange={(e) => escribir(e.target.value)}
                                onFocus={() => setFoco(true)}
                                onBlur={() => setFoco(false)}
                                disabled={bloqueado}
                                aria-label={firmante ? `PIN de firma de ${firmante}` : 'Tu PIN de firma'}
                                aria-invalid={!!error || undefined}
                            />
                        )}
                    </div>
                    {!conTeclado && ojo}
                </div>
                <div className="fm-firma-pie">
                    {nombre && <p className="fm-firmante">{nombre}</p>}
                    {error ? (
                        <p className="fm-firma-error" role="alert"><FiAlertCircle size={14} aria-hidden="true" /> {error}</p>
                    ) : (
                        <p className="fm-firma-ayuda">
                            {espera || (firmante ? 'Escribe tu PIN de firma. Nadie más lo ve.' : `Firma con tu PIN de ${LARGO_PIN} dígitos`)}
                        </p>
                    )}
                </div>
            </div>

            {conTeclado && (
                <div className="fm-teclado">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                        <button key={d} type="button" className="fm-tecla" onClick={() => escribir(pin + d)} disabled={bloqueado}>{d}</button>
                    ))}
                    {ojo ?? <span />}
                    <button type="button" className="fm-tecla" onClick={() => escribir(`${pin}0`)} disabled={bloqueado}>0</button>
                    <button type="button" className="fm-tecla fm-tecla--borrar" onClick={() => onChange(pin.slice(0, -1))} disabled={bloqueado || n === 0} aria-label="Borrar último dígito">
                        <FiDelete size={22} />
                    </button>
                </div>
            )}
        </>
    );
}
