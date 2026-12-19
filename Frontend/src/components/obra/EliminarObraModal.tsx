import { useState } from 'react';
import { Modal, AlertBanner } from '../ui';
import PinCasillas from '../PinCasillas';
import { obrasApi } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { LARGO_PIN } from '../../utils/pin';

/** Espejo de `fraseParaEliminar` en Backend/handlers/obras-module/handler.js. */
const fraseParaEliminar = (nombre: string) => `Confirmo que deseo eliminar la obra ${nombre}`;
const limpia = (t: string) => t.normalize('NFC').replace(/\s+/g, ' ').trim();

/**
 * Eliminar una obra, en dos pasos: escribir la frase y después el PIN de firma.
 * Se monta al abrirse, así que siempre parte de cero.
 */
export default function EliminarObraModal({ obra, onClose, onEliminada }: {
    obra: { obraId: string; nombre: string };
    onClose: () => void;
    onEliminada: () => void;
}) {
    const { toast } = useToast();
    const [paso, setPaso] = useState<'frase' | 'pin'>('frase');
    const [texto, setTexto] = useState('');
    const [pin, setPin] = useState('');
    const [error, setError] = useState('');
    const [enviando, setEnviando] = useState(false);

    const frase = fraseParaEliminar(obra.nombre);
    const coincide = limpia(texto) === limpia(frase);
    const listo = paso === 'frase' ? coincide : pin.length === LARGO_PIN;

    const enviar = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!listo || enviando) return;
        if (paso === 'frase') { setPaso('pin'); return; }
        setEnviando(true); setError('');
        try {
            const res = await obrasApi.eliminar(obra.obraId, { confirmacion: texto, pin });
            if (res.success) {
                toast.success(`Obra "${obra.nombre}" eliminada.`);
                onEliminada();
                return;
            }
            setError(res.error || 'No se pudo eliminar la obra. Inténtalo de nuevo.');
        } catch {
            setError('No se pudo eliminar la obra. Revisa tu conexión e inténtalo de nuevo.');
        }
        setPin('');
        setEnviando(false);
    };

    return (
        <Modal isOpen onClose={onClose} title="Eliminar obra" subtitle={`Paso ${paso === 'frase' ? 1 : 2} de 2`}
            preventClose={enviando} closeOnOverlay={false}
            footer={
                <>
                    <button type="button" className="btn btn-secondary" onClick={onClose} disabled={enviando}>Cancelar</button>
                    <button type="submit" form="eliminar-obra" className={`btn ${paso === 'frase' ? 'btn-primary' : 'btn-danger'}`}
                        disabled={!listo || enviando}>
                        {enviando ? <div className="spinner" /> : paso === 'frase' ? 'Continuar' : 'Eliminar obra'}
                    </button>
                </>
            }>
            <form id="eliminar-obra" onSubmit={enviar}>
                {paso === 'frase' ? (
                    <>
                        <p style={{ margin: '0 0 var(--space-3)', lineHeight: 1.55 }}>
                            <strong>{obra.nombre}</strong> dejará de aparecer en la plataforma y su equipo quedará sin
                            asignación a ella. No podrás recuperarla desde aquí.
                        </p>
                        <p style={{ margin: '0 0 var(--space-5)', lineHeight: 1.55, color: 'var(--text-secondary)' }}>
                            Los documentos firmados y los incidentes se conservan como respaldo legal.
                        </p>
                        <label className="form-label" htmlFor="eliminar-obra-frase">Escribe esta frase para continuar</label>
                        <p id="eliminar-obra-ejemplo" style={{ margin: '0 0 var(--space-2)', fontWeight: 600, overflowWrap: 'anywhere' }}>{frase}</p>
                        <input id="eliminar-obra-frase" className="form-input" value={texto} autoFocus autoComplete="off"
                            aria-describedby="eliminar-obra-ejemplo" onChange={(e) => setTexto(e.target.value)} />
                    </>
                ) : (
                    <>
                        <p style={{ margin: 0, textAlign: 'center', lineHeight: 1.55 }}>
                            Ingresa tu PIN de firma para eliminar <strong>{obra.nombre}</strong>.
                        </p>
                        <PinCasillas id="eliminar-obra-pin" value={pin} autoFocus disabled={enviando} error={!!error && !pin}
                            onChange={(v) => { setPin(v); if (v) setError(''); }} />
                        {error && <div style={{ marginTop: 'var(--space-5)' }}><AlertBanner variant="error" message={error} /></div>}
                    </>
                )}
            </form>
        </Modal>
    );
}
