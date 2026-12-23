import { useCallback, useEffect, useState } from 'react';
import { mensajeDeError } from '../api/client';
import { plural } from '../utils/plural';
import { LuArrowRight } from 'react-icons/lu';
import { EstructuraPreventivaSkeleton } from './ui';
import { estructuraApi, type ResumenEstructura } from '../api/estructura.api';
import { documentsApi, type Document } from '../api/documents.api';
import { uploadsApi } from '../api/uploads.api';
import { useAuth } from '../context/AuthContext';
import {
    AMBITO, CONTENIDO_REGISTROS_INDICADORES, ESTADO_ORGANO, TIPO_ORGANO,
    TIPO_ORGANO_LABEL, TIPO_ORGANO_LABEL_CORTO, estadoDocumentoPeriodico, periodoAnual,
    resumenObligacionesTexto, type Ambito, type TipoOrgano,
} from '../utils/estructuraPreventiva';
import '../css/obra.css';

/**
 * Paso "Estructura preventiva" de empresa y obra (secciones 5.1 y 5.2 del encargo).
 *
 * Muestra la dotación del ámbito, qué corresponde constituir y en qué estado está
 * cada figura. NO bloquea nada: un umbral define cuándo un órgano es obligatorio,
 * nunca cuándo está permitido, así que bajo el umbral se ofrece constituirlo
 * igualmente, rotulado como voluntario y sin advertencias disuasivas.
 *
 * El cálculo lo hace el backend (`/estructura/resumen`) sobre la dotación real de
 * personas asignadas. Este componente solo lo presenta.
 */

const ORDEN_EMPRESA: TipoOrgano[] = [
    TIPO_ORGANO.COMITE_PARITARIO,
    TIPO_ORGANO.DELEGADO_SST,
    TIPO_ORGANO.DEPARTAMENTO_PREVENCION,
    TIPO_ORGANO.ENCARGADO_GESTION_RIESGO,
];
const ORDEN_OBRA: TipoOrgano[] = [TIPO_ORGANO.COMITE_PARITARIO, TIPO_ORGANO.DELEGADO_SST];

export interface EstructuraPreventivaPanelProps {
    tenantId: string;
    ambito: Ambito;
    obraId?: string | null;
    /** Abre el asistente de constitución para esa figura. Si no se entrega, el
     *  botón NO se renderiza: una acción que no lleva a ninguna parte es peor que
     *  su ausencia, porque el usuario cree que ya intentó constituirlo. */
    onConstituir?: (tipo: TipoOrgano, esVoluntario: boolean) => void;
    /** Abre el detalle de un órgano ya constituido. Mismo criterio que el anterior. */
    onVerOrgano?: (organoId: string) => void;
    /** Permite ocultar las acciones cuando el panel se usa solo como resumen. */
    soloLectura?: boolean;
}

export default function EstructuraPreventivaPanel({
    tenantId, ambito, obraId = null, onConstituir, onVerOrgano, soloLectura = false,
}: EstructuraPreventivaPanelProps) {
    const { user } = useAuth();
    const [resumen, setResumen] = useState<ResumenEstructura | null>(null);
    const [regDocs, setRegDocs] = useState<Document[]>([]);
    const [subiendoReg, setSubiendoReg] = useState(false);
    const [cargando, setCargando] = useState(true);
    const [error, setError] = useState<string | null>(null);
    // Aparte del de carga: que falle una subida no esconde el resto del panel.
    const [errorSubida, setErrorSubida] = useState<string | null>(null);

    const cargar = useCallback(async () => {
        if (!tenantId) return;
        setCargando(true);
        setError(null);
        const res = await estructuraApi.resumen(tenantId, ambito, obraId);
        if (res.success && res.data) setResumen(res.data);
        else setError(res.error || 'No se pudo cargar la estructura preventiva.');

        // Los registros e indicadores (ítems 46 y 47) son documentos del tenant con
        // período, no una entidad aparte: se leen del repositorio por tipo.
        if (ambito === AMBITO.EMPRESA) {
            const docs = await documentsApi.list({ tipo: 'REGISTROS_INDICADORES_SST' } as any).catch(() => null);
            const lista = (docs as any)?.data?.documents || [];
            setRegDocs(Array.isArray(lista) ? lista : []);
        }
        setCargando(false);
    }, [tenantId, ambito, obraId]);

    /** Carga el documento del período vigente. Sin firma: es evidencia estadística. */
    const subirRegistros = useCallback(async (file: File, periodo: string) => {
        if (!tenantId) return;
        setSubiendoReg(true);
        setErrorSubida(null);
        try {
            const up = await uploadsApi.uploadFile(file, 'registros-indicadores', tenantId, tenantId);
            if (!up.success || !up.data) throw new Error(up.error || 'No se pudo subir el archivo.');
            const res = await documentsApi.create({
                tipo: 'REGISTROS_INDICADORES_SST',
                titulo: `Registros e indicadores de SST ${periodo}`,
                periodo,
                archivoUrl: (up.data as any).url || (up.data as any).fileKey,
                archivoNombre: file.name,
                createdBy: (user as any)?.personaId,
            } as any);
            if (!res.success) throw new Error(res.error || 'No se pudo registrar el documento.');
            await cargar();
        } catch (e) {
            setErrorSubida(mensajeDeError(e, 'No se pudo cargar el documento.'));
        } finally {
            setSubiendoReg(false);
        }
    }, [tenantId, user, cargar]);

    useEffect(() => { void cargar(); }, [cargar]);

    if (cargando) {
        return <EstructuraPreventivaSkeleton />;
    }
    if (error) {
        return (
            <p className="pm-aviso" role="alert">
                {error} <button type="button" className="sp-enlace" onClick={() => void cargar()}>Reintentar</button>
            </p>
        );
    }
    if (!resumen) return null;

    const figuras = ambito === AMBITO.EMPRESA ? ORDEN_EMPRESA : ORDEN_OBRA;
    const { dotacion, obligaciones, organos } = resumen;

    const organoDe = (tipo: TipoOrgano) =>
        organos.find((o) => o.tipo === tipo && o.estado === ESTADO_ORGANO.VIGENTE)
        || organos.find((o) => o.tipo === tipo && o.estado === ESTADO_ORGANO.VENCIDO)
        || null;

    // Primero lo obligatorio; lo demás conserva su orden.
    const visibles = figuras.filter((tipo) => obligaciones[tipo]?.aplica)
        .sort((a, b) => Number(obligaciones[b].obligatorio) - Number(obligaciones[a].obligatorio));

    return (
        <div>
            {/* Qué corresponde, en lenguaje llano (§5.1.2), y de dónde sale la dotación:
                un fiscalizador pregunta por ella y la respuesta necesita procedencia. */}
            <div className="pm-resumen">
                <p>{resumenObligacionesTexto(obligaciones)}</p>
                <small>
                    {dotacion.origen === 'declarada'
                        ? `Es la dotación declarada; el sistema cuenta ${plural(dotacion.calculada, 'persona asignada', 'personas asignadas')}.${dotacion.observacion ? ` Observación: ${dotacion.observacion}` : ''}`
                        : `Es la dotación que cuenta el sistema${ambito === AMBITO.OBRA ? ' en esta obra' : ''}.`}
                </small>
                {ambito === AMBITO.OBRA && <small>Un comité constituido en la empresa no reemplaza al de la obra (Art. 23).</small>}
            </div>

            <div className="pm-lista">
                {visibles.map((tipo) => {
                    const ob = obligaciones[tipo];
                    const organo = organoDe(tipo);
                    const vigente = organo?.estado === ESTADO_ORGANO.VIGENTE;
                    const vencido = organo?.estado === ESTADO_ORGANO.VENCIDO;
                    const termino = organo?.fechaTerminoMandato
                        && new Date(organo.fechaTerminoMandato).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' });

                    return (
                        <div key={tipo} className="pm-fila">
                            <div className="pm-texto">
                                <span className="pm-titulo">{TIPO_ORGANO_LABEL[tipo]}</span>
                                {/* Lo no obligatorio ya lo dice su motivo: no se repite como estado. */}
                                {vigente && (
                                    <span className="pm-dato">
                                        <span className="pm-bien">{organo?.origen === 'Voluntario' ? 'Vigente · voluntario' : 'Vigente'}</span>
                                        {termino && ` · Mandato hasta el ${termino}`}
                                    </span>
                                )}
                                {vencido && <span className="pm-dato"><span className="pm-falta">Mandato vencido</span>{termino && ` el ${termino}`}</span>}
                                {!vigente && !vencido && ob.obligatorio && <span className="pm-dato pm-falta">Obligatorio · pendiente</span>}
                                {!vigente && <span className="pm-dato">{ob.motivo}</span>}
                            </div>
                            <div className="pm-acciones">
                                {!soloLectura && organo && onVerOrgano && (
                                    <button className="pm-ver" type="button" aria-label={`Ver ${TIPO_ORGANO_LABEL_CORTO[tipo]}`} onClick={() => onVerOrgano(organo.organoId)}>
                                        Ver <LuArrowRight size={16} aria-hidden="true" />
                                    </button>
                                )}
                                {/* Bajo el umbral la acción existe igual y sin disuadir:
                                    constituir siempre está permitido. */}
                                {!soloLectura && !vigente && onConstituir && (
                                    <button
                                        className={ob.obligatorio ? 'ob-btn pm-principal' : 'ob-btn'}
                                        type="button"
                                        aria-label={`${vencido ? 'Renovar' : 'Constituir'} ${TIPO_ORGANO_LABEL_CORTO[tipo]}`}
                                        onClick={() => onConstituir(tipo, !ob.obligatorio)}
                                    >
                                        {vencido ? 'Renovar' : 'Constituir'}
                                    </button>
                                )}
                            </div>
                        </div>
                    );
                })}

                {/* Registros e indicadores de SST (ítems 46 y 47 del FUF).
                    Son EXCLUYENTES: el sistema exige uno u otro según la obligación
                    calculada, nunca ambos. El contenido no se valida — se lista como
                    ayuda para que quien lo prepara sepa qué debe incluir. */}
                {resumen.registrosIndicadores && (() => {
                    const { perfil, articulo, itemFuf } = resumen.registrosIndicadores;
                    const periodo = periodoAnual();
                    const { estado, documento } = estadoDocumentoPeriodico(regDocs, periodo);
                    return (
                        <div className="pm-fila pm-fila--alta">
                            <div className="pm-texto">
                                <span className="pm-titulo">Registros e indicadores de SST {periodo}</span>
                                <span className="pm-dato">
                                    <span className={estado === 'Cargado' ? 'pm-bien' : 'pm-falta'}>{estado}</span> · {articulo} · FUF {itemFuf}
                                </span>
                                <span className="pm-dato pm-contenido">
                                    Debe contener:
                                    <ul>{CONTENIDO_REGISTROS_INDICADORES[perfil].map((c) => <li key={c}>{c}</li>)}</ul>
                                </span>
                                {errorSubida && <span className="pm-dato pm-falta" role="alert">{errorSubida}</span>}
                            </div>
                            {!soloLectura && (
                                <div className="pm-acciones">
                                    <label className="ob-btn pm-subir">
                                        {subiendoReg ? 'Subiendo…' : documento ? 'Reemplazar' : 'Cargar'}
                                        <input type="file" accept="application/pdf,image/*" disabled={subiendoReg}
                                            aria-label={`${documento ? 'Reemplazar' : 'Cargar'} registros e indicadores ${periodo}`}
                                            onChange={(e) => {
                                                const f = e.target.files?.[0];
                                                if (f) void subirRegistros(f, periodo);
                                                e.target.value = '';
                                            }} />
                                    </label>
                                </div>
                            )}
                        </div>
                    );
                })()}
            </div>
        </div>
    );
}
