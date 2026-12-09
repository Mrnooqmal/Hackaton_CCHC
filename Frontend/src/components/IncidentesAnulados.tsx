import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiShield, FiSlash, FiZap } from 'react-icons/fi';
import { incidentsApi, type CasoAnulado } from '../api/incidents.api';
import { IncidentesSkeleton } from './ui';
import { fechaCorta } from '../utils/papeles';

const TIPOS: Record<CasoAnulado['tipo'], string> = {
    accidente: 'Accidente',
    incidente: 'Incidente',
    condicion_subestandar: 'Condición subestándar',
    accion_subestandar: 'Acción subestándar',
};

const diaDe = (iso: string) => new Date(iso).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' });

export default function IncidentesAnulados({ obraId }: { obraId: string }) {
    const [cargado, setCargado] = useState<{ obraId: string; casos: CasoAnulado[]; error: string } | null>(null);

    useEffect(() => {
        let cancelado = false;
        incidentsApi.listarAnulados(obraId).then((res) => {
            if (cancelado) return;
            setCargado({ obraId, casos: res.data || [], error: res.success ? '' : (res.error || 'No se pudieron cargar los reportes anulados.') });
        }).catch(() => {
            if (!cancelado) setCargado({ obraId, casos: [], error: 'Error de conexión al cargar los reportes anulados.' });
        });
        return () => { cancelado = true; };
    }, [obraId]);

    if (!cargado || cargado.obraId !== obraId) return <div className="card"><IncidentesSkeleton /></div>;
    if (cargado.error) return <div className="alert alert-danger" role="alert"><div>{cargado.error}</div></div>;

    return (
        <div className="card">
            <div className="incident-list">
                {cargado.casos.length === 0 ? (
                    <div style={{ padding: 'var(--space-10)', textAlign: 'center', color: 'var(--text-muted)' }}>
                        <FiSlash size={36} style={{ margin: '0 auto var(--space-3)', opacity: 0.25, display: 'block' }} />
                        <p style={{ fontWeight: 500 }}>Sin reportes anulados</p>
                    </div>
                ) : cargado.casos.map((caso) => (
                    <Link key={caso.incidentId} to={`/incidents/${caso.incidentId}`} className="incident-row" style={{ textDecoration: 'none', color: 'inherit' }}>
                        <span className="incident-row-icon inc-icon-neutro">
                            {caso.clasificacion === 'hallazgo' ? <FiShield size={17} /> : <FiZap size={17} />}
                        </span>
                        <div className="incident-row-body">
                            <div className="incident-row-eyebrow">{TIPOS[caso.tipo] || caso.tipo}<span className="dot">·</span>{fechaCorta(String(caso.fecha || '').slice(0, 10))}</div>
                            <p className="incident-row-desc">{caso.descripcion || 'Sin descripción registrada'}</p>
                            {caso.motivo && <p className="incident-row-desc">Motivo: {caso.motivo}</p>}
                            <div className="incident-row-meta">
                                <span>Anulado el {diaDe(caso.anuladoEl)}{caso.anuladoPorNombre ? ` por ${caso.anuladoPorNombre}` : ''}</span>
                            </div>
                        </div>
                        <div className="incident-row-status">
                            <span className="badge badge-neutral"><FiSlash size={11} /> Anulado</span>
                        </div>
                    </Link>
                ))}
            </div>
        </div>
    );
}
