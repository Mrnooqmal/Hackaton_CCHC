import { useState } from 'react';
import { FiSlash } from 'react-icons/fi';
import { incidentsApi, type Incident } from '../api/client';
import { useToast } from '../context/ToastContext';
import { MAX_MOTIVO_RECLASIFICACION, MIN_MOTIVO_RECLASIFICACION } from '../utils/casos';

interface Props {
    incidente: Incident;
    avisa: boolean;
    onCambio: () => void;
}

export default function RechazarHallazgo({ incidente, avisa, onCambio }: Props) {
    const { toast } = useToast();
    const [abierto, setAbierto] = useState(false);
    const [motivo, setMotivo] = useState('');
    const [trabajando, setTrabajando] = useState(false);
    const [error, setError] = useState('');

    const enviar = async (e: React.FormEvent) => {
        e.preventDefault();
        if (trabajando) return;
        if (motivo.trim().length < MIN_MOTIVO_RECLASIFICACION) {
            setError(`Escribe el motivo del rechazo (al menos ${MIN_MOTIVO_RECLASIFICACION} caracteres).`);
            return;
        }
        setError('');
        setTrabajando(true);
        try {
            const res = await incidentsApi.rechazarHallazgo(incidente.incidentId, motivo.trim());
            if (!res.success) { setError(res.error || 'No se pudo rechazar el reporte.'); return; }
            toast.success('Reporte rechazado');
            onCambio();
        } catch {
            setError('Error de conexión al rechazar el reporte. Intenta de nuevo.');
        } finally {
            setTrabajando(false);
        }
    };

    return (
        <section className="inc-ficha-card" aria-label="Rechazar el reporte">
            <div>
                <h2 className="inc-papeles-titulo">¿No corresponde?</h2>
                <p className="inc-ficha-texto inc-papeles-ayuda">
                    Si lo reportado no es un hallazgo, se rechaza indicando el motivo. No hace falta clasificarlo ni subir fotos.
                </p>
            </div>
            {!abierto ? (
                <div>
                    <button type="button" className="btn btn-secondary" onClick={() => setAbierto(true)}>
                        <FiSlash size={16} /> No corresponde
                    </button>
                </div>
            ) : (
                <form className="inc-papeles-form" onSubmit={enviar}>
                    <div className="form-group">
                        <label className="form-label" htmlFor="rechazar-motivo">Motivo del rechazo</label>
                        <textarea
                            id="rechazar-motivo"
                            autoFocus
                            required
                            aria-invalid={Boolean(error)}
                            aria-describedby="rechazar-ayuda"
                            className="form-input"
                            rows={3}
                            maxLength={MAX_MOTIVO_RECLASIFICACION}
                            placeholder="Por qué no corresponde"
                            value={motivo}
                            disabled={trabajando}
                            onChange={(e) => setMotivo(e.target.value)}
                        />
                        <p className="form-hint" id="rechazar-ayuda">
                            Al menos {MIN_MOTIVO_RECLASIFICACION} caracteres. El caso queda cerrado y no cuenta en las estadísticas.
                            {avisa && ' Si quien lo reportó sigue activo, recibe el motivo en su bandeja.'}
                        </p>
                    </div>
                    {error && <div className="alert alert-danger" role="alert"><div>{error}</div></div>}
                    <div className="inc-medidas-acciones">
                        <button type="submit" className="btn btn-primary" disabled={trabajando}>{trabajando ? 'Rechazando…' : 'Rechazar y cerrar'}</button>
                        <button type="button" className="btn btn-ghost" onClick={() => { setAbierto(false); setError(''); }} disabled={trabajando}>Cancelar</button>
                    </div>
                </form>
            )}
        </section>
    );
}
