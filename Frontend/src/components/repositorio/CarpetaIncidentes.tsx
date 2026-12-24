import { useState } from 'react';
import { FiAlertTriangle } from 'react-icons/fi';
import type { CasosDeLaObraCargados } from '../../hooks/useCasosDeLaObra';
import { filtrarPorClase, type FiltroDeCasos } from '../../utils/casosDelRepositorio';
import { LoadingSpinner, SegmentedControl } from '../ui';
import ListaDeCasos from './ListaDeCasos';

const VACIO: Record<FiltroDeCasos, string> = {
    todos: 'Esta obra no tiene casos de incidentes, accidentes ni hallazgos.',
    incidente: 'Esta obra no tiene casos de incidentes ni accidentes.',
    hallazgo: 'Esta obra no tiene hallazgos.',
};

export default function CarpetaIncidentes({ casos, cargando, error, recargar }: CasosDeLaObraCargados) {
    const [filtro, setFiltro] = useState<FiltroDeCasos>('todos');

    if (cargando) return <LoadingSpinner label="Cargando casos…" />;

    if (error) {
        return (
            <div className="alert alert-danger" role="alert">
                <div>{error}</div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={recargar}>Reintentar</button>
            </div>
        );
    }

    const visibles = filtrarPorClase(casos, filtro);
    const cuantos = (f: FiltroDeCasos) => filtrarPorClase(casos, f).length;

    return (
        <>
            <div className="ds44-filtros" style={{ marginBottom: 'var(--space-4)' }}>
                <SegmentedControl
                    fullWidth={false}
                    ariaLabel="Clase de caso"
                    value={filtro}
                    onChange={(v) => setFiltro(v as FiltroDeCasos)}
                    options={[
                        { value: 'todos', label: `Todos (${cuantos('todos')})` },
                        { value: 'incidente', label: `Incidentes (${cuantos('incidente')})` },
                        { value: 'hallazgo', label: `Hallazgos (${cuantos('hallazgo')})` },
                    ]}
                />
            </div>
            {visibles.length === 0 ? (
                <div className="repo-empty">
                    <div className="repo-empty-icon"><FiAlertTriangle size={32} /></div>
                    <h3>Sin casos</h3>
                    <p>{VACIO[filtro]}</p>
                </div>
            ) : (
                <ListaDeCasos casos={visibles} />
            )}
        </>
    );
}
