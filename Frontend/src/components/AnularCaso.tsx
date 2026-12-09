import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiSlash } from 'react-icons/fi';
import { incidentsApi } from '../api/client';
import { useToast } from '../context/ToastContext';
import { MAX_MOTIVO_ANULACION } from '../utils/casos';

interface Props {
    incidentId: string;
    nombre: string;
}

export default function AnularCaso({ incidentId, nombre }: Props) {
    const { toast } = useToast();
    const navigate = useNavigate();
    const [abierto, setAbierto] = useState(false);
    const [motivo, setMotivo] = useState('');
    const [trabajando, setTrabajando] = useState(false);
    const [error, setError] = useState('');

    const anular = async (e: React.FormEvent) => {
        e.preventDefault();
        if (trabajando) return;
        if (!motivo.trim()) { setError('Escribe el motivo para anularlo.'); return; }
        setError('');
        setTrabajando(true);
        try {
            const res = await incidentsApi.anularCaso(incidentId, motivo.trim());
            if (!res.success) { setError(res.error || 'No se pudo anular el reporte.'); return; }
            toast.success('Reporte anulado');
            navigate('/incidents', { replace: true });
        } catch {
            setError('Error de conexión al anular el reporte. Intenta de nuevo.');
        } finally {
            setTrabajando(false);
        }
    };

    return (
        <section className="inc-ficha-card" aria-label="Anular el reporte">
            <div>
                <h2 className="inc-papeles-titulo">Anular este {nombre}</h2>
                <p className="inc-ficha-texto inc-papeles-ayuda">
                    Solo para reportes creados por error o de prueba. Sale del listado, el repositorio y los indicadores, queda en la pestaña Anulados y no se puede deshacer desde la plataforma.
                </p>
            </div>
            {!abierto ? (
                <div>
                    <button type="button" className="btn btn-secondary" onClick={() => setAbierto(true)}>
                        <FiSlash size={16} /> Anular reporte
                    </button>
                </div>
            ) : (
                <form className="inc-papeles-form" onSubmit={anular}>
                    <div className="form-group">
                        <label className="form-label" htmlFor="anular-motivo">Motivo para anularlo</label>
                        <textarea
                            id="anular-motivo"
                            className="form-input"
                            rows={3}
                            maxLength={MAX_MOTIVO_ANULACION}
                            value={motivo}
                            disabled={trabajando}
                            onChange={(e) => { setMotivo(e.target.value); setError(''); }}
                        />
                        <p className="form-hint">El reporte se conserva con este motivo, quién lo anuló y cuándo.</p>
                    </div>
                    {error && <div className="alert alert-danger" role="alert"><div>{error}</div></div>}
                    <div className="inc-medidas-acciones">
                        <button type="submit" className="btn btn-danger" disabled={trabajando}>{trabajando ? 'Anulando…' : 'Confirmar anulación'}</button>
                        <button type="button" className="btn btn-ghost" onClick={() => { setAbierto(false); setError(''); }} disabled={trabajando}>Cancelar</button>
                    </div>
                </form>
            )}
        </section>
    );
}
