import { useMemo, useState } from 'react';
import { FiChevronRight, FiClipboard, FiFileText, FiFilter, FiUsers } from 'react-icons/fi';
import SinConexion from '../SinConexion';
import { SearchInput, Select } from '../ui';
import { mesDe } from '../../utils/encuestas';
import {
    claseDeFirma, estadoDeFirma, etiquetaTipo, etiquetaVer, fechaDeFirma, tipoPreciso, tituloDeFirma,
    type FirmaDelHistorial, type LoFirmado,
} from '../../utils/loFirmado';
import { MsigHistorialSkeleton } from './FirmasSkeleton';

const TANDA = 12;

/** Neutros: el color queda para el estado. */
const ICONO = { documento: FiFileText, encuesta: FiClipboard, actividad: FiUsers };

const diaDe = (valor: string) => {
    const d = new Date(valor);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-CL', { day: 'numeric', timeZone: 'America/Santiago' });
};

interface HistorialFirmasProps {
    historial: FirmaDelHistorial[];
    loading: boolean;
    /** Sin señal y sin nada cargado: no se afirma que esté vacío. */
    sinDatos: boolean;
    /** Lo que esta persona puede volver a ver de una firma. */
    visibles: (item: FirmaDelHistorial) => LoFirmado[];
    onAbrir: (item: FirmaDelHistorial) => void;
    onVer: (firmado: LoFirmado, item: FirmaDelHistorial) => void;
}

/**
 * El historial: el mes al margen y, dentro, las firmas del más nuevo al más
 * antiguo. Es para consultar, no para actuar: un ícono que dice qué es, el título
 * y una línea. El día se escribe una vez; la raya parte en el día cuando cambia,
 * y en el ícono entre las firmas de un mismo día.
 * "Válida" es lo esperado y no se escribe: solo se marca la excepción.
 *
 * La fila abre el detalle; "Ver" va directo a lo que se firmó.
 */
export default function HistorialFirmas({ historial, loading, sinDatos, visibles, onAbrir, onVer }: HistorialFirmasProps) {
    const [busqueda, setBusqueda] = useState('');
    const [tipo, setTipo] = useState('');
    const [cuantas, setCuantas] = useState(TANDA);

    const tipos = useMemo(
        () => [...new Map(historial.map(({ firma }) => [firma.requestTipo || '', etiquetaTipo(firma)]))]
            .map(([value, label]) => ({ value, label })),
        [historial],
    );

    const filtradas = useMemo(() => {
        const q = busqueda.trim().toLowerCase();
        return historial.filter((item) => {
            if (tipo && item.firma.requestTipo !== tipo) return false;
            return !q || [tituloDeFirma(item), item.firma.solicitanteNombre].some((t) => (t || '').toLowerCase().includes(q));
        });
    }, [historial, busqueda, tipo]);

    if (loading) return <MsigHistorialSkeleton />;
    if (historial.length === 0 && sinDatos) return <SinConexion detalle="Tu historial se carga cuando vuelva la señal." />;
    if (historial.length === 0) {
        return (
            <div className="empty-state" style={{ padding: 'var(--space-16)' }}>
                <div className="empty-state-icon"><FiFileText size={40} style={{ color: 'var(--text-muted)' }} /></div>
                <h3 className="empty-state-title">Sin historial</h3>
                <p className="empty-state-description">Lo que firmes queda aquí, con su comprobante y el documento que firmaste.</p>
            </div>
        );
    }

    const enPantalla = filtradas.slice(0, cuantas);
    // Vienen de la más nueva a la más antigua: las de un mismo mes están juntas.
    const meses = [...new Set(enPantalla.map(({ firma }) => mesDe(fechaDeFirma(firma))))];

    return (
        <div className="msig-hist">
            <div className="msig-hist-barra">
                <SearchInput
                    value={busqueda}
                    onChange={(v) => { setBusqueda(v); setCuantas(TANDA); }}
                    placeholder="Buscar por documento o solicitante…"
                    maxWidth="340px"
                />
                {tipos.length > 1 && (
                    <Select
                        value={tipo}
                        onChange={(v) => { setTipo(v); setCuantas(TANDA); }}
                        options={[{ value: '', label: 'Todos los tipos' }, ...tipos.filter((t) => t.value)]}
                        leadingIcon={<FiFilter size={14} />}
                        ariaLabel="Filtrar por tipo de documento"
                        className="msig-hist-filtro"
                    />
                )}
            </div>

            {filtradas.length === 0 && (
                <p className="msig-hist-nada">Ninguna firma coincide con la búsqueda.</p>
            )}

            {meses.map((mes) => (
                <section key={mes} className="survey-tramo" aria-label={mes}>
                    <h2>{mes}</h2>
                    <ul className="msig-lista">
                        {enPantalla.filter(({ firma }) => mesDe(fechaDeFirma(firma)) === mes).map((item, i, delMes) => {
                            const dia = diaDe(fechaDeFirma(item.firma));
                            return (
                                <Fila
                                    key={item.firma.signatureId}
                                    item={item}
                                    dia={dia}
                                    mismoDia={i > 0 && diaDe(fechaDeFirma(delMes[i - 1].firma)) === dia}
                                    firmado={visibles(item)}
                                    onAbrir={onAbrir}
                                    onVer={onVer}
                                />
                            );
                        })}
                    </ul>
                </section>
            ))}

            {cuantas < filtradas.length && (
                <div className="msig-hist-mas">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCuantas((n) => n + TANDA)}>
                        Mostrar más
                    </button>
                    <span>{enPantalla.length} de {filtradas.length} firmas</span>
                </div>
            )}
        </div>
    );
}

function Fila({ item, dia, mismoDia, firmado, onAbrir, onVer }: {
    item: FirmaDelHistorial;
    dia: string;
    /** El día ya está escrito en la fila de arriba: aquí queda solo para el lector de pantalla. */
    mismoDia: boolean;
    firmado: LoFirmado[];
} & Pick<HistorialFirmasProps, 'onAbrir' | 'onVer'>) {
    const { firma } = item;
    const titulo = tituloDeFirma(item);
    const tipo = tipoPreciso(firma);
    const estado = estadoDeFirma(firma);
    const Icono = ICONO[claseDeFirma(item)];
    const ver = firmado.length === 1 ? etiquetaVer(firmado[0]) : `Ver ${firmado.length} documentos`;
    const datos = [tipo !== titulo && tipo, firma.solicitanteNombre && `Solicitó ${firma.solicitanteNombre}`].filter(Boolean).join(' · ');
    return (
        <li className={mismoDia ? 'msig-fila is-mismo-dia' : 'msig-fila'}>
            <time className="msig-fila-dia" dateTime={fechaDeFirma(firma)}>
                <span className={mismoDia ? 'fm-sr' : undefined}>{dia}</span>
            </time>
            <Icono size={18} className="msig-fila-icono" aria-hidden="true" />
            <div className="msig-fila-texto">
                {/* El botón cubre la fila entera (::after): un solo blanco grande para el detalle. */}
                <button type="button" className="msig-fila-abrir" onClick={() => onAbrir(item)}>{titulo}</button>
                <p>
                    {estado.tono !== 'ok' && <span className={`msig-estado is-${estado.tono}`}>{estado.corto}</span>}
                    {estado.tono !== 'ok' && datos && ' · '}
                    {datos}
                </p>
            </div>
            {firmado.length > 0 && (
                <button
                    type="button"
                    className="msig-fila-ver"
                    aria-label={`${ver}: ${titulo}`}
                    // Con varios adjuntos, se elige cuál en el detalle.
                    onClick={() => (firmado.length === 1 ? onVer(firmado[0], item) : onAbrir(item))}
                >
                    Ver
                </button>
            )}
            <FiChevronRight size={16} className="msig-fila-flecha" aria-hidden="true" />
        </li>
    );
}
