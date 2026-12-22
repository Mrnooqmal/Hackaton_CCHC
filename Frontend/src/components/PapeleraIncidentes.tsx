import { useCallback, useEffect, useState } from 'react';
import { FiEye, FiRotateCcw } from 'react-icons/fi';
import { Link } from 'react-router-dom';
import { AlertBanner } from './ui';
import { incidentsApi, type IncidenteEliminado } from '../api/incidents.api';
import { useObraContext } from '../context/ObraContext';
import { ETIQUETA_TIPO } from '../utils/etiquetaTipoCaso';
import { fechaCorta } from '../utils/papeles';
import { useToast } from '../context/ToastContext';
import { mensajeDeError } from '../api/client';
import type { PersonaResponse } from '../api/types';

const TZ = 'America/Santiago';
const fechaHora = (iso?: string) => (iso ? new Date(iso).toLocaleString('es-CL', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' }) : '—');

export default function PapeleraIncidentes({ personas }: { personas: PersonaResponse[] }) {
    const { toast } = useToast();
    const [casos, setCasos] = useState<IncidenteEliminado[]>([]);
    const { obras } = useObraContext();
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState('');
    const [errorDeCarga, setErrorDeCarga] = useState('');
    const [restaurando, setRestaurando] = useState('');

    const cargar = useCallback(async () => {
        try {
            const res = await incidentsApi.getPapelera();
            if (res.success && res.data) { setCasos(res.data.incidents); setErrorDeCarga(''); }
            else setErrorDeCarga(res.error || 'No se pudo cargar la papelera.');
        } catch (err) {
            setErrorDeCarga(mensajeDeError(err, 'No se pudo cargar la papelera.'));
        } finally {
            setCargando(false);
        }
    }, []);

    useEffect(() => { cargar(); }, [cargar]);
    const nombreDe = (id: string) => {
        const p = personas.find((x) => x.personaId === id);
        return p ? [p.nombre, p.apellido].filter(Boolean).join(' ') : 'persona no identificada';
    };

    const restaurar = async (id: string) => {
        setRestaurando(id);
        setError('');
        try {
            const res = await incidentsApi.restaurar(id);
            if (!res.success) { setError(res.error || 'No se pudo restaurar el caso.'); await cargar(); return; }
            toast.success('Caso restaurado');
            await cargar();
        } catch (err) {
            setError(mensajeDeError(err, 'No se pudo restaurar el caso.'));
        } finally {
            setRestaurando('');
        }
    };

    return (
        <div className="me-panel">
            {error && <AlertBanner variant="error" message={error} onDismiss={() => setError('')} />}
            <section className="me-section">
                <div className="me-section-head">
                    <h3 className="me-section-title">Papelera de incidentes</h3>
                    <p className="me-section-hint">
                        Casos eliminados. No se ven en Incidentes ni cuentan en las estadísticas, y al restaurarlos vuelven como estaban.
                    </p>
                </div>
                <div className="me-section-body">
                    {cargando ? (
                        <p className="me-field-hint">Cargando…</p>
                    ) : errorDeCarga ? (
                        <div className="alert alert-danger" role="alert">
                            <div>{errorDeCarga}</div>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setCargando(true); cargar(); }}>Reintentar</button>
                        </div>
                    ) : casos.length === 0 ? (
                        <p className="me-field-hint">La papelera está vacía.</p>
                    ) : (
                        <ul className="pi-lista">
                            {casos.map((c) => (
                                <li key={c.incidentId} className="pi-caso">
                                    <div className="pi-datos">
                                        <strong>{ETIQUETA_TIPO[c.tipo as keyof typeof ETIQUETA_TIPO] || 'Caso'} · {obras.find((o) => o.obraId === c.obraId)?.nombre || 'Sin obra'} · {c.fecha ? fechaCorta(c.fecha.slice(0, 10)) : '—'}</strong>
                                        {c.descripcion && <span>{c.descripcion}</span>}
                                        <span className="me-field-hint">
                                            Eliminado el {fechaHora(c.eliminado.en)} por {nombreDe(c.eliminado.por)}
                                            {c.motivoEliminacion ? `. Motivo: ${c.motivoEliminacion}` : ''}
                                        </span>
                                    </div>
                                    <div className="pi-acciones">
                                    <Link to={`/incidents/${c.incidentId}`} className="btn btn-ghost btn-sm" aria-label={`Ver caso: ${c.descripcion || c.incidentId}`}>
                                        <FiEye size={14} /> Ver caso
                                    </Link>
                                    {c.restriccion ? (
                                        <span className="me-field-hint">{c.restriccion === 'reservado' ? 'Solo el administrador lo puede restaurar' : 'Anonimizado: no se restaura'}</span>
                                    ) : <button type="button" className="btn btn-secondary btn-sm" aria-label={`Restaurar caso: ${c.descripcion || c.incidentId}`} disabled={Boolean(restaurando)} onClick={() => restaurar(c.incidentId)}>
                                        <FiRotateCcw size={14} /> {restaurando === c.incidentId ? 'Restaurando…' : 'Restaurar'}
                                    </button>}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </section>
            <style>{`
                .pi-lista { list-style: none; margin: 0; padding: 0; }
                .pi-caso { display: flex; gap: var(--space-4); align-items: flex-start; justify-content: space-between; padding: var(--space-3) 0; border-top: 1px solid var(--surface-border); flex-wrap: wrap; }
                .pi-caso:first-child { border-top: 0; }
                .pi-acciones { display: flex; gap: var(--space-2); flex-wrap: wrap; }
                .pi-datos { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1 1 260px; overflow-wrap: anywhere; }
            `}</style>
        </div>
    );
}
