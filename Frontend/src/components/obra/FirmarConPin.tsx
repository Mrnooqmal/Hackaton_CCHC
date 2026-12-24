import { useState } from 'react';
import { mensajeDeError } from '../../api/client';
import { LARGO_PIN } from '../../utils/pin';
import CampoDeFirma from '../firmas/CampoDeFirma';
import { Modal } from '../ui';

/** Confirmar una acción con el PIN de firma. `onFirmar` lanza el error que hay que mostrar. */
export default function FirmarConPin({ titulo, subtitulo, accion, children, onFirmar, onCerrar }: {
    titulo: string;
    subtitulo?: string;
    /** Texto del botón; el mismo que abrió el diálogo. */
    accion: string;
    /** Qué pasa al firmar. */
    children: React.ReactNode;
    onFirmar: (pin: string) => Promise<void>;
    onCerrar: () => void;
}) {
    const [pin, setPin] = useState('');
    const [error, setError] = useState('');
    const [firmando, setFirmando] = useState(false);

    const enviar = async (e: React.FormEvent) => {
        e.preventDefault();
        if (pin.length !== LARGO_PIN || firmando) return;
        setFirmando(true);
        setError('');
        try {
            await onFirmar(pin);
        } catch (err) {
            setError(mensajeDeError(err, 'No se pudo firmar. Revisa tu conexión e inténtalo de nuevo.'));
            setPin('');
            setFirmando(false);
            return;
        }
        onCerrar();
    };

    return (
        <Modal isOpen onClose={onCerrar} title={titulo} subtitle={subtitulo} size="md" className="fm-corto" preventClose={firmando} closeOnOverlay={false}
            footer={(
                <>
                    <button type="button" className="btn btn-secondary" onClick={onCerrar} disabled={firmando}>Cancelar</button>
                    <button type="submit" form="firmar-con-pin" className="btn btn-primary" disabled={pin.length !== LARGO_PIN || firmando}>
                        {firmando ? 'Firmando…' : accion}
                    </button>
                </>
            )}>
            <form id="firmar-con-pin" className="fm" onSubmit={enviar}>
                <p className="fm-texto">{children}</p>
                <CampoDeFirma pin={pin} onChange={(v) => { setPin(v); if (v) setError(''); }} error={error} disabled={firmando} />
            </form>
        </Modal>
    );
}
