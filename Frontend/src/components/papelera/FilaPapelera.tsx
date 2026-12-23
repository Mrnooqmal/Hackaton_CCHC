import { FiEye, FiRotateCcw } from 'react-icons/fi';
import { claveDe, type ElementoPapelera } from '../../utils/papelera';
import { TIPOS, fechaHora } from './tipos';

interface Props {
    elemento: ElementoPapelera;
    marcado: boolean;
    ocupado: boolean;
    onMarcar: (clave: string) => void;
    onAbrir: (elemento: ElementoPapelera) => void;
    onRestaurar: (elemento: ElementoPapelera) => void;
}

/** Una fila de la tabla: el nombre abre el detalle; las acciones van al final. */
export default function FilaPapelera({ elemento: e, marcado, ocupado, onMarcar, onAbrir, onRestaurar }: Props) {
    const { icono: Icono, nombre } = TIPOS[e.tipo];
    return (
        <tr className={marcado ? 'marcada' : undefined}>
            <td className="pa-col-marca">
                <input type="checkbox" checked={marcado} disabled={Boolean(e.bloqueo) || ocupado} aria-label={`Seleccionar ${nombre.toLowerCase()}: ${e.titulo}`} onChange={() => onMarcar(claveDe(e))} />
            </td>
            <td className="pa-col-nombre">
                <button type="button" className="pa-nombre" onClick={() => onAbrir(e)}>
                    <span className={`pa-icono pa-icono-${e.tipo}`}><Icono size={16} aria-hidden="true" /></span>
                    <span className="pa-textos">
                        <span className="pa-titulo">{e.titulo}</span>
                        <span className="pa-sub">{[nombre, e.detalle].filter(Boolean).join(' · ')}</span>
                    </span>
                </button>
            </td>
            <td data-rotulo="Obra">{e.obra || '—'}</td>
            <td data-rotulo="Eliminado por">{e.eliminadoPor}</td>
            <td data-rotulo="Eliminado">{fechaHora(e.eliminadoEn)}</td>
            <td className="pa-col-acciones">
                <button type="button" className="pa-accion" title="Ver detalle" aria-label={`Ver detalle: ${e.titulo}`} onClick={() => onAbrir(e)}><FiEye size={16} /></button>
                {!e.bloqueo && (
                    <button type="button" className="pa-accion" title="Restaurar" aria-label={`Restaurar: ${e.titulo}`} disabled={ocupado} onClick={() => onRestaurar(e)}><FiRotateCcw size={16} /></button>
                )}
            </td>
        </tr>
    );
}
