import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiTrash2 } from 'react-icons/fi';
import { incidentsApi, type Incident } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { MAX_MOTIVO_RECLASIFICACION, MIN_MOTIVO_RECLASIFICACION } from '../utils/casos';
import { Modal } from './ui';

export default function EliminarCaso({ incidente }: { incidente: Incident }) {
    const { user } = useAuth();
    const { toast } = useToast();
    const navigate = useNavigate();
    const [abierto, setAbierto] = useState(false);
    const [motivo, setMotivo] = useState('');
    const [password, setPassword] = useState('');
    const [trabajando, setTrabajando] = useState(false);
    const [error, setError] = useState('');

    const bloqueado = Boolean(incidente.eliminacionReservada) && user?.rol !== 'admin';

    // Cerrar descarta lo escrito: la contraseña no queda en memoria del formulario.
    const cerrar = () => { setAbierto(false); setMotivo(''); setPassword(''); setError(''); };

    const enviar = async (e: React.FormEvent) => {
        e.preventDefault();
        if (trabajando) return;
        if (motivo.trim().length < MIN_MOTIVO_RECLASIFICACION) {
            setError(`Escribe el motivo de la eliminación (al menos ${MIN_MOTIVO_RECLASIFICACION} caracteres).`);
            return;
        }
        if (!password) {
            setError('Escribe tu contraseña para confirmar la eliminación.');
            return;
        }
        setError('');
        setTrabajando(true);
        try {
            const res = await incidentsApi.eliminar(incidente.incidentId, motivo.trim(), password);
            if (!res.success) { setError(res.error || 'No se pudo eliminar el caso.'); return; }
            toast.success('Caso enviado a la papelera');
            navigate('/incidents', { replace: true });
        } catch {
            setError('Error de conexión al eliminar el caso. Intenta de nuevo.');
        } finally {
            setTrabajando(false);
        }
    };

    return (
        <section className="inc-ficha-card" aria-label="Eliminar caso">
            <div>
                <h2 className="inc-papeles-titulo">Eliminar este caso</h2>
                <p className="inc-ficha-texto inc-papeles-ayuda">
                    Deja de verse y de contar en las estadísticas. No se borra: queda en la papelera de Mi Empresa y se puede restaurar.
                </p>
            </div>
            {bloqueado ? (
                <p className="inc-ficha-texto" role="note">Es o fue un accidente grave o fatal, o tuvo DIAT: solo el administrador de la empresa lo puede eliminar.</p>
            ) : (
                <div>
                    <button type="button" className="btn btn-secondary" onClick={() => setAbierto(true)}>
                        <FiTrash2 size={16} /> Eliminar caso
                    </button>
                </div>
            )}
            {abierto && (
                <Modal isOpen onClose={cerrar} title="Eliminar caso" subtitle="Irá a la papelera de Mi Empresa"
                    preventClose={trabajando} closeOnOverlay={false}
                    footer={
                        <>
                            <button type="button" className="btn btn-secondary" onClick={cerrar} disabled={trabajando}>Cancelar</button>
                            <button type="submit" form="eliminar-caso" className="btn btn-danger" disabled={trabajando}>{trabajando ? 'Eliminando…' : 'Enviar a la papelera'}</button>
                        </>
                    }>
                    <form id="eliminar-caso" onSubmit={enviar}>
                        <div className="form-group">
                            <label className="form-label" htmlFor="eliminar-motivo">Motivo de la eliminación</label>
                            <textarea
                                id="eliminar-motivo"
                                autoFocus
                                className="form-input"
                                rows={3}
                                maxLength={MAX_MOTIVO_RECLASIFICACION}
                                placeholder="Por qué se elimina"
                                value={motivo}
                                disabled={trabajando}
                                onChange={(e) => setMotivo(e.target.value)}
                            />
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="eliminar-password">Tu contraseña</label>
                            <input
                                id="eliminar-password"
                                type="password"
                                className="form-input"
                                autoComplete="current-password"
                                value={password}
                                disabled={trabajando}
                                onChange={(e) => setPassword(e.target.value)}
                            />
                            <p className="form-hint">Con tres contraseñas erradas en 15 minutos se cierran tus sesiones.</p>
                        </div>
                        {error && <div className="alert alert-danger" role="alert"><div>{error}</div></div>}
                    </form>
                </Modal>
            )}
        </section>
    );
}
