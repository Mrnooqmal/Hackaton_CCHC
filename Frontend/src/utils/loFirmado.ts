import { REQUEST_TYPES, type DocumentoAdjunto, type NewSignature, type SignatureRequest } from '../api/signatureRequests.api';

export interface FirmaDelHistorial {
    firma: NewSignature;
    solicitud: SignatureRequest | null;
}

/** Algo que se firmó y se puede volver a ver, y dónde se ve. */
export type LoFirmado =
    /** El archivo exacto que se firmó: un adjunto de la solicitud o una versión archivada. */
    | { clase: 'archivo'; archivo: DocumentoAdjunto }
    /** Un documento del repositorio, en su versión vigente. */
    | { clase: 'documento'; id: string }
    | { clase: 'encuesta'; id: string }
    | { clase: 'actividad'; id: string };

/**
 * Lo que firmó una firma. Vacío si no hay nada que abrir (una charla sin
 * adjuntos, el enrolamiento) o si ya no se sabe qué archivo fue: antes que
 * mostrar uno que la persona no firmó, no se ofrece ninguno.
 */
export function loFirmado({ firma, solicitud }: FirmaDelHistorial): LoFirmado[] {
    const adjuntos = (firma.documentosFirmados?.length ? firma.documentosFirmados : solicitud?.documentos || [])
        .filter((d) => d.url);
    if (adjuntos.length) return adjuntos.map((archivo) => ({ clase: 'archivo', archivo }));

    const tipo = firma.referenciaTipo || solicitud?.referenciaTipo;
    const id = firma.referenciaId || solicitud?.referenciaId || solicitud?.documentId;
    if (!id) return [];
    if (tipo === 'survey') return [{ clase: 'encuesta', id }];
    if (tipo === 'activity') return [{ clase: 'actividad', id }];
    if (tipo !== 'document') return [];

    const version = firma.versionFirmada;
    if (version) {
        return [{ clase: 'archivo', archivo: { nombre: version.archivoNombre || tituloDeFirma({ firma, solicitud }), url: version.s3Key, tipo: '', tamaño: 0 } }];
    }
    return firma.estado === 'superada' ? [] : [{ clase: 'documento', id }];
}

const VER: Record<LoFirmado['clase'], string> = {
    archivo: 'Ver documento',
    documento: 'Ver documento',
    encuesta: 'Ver encuesta',
    actividad: 'Ver actividad',
};
export const etiquetaVer = (item: LoFirmado) => VER[item.clase];

/** El tipo según la solicitud; agrupa el filtro del historial. */
export const etiquetaTipo = (firma: NewSignature) =>
    REQUEST_TYPES[firma.requestTipo]?.label || firma.requestTipoLabel || firma.requestTipo
    || (firma.tipoFirma === 'enrolamiento' ? 'Enrolamiento' : 'Documento');

/** El tipo más preciso que se conoce: "Reglamento Interno" antes que "Documento DS44". */
export const tipoPreciso = (firma: NewSignature) => firma.requestTipoLabel || etiquetaTipo(firma);

const TIPOS_DE_ACTIVIDAD = new Set(['CHARLA_5MIN', 'CAPACITACION', 'CAPACITACION_SST', 'INDUCCION']);

/** Qué clase de cosa se firmó, para reconocerla de un vistazo aunque no haya nada que abrir. */
export const claseDeFirma = ({ firma }: FirmaDelHistorial): 'documento' | 'encuesta' | 'actividad' => {
    if (firma.referenciaTipo === 'survey') return 'encuesta';
    if (firma.referenciaTipo === 'activity' || TIPOS_DE_ACTIVIDAD.has(firma.requestTipo)) return 'actividad';
    return 'documento';
};

export const tituloDeFirma = ({ firma, solicitud }: FirmaDelHistorial) =>
    firma.requestTitulo || solicitud?.titulo || tipoPreciso(firma);

export const fechaDeFirma = (firma: NewSignature) => firma.timestamp || firma.createdAt;

const enChile = (valor: string, opciones: Intl.DateTimeFormatOptions) => {
    const d = new Date(valor);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('es-CL', { ...opciones, timeZone: 'America/Santiago' });
};
export const horaDeFirma = (firma: NewSignature) => enChile(fechaDeFirma(firma), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const fechaLargaDeFirma = (firma: NewSignature) => enChile(fechaDeFirma(firma), { day: 'numeric', month: 'long', year: 'numeric' });

/** Cómo se nombra cada estado y si pide atención. "Válida" es lo esperado. */
export const ESTADO_FIRMA: Record<string, { corto: string; largo: string; tono: 'ok' | 'alerta' | 'neutro' }> = {
    valida: { corto: 'Válida', largo: 'Firma válida', tono: 'ok' },
    disputada: { corto: 'Disputada', largo: 'Firma disputada', tono: 'alerta' },
    revocada: { corto: 'Revocada', largo: 'Firma revocada', tono: 'alerta' },
    superada: { corto: 'Versión anterior', largo: 'Firma de una versión anterior', tono: 'neutro' },
    pendiente: { corto: 'Pendiente', largo: 'Firma pendiente', tono: 'neutro' },
};
export const estadoDeFirma = (firma: NewSignature) =>
    ESTADO_FIRMA[firma.estado] || { corto: firma.estado, largo: firma.estado, tono: 'neutro' as const };
