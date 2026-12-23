import { SearchInput, Select } from '../ui';
import { SIN_FILTROS, valoresDe, type ElementoPapelera, type FiltrosPapelera as Filtros, type TipoPapelera } from '../../utils/papelera';

const TIPOS = [
    { value: 'todo', label: 'Todos los tipos' },
    { value: 'incidente', label: 'Incidentes' },
    { value: 'documento', label: 'Documentos' },
    { value: 'encuesta', label: 'Encuestas' },
];
const FECHAS = [
    { value: '0', label: 'Cualquier fecha' },
    { value: '1', label: 'Últimas 24 horas' },
    { value: '7', label: 'Últimos 7 días' },
    { value: '30', label: 'Últimos 30 días' },
];

interface Props {
    elementos: ElementoPapelera[];
    filtros: Filtros;
    onChange: (filtros: Filtros) => void;
}

/** Búsqueda y filtros por tipo, obra, persona y fecha. */
export default function FiltrosPapelera({ elementos, filtros, onChange }: Props) {
    const poner = (parte: Partial<Filtros>) => onChange({ ...filtros, ...parte });
    // El valor elegido se sigue ofreciendo aunque ya no quede nada con él.
    const opciones = (todas: string, valores: string[], elegido: string) =>
        [{ value: '', label: todas }, ...[...new Set([...valores, elegido])].filter(Boolean).map((v) => ({ value: v, label: v }))];
    const hayFiltros = JSON.stringify(filtros) !== JSON.stringify(SIN_FILTROS);
    return (
        <div className="pa-filtros">
            <SearchInput value={filtros.texto} placeholder="Buscar en la papelera" maxWidth="100%" onChange={(texto) => poner({ texto })} />
            <div className="pa-chips">
                <Select ariaLabel="Tipo" value={filtros.tipo} options={TIPOS} onChange={(v) => poner({ tipo: v as TipoPapelera | 'todo' })} />
                <Select ariaLabel="Obra" value={filtros.obra} options={opciones('Todas las obras', valoresDe(elementos, 'obra'), filtros.obra)} onChange={(obra) => poner({ obra })} />
                <Select ariaLabel="Eliminado por" value={filtros.por} options={opciones('Cualquier persona', valoresDe(elementos, 'eliminadoPor'), filtros.por)} onChange={(por) => poner({ por })} />
                <Select ariaLabel="Fecha de eliminación" value={String(filtros.dias)} options={FECHAS} onChange={(v) => poner({ dias: Number(v) })} />
                {hayFiltros && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(SIN_FILTROS)}>Limpiar filtros</button>}
            </div>
        </div>
    );
}
