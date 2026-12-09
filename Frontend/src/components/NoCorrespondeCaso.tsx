import { useState } from 'react';
import { FiXCircle } from 'react-icons/fi';
import { incidentsApi } from '../api/client';
import { useToast } from '../context/ToastContext';
import { MAX_MOTIVO_ANULACION } from '../utils/casos';

interface Props {
    incidentId: string;
    nombre: string;
    onCambio: () => void;
}

export default function NoCorrespondeCaso({ incidentId, nombre, onCambio }: Props) {
    const { toast } = useToast();
    const [abierto, setAbierto] = useState(false);
    const [motivo, setMotivo] = useState('');
    const [trabajando, setTrabajando] = useState(false);
    const [error, setError] = useState('');

    const marcar = async (e: React.FormEvent) => {
        e.preventDefault();
        if (trabajando) return;
        if (!motivo.trim()) { setError('Escribe por qué no corresponde.'); return; }
        setError('');
        setTrabajando(true);
        try {
            const res = await incidentsApi.marcarNoCorresponde(incidentId, motivo.trim());
            if (!res.success) { setError(res.error || 'No se pudo marcar el caso.'); return; }
            toast.success('Marcado como no corresponde');
            onCambio();
        } catch {
            setError('Error de conexión al marcar el caso. Intenta de nuevo.');
        } finally {
            setTrabajando(false);
        }
    };

    return (
        <section className="inc-ficha-card" aria-label="No corresponde">
            <div>
                <h2 className="inc-papeles-titulo">¿Este {nombre} no corresponde?</h2>
                <p className="inc-ficha-texto inc-papeles-ayuda">
                    Para reportes que se revisaron y no eran un caso. Queda en el listado como No corresponde, con tu comentario, y no cuenta en los indicadores. Se puede reabrir.
                </p>
            </div>
            {!abierto ? (
                <div>
                    <button type="button" className="btn btn-secondary" onClick={() => setAbierto(true)}>
                        <FiXCircle size={16} /> Marcar como no corresponde
                    </button>
                </div>
            ) : (
                <form className="inc-papeles-form" onSubmit={marcar}>
                    <div className="form-group">
                        <label className="form-label" htmlFor="no-corresponde-motivo">Por qué no corresponde</label>
                        <textarea
                            id="no-corresponde-motivo"
                            className="form-input"
                            rows={3}
                            maxLength={MAX_MOTIVO_ANULACION}
                            value={motivo}
                            disabled={trabajando}
                            onChange={(e) => { setMotivo(e.target.value); setError(''); }}
                        />
                        <p className="form-hint">Quien lo reportó puede leer este comentario.</p>
                    </div>
                    {error && <div className="alert alert-danger" role="alert"><div>{error}</div></div>}
                    <div className="inc-medidas-acciones">
                        <button type="submit" className="btn btn-primary" disabled={trabajando}>{trabajando ? 'Guardando…' : 'Confirmar'}</button>
                        <button type="button" className="btn btn-ghost" onClick={() => { setAbierto(false); setError(''); }} disabled={trabajando}>Cancelar</button>
                    </div>
                </form>
            )}
        </section>
    );
}
