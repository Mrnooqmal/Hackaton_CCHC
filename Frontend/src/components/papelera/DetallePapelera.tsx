import { FiExternalLink, FiRotateCcw } from 'react-icons/fi';
import { Link } from 'react-router-dom';
import { Drawer } from '../ui';
import type { ElementoPapelera } from '../../utils/papelera';
import { TIPOS, fechaHora } from './tipos';
import ContenidoPapelera from './ContenidoPapelera';

interface Props {
    elemento: ElementoPapelera | null;
    ocupado: boolean;
    abriendo: boolean;
    error: string;
    onCerrar: () => void;
    onRestaurar: (elemento: ElementoPapelera) => void;
    onVerArchivo: (elemento: ElementoPapelera) => void;
}

/** Panel lateral con todo lo que se sabe del elemento, sin salir de la lista. */
export default function DetallePapelera({ elemento: e, ocupado, abriendo, error, onCerrar, onRestaurar, onVerArchivo }: Props) {
    // El panel se cierra con `isOpen`, para que devuelva el foco a donde estaba.
    if (!e) return <Drawer isOpen={false} onClose={onCerrar} title="">{null}</Drawer>;
    const datos = [
        ['Tipo', [TIPOS[e.tipo].nombre, e.detalle].filter(Boolean).join(' · ')],
        ['Obra', e.obra || 'Sin obra'],
        ['Eliminado por', e.eliminadoPor],
        ['Eliminado el', fechaHora(e.eliminadoEn)],
        ...(e.motivo ? [['Motivo', e.motivo]] : []),
    ];
    return (
        <Drawer isOpen onClose={onCerrar} title={TIPOS[e.tipo].nombre} subtitle="En la papelera" width={420}
            footer={!e.bloqueo && (
                <button type="button" className="btn btn-primary" disabled={ocupado} onClick={() => onRestaurar(e)}>
                    <FiRotateCcw size={14} /> Restaurar
                </button>
            )}>
            <p className="pa-detalle-titulo">{e.titulo}</p>
            <dl className="pa-detalle">
                {datos.map(([rotulo, valor]) => (
                    <div key={rotulo}><dt>{rotulo}</dt><dd>{valor}</dd></div>
                ))}
            </dl>
            {e.bloqueo && <p className="me-field-hint" role="note">{e.bloqueo}</p>}
            {e.tipo === 'incidente' && (
                <Link to={`/incidents/${e.id}`} className="btn btn-secondary"><FiExternalLink size={14} /> Abrir el caso completo</Link>
            )}
            {e.tipo !== 'incidente' && <ContenidoPapelera key={e.id} tipo={e.tipo} id={e.id} />}
            {e.tipo === 'documento' && e.tieneArchivo && (
                <button type="button" className="btn btn-secondary" disabled={abriendo} onClick={() => onVerArchivo(e)}><FiExternalLink size={14} /> {abriendo ? 'Abriendo…' : 'Ver el archivo'}</button>
            )}
            {error && <p className="me-field-hint" role="alert">{error}</p>}
        </Drawer>
    );
}
