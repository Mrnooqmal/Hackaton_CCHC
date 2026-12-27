export type TipoPapel = 'diat' | 'diep' | 'informe_investigacion' | 'plan_medidas' | 'constancia_aviso_autoridad' | 'otro';

export const TIPOS_PAPEL: Record<TipoPapel, { etiqueta: string; salud: boolean }> = {
    diat: { etiqueta: 'DIAT (denuncia individual de accidente del trabajo)', salud: true },
    diep: { etiqueta: 'DIEP (denuncia individual de enfermedad profesional)', salud: true },
    informe_investigacion: { etiqueta: 'Informe de investigación', salud: false },
    plan_medidas: { etiqueta: 'Plan de medidas correctivas', salud: false },
    constancia_aviso_autoridad: { etiqueta: 'Constancia del aviso a la Inspección del Trabajo y a la SEREMI de Salud', salud: false },
    otro: { etiqueta: 'Otro respaldo', salud: false },
};

export const ORDEN_TIPOS_PAPEL: TipoPapel[] = ['diat', 'diep', 'informe_investigacion', 'plan_medidas', 'constancia_aviso_autoridad', 'otro'];

export const esTipoPapel = (tipo: unknown): tipo is TipoPapel =>
    typeof tipo === 'string' && Object.prototype.hasOwnProperty.call(TIPOS_PAPEL, tipo);
export const etiquetaTipoPapel = (tipo: unknown): string => (esTipoPapel(tipo) ? TIPOS_PAPEL[tipo].etiqueta : 'Documento');
export const tipoPapelConSalud = (tipo: unknown): boolean => esTipoPapel(tipo) && TIPOS_PAPEL[tipo].salud;

export const EXTENSION_POR_MIME: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
};
export const MIME_PAPELES: string[] = Object.keys(EXTENSION_POR_MIME);
export const MAX_BYTES_PAPEL = 15 * 1024 * 1024;
export const MAX_PAPELES_POR_CASO = 30;
export const MAX_PAPELES_GUARDADOS = 60;
export const admiteOtroPapel = (papeles?: { anulado?: unknown; legado?: boolean; firmado?: boolean }[]) => {
    const lista = Array.isArray(papeles) ? papeles.filter((p) => p && !p.legado && !p.firmado) : [];
    return lista.length < MAX_PAPELES_GUARDADOS && lista.filter((p) => !p.anulado).length < MAX_PAPELES_POR_CASO;
};

export interface CasoParaPapeles {
    rechazado?: boolean;
    incidentId?: string;
    tenantId?: string;
    tipo?: string;
    clasificacion?: string;
    gravedad?: string;
    altoPotencial?: boolean;
    evidencias?: unknown[];
    gobernanza?: { responsableId?: string | null; plazoRespuestaISO?: string | null; comentarioCierre?: string | null } | null;
    medidasCorrectivas?: unknown[];
    informeDocumentId?: string | null;
    anonimizadoEl?: string | null;
    papeles?: { tipo?: string; s3Key?: string; anulado?: unknown }[];
    documentos?: Record<string, { s3Key?: unknown; fileName?: unknown; fileType?: unknown; uploadedAt?: unknown } | null | undefined> | null;
}

export interface PapelRequerido {
    clave: string;
    etiqueta: string;
    cumplido: boolean;
    tipoDocumento: TipoPapel | null;
}

export interface AvanceDelCaso {
    cumplidos: number;
    total: number;
    porcentaje: number;
}

export const TIPOS_HALLAZGO = ['condicion_subestandar', 'accion_subestandar'];
export const TIPOS_INCIDENTE = ['accidente', 'incidente'];
export const GRAVEDADES = ['leve', 'grave', 'fatal'];

export const clasificacionDelTipo = (tipo?: string | null): 'hallazgo' | 'incidente' =>
    (TIPOS_HALLAZGO.includes(tipo ?? '') ? 'hallazgo' : 'incidente');

export const esHallazgo = (inc?: CasoParaPapeles | null): boolean =>
    (inc?.clasificacion ? inc.clasificacion === 'hallazgo' : TIPOS_HALLAZGO.includes(inc?.tipo ?? ''));

export const MAX_MEDIDAS_INMEDIATAS = 1000;
export const MAX_COMENTARIO_CIERRE = 1000;
export const MAX_MOTIVO_REAPERTURA = 500;
export const MAX_MOTIVO_ANULACION = 500;
export const MIN_MOTIVO_RECLASIFICACION = 10;
export const MAX_MOTIVO_RECLASIFICACION = 500;
export const CAUSA_CIERRE_RECLASIFICACION = 'reclasificacion';
export const MAX_EVIDENCIAS_POR_ENVIO = 10;
export const MAX_EVIDENCIAS_TOTAL = 20;
export const MAX_BYTES_FOTO = 15 * 1024 * 1024;

export const EXTENSION_POR_MIME_FOTO: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/heic': 'heic',
    'image/heif': 'heif',
};
export const MIME_FOTOS: string[] = Object.keys(EXTENSION_POR_MIME_FOTO);

const hayTexto = (v: unknown) => typeof v === 'string' && v.trim() !== '';
const hayLista = (v: unknown) => Array.isArray(v) && v.length > 0;

const TIPOS_PAPEL_ANTERIORES = ['diat', 'diep'];

export function papelesDelCaso(inc?: CasoParaPapeles | null): Array<{ tipo?: string; s3Key?: string; [campo: string]: unknown }> {
    const lista = inc?.papeles;
    const nuevos = Array.isArray(lista) ? lista.filter(Boolean) : [];
    const documentos = inc?.documentos;
    if (!documentos || typeof documentos !== 'object' || !inc?.tenantId || !inc?.incidentId) return nuevos;
    const prefijos = [`tenants/${inc.tenantId}/incidentes/${inc.incidentId}/`, `${inc.incidentId}/documents/`];
    const anteriores: Array<{ tipo?: string; s3Key?: string; [campo: string]: unknown }> = [];
    for (const tipo of TIPOS_PAPEL_ANTERIORES) {
        const d = documentos[tipo];
        const clave = d?.s3Key;
        if (typeof clave !== 'string' || !prefijos.some((p) => clave.startsWith(p)) || clave.includes('..')) continue;
        if (nuevos.some((p) => p.s3Key === clave)) continue;
        anteriores.push({
            papelId: `anterior-${tipo}`,
            tipo,
            nombreArchivo: typeof d?.fileName === 'string' ? d.fileName : '',
            tipoMime: typeof d?.fileType === 'string' ? d.fileType : '',
            s3Key: clave,
            subidoPor: null,
            subidoEn: typeof d?.uploadedAt === 'string' ? d.uploadedAt : null,
            fechaDocumento: null,
            tamano: null,
            huella: null,
            legado: true,
        });
    }
    return [...nuevos, ...anteriores];
}

const hayPapel = (inc: CasoParaPapeles, tipo: TipoPapel) => papelesDelCaso(inc).some((p) => p?.tipo === tipo && !p.anulado);

const tieneInforme = (inc: CasoParaPapeles) => hayPapel(inc, 'informe_investigacion') || hayTexto(inc?.informeDocumentId);

const GRAVEDADES_RESERVADAS = ['grave', 'fatal'];

export function reservadoAlAdministrador(incidente?: CasoParaPapeles | null): 'gravedad' | 'diat' | null {
    const inc = incidente || {};
    if (inc.tipo === 'accidente' && GRAVEDADES_RESERVADAS.includes(inc.gravedad ?? '')) return 'gravedad';
    if (hayPapel(inc, 'diat')) return 'diat';
    return null;
}

export function papelesRequeridos(incidente?: CasoParaPapeles | null): PapelRequerido[] {
    const inc = incidente || {};
    const lista: PapelRequerido[] = [];
    const exigir = (clave: string, etiqueta: string, cumplido: boolean, tipoDocumento: TipoPapel | null = null) =>
        lista.push({ clave, etiqueta, cumplido: Boolean(cumplido), tipoDocumento });

    if (inc.anonimizadoEl || esRechazado(inc)) return lista;

    if (esHallazgo(inc)) {
        exigir('foto', 'Al menos una foto del hallazgo', hayLista(inc.evidencias));
        exigir('comentario_cierre', 'Comentario de cierre', hayTexto(inc.gobernanza?.comentarioCierre));
        return lista;
    }

    const informe = () => exigir('informe_investigacion', etiquetaTipoPapel('informe_investigacion'), tieneInforme(inc), 'informe_investigacion');

    if (inc.tipo === 'accidente') {
        exigir('diat', 'DIAT', hayPapel(inc, 'diat'), 'diat');
        informe();
        exigir('plan_medidas', etiquetaTipoPapel('plan_medidas'), hayPapel(inc, 'plan_medidas') || hayLista(inc.medidasCorrectivas), 'plan_medidas');
        if (inc.gravedad === 'grave' || inc.gravedad === 'fatal') {
            exigir('constancia_aviso_autoridad', 'Constancia del aviso a la Inspección del Trabajo y a la SEREMI de Salud',
                hayPapel(inc, 'constancia_aviso_autoridad'), 'constancia_aviso_autoridad');
        }
        return lista;
    }

    if (inc.altoPotencial === true) informe();
    return lista;
}

export function avanceDelCaso(incidente?: CasoParaPapeles | null): AvanceDelCaso {
    const requeridos = papelesRequeridos(incidente);
    const total = requeridos.length;
    const cumplidos = requeridos.filter((p) => p.cumplido).length;
    return { cumplidos, total, porcentaje: total === 0 ? 100 : Math.round((cumplidos / total) * 100) };
}

export const PERMISO_CLASIFICAR = 'incidentes.calificar_accidente';
export const PERMISO_GESTIONAR = 'incidentes.reportar';

export type EstadoMedida = 'pendiente' | 'en_proceso' | 'completada' | 'verificada';
export const ESTADOS_MEDIDA: EstadoMedida[] = ['pendiente', 'en_proceso', 'completada', 'verificada'];
export const medidaTerminada = (m?: { estado?: string } | null): boolean => m?.estado === 'completada' || m?.estado === 'verificada';

export type PasoDelCaso = 'clasificar' | 'papeles' | 'cerrar' | 'cerrado';

export interface SiguientePaso {
    paso: PasoDelCaso;
    titulo: string;
    detalle: string;
    permiso: string | null;
}

export interface CasoParaPasos extends Omit<CasoParaPapeles, 'medidasCorrectivas'> {
    estado?: string;
    triaje?: unknown;
    medidasCorrectivas?: { numero?: number | string; medida?: string; estado?: string }[];
    gobernanza?: { responsableId?: string | null; plazoRespuestaISO?: string | null; comentarioCierre?: string | null; estadoCierre?: string | null } | null;
}

export const esRechazado = (inc?: { rechazado?: boolean } | null): boolean => inc?.rechazado === true;

export const tieneHistoriaDeIncidente = (inc: {
    fueIncidente?: boolean;
    reclasificacion?: unknown;
    documentos?: { diat?: unknown; diep?: unknown } | null;
    papeles?: { tipo?: string }[];
    triaje?: unknown;
}): boolean => Boolean(inc.fueIncidente || inc.reclasificacion || inc.documentos?.diat || inc.documentos?.diep
    || inc.papeles?.some((p) => p.tipo === 'diat' || p.tipo === 'diep')
    || (inc.triaje as { anteriores?: { tipo?: string; clasificacion?: string }[] } | null | undefined)?.anteriores?.some((t) => t.clasificacion === 'incidente' || t.tipo === 'incidente' || t.tipo === 'accidente'));

export const estaCerrado = (inc?: CasoParaPasos | null): boolean => (esHallazgo(inc)
    ? inc?.gobernanza?.estadoCierre === 'cerrado' || inc?.estado === 'cerrado'
    : inc?.estado === 'cerrado');

export function pendientesDeCierre(incidente?: CasoParaPasos | null, comentarioCierre?: string | null): string[] {
    const inc: CasoParaPasos = incidente || {};
    const evaluado: CasoParaPasos = esHallazgo(inc) && hayTexto(comentarioCierre)
        ? { ...inc, gobernanza: { ...(inc.gobernanza || {}), comentarioCierre } }
        : inc;
    const faltas: string[] = [];
    if (!inc.triaje) faltas.push('Clasificar el reporte (tipo y gravedad).');
    for (const p of papelesRequeridos(evaluado as CasoParaPapeles)) {
        if (!p.cumplido) faltas.push(`Falta: ${p.etiqueta}.`);
    }
    return faltas;
}

export function siguientePaso(incidente?: CasoParaPasos | null): SiguientePaso {
    const inc: CasoParaPasos = incidente || {};
    if (inc.anonimizadoEl) {
        return { paso: 'cerrado', titulo: 'Caso anonimizado', detalle: 'Los datos personales de este caso se eliminaron al vencer su plazo de conservación. No admite cambios.', permiso: null };
    }
    if (estaCerrado(inc)) {
        return { paso: 'cerrado', titulo: 'Caso cerrado', detalle: 'El caso está cerrado y ya no admite cambios.', permiso: null };
    }
    const hallazgo = esHallazgo(inc);
    if (!inc.triaje) {
        return {
            paso: 'clasificar',
            titulo: 'Clasificar el reporte',
            detalle: hallazgo
                ? 'Confirmar que es un hallazgo y si es una condición o una acción subestándar.'
                : 'Confirmar el tipo de caso, la gravedad y si pudo haber sido más grave.',
            permiso: PERMISO_CLASIFICAR,
        };
    }
    const faltantes = papelesRequeridos(inc as CasoParaPapeles).filter((p) => !p.cumplido && p.clave !== 'comentario_cierre');
    if (faltantes.length > 0) {
        return {
            paso: 'papeles',
            titulo: 'Juntar los papeles del caso',
            detalle: `Falta: ${faltantes.map((p) => p.etiqueta).join('; ')}.`,
            permiso: PERMISO_GESTIONAR,
        };
    }
    return {
        paso: 'cerrar',
        titulo: 'Cerrar el caso',
        detalle: hallazgo ? 'Todo está al día. Falta cerrarlo con un comentario de cierre.' : inc.tipo === 'accidente' ? 'Papeles y plan de medidas correctivas completos. Falta cerrarlo con un comentario de cierre.' : 'Papeles completos. Falta cerrarlo con un comentario de cierre.',
        permiso: PERMISO_CLASIFICAR,
    };
}
