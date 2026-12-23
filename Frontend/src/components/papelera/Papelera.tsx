import { useEffect, useRef, useState } from 'react';
import { FiArrowDown, FiArrowUp, FiRotateCcw, FiTrash2, FiX } from 'react-icons/fi';
import { AlertBanner, EmptyState } from '../ui';
import { papeleraApi } from '../../api/papelera.api';
import type { PersonaResponse } from '../../api/types';
import { useToast } from '../../context/ToastContext';
import { SIN_FILTROS, agrupar, claveDe, filtrar, type ElementoPapelera, type FiltrosPapelera as Filtros } from '../../utils/papelera';
import DocumentPreviewModal from '../DocumentPreviewModal';
import DetallePapelera from './DetallePapelera';
import FiltrosPapelera from './FiltrosPapelera';
import FilaPapelera from './FilaPapelera';
import { usePapelera } from './usePapelera';
import './papelera.css';

const POR_PAGINA = 25;

export default function Papelera({ personas }: { personas: PersonaResponse[] }) {
    const { toast } = useToast();
    const { elementos, cargando, errorDeCarga, cargar, restaurar } = usePapelera(personas);
    const [filtros, setFiltros] = useState<Filtros>(SIN_FILTROS);
    const [abierto, setAbierto] = useState<ElementoPapelera | null>(null);
    const [archivo, setArchivo] = useState<{ url: string; nombre: string } | null>(null);
    const [abriendo, setAbriendo] = useState(false);
    const [errorArchivo, setErrorArchivo] = useState('');
    const abiertoRef = useRef('');
    useEffect(() => { abiertoRef.current = abierto ? claveDe(abierto) : ''; }, [abierto]);
    const [antiguosPrimero, setAntiguosPrimero] = useState(false);
    const [limite, setLimite] = useState(POR_PAGINA);
    const [marcados, setMarcados] = useState<Set<string>>(new Set());
    const [ocupado, setOcupado] = useState(false);
    const [error, setError] = useState('');

    const filtrados = filtrar(elementos, filtros, antiguosPrimero);
    const visibles = filtrados.slice(0, limite);
    const restaurables = visibles.filter((e) => !e.bloqueo);
    // Solo lo que se está viendo: un filtro nunca deja seleccionado algo oculto.
    const seleccion = restaurables.filter((e) => marcados.has(claveDe(e)));
    const todos = restaurables.length > 0 && seleccion.length === restaurables.length;

    // Cambiar lo que se muestra vuelve a la primera página y suelta la selección.
    const reiniciar = () => { setLimite(POR_PAGINA); setMarcados(new Set()); };

    const marcar = (clave: string) => setMarcados((actual) => {
        const nuevo = new Set(actual);
        if (!nuevo.delete(clave)) nuevo.add(clave);
        return nuevo;
    });

    // Restaurar una fila suelta no toca lo que ya estaba marcado.
    const restaurarVarios = async (lista: ElementoPapelera[], conservarMarcas = false) => {
        setAbierto(null);
        setOcupado(true);
        setError('');
        const fallidos: { clave: string; motivo: string }[] = [];
        for (const e of lista) {
            const motivo = await restaurar(e);
            if (motivo) fallidos.push({ clave: claveDe(e), motivo });
        }
        await cargar();
        // Lo que falló queda marcado para reintentarlo.
        const restaurados = new Set(lista.map(claveDe).filter((c) => !fallidos.some((f) => f.clave === c)));
        setMarcados((actual) => new Set(conservarMarcas
            ? [...actual].filter((c) => !restaurados.has(c))
            : fallidos.map((f) => f.clave)));
        const hechos = lista.length - fallidos.length;
        if (hechos) toast.success(hechos === 1 ? 'Elemento restaurado' : `${hechos} elementos restaurados`);
        if (fallidos.length) setError(lista.length === 1 ? fallidos[0].motivo : `No se pudieron restaurar ${fallidos.length} de ${lista.length}: ${fallidos[0].motivo}`);
        setOcupado(false);
    };

    const verArchivo = async (e: ElementoPapelera) => {
        setErrorArchivo('');
        setAbriendo(true);
        const res = await papeleraApi.abrirArchivo(e.id).catch(() => null);
        setAbriendo(false);
        // Si entretanto cerraron el panel o abrieron otro, la respuesta ya no sirve.
        if (abiertoRef.current !== claveDe(e)) return;
        if (!res?.success || !res.data) { setErrorArchivo(res?.error || 'No se pudo abrir el archivo.'); return; }
        setAbierto(null);
        setArchivo(res.data);
    };

    return (
        <div className="me-panel">
            {error && <AlertBanner variant="error" message={error} onDismiss={() => setError('')} />}
            <div className="pa-cabecera">
                <h3 className="me-section-title">Papelera</h3>
                <p className="me-field-hint">Lo eliminado no se ve ni cuenta en la plataforma. Nada se borra ni caduca: al restaurarlo vuelve como estaba.</p>
            </div>
            {errorDeCarga && (
                <div className="alert alert-danger" role="alert">
                    <div>{errorDeCarga}</div>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => { cargar(); }}>Reintentar</button>
                </div>
            )}
            {cargando ? (
                <p className="me-field-hint">Cargando…</p>
            ) : elementos.length === 0 ? (
                !errorDeCarga && <EmptyState icon={<FiTrash2 />} title="La papelera está vacía" description="Aquí aparecen los incidentes, documentos y encuestas que se eliminen." />
            ) : (
                <>
                    <FiltrosPapelera elementos={elementos} filtros={filtros} onChange={(f) => { setFiltros(f); reiniciar(); }} />
                    {filtrados.length === 0 ? (
                        <p className="me-field-hint pa-sin-resultados">Nada coincide con la búsqueda o los filtros.</p>
                    ) : (
                        <table className="pa-tabla">
                            <thead>
                                <tr>
                                    <th className="pa-col-marca">
                                        <input type="checkbox" checked={todos} disabled={!restaurables.length || ocupado} aria-label="Seleccionar los que se ven"
                                            onChange={() => setMarcados(todos ? new Set() : new Set(restaurables.map(claveDe)))} />
                                    </th>
                                    <th>Nombre</th>
                                    <th>Obra</th>
                                    <th>Eliminado por</th>
                                    <th aria-sort={antiguosPrimero ? 'ascending' : 'descending'}>
                                        <button type="button" className="pa-orden" onClick={() => { setAntiguosPrimero(!antiguosPrimero); reiniciar(); }}>
                                            Eliminado {antiguosPrimero ? <FiArrowUp size={12} /> : <FiArrowDown size={12} />}
                                        </button>
                                    </th>
                                    <th><span className="pa-oculto">Acciones</span></th>
                                </tr>
                            </thead>
                            {agrupar(visibles).map((g) => (
                                <tbody key={g.periodo}>
                                    <tr className="pa-periodo"><th colSpan={6} scope="rowgroup">{g.periodo}</th></tr>
                                    {g.items.map((e) => (
                                        <FilaPapelera key={claveDe(e)} elemento={e} marcado={seleccion.includes(e)} ocupado={ocupado}
                                            onMarcar={marcar} onAbrir={(x) => { setError(''); setErrorArchivo(''); setAbierto(x); }} onRestaurar={(x) => restaurarVarios([x], true)} />
                                    ))}
                                </tbody>
                            ))}
                        </table>
                    )}
                    {filtrados.length > visibles.length && (
                        <button type="button" className="btn btn-secondary pa-mas" onClick={() => setLimite(limite + POR_PAGINA)}>
                            Mostrar más ({visibles.length} de {filtrados.length})
                        </button>
                    )}
                    {seleccion.length > 0 && (
                        <div className="pa-seleccion" role="toolbar" aria-label="Acciones sobre la selección">
                            <button type="button" className="pa-accion" aria-label="Quitar selección" onClick={() => setMarcados(new Set())}><FiX size={18} /></button>
                            <strong>{seleccion.length === 1 ? '1 seleccionado' : `${seleccion.length} seleccionados`}</strong>
                            <button type="button" className="btn btn-primary btn-sm" disabled={ocupado} onClick={() => restaurarVarios(seleccion)}>
                                <FiRotateCcw size={14} /> {ocupado ? 'Restaurando…' : 'Restaurar'}
                            </button>
                        </div>
                    )}
                </>
            )}
            <DetallePapelera elemento={abierto} ocupado={ocupado} abriendo={abriendo} error={errorArchivo} onCerrar={() => setAbierto(null)}
                onRestaurar={(x) => restaurarVarios([x])} onVerArchivo={verArchivo} />
            <DocumentPreviewModal isOpen={Boolean(archivo)} url={archivo?.url || null} fileName={archivo?.nombre} onDownload={() => window.open(archivo?.url, '_blank', 'noopener')} onClose={() => setArchivo(null)} />
        </div>
    );
}
