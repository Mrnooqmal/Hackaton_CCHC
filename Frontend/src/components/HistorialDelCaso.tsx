import type { HechoDelCaso } from '../api/incidents.api';

const ACCIONES: Record<HechoDelCaso['accion'], string> = {
    reportado: 'Reportado',
    clasificado: 'Clasificado',
    cerrado: 'Cerrado',
    no_corresponde: 'Marcado como no corresponde',
    reabierto: 'Reabierto',
    anulado: 'Anulado',
};

const TIPOS: Record<string, string> = {
    accidente: 'Accidente',
    incidente: 'Incidente',
    condicion_subestandar: 'Hallazgo: condición subestándar',
    accion_subestandar: 'Hallazgo: acción subestándar',
};

const cuando = (iso: string) => new Date(iso).toLocaleString('es-CL', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function HistorialDelCaso({ hechos }: { hechos: HechoDelCaso[] }) {
    if (hechos.length === 0) return null;
    return (
        <section className="inc-ficha-card" aria-label="Historial del caso">
            <h2 className="inc-papeles-titulo">Historial del caso</h2>
            <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
                {hechos.map((h) => (
                    <li key={`${h.accion}-${h.el}`} style={{ borderLeft: '2px solid var(--surface-border)', paddingLeft: 'var(--space-3)' }}>
                        <p className="inc-ficha-texto"><strong>{ACCIONES[h.accion]}</strong>{h.porNombre ? ` por ${h.porNombre}` : ''}</p>
                        {h.detalle && <p className="inc-ficha-texto">{h.accion === 'clasificado' ? TIPOS[h.detalle] || h.detalle : h.detalle}</p>}
                        <p className="inc-ficha-texto inc-papeles-ayuda">{cuando(h.el)}</p>
                    </li>
                ))}
            </ol>
        </section>
    );
}
