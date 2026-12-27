const TIPOS_PAPEL = {
    diat: { etiqueta: 'DIAT (denuncia individual de accidente del trabajo)', salud: true },
    diep: { etiqueta: 'DIEP (denuncia individual de enfermedad profesional)', salud: true },
    informe_investigacion: { etiqueta: 'Informe de investigación', salud: false },
    plan_medidas: { etiqueta: 'Plan de medidas correctivas', salud: false },
    constancia_aviso_autoridad: { etiqueta: 'Constancia del aviso a la Inspección del Trabajo y a la SEREMI de Salud', salud: false },
    otro: { etiqueta: 'Otro respaldo', salud: false },
};

const ORDEN_TIPOS_PAPEL = ['diat', 'diep', 'informe_investigacion', 'plan_medidas', 'constancia_aviso_autoridad', 'otro'];

const esTipoPapel = (tipo) => typeof tipo === 'string' && Object.prototype.hasOwnProperty.call(TIPOS_PAPEL, tipo);
const etiquetaTipoPapel = (tipo) => (esTipoPapel(tipo) ? TIPOS_PAPEL[tipo].etiqueta : 'Documento');
const tipoPapelConSalud = (tipo) => esTipoPapel(tipo) && TIPOS_PAPEL[tipo].salud;

const EXTENSION_POR_MIME = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
};
const MIME_PAPELES = Object.keys(EXTENSION_POR_MIME);
const MAX_BYTES_PAPEL = 15 * 1024 * 1024;
const MAX_PAPELES_POR_CASO = 30;
const MAX_PAPELES_GUARDADOS = 60;
const admiteOtroPapel = (papeles) => {
    const lista = Array.isArray(papeles) ? papeles.filter((p) => p && !p.legado && !p.firmado) : [];
    return lista.length < MAX_PAPELES_GUARDADOS && lista.filter((p) => !p.anulado).length < MAX_PAPELES_POR_CASO;
};

const TIPOS_HALLAZGO = ['condicion_subestandar', 'accion_subestandar'];
const TIPOS_INCIDENTE = ['accidente', 'incidente'];
const GRAVEDADES = ['leve', 'grave', 'fatal'];

const clasificacionDelTipo = (tipo) => (TIPOS_HALLAZGO.includes(tipo) ? 'hallazgo' : 'incidente');

const esHallazgo = (inc) => (inc?.clasificacion ? inc.clasificacion === 'hallazgo' : TIPOS_HALLAZGO.includes(inc?.tipo));

const MAX_MEDIDAS_INMEDIATAS = 1000;
const MAX_COMENTARIO_CIERRE = 1000;
const MAX_MOTIVO_REAPERTURA = 500;
const MAX_MOTIVO_ANULACION = 500;
const MIN_MOTIVO_RECLASIFICACION = 10;
const MAX_MOTIVO_RECLASIFICACION = 500;
const CAUSA_CIERRE_RECLASIFICACION = 'reclasificacion';
const esRechazado = (inc) => inc?.rechazado === true;
const tieneHistoriaDeIncidente = (inc) => Boolean(inc?.fueIncidente || inc?.reclasificacion || inc?.documentos?.diat || inc?.documentos?.diep
    || inc?.papeles?.some((p) => p.tipo === 'diat' || p.tipo === 'diep')
    || inc?.triaje?.anteriores?.some((t) => t.clasificacion === 'incidente' || TIPOS_INCIDENTE.includes(t.tipo)));
const PAPEL_INFORME_FIRMADO = 'informe-firmado';
const MAX_EVIDENCIAS_POR_ENVIO = 10;
const MAX_EVIDENCIAS_TOTAL = 20;
const MAX_BYTES_FOTO = 15 * 1024 * 1024;

const EXTENSION_POR_MIME_FOTO = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/heic': 'heic',
    'image/heif': 'heif',
};
const MIME_FOTOS = Object.keys(EXTENSION_POR_MIME_FOTO);

const hayTexto = (v) => typeof v === 'string' && v.trim() !== '';
const hayLista = (v) => Array.isArray(v) && v.length > 0;

const TIPOS_PAPEL_ANTERIORES = ['diat', 'diep'];
function papelesDelCaso(inc) {
    const nuevos = Array.isArray(inc?.papeles) ? inc.papeles.filter(Boolean) : [];
    const documentos = inc?.documentos;
    if (!documentos || typeof documentos !== 'object' || !inc?.tenantId || !inc?.incidentId) return nuevos;
    const prefijos = [`tenants/${inc.tenantId}/incidentes/${inc.incidentId}/`, `${inc.incidentId}/documents/`];
    const anteriores = [];
    for (const tipo of TIPOS_PAPEL_ANTERIORES) {
        const d = documentos[tipo];
        const clave = d?.s3Key;
        if (typeof clave !== 'string' || !prefijos.some((p) => clave.startsWith(p)) || clave.includes('..')) continue;
        if (nuevos.some((p) => p.s3Key === clave)) continue;
        anteriores.push({
            papelId: `anterior-${tipo}`,
            tipo,
            nombreArchivo: typeof d.fileName === 'string' ? d.fileName : '',
            tipoMime: typeof d.fileType === 'string' ? d.fileType : '',
            s3Key: clave,
            subidoPor: null,
            subidoEn: typeof d.uploadedAt === 'string' ? d.uploadedAt : null,
            fechaDocumento: null,
            tamano: null,
            huella: null,
            legado: true,
        });
    }
    return [...nuevos, ...anteriores];
}

const hayPapel = (inc, tipo) => papelesDelCaso(inc).some((p) => p?.tipo === tipo && !p.anulado);

const tieneInforme = (inc) => hayPapel(inc, 'informe_investigacion') || hayTexto(inc?.informeDocumentId);

function papelesRequeridos(incidente) {
    const inc = incidente || {};
    const lista = [];
    const exigir = (clave, etiqueta, cumplido, tipoDocumento = null) => lista.push({ clave, etiqueta, cumplido: Boolean(cumplido), tipoDocumento });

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

function avanceDelCaso(incidente) {
    const requeridos = papelesRequeridos(incidente);
    const total = requeridos.length;
    const cumplidos = requeridos.filter((p) => p.cumplido).length;
    return { cumplidos, total, porcentaje: total === 0 ? 100 : Math.round((cumplidos / total) * 100) };
}

const GRAVEDADES_RESERVADAS = ['grave', 'fatal'];

function reservadoAlAdministrador(incidente) {
    const inc = incidente || {};
    if (inc.tipo === 'accidente' && GRAVEDADES_RESERVADAS.includes(inc.gravedad)) return 'gravedad';
    if (hayPapel(inc, 'diat')) return 'diat';
    return null;
}

const PERMISO_CLASIFICAR = 'incidentes.calificar_accidente';
const PERMISO_GESTIONAR = 'incidentes.reportar';

const ESTADOS_MEDIDA = ['pendiente', 'en_proceso', 'completada', 'verificada'];
const medidaTerminada = (m) => m?.estado === 'completada' || m?.estado === 'verificada';

const estaCerrado = (inc) => (esHallazgo(inc)
    ? inc?.gobernanza?.estadoCierre === 'cerrado' || inc?.estado === 'cerrado'
    : inc?.estado === 'cerrado');

function pendientesDeCierre(incidente, comentarioCierre) {
    const inc = incidente || {};
    const evaluado = esHallazgo(inc) && hayTexto(comentarioCierre)
        ? { ...inc, gobernanza: { ...(inc.gobernanza || {}), comentarioCierre } }
        : inc;
    const faltas = [];
    if (!inc.triaje) faltas.push('Clasificar el reporte (tipo y gravedad).');
    for (const p of papelesRequeridos(evaluado)) {
        if (!p.cumplido) faltas.push(`Falta: ${p.etiqueta}.`);
    }
    return faltas;
}

function siguientePaso(incidente) {
    const inc = incidente || {};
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
    const faltantes = papelesRequeridos(inc).filter((p) => !p.cumplido && p.clave !== 'comentario_cierre');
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

module.exports = {
    TIPOS_PAPEL, ORDEN_TIPOS_PAPEL, esTipoPapel, etiquetaTipoPapel, tipoPapelConSalud,
    EXTENSION_POR_MIME, MIME_PAPELES, MAX_BYTES_PAPEL, MAX_PAPELES_POR_CASO, MAX_PAPELES_GUARDADOS, admiteOtroPapel,
    TIPOS_HALLAZGO, TIPOS_INCIDENTE, GRAVEDADES, clasificacionDelTipo,
    MAX_MEDIDAS_INMEDIATAS, MAX_COMENTARIO_CIERRE, MAX_MOTIVO_REAPERTURA, MAX_MOTIVO_ANULACION, PAPEL_INFORME_FIRMADO, MAX_EVIDENCIAS_POR_ENVIO, MAX_EVIDENCIAS_TOTAL, MAX_BYTES_FOTO,
    EXTENSION_POR_MIME_FOTO, MIME_FOTOS,
    esHallazgo, papelesDelCaso, tieneInforme, hayTexto, hayLista, papelesRequeridos, avanceDelCaso,
    PERMISO_CLASIFICAR, PERMISO_GESTIONAR, ESTADOS_MEDIDA,
    medidaTerminada, estaCerrado, pendientesDeCierre, siguientePaso,
    MIN_MOTIVO_RECLASIFICACION, MAX_MOTIVO_RECLASIFICACION, CAUSA_CIERRE_RECLASIFICACION, esRechazado, tieneHistoriaDeIncidente, reservadoAlAdministrador,
};
