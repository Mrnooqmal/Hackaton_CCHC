import { useState } from 'react';
import { FiCornerDownRight } from 'react-icons/fi';
import { incidentsApi, type Incident } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { MAX_MOTIVO_RECLASIFICACION, MIN_MOTIVO_RECLASIFICACION, reservadoAlAdministrador } from '../utils/casos';

interface Props {
    incidente: Incident;
    onCambio: () => void;
}

const TIPOS = [
    { valor: 'condicion_subestandar', etiqueta: 'Condición subestándar' },
    { valor: 'accion_subestandar', etiqueta: 'Acción subestándar' },
];

const RESERVADO = {
    gravedad: 'Es un accidente grave o fatal: solo el administrador de la empresa lo puede reclasificar.',
    diat: 'Este caso tiene una DIAT subida: solo el administrador de la empresa lo puede reclasificar.',
};

export default function ReclasificarComoHallazgo({ incidente, onCambio }: Props) {
    const { user } = useAuth();
    const { toast } = useToast();
    const [abierto, setAbierto] = useState(false);
    const [tipo, setTipo] = useState(TIPOS[0].valor);
    const [motivo, setMotivo] = useState('');
    const [trabajando, setTrabajando] = useState(false);
    const [error, setError] = useState('');

    const reserva = reservadoAlAdministrador(incidente);
    const bloqueado = Boolean(reserva) && user?.rol !== 'admin';

    const enviar = async (e: React.FormEvent) => {
        e.preventDefault();
        if (trabajando) return;
        if (motivo.trim().length < MIN_MOTIVO_RECLASIFICACION) {
            setError(`Escribe el motivo de la reclasificación (al menos ${MIN_MOTIVO_RECLASIFICACION} caracteres).`);
            return;
        }
        setError('');
        setTrabajando(true);
        try {
            const res = await incidentsApi.reclasificarComoHallazgo(incidente.incidentId, tipo, motivo.trim());
            if (!res.success) { setError(res.error || 'No se pudo reclasificar el caso.'); return; }
            toast.success('Caso reclasificado como hallazgo y cerrado');
            onCambio();
        } catch {
            setError('Error de conexión al reclasificar el caso. Intenta de nuevo.');
        } finally {
            setTrabajando(false);
        }
    };

    return (
        <section className="inc-ficha-card" aria-label="Reclasificar como hallazgo">
            <div>
                <h2 className="inc-papeles-titulo">¿Se ingresó por error como incidente?</h2>
                <p className="inc-ficha-texto inc-papeles-ayuda">
                    Un caso no se borra. Si no era un incidente, se reclasifica como hallazgo y queda cerrado en el mismo paso.
                    Se conserva el tipo original, quién lo cambió, cuándo y el motivo.
                </p>
            </div>
            {bloqueado && reserva ? (
                <p className="inc-ficha-texto" role="note">{RESERVADO[reserva]}</p>
            ) : !abierto ? (
                <div>
                    <button type="button" className="btn btn-secondary" onClick={() => setAbierto(true)}>
                        <FiCornerDownRight size={16} /> Reclasificar como hallazgo
                    </button>
                </div>
            ) : (
                <form className="inc-papeles-form" onSubmit={enviar}>
                    <div className="form-group">
                        <label className="form-label" htmlFor="reclasificar-tipo">Tipo de hallazgo</label>
                        <select id="reclasificar-tipo" className="form-input" value={tipo} disabled={trabajando} onChange={(e) => setTipo(e.target.value)}>
                            {TIPOS.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
                        </select>
                    </div>
                    <div className="form-group">
                        <label className="form-label" htmlFor="reclasificar-motivo">Motivo de la reclasificación</label>
                        <textarea
                            id="reclasificar-motivo"
                            className="form-input"
                            rows={3}
                            maxLength={MAX_MOTIVO_RECLASIFICACION}
                            placeholder="Por qué no era un incidente"
                            value={motivo}
                            disabled={trabajando}
                            onChange={(e) => setMotivo(e.target.value)}
                        />
                        <p className="form-hint">
                            El caso deja de contar como incidente en las estadísticas y queda cerrado con este motivo. Los avisos que ya se enviaron no se retiran.
                        </p>
                    </div>
                    {error && <div className="alert alert-danger" role="alert"><div>{error}</div></div>}
                    <div className="inc-medidas-acciones">
                        <button type="submit" className="btn btn-primary" disabled={trabajando}>{trabajando ? 'Reclasificando…' : 'Reclasificar y cerrar'}</button>
                        <button type="button" className="btn btn-ghost" onClick={() => { setAbierto(false); setError(''); }} disabled={trabajando}>Cancelar</button>
                    </div>
                </form>
            )}
        </section>
    );
}
