const { Router } = require('itty-router');
const { sinCache } = require('../../lib/utils/response');
const { vigente } = require('../../lib/incidentes-lectura');
const { IncidentsRepository } = require('./incidents.repository');
const { crearPapelera, puedeUsarPapelera, motivoDeReserva } = require('./papelera');
const { PERMISSIONS, personaPuede } = require('../../lib/permissions');
const { tenantParaPermisosEstricto } = require('../../lib/auth/permisos-empresa');
const { verificarEntrega } = require('../../lib/huellaArchivo');
const { conSesion, sesionPuede } = require('../../lib/auth/sesion');
const { conNeutro } = require('../../lib/degradacion');
const { personaDeLaEmpresa, personasDeLaEmpresa, obraDeLaEmpresa } = require('../../lib/auth/pertenencia');
const { fechaHoraChile } = require('../../lib/utils/fechaChile');
const { cortar } = require('../../lib/utils/texto');
const { conAuditoriaSalud, anotarAccesoSalud, TIPOS: TIPOS_ACCESO_SALUD } = require('../../lib/gobernanza/auditoriaSalud');
const {
    ORDEN_TIPOS_PAPEL, esTipoPapel, tipoPapelConSalud, papelesDelCaso, MIME_PAPELES, MAX_BYTES_PAPEL, MAX_PAPELES_POR_CASO, admiteOtroPapel, MAX_MOTIVO_ANULACION, PAPEL_INFORME_FIRMADO,
    papelesRequeridos, avanceDelCaso,
    PERMISO_CLASIFICAR, PERMISO_GESTIONAR,
    medidaTerminada, estaCerrado, pendientesDeCierre, siguientePaso,
    TIPOS_HALLAZGO, TIPOS_INCIDENTE, GRAVEDADES, clasificacionDelTipo, esHallazgo, tieneHistoriaDeIncidente, esRechazado,
    MIN_MOTIVO_RECLASIFICACION, MAX_MOTIVO_RECLASIFICACION, reservadoAlAdministrador,
    MAX_COMENTARIO_CIERRE, MAX_MOTIVO_REAPERTURA, MAX_EVIDENCIAS_POR_ENVIO, MAX_EVIDENCIAS_TOTAL, MIME_FOTOS, EXTENSION_POR_MIME_FOTO,
} = require('../../lib/casos');
const { resumenDelCaso, evaluarCierre, ERROR_ANONIMIZADO } = require('../../lib/casos-servidor');
const auditoria = require('../../lib/gobernanza/auditoria');
const { normalizeRol } = require('../../lib/utils/validation');

const incidentsRepo = new IncidentsRepository();
const router = Router();

const TIPOS_CLASIFICABLES = [...TIPOS_HALLAZGO, ...TIPOS_INCIDENTE];

// ─── Taxonomia reunion 2026-06-10: hallazgos vs incidentes ───────────────────
// Hallazgos: reportables por cualquier trabajador, con marco de gobernanza.
// Incidentes/accidentes: creacion restringida a quien tenga 'incidentes.reportar'.

/**
 * Sesión de la request, o la respuesta 401 lista para devolver.
 *
 * `itty-router` no pasa el evento de Lambda a los handlers salvo por
 * `request.event`, así que la sesión se resuelve acá y no en un middleware.
 */
const sesionDe = (request) => conSesion(request.event);

/**
 * Incidente de la empresa de la sesión, o null.
 *
 * La tabla está indexada por `incidentId`: con el id se leía, se editaba, se
 * calificaba como accidente y se descargaba la documentación de un incidente de
 * cualquier empresa. Son datos de salud de una persona identificable. 404.
 */
const incidenteDeLaEmpresa = async (incidentId, sesion) => {
    const item = await conNeutro('incidente.pertenencia', () => incidentsRepo.getItem(incidentId), null);
    return item && item.tenantId === sesion.tenantId ? item : null;
};

const incidenteDelTenant = async (incidentId, sesion) => {
    const item = await incidenteDeLaEmpresa(incidentId, sesion);
    return item && vigente(item) ? item : null;
};

const incidenteParaLeer = async (incidentId, sesion) => {
    const item = await incidenteDeLaEmpresa(incidentId, sesion);
    return item && (vigente(item) || puedeUsarPapelera(sesion)) ? item : null;
};

/**
 * Quién lee qué incidentes (fila 7.5, 8 de noviembre de 2026).
 *
 * `GET /incidents` y `GET /incidents/{id}` solo exigían sesión: un trabajador
 * recibía todos los incidentes de la empresa, con el nombre del afectado, el
 * relato, la gravedad y los días perdidos, y en la ficha además el RUT y las
 * lesiones. La pantalla ya escondía el historial sin `incidentes.historial`;
 * la API no. Ahora, sin ese permiso, cada persona lee solo lo que reportó.
 */
const veHistorial = (sesion) => sesionPuede(sesion, PERMISSIONS.INCIDENTES_HISTORIAL);
const puedeLeer = (incidente, sesion) => Boolean(incidente) && (veHistorial(sesion) || incidente.reportadoPor === sesion.personaId);

/** Error 404 uniforme para lo que no es de la empresa de la sesión. */
const noEncontrado = () => jsonResponse({ success: false, error: 'Incidente no encontrado' }, 404);
const sinPermiso = (mensaje) => jsonResponse({ success: false, error: mensaje }, 403);

const rechazoParaEvidencia = (incidente, sesion) => {
    if (!incidente) return noEncontrado();
    if (incidente.reportadoPor === sesion.personaId || sesionPuede(sesion, PERMISSIONS.INCIDENTES_REPORTAR)) return rechazoSiAnonimizado(incidente);
    if (!puedeLeer(incidente, sesion)) return noEncontrado();
    return sinPermiso('Solo quien reportó el caso puede adjuntarle evidencia.');
};

const rechazoParaGestionar = (incidente, sesion, permiso, mensaje) => {
    if (!puedeLeer(incidente, sesion)) return noEncontrado();
    if (!sesionPuede(sesion, permiso)) return sinPermiso(mensaje);
    return rechazoSiAnonimizado(incidente);
};

const rechazoSiAnonimizado = (incidente) => (incidente?.anonimizadoEl
    ? jsonResponse({ success: false, error: ERROR_ANONIMIZADO }, 409)
    : null);

const sinAfectadosDelFlash = ({ afectados, ...flash }) => flash;
const sinAfectado = ({ trabajador, trabajadorNombre, afectadoRutHmac, investigaciones, reporteFlash, ...resto }) => (
    reporteFlash ? { ...resto, reporteFlash: sinAfectadosDelFlash(reporteFlash) } : resto
);

const rechazoSiCerrado = (incidente) => (estaCerrado(incidente)
    ? jsonResponse({ success: false, error: 'El caso está cerrado y no admite cambios. Reábrelo con un motivo si hay que corregirlo.' }, 409)
    : null);

const respuestaPendientes = (pendientes) => jsonResponse({
    success: false,
    error: `Todavía no se puede cerrar el caso. ${pendientes.join(' ')}`,
    pendientes,
}, 409);

// CORS Options Handler
router.options('*', () => {
    return {
        statusCode: 204,
        headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type,Authorization',
            'Access-Control-Max-Age': '86400'
        },
        body: ''
    };
});

const { getPapelera, eliminar, restaurar } = crearPapelera({
    repo: incidentsRepo, sesionDe, parseBody: (event) => parseBody(event), incidenteDelTenant, rechazoParaGestionar, rechazoSiAnonimizado,
    respuesta: (data) => jsonResponse(data), sinPermiso, solicitudInvalida: (error) => solicitudInvalida(error),
    noEncontrado, errorResponse: (err) => errorResponse(err),
});

// Define routes
router
    .post('/incidents', create)
    .get('/incidents', list)
    .get('/incidents/stats', getStats)
    .get('/incidents/analytics', getAnalytics)
    .get('/incidents/casos-resumen', getCasosResumen)
    .get('/incidents/papelera', getPapelera)
    .post('/incidents/upload-evidence', uploadEvidence)
    .get('/incidents/:id', get)
    .put('/incidents/:id', update)
    .post('/incidents/:id/evidencias', agregarEvidencias)
    .put('/incidents/:id/calificar-accidente', calificarAccidente)
    .post('/incidents/:id/viewed', markViewed)
    .post('/incidents/:id/investigations', addInvestigation)
    .put('/incidents/:id/gobernanza', updateGobernanza)
    .put('/incidents/:id/flash-completar', completarFlash)
    .put('/incidents/:id/medidas/:numero', updateMedidaEstado)
    .put('/incidents/:id/triaje', clasificar)
    .put('/incidents/:id/reclasificar-hallazgo', reclasificarComoHallazgo)
    .put('/incidents/:id/cerrar', cerrar)
    .put('/incidents/:id/reabrir', reabrir)
    .post('/incidents/:id/eliminar', eliminar)
    .put('/incidents/:id/restaurar', restaurar)
    .post('/incidents/:id/documents', pedirSubidaDocumento)
    .post('/incidents/:id/documents/confirmar', confirmarDocumento)
    .get('/incidents/:id/documents', getDocuments)
    .get('/incidents/:id/documents/:papelId/enlace', getEnlacePapel)
    .put('/incidents/:id/documents/:papelId/anular', anularPapel);

router.all('*', () => jsonResponse({ error: 'Not Found' }, 404));

// Helper to parse body securely
const parseBody = (event) => {
    try {
        return event.body ? JSON.parse(event.body) : {};
    } catch {
        return {};
    }
};

// Response helpers
const jsonResponse = (data, status = 200) => ({
    statusCode: status,
    headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    },
    body: JSON.stringify(data.success !== undefined ? data : { success: true, data }, sinPapeles),
});

function sinPapeles(clave, valor) {
    return clave === 'papeles' || clave === 'documentos' ? undefined : valor;
}

const errorResponse = (err) => {
    console.error('Handler Error:', err);
    let status = 500;

    if (err.statusCode) {
        status = err.statusCode;
    } else if (err.message.includes('No encontrado') || err.message.includes('not found')) {
        status = 404;
    } else if (err.message.includes('requerido') || err.message.includes('inválido') || err.message.includes('Faltan campos')) {
        status = 400;
    }

    return {
        statusCode: status,
        headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type,Authorization',
        },
        body: JSON.stringify({ success: false, error: err.message }),
    };
};

// Route Handlers
async function create(request) {
    console.log('[HANDLER] Create called - Method:', request.method, 'Path:', request.url);
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;

        const body = parseBody(request.event);
        // La empresa y quien reporta salen de la sesión.
        body.tenantId = sesion.tenantId;
        body.reportadoPor = sesion.personaId;
        delete body.evidencias;
        delete body.medidasCorrectivas;
        delete body.gobernanza;

        if (!body.tipo) return solicitudInvalida('El tipo de reporte es requerido');
        if (!TIPOS_CLASIFICABLES.includes(body.tipo)) {
            return solicitudInvalida(`Tipo inválido. Tipos válidos: ${TIPOS_CLASIFICABLES.join(', ')}`);
        }
        const clasificacion = clasificacionDelTipo(body.tipo);
        if (body.clasificacion !== undefined && body.clasificacion !== clasificacion) {
            return solicitudInvalida(`La clasificación no corresponde al tipo: un ${body.tipo} es de clasificación "${clasificacion}".`);
        }
        body.clasificacion = clasificacion;
        if (body.gravedad !== undefined && !GRAVEDADES.includes(body.gravedad)) {
            return solicitudInvalida(`Gravedad inválida. Valores válidos: ${GRAVEDADES.join(', ')}`);
        }

        // Incidentes/accidentes: requiere permiso 'incidentes.reportar' (sensibilidad
        // legal). El permiso se mira en la sesión, no en un `solicitanteId` del
        // cuerpo que cualquiera podía rellenar con el id de un supervisor.
        if (clasificacion === 'incidente' && !sesionPuede(sesion, PERMISSIONS.INCIDENTES_REPORTAR)) {
            return sinPermiso('No tienes permiso para reportar incidentes y accidentes.');
        }

        // Afectados elegidos del listado: llegan con su identificador, que tiene que
        // ser de la empresa.
        const idsAfectados = (Array.isArray(body.afectados) ? body.afectados : [])
            .map((a) => a?.personaId).filter(Boolean);
        if (idsAfectados.length && !await personasDeLaEmpresa(idsAfectados, sesion)) {
            return jsonResponse({ success: false, error: 'Persona no encontrada' }, 404);
        }

        // Gobernanza de hallazgos: responsable, plazo y verificacion de cierre.
        if (clasificacion === 'hallazgo') {
            // El responsable lo nombra quien reporta, pero tiene que ser de la empresa.
            const rp = await responsableYPlazo(body.responsableId, body.plazoRespuestaISO, sesion);
            if (rp.respuesta) return rp.respuesta;
            body.gobernanza = {
                responsableId: rp.datos.responsableId || null,
                responsableNombre: rp.datos.responsableNombre || null,
                plazoRespuestaISO: rp.datos.plazoRespuestaISO || null,
                estadoCierre: 'abierto',
                verificadoPor: null,
                fechaVerificacion: null,
                comentarioCierre: null
            };
        }

        // Reporte flash: datos minimos, editable en investigacion, con leyenda legal.
        if (clasificacion === 'incidente' && body.esFlash) {
            body.reporteFlash = {
                esFlash: true,
                segunInformacionDisponible: true,
                afectados: body.afectados || [],
                descripcionBreve: cortar(body.descripcionBreve || '', 500),
                severidad: body.gravedad || 'leve',
                evidencias: [],
                ubicacionReferencia: body.ubicacionReferencia || '',
                creadoEn: new Date().toISOString(),
                editadoEn: null
            };
            // Completar campos minimos del incidente desde el flash.
            const primerAfectado = (body.afectados || [])[0] || {};
            body.trabajador = body.trabajador || { nombre: primerAfectado.nombre || 'Por identificar', rut: primerAfectado.rut || '', cargo: primerAfectado.cargo || '' };
            body.descripcion = body.descripcion || body.reporteFlash.descripcionBreve;
            body.centroTrabajo = body.centroTrabajo || body.ubicacionReferencia || 'Por definir';
        }

        const result = await incidentsRepo.create(body, request.event, { personaIdDeSesion: sesion.personaId });
        console.log('[HANDLER] Create result:', result.incident?.incidentId);
        // Return incident data directly for frontend compatibility
        return jsonResponse({
            success: true,
            data: result.incident,
            message: result.message
        }, 201);
    } catch (err) {
        console.error('[HANDLER] Create error:', err.message);
        return errorResponse(err);
    }
}

async function list(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const { obraId, tipo, estado, fechaInicio, fechaFin } = request.query || {};
        const tenantId = ses.sesion.tenantId;
        const { items: todos } = await incidentsRepo.list({ tenantId, obraId, tipo, estado, fechaInicio, fechaFin });
        const items = veHistorial(ses.sesion) ? todos : todos.filter((i) => i.reportadoPor === ses.sesion.personaId).map(sinAfectado);

        // Return in format expected by frontend: data is the array, total is top-level
        return jsonResponse({
            success: true,
            data: items,
            total: items.length
        });
    } catch (err) {
        console.error('Error in list incidents:', err);
        return errorResponse(err);
    }
}

async function get(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        // El mismo 404 que si no existiera: sin permiso, ni saber que está.
        const item = await incidenteParaLeer(request.params.id, ses.sesion);
        if (!puedeLeer(item, ses.sesion)) return noEncontrado();
        const result = await incidentsRepo.get(request.params.id, item);
        const visible = veHistorial(ses.sesion) ? result : sinAfectado(result);
        return jsonResponse({ ...visible, siguientePaso: siguientePaso(result), avance: avanceDelCaso(result), eliminacionReservada: Boolean(motivoDeReserva(result)) });
    } catch (err) {
        return errorResponse(err);
    }
}

async function markViewed(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const incidente = await incidenteDelTenant(request.params.id, ses.sesion);
        if (!puedeLeer(incidente, ses.sesion)) return noEncontrado();
        // Quién lo vio es quien tiene la sesión.
        if (!incidente.anonimizadoEl) await incidentsRepo.markAsViewed(request.params.id, ses.sesion.personaId);
        return jsonResponse({ success: true });
    } catch (err) {
        return errorResponse(err);
    }
}

async function update(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const incidente = await incidenteDelTenant(request.params.id, ses.sesion);
        const rechazo = rechazoParaGestionar(incidente, ses.sesion, PERMISO_GESTIONAR, 'No tienes permiso para editar incidentes.');
        if (rechazo) return rechazo;
        const cerrado = rechazoSiCerrado(incidente);
        if (cerrado) return cerrado;
        const body = parseBody(request.event);
        if (body.evidencias !== undefined) {
            return jsonResponse({ success: false, error: 'Las fotos no se editan por acá: agrégalas con POST /incidents/{id}/evidencias.' }, 400);
        }
        if (body.tipo !== undefined || body.clasificacion !== undefined) {
            return jsonResponse({ success: false, error: 'El tipo y la clasificación no se editan por acá: usa la clasificación del caso (PUT /incidents/{id}/triaje).' }, 400);
        }
        if (body.estado === 'cerrado') {
            return jsonResponse({ success: false, error: 'Para cerrar el caso usa el cierre del caso: exige papeles completos.' }, 400);
        }
        if (body.estado !== undefined) {
            return solicitudInvalida('El estado no se edita por acá: cambia al clasificar, cerrar o reabrir el caso.');
        }
        // `tenantId` no se reasigna por esta vía: mover un incidente de empresa no
        // es una edición, es una fuga.
        delete body.tenantId;
        const result = await incidentsRepo.update(incidente, body);
        // Return incident data directly for frontend compatibility
        return jsonResponse({
            success: true,
            data: result.incident,
            message: result.message
        });
    } catch (err) {
        return errorResponse(err);
    }
}

const NOMBRE_EVIDENCIA = new RegExp(
    `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(${Object.values(EXTENSION_POR_MIME_FOTO).join('|')})$`, 'i'
);

async function agregarEvidencias(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        const incidente = await incidenteDelTenant(request.params.id, sesion);
        const rechazo = rechazoParaEvidencia(incidente, sesion);
        if (rechazo) return rechazo;
        const cerrado = rechazoSiCerrado(incidente);
        if (cerrado) return cerrado;

        const body = parseBody(request.event);
        const claves = Array.isArray(body.evidencias) ? [...new Set(body.evidencias)] : [];
        if (claves.length === 0) {
            return jsonResponse({ success: false, error: 'Faltan las claves de evidencia' }, 400);
        }
        if (claves.length > MAX_EVIDENCIAS_POR_ENVIO) {
            return jsonResponse({ success: false, error: `Máximo ${MAX_EVIDENCIAS_POR_ENVIO} archivos por envío` }, 400);
        }
        const prefijo = `tenants/${sesion.tenantId}/incidentes/${incidente.incidentId}/`;
        const valida = (c) => typeof c === 'string' && c.startsWith(prefijo) && NOMBRE_EVIDENCIA.test(c.slice(prefijo.length));
        if (!claves.every(valida)) {
            return jsonResponse({ success: false, error: 'Clave de evidencia inválida para este incidente' }, 400);
        }

        const previas = Array.isArray(incidente.evidencias) ? incidente.evidencias : [];
        const nuevas = claves.filter((c) => !previas.includes(c));
        if (previas.length + nuevas.length > MAX_EVIDENCIAS_TOTAL) {
            return jsonResponse({ success: false, error: `El caso admite hasta ${MAX_EVIDENCIAS_TOTAL} archivos de evidencia` }, 400);
        }
        const problema = await incidentsRepo.revisarFotos(nuevas);
        if (problema) return jsonResponse({ success: false, error: problema.error }, problema.estado);
        const result = await incidentsRepo.agregarEvidencias(incidente, nuevas);
        return jsonResponse({ success: true, data: { evidencias: result.evidencias } });
    } catch (err) {
        return errorResponse(err);
    }
}

async function calificarAccidente(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const incidente = await incidenteDelTenant(request.params.id, ses.sesion);
        const rechazo = rechazoParaGestionar(incidente, ses.sesion, PERMISSIONS.INCIDENTES_CALIFICAR_ACCIDENTE, 'No tienes permiso para calificar como accidente.');
        if (rechazo) return rechazo;
        const cerrado = rechazoSiCerrado(incidente);
        if (cerrado) return cerrado;
        if (incidente.triaje && incidente.triaje.tipo !== 'accidente') {
            const incident = await incidentsRepo.clasificar(incidente, {
                tipo: 'accidente',
                gravedad: GRAVEDADES.includes(incidente.gravedad) ? incidente.gravedad : 'leve',
            }, ses.sesion.personaId);
            return jsonResponse({ success: true, data: incident, message: 'Calificado como accidente.' });
        }
        const result = await incidentsRepo.update(incidente, {
            tipo: 'accidente',
            clasificacion: 'incidente',
        });
        return jsonResponse({ success: true, data: result.incident, message: 'Calificado como accidente.' });
    } catch (err) {
        return errorResponse(err);
    }
}

async function uploadEvidence(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const body = parseBody(request.event);
        if (typeof body.incidentId !== 'string' || !body.incidentId) {
            return solicitudInvalida('incidentId es requerido.');
        }
        const incidente = await incidenteDelTenant(body.incidentId, ses.sesion);
        const rechazo = rechazoParaEvidencia(incidente, ses.sesion);
        if (rechazo) return rechazo;
        const cerrado = rechazoSiCerrado(incidente);
        if (cerrado) return cerrado;
        if (!MIME_FOTOS.includes(body.fileType)) {
            return solicitudInvalida('Solo se aceptan fotos (JPG, PNG, WebP o HEIC).');
        }
        // La empresa sale de la sesión: es la que arma el prefijo de la clave.
        const result = await incidentsRepo.uploadEvidence({ ...body, tenantId: ses.sesion.tenantId });
        return jsonResponse(result);
    } catch (err) {
        return errorResponse(err);
    }
}

async function getStats(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const { obraId, mes, masaLaboral } = request.query || {};
        const result = await incidentsRepo.getStats({ tenantId: ses.sesion.tenantId, obraId, mes, masaLaboral });
        return jsonResponse(result);
    } catch (err) {
        return errorResponse(err);
    }
}

async function addInvestigation(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const incidente = await incidenteDelTenant(request.params.id, ses.sesion);
        const rechazo = rechazoParaGestionar(incidente, ses.sesion, PERMISO_GESTIONAR, 'No tienes permiso para registrar investigaciones.');
        if (rechazo) return rechazo;
        const cerrado = rechazoSiCerrado(incidente);
        if (cerrado) return cerrado;
        const body = parseBody(request.event);
        const result = await incidentsRepo.addInvestigation(incidente, body);
        return jsonResponse(result);
    } catch (err) {
        return errorResponse(err);
    }
}

async function updateGobernanza(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        const incidente = await incidenteDelTenant(request.params.id, sesion);
        const rechazo = rechazoParaGestionar(incidente, sesion, PERMISO_GESTIONAR, 'Solo supervisores y roles superiores pueden gestionar la gobernanza de hallazgos.');
        if (rechazo) return rechazo;
        const cerrado = rechazoSiCerrado(incidente);
        if (cerrado) return cerrado;
        if (!esHallazgo(incidente)) return solicitudInvalida('La gobernanza solo aplica a hallazgos.');

        const body = parseBody(request.event);
        const ESTADOS = ['abierto', 'en_proceso', 'cerrado'];
        if (body.estadoCierre !== undefined && !ESTADOS.includes(body.estadoCierre)) {
            return solicitudInvalida(`Estado de cierre inválido. Válidos: ${ESTADOS.join(', ')}`);
        }
        if (body.comentarioCierre !== undefined && body.comentarioCierre !== null && typeof body.comentarioCierre !== 'string') {
            return solicitudInvalida('El comentario de cierre no es válido.');
        }
        // Quién verifica y cuándo no lo dice el cliente: el repositorio no los
        // acepta del cuerpo. Antes solo se pisaba `verificadoPor` al cerrar; con
        // cualquier otro estado se guardaba el del cuerpo tal cual.
        const rp = await responsableYPlazo(
            body.responsableId === incidente.gobernanza?.responsableId ? undefined : body.responsableId,
            body.plazoRespuestaISO,
            sesion
        );
        if (rp.respuesta) return rp.respuesta;

        if (body.estadoCierre === 'cerrado') {
            if (!sesionPuede(sesion, PERMISO_CLASIFICAR)) {
                return sinPermiso('Solo quien clasifica incidentes puede cerrar el caso.');
            }
            const propuesta = { ...incidente, gobernanza: { ...(incidente.gobernanza || {}), ...rp.datos } };
            if (body.comentarioCierre !== undefined) propuesta.gobernanza.comentarioCierre = body.comentarioCierre;
            const comentario = typeof propuesta.gobernanza.comentarioCierre === 'string' ? propuesta.gobernanza.comentarioCierre.trim() : '';
            const pendientes = pendientesDeCierre(propuesta, comentario);
            if (pendientes.length > 0) return respuestaPendientes(pendientes);
            if (comentario.length > MAX_COMENTARIO_CIERRE) {
                return solicitudInvalida(`El comentario de cierre admite hasta ${MAX_COMENTARIO_CIERRE} caracteres.`);
            }
            const incident = await incidentsRepo.cerrar(incidente, comentario, sesion.personaId, rp.datos);
            return jsonResponse({ success: true, data: { incident, gobernanza: incident.gobernanza } });
        }

        const cambios = { ...rp.datos };
        if (body.estadoCierre !== undefined) cambios.estadoCierre = body.estadoCierre;
        if (body.comentarioCierre !== undefined) {
            const comentario = body.comentarioCierre === null ? null : body.comentarioCierre.trim();
            if (comentario && comentario.length > MAX_COMENTARIO_CIERRE) {
                return solicitudInvalida(`El comentario de cierre admite hasta ${MAX_COMENTARIO_CIERRE} caracteres.`);
            }
            cambios.comentarioCierre = comentario || null;
        }
        const result = await incidentsRepo.updateGobernanza(incidente, cambios);
        return jsonResponse(result);
    } catch (err) {
        return errorResponse(err);
    }
}

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const MAX_AFECTADOS_FLASH = 50;

const validarCompletarFlash = (body, incidente) => {
    const datos = {};
    if (body.gravedad !== undefined) {
        if (!GRAVEDADES.includes(body.gravedad)) return { error: `Gravedad inválida. Valores válidos: ${GRAVEDADES.join(', ')}` };
        if (incidente.triaje) {
            if (body.gravedad !== incidente.gravedad) {
                return { error: 'La gravedad ya la fijó la clasificación del caso: para cambiarla reclasifícalo (PUT /incidents/{id}/triaje).' };
            }
        } else {
            datos.gravedad = body.gravedad;
        }
    }
    for (const campo of ['descripcion', 'descripcionBreve', 'ubicacionReferencia']) {
        if (body[campo] === undefined) continue;
        if (typeof body[campo] !== 'string') return { error: `El campo ${campo} no es válido.` };
        datos[campo] = body[campo];
    }
    if (body.diasPerdidos !== undefined) {
        if (!Number.isInteger(body.diasPerdidos) || body.diasPerdidos < 0) return { error: 'Los días perdidos deben ser un número entero, cero o más.' };
        datos.diasPerdidos = body.diasPerdidos;
    }
    if (body.afectados !== undefined) {
        if (!Array.isArray(body.afectados) || body.afectados.length > MAX_AFECTADOS_FLASH || !body.afectados.every(esObjeto)) {
            return { error: `Los afectados no son válidos (hasta ${MAX_AFECTADOS_FLASH}).` };
        }
        datos.afectados = body.afectados;
    }
    if (body.trabajador !== undefined) {
        if (!esObjeto(body.trabajador)) return { error: 'El trabajador no es válido.' };
        const texto = (v) => (typeof v === 'string' ? v : '');
        datos.trabajador = {
            nombre: texto(body.trabajador.nombre), rut: texto(body.trabajador.rut),
            genero: texto(body.trabajador.genero), cargo: texto(body.trabajador.cargo),
        };
    }
    return { datos };
};

async function completarFlash(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const incidente = await incidenteDelTenant(request.params.id, ses.sesion);
        const rechazo = rechazoParaGestionar(incidente, ses.sesion, PERMISO_GESTIONAR, 'Solo supervisores y roles superiores pueden completar el reporte flash.');
        if (rechazo) return rechazo;
        const cerrado = rechazoSiCerrado(incidente);
        if (cerrado) return cerrado;
        const validado = validarCompletarFlash(parseBody(request.event), incidente);
        if (validado.error) return solicitudInvalida(validado.error);
        const result = await incidentsRepo.completarFlash(incidente, validado.datos);
        return jsonResponse(result);
    } catch (err) {
        return errorResponse(err);
    }
}

async function updateMedidaEstado(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const incidente = await incidenteDelTenant(request.params.id, ses.sesion);
        const rechazo = rechazoParaGestionar(incidente, ses.sesion, PERMISO_GESTIONAR, 'No tienes permiso para actualizar las medidas correctivas.');
        if (rechazo) return rechazo;
        const body = parseBody(request.event);
        if (estaCerrado(incidente) && !medidaTerminada({ estado: body.estado })) {
            return jsonResponse({ success: false, error: 'El caso está cerrado: sus medidas solo pueden quedar completadas o verificadas.' }, 409);
        }
        const result = await incidentsRepo.updateMedidaEstado(
            incidente,
            decodeURIComponent(request.params.numero),
            body.estado
        );
        return jsonResponse(result);
    } catch (err) {
        return errorResponse(err);
    }
}

const diaValido = (valor) => {
    if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
    const d = new Date(`${valor}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === valor;
};
const hoyChile = () => fechaHoraChile(Date.now()).fecha;

const responsableActivo = async (personaId, sesion) => {
    const persona = await personaDeLaEmpresa(personaId, sesion);
    if (!persona) return { respuesta: jsonResponse({ success: false, error: 'Persona no encontrada' }, 404) };
    if (persona.estado !== 'activo') {
        return { respuesta: jsonResponse({ success: false, error: 'La persona responsable tiene que estar activa.' }, 400) };
    }
    if (persona.solicitudesBloqueo?.length > 0) {
        return { respuesta: jsonResponse({ success: false, error: 'Esa persona no puede quedar como responsable en este momento. Elige a otra.' }, 400) };
    }
    return { persona, nombre: `${persona.nombre || ''} ${persona.apellido || ''}`.trim() };
};

const responsableYPlazo = async (responsableId, plazo, sesion) => {
    const datos = {};
    if (responsableId !== undefined) {
        if (responsableId === null || responsableId === '') {
            datos.responsableId = null;
            datos.responsableNombre = null;
        } else if (typeof responsableId !== 'string') {
            return { respuesta: solicitudInvalida('La persona responsable no es válida.') };
        } else {
            const r = await responsableActivo(responsableId, sesion);
            if (r.respuesta) return r;
            const tenantSafe = await tenantParaPermisosEstricto(sesion.tenantId);
            if (!personaPuede(r.persona, tenantSafe, PERMISSIONS.INCIDENTES_HISTORIAL)) {
                return { respuesta: solicitudInvalida('La persona responsable tiene que poder ver el historial de incidentes.') };
            }
            datos.responsableId = responsableId;
            datos.responsableNombre = r.nombre;
        }
    }
    if (plazo !== undefined) {
        if (plazo === null || plazo === '') {
            datos.plazoRespuestaISO = null;
        } else if (!diaValido(plazo)) {
            return { respuesta: solicitudInvalida('El plazo debe ser una fecha válida (AAAA-MM-DD).') };
        } else {
            datos.plazoRespuestaISO = plazo;
        }
    }
    return { datos };
};

const solicitudInvalida = (error) => jsonResponse({ success: false, error }, 400);

async function clasificar(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        const incidente = await incidenteDelTenant(request.params.id, sesion);
        const rechazo = rechazoParaGestionar(incidente, sesion, PERMISO_CLASIFICAR, 'Solo quien clasifica incidentes puede clasificar el caso.');
        if (rechazo) return rechazo;
        const cerrado = rechazoSiCerrado(incidente);
        if (cerrado) return cerrado;

        const body = parseBody(request.event);
        if (!TIPOS_CLASIFICABLES.includes(body.tipo)) {
            return solicitudInvalida(`Tipo inválido. Valores válidos: ${TIPOS_CLASIFICABLES.join(', ')}`);
        }
        const datos = { tipo: body.tipo };
        if (TIPOS_HALLAZGO.includes(body.tipo)) {
            const rp = await responsableYPlazo(
                body.responsableId === incidente.gobernanza?.responsableId ? undefined : body.responsableId,
                body.plazoRespuestaISO,
                sesion
            );
            if (rp.respuesta) return rp.respuesta;
            Object.assign(datos, rp.datos);
        } else {
            if (body.gravedad !== undefined && !GRAVEDADES.includes(body.gravedad)) {
                return solicitudInvalida(`Gravedad inválida. Valores válidos: ${GRAVEDADES.join(', ')}`);
            }
            datos.gravedad = body.gravedad ?? (GRAVEDADES.includes(incidente.gravedad) ? incidente.gravedad : 'leve');
            if (body.tipo === 'incidente') {
                if (typeof body.danoMayor !== 'boolean' || typeof body.granSusto !== 'boolean') {
                    return solicitudInvalida('Responde las dos preguntas del incidente (daño mayor y gran susto) con sí o no.');
                }
                datos.danoMayor = body.danoMayor;
                datos.granSusto = body.granSusto;
            }
        }

        let afectado = null;
        if (body.afectadoPersonaId !== undefined && body.afectadoPersonaId !== null && body.afectadoPersonaId !== '') {
            if (body.tipo !== 'accidente') return solicitudInvalida('Solo un accidente lleva trabajador afectado.');
            afectado = await personaDeLaEmpresa(body.afectadoPersonaId, sesion);
            if (!afectado) return jsonResponse({ success: false, error: 'Persona no encontrada' }, 404);
            if (afectado.solicitudesBloqueo?.length > 0) {
                return solicitudInvalida('Esa persona no puede registrarse como afectada en este momento.');
            }
        }

        const incident = await incidentsRepo.clasificar(incidente, datos, sesion.personaId, afectado);
        if (afectado) {
            await auditoria.registrar({
                tenantId: sesion.tenantId,
                operacion: 'datos.modificacion',
                actor: { id: sesion.personaId, tipo: 'persona', rol: sesion.rol },
                origen: auditoria.origenDe(request.event),
                titulares: [afectado.personaId],
                recurso: { tipo: 'incidente', id: incidente.incidentId },
                detalle: { campos: ['afectado'] },
            });
        }
        return jsonResponse({ success: true, data: { incident, siguientePaso: siguientePaso(incident) }, message: 'Caso clasificado.' });
    } catch (err) {
        return errorResponse(err);
    }
}

async function cerrar(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        const incidente = await incidenteDelTenant(request.params.id, sesion);
        const rechazo = rechazoParaGestionar(incidente, sesion, PERMISO_CLASIFICAR, 'Solo quien clasifica incidentes puede cerrar el caso.');
        if (rechazo) return rechazo;
        const body = parseBody(request.event) || {};
        if (body.rechazar === true) return await rechazarHallazgo(request, sesion, incidente, body);
        const cierre = evaluarCierre(incidente, body.comentarioCierre);
        if (cierre.pendientes) return respuestaPendientes(cierre.pendientes);
        if (cierre.error) return jsonResponse({ success: false, error: cierre.error }, cierre.estado);

        const incident = await incidentsRepo.cerrar(incidente, cierre.comentario, sesion.personaId);
        return jsonResponse({ success: true, data: { incident, siguientePaso: siguientePaso(incident) }, message: 'Caso cerrado.' });
    } catch (err) {
        return errorResponse(err);
    }
}

const motivoInvalido = (motivo, accion) => {
    if (motivo.replace(/\p{Cf}/gu, '').trim().length < MIN_MOTIVO_RECLASIFICACION) {
        return solicitudInvalida(`El motivo ${accion} es obligatorio (al menos ${MIN_MOTIVO_RECLASIFICACION} caracteres).`);
    }
    if (motivo.length > MAX_MOTIVO_RECLASIFICACION) {
        return solicitudInvalida(`El motivo admite hasta ${MAX_MOTIVO_RECLASIFICACION} caracteres.`);
    }
    return null;
};

async function rechazarHallazgo(request, sesion, incidente, body) {
    if (!esHallazgo(incidente)) {
        return solicitudInvalida('Solo se puede rechazar un hallazgo. Un incidente mal ingresado se reclasifica.');
    }
    const motivo = typeof body.motivo === 'string' ? body.motivo.trim() : '';
    const repetido = esRechazado(incidente) && incidente.cierre?.cerradoPor === sesion.personaId && incidente.cierre?.comentario === motivo;
    if (repetido) {
        return jsonResponse({ success: true, data: { incident: incidente, siguientePaso: siguientePaso(incidente) }, message: 'Hallazgo rechazado.' });
    }
    const cerrado = rechazoSiCerrado(incidente);
    if (cerrado) return cerrado;
    if (tieneHistoriaDeIncidente(incidente)) {
        return jsonResponse({ success: false, error: 'Este caso fue antes un incidente o accidente: no se puede rechazar.' }, 409);
    }
    const invalido = motivoInvalido(motivo, 'del rechazo');
    if (invalido) return invalido;

    const incident = await incidentsRepo.cerrar(incidente, motivo, sesion.personaId, {}, { rechazado: true });
    await auditoria.registrar({
        tenantId: sesion.tenantId,
        operacion: 'caso.rechazo',
        actor: { id: sesion.personaId, tipo: 'persona', rol: sesion.rol },
        origen: auditoria.origenDe(request.event),
        recurso: { tipo: 'incidente', id: incidente.incidentId },
        detalle: { tipo: incidente.tipo || null, cerrado: true },
    });
    const reportante = await personaDeLaEmpresa(incident.reportadoPor, sesion).catch(() => null);
    if (reportante?.estado === 'activo' && !reportante.solicitudesBloqueo?.length) {
        await incidentsRepo.avisarRechazo(incident, motivo, sesion.personaId);
    }
    return jsonResponse({ success: true, data: { incident, siguientePaso: siguientePaso(incident) }, message: 'Hallazgo rechazado.' });
}

const RESERVADO_AL_ADMINISTRADOR = {
    gravedad: 'Un accidente grave o fatal solo lo puede reclasificar el administrador de la empresa.',
    diat: 'Este caso tiene una DIAT subida: solo el administrador de la empresa lo puede reclasificar.',
};

async function reclasificarComoHallazgo(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        const incidente = await incidenteDelTenant(request.params.id, sesion);
        const rechazo = rechazoParaGestionar(incidente, sesion, PERMISO_CLASIFICAR, 'Solo quien clasifica incidentes puede reclasificar el caso.');
        if (rechazo) return rechazo;
        if (esHallazgo(incidente)) {
            return jsonResponse({ success: false, error: 'El caso ya es un hallazgo: se cierra con su respuesta.' }, 409);
        }
        const cerrado = rechazoSiCerrado(incidente);
        if (cerrado) return cerrado;

        const body = parseBody(request.event);
        if (!TIPOS_HALLAZGO.includes(body.tipo)) {
            return solicitudInvalida(`Indica qué tipo de hallazgo es. Valores válidos: ${TIPOS_HALLAZGO.join(', ')}`);
        }
        const motivo = typeof body.motivo === 'string' ? body.motivo.trim() : '';
        const invalido = motivoInvalido(motivo, 'de la reclasificación');
        if (invalido) return invalido;
        const reserva = reservadoAlAdministrador(incidente);
        if (reserva && normalizeRol(sesion.rol) !== 'admin') return sinPermiso(RESERVADO_AL_ADMINISTRADOR[reserva]);

        const incident = await incidentsRepo.reclasificarComoHallazgo(incidente, { tipo: body.tipo, motivo }, sesion.personaId);
        await auditoria.registrar({
            tenantId: sesion.tenantId,
            operacion: 'caso.reclasificacion',
            actor: { id: sesion.personaId, tipo: 'persona', rol: sesion.rol },
            origen: auditoria.origenDe(request.event),
            recurso: { tipo: 'incidente', id: incidente.incidentId },
            detalle: {
                tipoAnterior: incidente.tipo || null,
                tipoNuevo: body.tipo,
                gravedadAnterior: incidente.gravedad || null,
                cerrado: true,
                reservado: reserva,
            },
        });
        return jsonResponse({ success: true, data: { incident, siguientePaso: siguientePaso(incident) }, message: 'Caso reclasificado como hallazgo y cerrado.' });
    } catch (err) {
        return errorResponse(err);
    }
}

async function reabrir(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        const incidente = await incidenteDelTenant(request.params.id, sesion);
        const rechazo = rechazoParaGestionar(incidente, sesion, PERMISO_CLASIFICAR, 'Solo quien clasifica incidentes puede reabrir el caso.');
        if (rechazo) return rechazo;
        if (!estaCerrado(incidente)) {
            return jsonResponse({ success: false, error: 'El caso no está cerrado.' }, 409);
        }
        const body = parseBody(request.event);
        const motivo = typeof body.motivo === 'string' ? body.motivo.trim() : '';
        if (!motivo) return solicitudInvalida('El motivo para reabrir el caso es obligatorio.');
        if (motivo.length > MAX_MOTIVO_REAPERTURA) {
            return solicitudInvalida(`El motivo admite hasta ${MAX_MOTIVO_REAPERTURA} caracteres.`);
        }
        const incident = await incidentsRepo.reabrir(incidente, motivo, sesion.personaId);
        return jsonResponse({ success: true, data: { incident, siguientePaso: siguientePaso(incident) }, message: 'Caso reabierto.' });
    } catch (err) {
        return errorResponse(err);
    }
}

const PAPEL_SIN_PERMISO = 'Solo quien gestiona incidentes puede subir papeles al caso.';

const SIN_CUPO = `El caso admite hasta ${MAX_PAPELES_POR_CASO} archivos.`;

const NOMBRE_PAPEL = new RegExp(
    `^(${ORDEN_TIPOS_PAPEL.join('|')})-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\\.(pdf|jpg|png|webp)$`, 'i'
);

const nombreVisible = (valor) => cortar(String(valor ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/]/g, '_').trim(), 150).trim();

const fechaDocumentoValida = (valor) => diaValido(valor) && valor <= hoyChile();

const papelVisible = ({ s3Key, huella, ...resto }) => resto;

async function pedirSubidaDocumento(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        const incidente = await incidenteDelTenant(request.params.id, sesion);
        const rechazo = rechazoParaGestionar(incidente, sesion, PERMISO_GESTIONAR, PAPEL_SIN_PERMISO);
        if (rechazo) return rechazo;

        const body = parseBody(request.event);
        if (!esTipoPapel(body.tipo)) {
            return jsonResponse({ success: false, error: `Tipo de documento inválido. Valores válidos: ${ORDEN_TIPOS_PAPEL.join(', ')}` }, 400);
        }
        if (!MIME_PAPELES.includes(body.fileType)) {
            return jsonResponse({ success: false, error: 'Solo se aceptan archivos PDF o imágenes (JPG, PNG o WebP).' }, 400);
        }
        if (body.tamano !== undefined && (!Number.isFinite(body.tamano) || body.tamano <= 0 || body.tamano > MAX_BYTES_PAPEL)) {
            return jsonResponse({ success: false, error: `El archivo debe pesar hasta ${Math.round(MAX_BYTES_PAPEL / (1024 * 1024))} MB.` }, 413);
        }
        if (!admiteOtroPapel(incidente.papeles)) {
            return jsonResponse({ success: false, error: SIN_CUPO }, 400);
        }
        const result = await incidentsRepo.pedirSubidaPapel({
            incidentId: incidente.incidentId,
            tenantId: sesion.tenantId,
            tipo: body.tipo,
            fileType: body.fileType,
            checksumSha256: body.checksumSha256,
        });
        return jsonResponse({ success: true, data: { ...result, tipo: body.tipo } });
    } catch (err) {
        return errorResponse(err);
    }
}

async function confirmarDocumento(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        const incidente = await incidenteDelTenant(request.params.id, sesion);
        const rechazo = rechazoParaGestionar(incidente, sesion, PERMISO_GESTIONAR, PAPEL_SIN_PERMISO);
        if (rechazo) return rechazo;

        const body = parseBody(request.event);
        const prefijo = incidentsRepo.prefijoPapeles(sesion.tenantId, incidente.incidentId);
        const s3Key = body.s3Key;
        const partes = typeof s3Key === 'string' && s3Key.startsWith(prefijo) ? NOMBRE_PAPEL.exec(s3Key.slice(prefijo.length)) : null;
        if (!partes) {
            return jsonResponse({ success: false, error: 'Clave de documento inválida para este incidente' }, 400);
        }
        const nombreArchivo = nombreVisible(body.fileName);
        if (!nombreArchivo) {
            return jsonResponse({ success: false, error: 'Falta el nombre del archivo' }, 400);
        }
        if (body.fechaDocumento !== undefined && body.fechaDocumento !== null && body.fechaDocumento !== '' && !fechaDocumentoValida(body.fechaDocumento)) {
            return jsonResponse({ success: false, error: 'La fecha del documento debe ser un día válido (AAAA-MM-DD) que no sea futuro.' }, 400);
        }
        const yaEsta = Array.isArray(incidente.papeles) && incidente.papeles.some((x) => x.s3Key === s3Key);
        if (!yaEsta && !admiteOtroPapel(incidente.papeles)) {
            return jsonResponse({ success: false, error: SIN_CUPO }, 400);
        }

        const { papel, yaRegistrado } = await incidentsRepo.registrarPapel(incidente, {
            s3Key,
            tipo: partes[1].toLowerCase(),
            papelId: partes[2].toLowerCase(),
            nombreArchivo,
            fechaDocumento: body.fechaDocumento || null,
            personaId: sesion.personaId,
        });
        return jsonResponse({ success: true, data: { papel: papelVisible(papel) } }, yaRegistrado ? 200 : 201);
    } catch (err) {
        return errorResponse(err);
    }
}

async function anularPapel(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        const incidente = await incidenteDelTenant(request.params.id, sesion);
        const rechazo = rechazoParaGestionar(incidente, sesion, PERMISO_GESTIONAR, 'Solo quien gestiona incidentes puede anular papeles del caso.');
        if (rechazo) return rechazo;
        if (!veHistorial(sesion)) return sinPermiso('No tienes permiso para ver los papeles del caso.');
        if (estaCerrado(incidente)) {
            return jsonResponse({ success: false, error: 'El caso está cerrado. Reábrelo para anular un papel.' }, 409);
        }

        const papelId = decodeURIComponent(request.params.papelId);
        const papel = (Array.isArray(incidente.papeles) ? incidente.papeles : []).find((p) => p.papelId === papelId);
        if (!papel) return jsonResponse({ success: false, error: 'Papel no encontrado' }, 404);
        if (papel.anulado) return jsonResponse({ success: false, error: 'Ese papel ya está anulado.' }, 409);

        const body = parseBody(request.event);
        const motivo = typeof body.motivo === 'string' ? body.motivo.trim() : '';
        if (!motivo) return solicitudInvalida('El motivo para anular el papel es obligatorio.');
        if (motivo.length > MAX_MOTIVO_ANULACION) {
            return solicitudInvalida(`El motivo admite hasta ${MAX_MOTIVO_ANULACION} caracteres.`);
        }

        const anulado = await incidentsRepo.anularPapel(incidente, papelId, motivo, sesion.personaId);
        return jsonResponse({ success: true, data: { papel: anulado } });
    } catch (err) {
        return errorResponse(err);
    }
}

async function getDocuments(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        const incidente = await incidenteParaLeer(request.params.id, sesion);
        if (!puedeLeer(incidente, sesion)) return noEncontrado();
        if (!veHistorial(sesion)) return sinPermiso('No tienes permiso para ver los papeles del caso.');

        const { archivos, fotos, informeNoDisponible } = await incidentsRepo.getDocuments(incidente);
        return jsonResponse({
            success: true,
            data: { archivos, fotos, informeNoDisponible, requeridos: papelesRequeridos(incidente), avance: avanceDelCaso(incidente) },
        });
    } catch (err) {
        return errorResponse(err);
    }
}

async function getEnlacePapel(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        const incidente = await incidenteParaLeer(request.params.id, sesion);
        if (!puedeLeer(incidente, sesion)) return noEncontrado();
        if (!veHistorial(sesion)) return sinPermiso('No tienes permiso para ver los papeles del caso.');

        const papelId = decodeURIComponent(request.params.papelId);
        const papel = papelId === PAPEL_INFORME_FIRMADO
            ? await incidentsRepo.informeFirmado(incidente)
            : papelesDelCaso(incidente).find((p) => p.papelId === papelId);
        if (!papel) return jsonResponse({ success: false, error: 'Papel no encontrado' }, 404);
        const registrado = papel.firmado ? papel.documento : { s3Key: papel.s3Key, archivoHuella: papel.huella };
        if (await verificarEntrega(registrado, papel.s3Key) === 'alterada') {
            return jsonResponse({ success: false, error: 'El archivo guardado no coincide con su huella de integridad registrada. No se entrega.' }, 409);
        }

        const { url } = await incidentsRepo.enlaceDePapel(papel);
        if (papel.firmado || tipoPapelConSalud(papel.tipo)) {
            const titular = await incidentsRepo.personaDelAfectado(sesion.tenantId, incidente.afectadoRutHmac);
            anotarAccesoSalud({
                tipo: TIPOS_ACCESO_SALUD.DESCARGA,
                titulares: titular ? [titular] : [],
                documentos: [incidente.incidentId, ...(papel.firmado ? [papel.documento.documentId] : [])],
                claves: [papel.s3Key],
            });
        }
        return jsonResponse({ success: true, data: { url } });
    } catch (err) {
        return errorResponse(err);
    }
}

async function getCasosResumen(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        if (!veHistorial(sesion)) return sinPermiso('No tienes permiso para ver los casos de la obra.');
        const { obraId } = request.query || {};
        if (typeof obraId !== 'string' || !obraId) return solicitudInvalida('obraId es requerido.');
        if (!await obraDeLaEmpresa(obraId, sesion)) {
            return jsonResponse({ success: false, error: 'Obra no encontrada' }, 404);
        }
        const { items } = await incidentsRepo.list({ tenantId: sesion.tenantId, obraId });
        const casos = items.map(resumenDelCaso);
        return jsonResponse({ success: true, data: casos, total: casos.length });
    } catch (err) {
        return errorResponse(err);
    }
}

async function getAnalytics(request) {
    try {
        const ses = sesionDe(request);
        if (!ses.ok) return ses.respuesta;
        const { obraId, fechaInicio, fechaFin } = request.query || {};
        const result = await incidentsRepo.getAnalytics({ tenantId: ses.sesion.tenantId, obraId, fechaInicio, fechaFin });
        return jsonResponse(result);
    } catch (err) {
        return errorResponse(err);
    }
}

// Main Lambda Handler
// Toda salida, venga de la rama que venga (router, OPTIONS, conversión de
// Response, error 500), sale con `Cache-Control: no-store` (lib/utils/response.js).
module.exports.incidentsHandler = async (event) => sinCache(await conAuditoriaSalud(atender)(event));

const atender = async (event) => {
    // Adapt Lambda event to itty-router request
    const path = event.rawPath || event.path;

    // itty-router v5 reconstruye request.query EXCLUSIVAMENTE desde el query string
    // de la URL (ignora cualquier `query` que le pasemos). Como rawPath/path no
    // incluyen el query string, hay que reanexarlo a la URL o se pierden TODOS los
    // filtros (obraId, tenantId, tipo, …) y el listado devuelve todo sin filtrar.
    const queryString = event.rawQueryString
        || (event.queryStringParameters
            ? new URLSearchParams(
                Object.entries(event.queryStringParameters).filter(([, v]) => v != null)
            ).toString()
            : '');
    const fullUrl = `https://${event.headers.host}${path}${queryString ? `?${queryString}` : ''}`;

    // Construct simplified Request-like object
    const request = {
        method: event.requestContext?.http?.method || event.httpMethod,
        url: fullUrl,
        params: {}, // Will be populated by router
        query: event.queryStringParameters || {},
        event // Pass full event for body parsing and context
    };

    console.log(`[IncidentsModule] Request: ${request.method} ${path}`);
    console.log(`[IncidentsModule] Full URL: ${request.url}`);

    try {
        // HACK: itty-router's `fetch` expects a standard Request.
        // We will create a fake request object that satisfies what router needs (url, method)
        const fakeReq = {
            method: request.method,
            url: fullUrl,
            headers: new Map(Object.entries(event.headers || {})),
            text: async () => event.body || '',
            json: async () => JSON.parse(event.body || '{}'),
            event: event, // Custom property passed through
            query: request.query
        };

        const response = await router.fetch(fakeReq);

        if (response.statusCode !== undefined) {
            return response;
        }

        // Conversion if it returned a standard Response object
        return {
            statusCode: response.status,
            headers: Object.fromEntries(response.headers.entries()),
            body: await response.text()
        };
    } catch (err) {
        console.error('Router Error:', err);
        return {
            statusCode: 500,
            body: JSON.stringify({ error: 'Internal Server Error' })
        };
    }
};
