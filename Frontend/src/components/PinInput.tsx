import { useRef, useState, useEffect } from 'react';
import { FiEye, FiEyeOff, FiAlertCircle } from 'react-icons/fi';
import { LARGO_PIN } from '../utils/pin';

const vacio = () => Array.from({ length: LARGO_PIN }, () => '');

interface PinInputProps {
    onComplete: (pin: string) => void;
    mode?: 'create' | 'verify' | 'confirm';
    title?: string;
    subtitle?: string;
    error?: string;
    disabled?: boolean;
    showToggle?: boolean;
}

export default function PinInput({
    onComplete,
    mode = 'verify',
    title,
    subtitle,
    error,
    disabled = false,
    showToggle = true,
}: PinInputProps) {
    const [pin, setPin] = useState<string[]>(vacio());
    const [showPin, setShowPin] = useState(false);
    const [isComplete, setIsComplete] = useState(false);
    const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

    // Focus first input on mount
    useEffect(() => {
        if (!disabled) {
            inputRefs.current[0]?.focus();
        }
    }, [disabled]);

    // Reset cuando cambia el error
    useEffect(() => {
        if (error) {
            setPin(vacio());
            setIsComplete(false);
            inputRefs.current[0]?.focus();
        }
    }, [error]);

    const handleChange = (index: number, value: string) => {
        if (disabled || isComplete) return;

        // Solo permitir dígitos
        const digit = value.replace(/\D/g, '').slice(-1);

        const newPin = [...pin];
        newPin[index] = digit;
        setPin(newPin);

        // Auto-focus al siguiente campo
        if (digit && index < LARGO_PIN - 1) {
            inputRefs.current[index + 1]?.focus();
        }

        // Verificar si está completo
        if (digit && index === LARGO_PIN - 1) {
            const completePin = newPin.join('');
            if (completePin.length === LARGO_PIN) {
                setIsComplete(true);
                onComplete(completePin);
            }
        }
    };

    const handleKeyDown = (index: number, e: React.KeyboardEvent) => {
        if (disabled || isComplete) return;

        // Backspace: borrar y mover al anterior
        if (e.key === 'Backspace') {
            if (!pin[index] && index > 0) {
                inputRefs.current[index - 1]?.focus();
                const newPin = [...pin];
                newPin[index - 1] = '';
                setPin(newPin);
            }
        }

        // Arrow keys navigation
        if (e.key === 'ArrowLeft' && index > 0) {
            inputRefs.current[index - 1]?.focus();
        }
        if (e.key === 'ArrowRight' && index < LARGO_PIN - 1) {
            inputRefs.current[index + 1]?.focus();
        }
    };

    const handlePaste = (e: React.ClipboardEvent) => {
        if (disabled || isComplete) return;

        e.preventDefault();
        const pastedData = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, LARGO_PIN);

        if (pastedData.length === LARGO_PIN) {
            const newPin = pastedData.split('');
            setPin(newPin);
            setIsComplete(true);
            onComplete(pastedData);
        }
    };

    const clearPin = () => {
        setPin(vacio());
        setIsComplete(false);
        inputRefs.current[0]?.focus();
    };

    const getTitle = () => {
        if (title) return title;
        switch (mode) {
            case 'create':
                return `Crear PIN de ${LARGO_PIN} dígitos`;
            case 'confirm':
                return 'Confirmar PIN';
            case 'verify':
            default:
                return 'Ingresa tu PIN';
        }
    };

    const getSubtitle = () => {
        if (subtitle) return subtitle;
        switch (mode) {
            case 'create':
                return 'Este PIN será usado para firmar documentos';
            case 'confirm':
                return 'Ingresa nuevamente el PIN para confirmar';
            case 'verify':
            default:
                return `Ingresa tu PIN de ${LARGO_PIN} dígitos para continuar`;
        }
    };

    return (
        <div className="pin-input-container">
            <div className="pin-header">
                <h3 className="pin-title">{getTitle()}</h3>
                <p className="pin-subtitle">{getSubtitle()}</p>
            </div>

            <div className="pin-inputs">
                {pin.map((digit, index) => (
                    <input
                        key={index}
                        ref={(el) => { inputRefs.current[index] = el; }}
                        type={showPin ? 'text' : 'password'}
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={1}
                        value={digit}
                        onChange={(e) => handleChange(index, e.target.value)}
                        onKeyDown={(e) => handleKeyDown(index, e)}
                        onPaste={handlePaste}
                        disabled={disabled || isComplete}
                        className={`pin-digit ${digit ? 'filled' : ''} ${error ? 'error' : ''}`}
                        autoComplete="off"
                    />
                ))}
                {showToggle && (
                    <button type="button" className="fm-ver-pin" onClick={() => setShowPin(!showPin)} disabled={disabled}
                        aria-label={showPin ? 'Ocultar PIN' : 'Mostrar PIN'} title={showPin ? 'Ocultar PIN' : 'Mostrar PIN'}>
                        {showPin ? <FiEyeOff size={20} aria-hidden="true" /> : <FiEye size={20} aria-hidden="true" />}
                    </button>
                )}
            </div>

            {error && (
                <div className="pin-error">
                    <FiAlertCircle size={16} />
                    <span>{error}</span>
                </div>
            )}

            {(error || isComplete) && (
                <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={clearPin}
                    style={{ marginTop: 'var(--space-3)' }}
                >
                    Reintentar
                </button>
            )}

            {/* Las mismas casillas con que después se firma (CampoDeFirma). */}
            <style>{`
                .pin-input-container { padding: var(--space-5); text-align: center; border-radius: var(--radius-lg); background: var(--surface-elevated); }
                .pin-title { margin: 0; font-size: var(--text-base); line-height: 24px; font-weight: 500; color: var(--text-primary); }
                .pin-subtitle { margin: 0; font-size: var(--text-sm); line-height: 21px; color: var(--text-secondary); }
                .pin-inputs { display: flex; align-items: center; justify-content: center; gap: 10px; margin-top: var(--space-3); }
                .pin-digit { flex: 0 1 56px; min-width: 0; height: 68px; padding: 0; box-sizing: border-box; border: 2px solid transparent; border-radius: 14px; background: var(--pin-vacia); font-size: 26px; font-weight: 700; text-align: center; color: #fff; caret-color: var(--accent); opacity: 1; transition: background 0.15s, border-color 0.15s, box-shadow 0.15s; }
                .pin-digit.error { border-color: var(--danger-alerta); background: color-mix(in srgb, var(--danger-alerta) 9%, var(--surface-card)); }
                .pin-digit:focus { outline: none; border-color: var(--accent); background: var(--surface-card); box-shadow: 0 0 0 5px var(--accent-tint); }
                .pin-digit.filled { border-color: var(--pin-llena); background: var(--pin-llena); }
                .pin-digit.filled.error { border-color: var(--danger-alerta); }
                .pin-error { display: flex; align-items: center; justify-content: center; gap: var(--space-2); margin-top: var(--space-3); font-size: 13px; color: var(--danger-alerta); }
            `}</style>
        </div>
    );
}
