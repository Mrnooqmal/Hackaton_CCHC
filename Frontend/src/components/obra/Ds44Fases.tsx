import { useCallback, useMemo, useState } from 'react';
import { mensajeDeError } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import {
    LuArrowRight, LuCalendar, LuChevronRight, LuEye, LuFilePen, LuSend, LuSignature, LuUpload, LuUserCheck, LuUsers,
} from 'react-icons/lu';
import { Drawer } from '../ui';
import DistribucionPanel from '../DistribucionPanel';
import { requisitosDeFase, resumenDeFase, type FaseDeming } from '../FufPorFase';
import { itemFuf } from '../../utils/fuf';
import { FiSearch, FiX } from 'react-icons/fi';
import { buscarEnFases } from '../../utils/buscarRequisitos';
import { PREGUNTA_CONDICION, type CompletitudAmbito, type RequisitoFuf, type EstadoRequisito } from '../../utils/completitud';
import CargaEvidencia, { type PersonaFirmante } from './CargaEvidencia';
import NuevaVersion from './NuevaVersion';
import { esVersionable } from '../../utils/versionarDocumento';
import { documentsApi } from '../../api/documents.api';
import { etiquetaRequisito, coincideFiltro, FILTROS_ESTADO, type FiltroEstado } from '../../utils/etiquetaEstado';
import IconoEstado from './IconoEstado';
import type { Document } from '../../api/documents.api';
import { ancla } from '../../ayuda/registro';

export interface ModuloFase {
    key: string;
    nombre: string;
    /** Una línea: para qué sirve. Sin esto el enlace no se entiende. */
    que: string;
    estado?: string | null;
    /** Contenido que se abre en un panel lateral, sin salir de la obra. */
    contenido?: React.ReactNode;
    /** Alternativa a `contenido`: el módulo vive en otra pantalla. */
    onAbrir?: () => void;
}

export interface Ds44FasesProps {
    tenantId: string;
    obraId: string;
    completitud: CompletitudAmbito | null;
    documentos: Document[];
    fase: FaseDeming;
    /** Fase en curso de la obra (`obra.faseDeming`): avanza sola cuando la
     *  anterior queda completa. Se marca en su pestaña. */
    faseActual: FaseDeming;
    onFase: (f: FaseDeming) => void;
    modulos: Record<FaseDeming, ModuloFase[]>;
    /** Personas de la obra, para elegir quiénes firman lo que se carga. */
    personas: PersonaFirmante[];
    onRecargar: () => void | Promise<void>;
    onVerDocumento: (doc: Document) => void;
    onAgendarActividad: (criterio: { subtipo?: string; titulo?: string; tipos?: string[] }) => void;
    onIrAModulo: (modulo: string) => void;
    /** Guarda la condición y recalcula el cumplimiento. */
    onDeclarar: (campo: 'faenaCompartida' | 'tieneMaquinaria' | 'agentesFQB', valor: boolean) => Promise<void> | void;
}

const FASES: Array<{ key: FaseDeming; nombre: string }> = [
    { key: 'plan', nombre: 'Planificar' },
    { key: 'hacer', nombre: 'Hacer' },
    { key: 'verificar', nombre: 'Verificar' },
    { key: 'actuar', nombre: 'Actuar' },
];


type Filtro = FiltroEstado;
const FILTROS = FILTROS_ESTADO;

/** Lo urgente primero; lo que no aplica, al final. */
const ORDEN: Record<EstadoRequisito, number> = { Vencido: 0, Pendiente: 1, Parcial: 2, Cumplido: 3, NoAplica: 4, FueraDeAlcance: 5 };

/**
 * Tema de cada ítem, para agrupar las listas largas.
 *
 * No son las secciones del FUF: éstas mezclan, por ejemplo, el EPP con el
 * Programa de Trabajo Preventivo (sección 3). Se agrupa por lo que la persona
 * reconoce en terreno; el número del FUF sigue en cada fila.
 */
const TEMA: Record<number, string> = {
    1: 'Sistema de gestión',
    2: 'MIPER y mapa de riesgos', 3: 'MIPER y mapa de riesgos', 4: 'MIPER y mapa de riesgos',
    5: 'MIPER y mapa de riesgos', 6: 'MIPER y mapa de riesgos', 7: 'MIPER y mapa de riesgos', 53: 'MIPER y mapa de riesgos',
    8: 'Programa de Trabajo Preventivo', 9: 'Programa de Trabajo Preventivo', 10: 'Programa de Trabajo Preventivo',
    11: 'Programa de Trabajo Preventivo', 20: 'Programa de Trabajo Preventivo',
    12: 'Equipos y EPP', 13: 'Equipos y EPP', 14: 'Equipos y EPP', 15: 'Equipos y EPP',
    16: 'Equipos y EPP', 17: 'Equipos y EPP', 18: 'Equipos y EPP', 19: 'Equipos y EPP',
    21: 'Información y capacitación', 22: 'Información y capacitación', 23: 'Información y capacitación',
    24: 'Información y capacitación', 25: 'Información y capacitación',
    26: 'Emergencias', 27: 'Emergencias', 28: 'Emergencias', 29: 'Emergencias',
    30: 'Comité Paritario y delegado', 31: 'Comité Paritario y delegado', 32: 'Comité Paritario y delegado',
    33: 'Comité Paritario y delegado', 34: 'Comité Paritario y delegado', 35: 'Comité Paritario y delegado',
    36: 'Comité Paritario y delegado', 37: 'Comité Paritario y delegado', 38: 'Comité Paritario y delegado',
    39: 'Comité Paritario y delegado', 40: 'Comité Paritario y delegado',
    41: 'Departamento de Prevención', 42: 'Departamento de Prevención', 43: 'Departamento de Prevención',
    44: 'Departamento de Prevención', 45: 'Departamento de Prevención', 46: 'Departamento de Prevención',
    47: 'Departamento de Prevención', 48: 'Departamento de Prevención',
    49: 'Reglamento Interno', 50: 'Reglamento Interno', 51: 'Reglamento Interno', 52: 'Reglamento Interno',
    54: 'Vigilancia', 55: 'Vigilancia', 56: 'Vigilancia', 57: 'Vigilancia',
    58: 'Prescripciones', 59: 'Investigación de accidentes', 60: 'Registro documental',
    61: 'Gestión de cambios', 62: 'Procedimientos', 63: 'Registros de la entidad',
    64: 'Registros de la entidad', 65: 'Procedimientos', 66: 'Investigación de accidentes',
};

/** Con más requisitos que esto, la fase se agrupa por tema. */
const LIMITE_LISTA_PLANA = 6;

const esEstadoExigible = (e: EstadoRequisito) => e !== 'NoAplica' && e !== 'FueraDeAlcance';


/**
 * Cumplimiento DS 44 de la obra, fase por fase.
 *
 * La obra tiene una fase en curso (`faseDeming`), que avanza sola cuando la
 * anterior queda completa y es la que se ve en el Dashboard: su pestaña lo dice.
 * Las demás siguen abiertas, porque los requisitos de otra fase se pueden ir
 * resolviendo antes de llegar a ella. Todo sale del motor de
 * completitud —la misma evaluación del repositorio y del export—; este
 * componente solo decide cómo mostrarlo.
 */
export default function Ds44Fases({
    tenantId, obraId, completitud, documentos, fase, faseActual, onFase, modulos, personas,
    onRecargar, onVerDocumento, onAgendarActividad, onIrAModulo, onDeclarar,
}: Ds44FasesProps) {
    const [filtro, setFiltro] = useState<Filtro>('todos');
    const [consulta, setConsulta] = useState('');
    // `undefined` = aún no elige: se abre el primer grupo con algo por resolver.
    const [grupoAbierto, setGrupoAbierto] = useState<string | null | undefined>(undefined);
    // Se guarda con su fase: si algo dentro del panel cambia de fase ("Revisar
    // documento" lleva a Planificar), el panel de la fase anterior no queda encima.
    const [moduloAbierto, setModuloAbierto] = useState<{ key: string; fase: FaseDeming } | null>(null);
    const [remisionDe, setRemisionDe] = useState<string | null>(null);
    // Formulario de carga (archivo, fecha, caducidad y firmantes) o de firmantes
    // de un documento ya cargado.
    const [carga, setCarga] = useState<{ modo: 'cargar' | 'firmantes'; r: RequisitoFuf; documentId?: string } | null>(null);
    const [declarando, setDeclarando] = useState<string | null>(null);
    // Documento del que se publica una versión nueva (revisión de la MIPER, etc.).
    const [versionDe, setVersionDe] = useState<Document | null>(null);
    const [error, setError] = useState<string | null>(null);

    const cambiarFase = (f: FaseDeming) => {
        onFase(f);
        setModuloAbierto(null);
        setFiltro('todos');
        setGrupoAbierto(undefined);
    };

    const porFase = useMemo(() => {
        const m = {} as Record<FaseDeming, RequisitoFuf[]>;
        FASES.forEach((f) => { m[f.key] = requisitosDeFase(completitud, f.key); });
        return m;
    }, [completitud]);

    const requisitos = useMemo(() => porFase[fase] || [], [porFase, fase]);
    const visibles = useMemo(
        () => requisitos
            .filter((r) => coincideFiltro(r, filtro))
            .slice()
            .sort((a, b) => (ORDEN[a.estado] - ORDEN[b.estado]) || ((a.item || 0) - (b.item || 0))),
        [requisitos, filtro]
    );

    const buscando = consulta.trim().length > 0;

    /**
     * Los resultados salen de las CUATRO fases, no de la abierta: buscar dentro
     * de una obligaría a adivinar cuál primero, que es lo que el buscador viene
     * a evitar. El filtro de estado sigue aplicando encima — buscar
     * «capacitación» y filtrar «Vencido» a la vez es lo que uno quiere antes de
     * una fiscalización.
     */
    const coincidencias = useMemo(() => {
        if (!buscando) return [];
        return buscarEnFases(
            FASES.map((f) => ({ fase: f.nombre, requisitos: porFase[f.key] || [] })),
            consulta,
            (r) => {
                const it = r.item != null ? itemFuf(r.item) : null;
                return {
                    item: r.item,
                    titulo: r.titulo,
                    ambito: r.ambito,
                    detalle: r.detalle,
                    tema: TEMA[r.item || 0] || 'Otros requisitos',
                    textoItem: it?.texto ?? null,
                    articulo: it?.articulo ?? null,
                };
            },
        ).sort((a, b) => (ORDEN[a.requisito.estado] - ORDEN[b.requisito.estado])
            || ((a.requisito.item || 0) - (b.requisito.item || 0)));
    }, [buscando, consulta, porFase]);

    /** Lo que encontró la búsqueda, antes del filtro: es lo que se cuenta. */
    const sinFiltroDeEstado = useMemo(() => coincidencias.map((x) => x.requisito), [coincidencias]);
    const resultados = useMemo(
        () => coincidencias.filter((x) => coincideFiltro(x.requisito, filtro)),
        [coincidencias, filtro],
    );

    const agrupar = requisitos.length > LIMITE_LISTA_PLANA && visibles.length > LIMITE_LISTA_PLANA;
    const grupos = useMemo(() => {
        if (!agrupar) return [];
        const nombres: string[] = [];
        requisitos
            .slice().sort((a, b) => (a.item || 0) - (b.item || 0))
            .forEach((r) => {
                const g = TEMA[r.item || 0] || 'Otros requisitos';
                if (!nombres.includes(g)) nombres.push(g);
            });
        return nombres
            .map((nombre) => ({
                nombre,
                todos: requisitos.filter((r) => (TEMA[r.item || 0] || 'Otros requisitos') === nombre),
                filas: visibles.filter((r) => (TEMA[r.item || 0] || 'Otros requisitos') === nombre),
            }))
            .filter((g) => g.filas.length > 0);
    }, [agrupar, requisitos, visibles]);

    const abierto = grupoAbierto === undefined
        ? (grupos.find((g) => g.todos.some((r) => esEstadoExigible(r.estado) && r.estado !== 'Cumplido')) || grupos[0])?.nombre ?? null
        : grupoAbierto;

    const evidenciaDe = useCallback((r: RequisitoFuf): Document[] => {
        const tipos = new Set(r.tipos || []);
        if (tipos.size === 0) return [];
        return documentos.filter((d) => tipos.has(d.tipo) && (d.s3Key || d.archivoUrl));
    }, [documentos]);

    /**
     * El documento vigente del requisito si se renueva publicando una versión
     * (MIPER, Reglamento, procedimientos), o null. Mismo criterio que el motor:
     * mayor versión y, a igual versión, el más reciente.
     */
    const versionableDe = useCallback((r: RequisitoFuf): Document | null => {
        const vigente = evidenciaDe(r).slice().sort((a, b) => ((b.version || 0) - (a.version || 0))
            || String(b.fecha || b.updatedAt || b.createdAt || '').localeCompare(String(a.fecha || a.updatedAt || a.createdAt || '')))[0];
        return vigente && esVersionable(vigente.tipo) ? vigente : null;
    }, [evidenciaDe]);


    const declarar = async (r: RequisitoFuf, valor: boolean) => {
        const campo = r.condicion ? PREGUNTA_CONDICION[r.condicion]?.campo : null;
        if (!campo) return;
        setDeclarando(r.id);
        try {
            // Quien declara recalcula el cumplimiento: lo hace igual desde el Resumen.
            await onDeclarar(campo, valor);
        } finally {
            setDeclarando(null);
        }
    };

    const reqRemision = remisionDe ? requisitos.find((r) => r.id === remisionDe) || null : null;

    // Pedir la firma = asignarle el documento: le llega a "Mis firmas" y al inbox,
    // y cuando firma, el motor lo da por aprobado con la firma real.
    const [solicitando, setSolicitando] = useState<string | null>(null);
    // Recordar reusa la misma llamada: a quien ya tiene la firma pendiente el
    // backend no la duplica, solo le vuelve a avisar.
    const { toast } = useToast();
    const solicitarFirma = async (r: RequisitoFuf, documentId: string, personaIds: string[]) => {
        setSolicitando(r.id);
        setError(null);
        try {
            const res = await documentsApi.assign(documentId, { workerIds: personaIds, personaIds, notificar: true });
            if (!res.success) throw new Error(res.error || 'No se pudo solicitar la firma.');
            const recordados = res.data?.recordados || 0;
            const nuevos = res.data?.asignaciones?.length || 0;
            toast.success(recordados > 0 && nuevos === 0
                ? (recordados === 1 ? 'Recordatorio enviado. Le llegó a su bandeja.' : `Recordatorio enviado a ${recordados} personas.`)
                : 'Firma solicitada. Le llegó a "Mis firmas" y a su bandeja.');
            await onRecargar();
        } catch (e) {
            setError(mensajeDeError(e, 'No se pudo solicitar la firma.'));
        } finally {
            setSolicitando(null);
        }
    };

    /**
     * Una sola acción por fila, siempre del mismo vocabulario: Cargar, Registrar,
     * Agendar o Ver. La fila decide cuál según cómo se acredita el requisito.
     */
    const accionDe = (r: RequisitoFuf) => {
        // "Sin registros" no es una exención: desde acá se carga el primer hecho.
        if (!esEstadoExigible(r.estado) && !r.sinRegistros) return null;
        const evidencia = evidenciaDe(r);

        if (r.aplicabilidad === 'verificar' && r.condicion && PREGUNTA_CONDICION[r.condicion]) {
            return (
                <>
                    <button type="button" className="ob-btn ob-btn--corto" disabled={declarando !== null} onClick={() => declarar(r, true)}>Sí</button>
                    <button type="button" className="ob-btn ob-btn--corto" disabled={declarando !== null} onClick={() => declarar(r, false)}>No</button>
                </>
            );
        }
        if (r.distribucion && r.estado !== 'Cumplido') {
            return <button type="button" className="ob-btn ob-btn--fila" onClick={() => setRemisionDe(r.id)}><LuSend size={14} /> Registrar</button>;
        }
        if (r.estado === 'Cumplido' && evidencia.length > 0) {
            return <button type="button" className="ob-btn ob-btn--fila" onClick={() => onVerDocumento(evidencia[0])}><LuEye size={14} /> Ver</button>;
        }
        // Una revisión vencida (ítems 6 y 51) se renueva publicando una versión
        // del mismo documento: subir otro archivo suelto no la renueva.
        const versionable = versionableDe(r);
        if (r.estado === 'Vencido' && versionable) {
            return (
                <button type="button" className="ob-btn ob-btn--fila" onClick={() => setVersionDe(versionable)}>
                    <LuFilePen size={14} /> Nueva versión
                </button>
            );
        }
        if (r.accion?.tipo === 'designar_representante') {
            return (
                <button type="button" className="ob-btn ob-btn--fila" title="Se designa en Mi Empresa → Identidad" onClick={() => onIrAModulo('representante')}>
                    <LuUserCheck size={14} /> Designar
                </button>
            );
        }
        if (r.accion?.tipo === 'asignar_firmantes') {
            const { documentId } = r.accion;
            return (
                <button type="button" className="ob-btn ob-btn--fila" title="Elegir quiénes firman el documento ya cargado"
                    onClick={() => setCarga({ modo: 'firmantes', r, documentId })}>
                    <LuUsers size={14} /> Firmantes
                </button>
            );
        }
        if (r.accion?.tipo === 'solicitar_firma') {
            const { documentId, personaId, solicitada } = r.accion;
            return (
                <button type="button" className="ob-btn ob-btn--fila" disabled={solicitando !== null}
                    title={solicitada ? 'Vuelve a notificarle que tiene la firma pendiente' : 'Le asigna el documento para que lo firme'}
                    onClick={() => solicitarFirma(r, documentId, [personaId])}>
                    <LuSignature size={14} /> {solicitando === r.id ? 'Enviando…' : solicitada ? 'Recordar' : 'Solicitar'}
                </button>
            );
        }
        if (r.accion?.tipo === 'recordar_firmas') {
            const { documentId, personaIds } = r.accion;
            return (
                <button type="button" className="ob-btn ob-btn--fila" disabled={solicitando !== null || personaIds.length === 0}
                    title="Vuelve a notificar a quienes todavía no firman"
                    onClick={() => solicitarFirma(r, documentId, personaIds)}>
                    <LuSignature size={14} /> {solicitando === r.id ? 'Enviando…' : 'Recordar'}
                </button>
            );
        }
        if (r.cargar) {
            return (
                <button type="button" className="ob-btn ob-btn--fila"
                    title={r.cargar.que ? `Cargar ${r.cargar.que}` : 'Cargar documento'}
                    onClick={() => setCarga({ modo: 'cargar', r })}>
                    <LuUpload size={14} /> Cargar
                </button>
            );
        }
        if (r.modulo) {
            // La estructura preventiva se gestiona en su panel, que ya está en la
            // columna de módulos: se abre ahí mismo en vez de salir de la obra.
            // Primero en la fase actual: el panel solo se muestra si es de la fase
            // en pantalla, y la estructura aparece en más de una.
            const enFase = (f: FaseDeming) => (modulos[f] || []).some((m) => m.key === 'estructura' && m.contenido);
            const faseDelPanel = r.modulo !== 'estructura' ? null
                : enFase(fase) ? fase : FASES.map((f) => f.key).find(enFase) || null;
            const panel = faseDelPanel ? { key: 'estructura', fase: faseDelPanel } : null;
            return (
                <button type="button" className="ob-btn ob-btn--fila"
                    onClick={() => {
                        if (!panel) { onIrAModulo(r.modulo as string); return; }
                        if (panel.fase !== fase) onFase(panel.fase);
                        setModuloAbierto(panel);
                    }}>
                    <LuEye size={14} /> Ver
                </button>
            );
        }
        return null;
    };

    const fila = (r: RequisitoFuf) => {
        const item = r.item != null ? itemFuf(r.item) : null;
        // Lo que está fuera del formulario se nombra por su artículo: un número de
        // ítem inventado engañaría al fiscalizador.
        const codigo = item?.fueraDelFormulario
            ? item.articulo
            : `FUF ${r.item}${item?.articulo ? ` · ${item.articulo}` : ''}`;
        const evidencia = evidenciaDe(r);
        // Vía alternativa de las capacitaciones: agendarla en la plataforma. La
        // principal es cargar el registro del hecho (lista de asistencia o
        // certificado), que es lo que llega cuando la dicta un externo.
        // Con el registro cargado y solo firmas por recoger, agendar otra no aplica.
        const puedeAgendar = Boolean(r.acreditacion && r.estado !== 'Cumplido' && !r.pendienteFirma);
        // Qué falta, dicho en palabras: sin esto "Incompleto" no explicaba nada.
        const queFalta = r.accion?.falta || r.cargar?.que;
        // Un requisito con firmas por recoger ya no figura como completado (el motor
        // lo deja en "Pendiente de firma"): la línea dice de quién falta.
        const falta = r.estado !== 'Cumplido' && queFalta ? `Falta ${queFalta}.` : null;
        return (
            <div key={r.id} className="ob-fila">
                <span className="ob-fila__icono"><IconoEstado estado={r.estado} /></span>
                <div className="ob-fila__texto">
                    <span className="ob-fila__titulo">{r.titulo}</span>
                    <span className="ob-fila__meta">{codigo}{(r.justificacion || r.detalle) ? ` · ${r.justificacion || r.detalle}` : ''}</span>
                    {falta && <span className="ob-fila__falta">{falta}</span>}
                    {puedeAgendar && (
                        <button type="button" className="ob-fila__alterna" onClick={() => onAgendarActividad(r.acreditacion!.criterio)}>
                            <LuCalendar size={12} /> o prográmala en la plataforma
                        </button>
                    )}
                    {versionableDe(r) && r.estado !== 'Vencido' && (
                        <button type="button" className="ob-fila__alterna" onClick={() => setVersionDe(versionableDe(r))}>
                            <LuFilePen size={12} /> Publicar nueva versión
                        </button>
                    )}
                    {r.estado !== 'Cumplido' && evidencia.length > 0 && (
                        <button type="button" className="ob-fila__alterna" onClick={() => onVerDocumento(evidencia[0])}>
                            Ver documento cargado
                        </button>
                    )}
                </div>
                <span className={`ob-etiqueta ob-etiqueta--${r.estado}`}>{etiquetaRequisito(r)}</span>
                <div className="ob-fila__acciones">{accionDe(r)}</div>
            </div>
        );
    };

    const resumenTotal = completitud?.resumen;
    /**
     * Los contadores cuentan lo que la lista muestra.
     *
     * Mientras se busca, cuentan los resultados de las cuatro fases y no los
     * requisitos de la fase abierta: decir «Todos 11» al lado de cinco
     * resultados hace dudar de los dos números.
     */
    const universo = buscando ? sinFiltroDeEstado : requisitos;
    const conteo = (k: Filtro) => universo.filter((r) => coincideFiltro(r, k)).length;
    const nombreFase = FASES.find((f) => f.key === fase)?.nombre || '';
    const modulosFase = modulos[fase] || [];
    // Se lee de la lista vigente y no de una copia: así el panel refleja lo que
    // cambie mientras está abierto.
    const moduloVigente = moduloAbierto && moduloAbierto.fase === fase
        ? modulosFase.find((m) => m.key === moduloAbierto.key) || null
        : null;

    return (
        <div className="ob-ds44">
            <section className="ob-ds44__avance" aria-label="Avance del DS 44" {...ancla('obra-detalle.avance')}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span className="ob-rotulo">Avance DS 44 de la obra</span>
                    <span className="ob-cifra">{resumenTotal ? `${resumenTotal.progreso}%` : '—'}</span>
                </div>
                <div className="ob-fases" role="tablist" aria-label="Fases del DS 44">
                    {FASES.map((f) => {
                        const r = resumenDeFase(porFase[f.key] || []);
                        const completa = r.exigibles > 0 && r.progreso === 100;
                        return (
                            <button key={f.key} type="button" role="tab" className="ob-fase"
                                aria-selected={f.key === fase} onClick={() => cambiarFase(f.key)}>
                                <span className="ob-fase__cabeza">
                                    <span className="ob-fase__nombre">
                                        {f.nombre}
                                        {f.key === faseActual && <span className="ob-fase__actual">En curso</span>}
                                    </span>
                                    <span className="ob-fase__pct">{r.progreso}%</span>
                                </span>
                                <span className={`ob-barra${completa ? ' ob-barra--completa' : ''}`}><span style={{ width: `${r.progreso}%` }} /></span>
                                <span className="ob-fase__cuenta">{r.cumplidos} de {r.exigibles} completados</span>
                            </button>
                        );
                    })}
                </div>
            </section>

            <div className="ob-ds44__cuerpo">
                <section aria-label={`Requisitos de ${nombreFase}`} style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
                    <div className="ob-ds44__encabezado">
                        <h2 className="ob-h2">
                            {buscando ? `Resultados para «${consulta.trim()}»` : `Requisitos de ${nombreFase}`}
                        </h2>
                        {/* Siempre visible, también en el teléfono: una lupa que
                            hay que tocar le agrega un paso justo a lo que viene
                            a quitar pasos. */}
                        <div className="ob-buscador">
                            <FiSearch aria-hidden="true" />
                            <input
                                type="search"
                                value={consulta}
                                onChange={(e) => { setConsulta(e.target.value); setGrupoAbierto(undefined); }}
                                placeholder="Buscar: EPP, emergencias, MIPER, FUF 12…"
                                aria-label="Buscar un requisito en las cuatro fases"
                            />
                            {buscando && (
                                <button type="button" onClick={() => setConsulta('')} aria-label="Borrar la búsqueda">
                                    <FiX aria-hidden="true" />
                                </button>
                            )}
                        </div>
                        <div className="ob-filtros" role="group" aria-label="Filtrar por estado" {...ancla('obra-detalle.filtro')}>
                            {FILTROS.map((f) => (
                                <button key={f.key} type="button" className="ob-filtro" aria-pressed={filtro === f.key}
                                    onClick={() => { setFiltro(f.key); setGrupoAbierto(undefined); }}>
                                    {f.label}<span className="ob-filtro__n">{conteo(f.key)}</span>
                                </button>
                            ))}
                        </div>
                    </div>

                    {error && <div className="ds44-alert ds44-alert-danger" style={{ fontSize: '0.85rem' }}>{error}</div>}

                    <div className="ob-lista" {...ancla('obra-detalle.requisitos')}>
                        {!completitud && <div className="ob-lista__vacia">Cargando los requisitos…</div>}

                        {completitud && buscando && resultados.length === 0 && (
                            <div className="ob-lista__vacia">
                                Ningún requisito dice «{consulta.trim()}»
                                {filtro !== 'todos' && ' con el estado filtrado'}.
                            </div>
                        )}
                        {completitud && buscando && resultados.map(({ requisito, fase: f, tema }) => (
                            <div key={requisito.id} className="ob-resultado">
                                {/* De dónde salió: el buscador además enseña dónde estaba. */}
                                <p className="ob-resultado__donde">{f}{tema ? ` · ${tema}` : ''}</p>
                                {fila(requisito)}
                            </div>
                        ))}

                        {completitud && !buscando && visibles.length === 0 && (
                            <div className="ob-lista__vacia">No hay requisitos con este estado en {nombreFase}.</div>
                        )}
                        {completitud && !buscando && visibles.length > 0 && !agrupar && visibles.map(fila)}
                        {completitud && !buscando && agrupar && grupos.map((g) => {
                            const r = resumenDeFase(g.todos);
                            const vencidos = g.todos.filter((x) => x.estado === 'Vencido').length;
                            const porResolver = g.todos.filter((x) => x.estado === 'Pendiente' || x.estado === 'Parcial').length;
                            const esAbierto = g.nombre === abierto;
                            return (
                                <div key={g.nombre}>
                                    <button type="button" className="ob-grupo__cabeza" aria-expanded={esAbierto}
                                        onClick={() => setGrupoAbierto(esAbierto ? null : g.nombre)}>
                                        <LuChevronRight size={16} className="ob-grupo__chevron" aria-hidden="true" />
                                        <span className="ob-grupo__nombre">{g.nombre}</span>
                                        {vencidos > 0 && <span className="ob-etiqueta ob-etiqueta--Vencido">{vencidos} vencido{vencidos === 1 ? '' : 's'}</span>}
                                        {vencidos === 0 && porResolver > 0 && (
                                            <span className="ob-etiqueta ob-etiqueta--Pendiente">{porResolver} pendiente{porResolver === 1 ? '' : 's'}</span>
                                        )}
                                        <span className="ob-grupo__cuenta">{r.cumplidos} de {r.exigibles} completados</span>
                                        <span className={`ob-barra ob-grupo__barra${r.exigibles > 0 && r.progreso === 100 ? ' ob-barra--completa' : ''}`}>
                                            <span style={{ width: `${r.progreso}%` }} />
                                        </span>
                                    </button>
                                    {esAbierto && <div className="ob-grupo__filas">{g.filas.map(fila)}</div>}
                                </div>
                            );
                        })}
                    </div>
                </section>

                {modulosFase.length > 0 && (
                    <aside className="ob-modulos" aria-label={`Módulos de ${nombreFase}`} {...ancla('obra-detalle.modulos')}>
                        <h2 className="ob-h2" style={{ fontSize: '0.9375rem', marginBottom: 4 }}>Módulos de {nombreFase}</h2>
                        <p className="ob-modulos__intro">Donde se registra el trabajo del día a día que después acredita los requisitos.</p>
                        {modulosFase.map((m) => (
                            <button key={m.key} type="button" className="ob-modulo"
                                onClick={() => (m.contenido ? setModuloAbierto({ key: m.key, fase }) : m.onAbrir?.())}>
                                <span className="ob-modulo__nombre">{m.nombre}</span>
                                <LuArrowRight size={16} color="var(--accent-text)" aria-hidden="true" />
                                <span className="ob-modulo__que">{m.que}</span>
                                <span />
                                {m.estado && <span className="ob-modulo__estado">{m.estado}</span>}
                            </button>
                        ))}
                    </aside>
                )}
            </div>

            {moduloVigente && (
                <Drawer isOpen onClose={() => setModuloAbierto(null)} title={moduloVigente.nombre} subtitle={moduloVigente.que} width={640}>
                    {moduloVigente.contenido}
                </Drawer>
            )}

            {carga && (
                <CargaEvidencia
                    modo={carga.modo}
                    tenantId={tenantId}
                    obraId={obraId}
                    titulo={carga.r.titulo}
                    que={carga.modo === 'cargar' ? carga.r.cargar?.que : carga.r.accion?.falta}
                    tipo={carga.r.cargar?.tipo}
                    documentId={carga.documentId}
                    personas={personas}
                    onCerrar={() => setCarga(null)}
                    onListo={onRecargar}
                />
            )}

            {versionDe && (
                <NuevaVersion
                    tenantId={tenantId}
                    obraId={obraId}
                    documento={versionDe}
                    onCerrar={() => setVersionDe(null)}
                    onListo={onRecargar}
                />
            )}

            {reqRemision?.distribucion && (
                <Drawer isOpen onClose={() => setRemisionDe(null)} title="Constancias de envío"
                    subtitle={`FUF ${reqRemision.item} · ${reqRemision.distribucion.titulo || reqRemision.titulo}`} width={560}>
                    <DistribucionPanel distribucion={reqRemision.distribucion} tenantId={tenantId} obraId={obraId} onCambio={onRecargar} />
                </Drawer>
            )}
        </div>
    );
}
