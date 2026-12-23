/**
 * Papelera de la empresa: documentos y encuestas eliminados.
 *
 * Los incidentes tienen la suya en su módulo (`incidents-module/papelera.js`),
 * con sus propias reservas; la pantalla junta ambas.
 */
const { GetCommand, QueryCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { docClient } = require('../../lib/clients/dynamodb');
const { s3Client } = require('../../lib/clients/s3');
const { success, error } = require('../../lib/utils/response');
const { PERMISSIONS } = require('../../lib/permissions');
const { conSesion, sesionPuede } = require('../../lib/auth/sesion');
const { PersonaService } = require('../../lib/services/PersonaService');
const { TIPOS_SALUD, traeSalud } = require('../../lib/documentos-salud');
const { verificarEntrega } = require('../../lib/huellaArchivo');
const { conAuditoriaSalud, anotarAccesoSalud, TIPOS: TIPOS_ACCESO_SALUD } = require('../../lib/gobernanza/auditoriaSalud');
const auditoria = require('../../lib/gobernanza/auditoria');
const almacenamiento = require('../../lib/almacenamiento');
const papelera = require('../../lib/papelera/documentos');
const { descifrarDocumentoDeTenant, descifrarEncuestaDeTenant } = require('../../lib/arregloSensible');
const { idEncuestaSalud } = require('../../lib/health/healthSurvey');
const { respuestasSinNombre } = require('../../lib/encuestas-resultados');

const SURVEYS_TABLE = process.env.SURVEYS_TABLE || 'Surveys';
const PERMISOS_DOCUMENTOS = [PERMISSIONS.REPOSITORIO_SUBIR, PERMISSIONS.OBRA_SUBIR_DOCUMENTOS];
const URL_VIGENCIA_SEGUNDOS = 300;

const personaService = new PersonaService();

/** Qué tipos puede ver y restaurar la sesión. Sin «Ver Mi Empresa», ninguno. */
const alcanceDe = (sesion) => {
    const empresa = sesionPuede(sesion, PERMISSIONS.EMPRESA_VER);
    return {
        documento: empresa && PERMISOS_DOCUMENTOS.some((p) => sesionPuede(sesion, p)),
        encuesta: empresa && sesionPuede(sesion, PERMISSIONS.ENCUESTAS_ELIMINAR),
    };
};

/** Mismo resguardo de salud (Arts. 67 y 68) que el repositorio. */
const puedeVerDocumento = (doc, sesion) => !TIPOS_SALUD.has(doc.tipo)
    || sesionPuede(sesion, PERMISSIONS.PERSONA_VIGILANCIA_SALUD)
    || (doc.asignaciones || []).some((a) => a.personaId === sesion.personaId);

const archivoDe = (doc) => doc.s3Key || doc.archivoUrl || null;

async function encuestasEliminadas(tenantId) {
    const items = [];
    let desde;
    do {
        const res = await docClient.send(new QueryCommand({
            TableName: SURVEYS_TABLE,
            IndexName: 'tenantId-index',
            KeyConditionExpression: 'tenantId = :t',
            ExpressionAttributeValues: { ':t': tenantId },
            ...(desde ? { ExclusiveStartKey: desde } : {}),
        }));
        // El índice puede no traer el ítem entero: se lee cada una.
        const completas = await Promise.all((res.Items || []).map((i) => docClient.send(
            new GetCommand({ TableName: SURVEYS_TABLE, Key: { surveyId: i.surveyId } }),
        )));
        items.push(...completas.map((r) => r.Item).filter((e) => e?.eliminadaEn));
        desde = res.LastEvaluatedKey;
    } while (desde);
    return items;
}

const enviarNombres = async (items) => {
    const ids = [...new Set(items.map((i) => i.eliminado.por).filter(Boolean))];
    const nombres = new Map(await Promise.all(ids.map(async (id) => {
        const p = await personaService.getById(id).catch(() => null);
        return [id, p ? `${p.nombre || ''} ${p.apellido || ''}`.trim() : null];
    })));
    return items.map((i) => ({ ...i, eliminado: { en: i.eliminado.en, porNombre: nombres.get(i.eliminado.por) || null } }));
};

/** El documento en la papelera que la sesión puede ver, o null. */
const documentoVisibleEnPapelera = async (id, sesion) => {
    const doc = await papelera.documentoEnPapelera(docClient, id, sesion.tenantId);
    return doc && puedeVerDocumento(doc, sesion) ? doc : null;
};

/** Deja constancia cuando lo que se entrega es un documento de salud. */
const anotarSiEsSalud = (doc, tipoAcceso) => {
    if (!traeSalud(doc)) return;
    const titulares = (doc.asignaciones || []).map((a) => a.personaId).filter(Boolean);
    anotarAccesoSalud({ tipo: tipoAcceso, titulares, documentos: [doc.documentId] });
};

const DETALLE = {
    documento: async (sesion, id) => {
        const guardado = await documentoVisibleEnPapelera(id, sesion);
        if (!guardado) return null;
        anotarSiEsSalud(guardado, TIPOS_ACCESO_SALUD.DESCARGA);
        const doc = await descifrarDocumentoDeTenant(guardado, sesion.tenantId);
        return {
            descripcion: doc.descripcion || '',
            contenido: doc.contenido || '',
            archivoNombre: doc.archivoNombre || null,
            version: doc.version || null,
            fecha: doc.fecha || doc.createdAt || null,
            tieneArchivo: Boolean(archivoDe(doc)),
        };
    },
    encuesta: async (sesion, id) => {
        const { Item } = await docClient.send(new GetCommand({ TableName: SURVEYS_TABLE, Key: { surveyId: id } }));
        if (!Item || Item.tenantId !== sesion.tenantId || !Item.eliminadaEn) return null;
        // Mismas reglas que en la encuesta activa: los resultados son de quien la
        // gestiona, sin nombres; los de la ficha de salud no se muestran aquí.
        const conResultados = Item.surveyId !== idEncuestaSalud(sesion.tenantId)
            && (Item.createdBy === sesion.personaId || sesionPuede(sesion, PERMISSIONS.ENCUESTAS_CREAR));
        const encuesta = conResultados ? await descifrarEncuestaDeTenant(Item, sesion.tenantId) : Item;
        return {
            descripcion: encuesta.descripcion || '',
            preguntas: (encuesta.preguntas || []).map((p) => ({
                questionId: p.questionId, titulo: p.titulo, tipo: p.tipo, opciones: p.opciones || [], escalaMax: p.escalaMax || null,
            })),
            respuestas: conResultados ? respuestasSinNombre(encuesta.recipients || []) : null,
        };
    },
};

const detalle = async (event, sesion, alcance) => {
    const { tipo, id } = event.pathParameters || {};
    if (!DETALLE[tipo] || !id) return error('Elemento no encontrado', 404);
    if (!alcance[tipo]) return error('No tienes permiso para ver este elemento.', 403);
    const datos = await DETALLE[tipo](sesion, id);
    return datos ? success(datos) : error('Elemento no encontrado', 404);
};

const listar = async (event, sesion, alcance) => {
    const documentos = alcance.documento
        ? (await papelera.documentosEnPapelera(docClient, sesion.tenantId))
            .filter((d) => puedeVerDocumento(d, sesion))
            .map((d) => ({
                tipo: 'documento', id: d.documentId, titulo: d.titulo || d.archivoNombre || 'Documento sin título',
                detalle: d.tipoDescripcion || d.tipo || null, obraId: d.obraId || null,
                eliminado: d.eliminado, tieneArchivo: Boolean(archivoDe(d)),
            }))
        : [];
    const encuestas = alcance.encuesta
        ? (await encuestasEliminadas(sesion.tenantId)).map((e) => {
            const destinatarios = e.recipients || [];
            const respondidas = destinatarios.filter((r) => r.estado === 'respondida' || r.respondedAt).length;
            return {
                tipo: 'encuesta', id: e.surveyId, titulo: e.titulo || 'Encuesta sin título',
                detalle: `${respondidas} de ${destinatarios.length} respondieron`, obraId: e.obraId || null,
                eliminado: { en: e.eliminadaEn, por: e.eliminadaPor },
            };
        })
        : [];
    const items = await enviarNombres([...documentos, ...encuestas]);
    return success({ items, alcance });
};

const registrar = (event, sesion, operacion, tipo, id) => auditoria.registrar({
    tenantId: sesion.tenantId,
    operacion,
    actor: { tipo: 'persona', id: sesion.personaId, rol: sesion.rol },
    recurso: { tipo, id },
    origen: auditoria.origenDe(event),
});

const RESTAURAR = {
    documento: async (event, sesion, id) => {
        const doc = await documentoVisibleEnPapelera(id, sesion);
        if (!doc) return false;
        if (doc.kitItemKey && papelera.reemplazadoPor(doc, await papelera.documentosActivos(docClient, sesion.tenantId))) {
            return 'La plataforma ya generó una copia nueva de este documento; restaurarlo la duplicaría.';
        }
        await papelera.restaurarDocumento(docClient, id, sesion.tenantId);
        await registrar(event, sesion, 'documento.restauracion', 'documento', id);
        return true;
    },
    encuesta: async (event, sesion, id) => {
        await docClient.send(new UpdateCommand({
            TableName: SURVEYS_TABLE,
            Key: { surveyId: id },
            ConditionExpression: 'tenantId = :t AND attribute_exists(eliminadaEn)',
            UpdateExpression: 'SET updatedAt = :ahora REMOVE eliminadaEn, eliminadaPor',
            ExpressionAttributeValues: { ':t': sesion.tenantId, ':ahora': new Date().toISOString() },
        }));
        await registrar(event, sesion, 'admin.encuesta_restaurada', 'encuesta', id);
        return true;
    },
};

const restaurar = async (event, sesion, alcance) => {
    const { tipo, id } = event.pathParameters || {};
    if (!RESTAURAR[tipo] || !id) return error('Elemento no encontrado', 404);
    if (!alcance[tipo]) return error('No tienes permiso para restaurar este elemento.', 403);
    const hecho = await RESTAURAR[tipo](event, sesion, id).catch((err) => {
        if (err.name === 'ConditionalCheckFailedException') return false;
        throw err;
    });
    if (typeof hecho === 'string') return error(hecho, 409);
    return hecho ? success({ id }) : error('Elemento no encontrado', 404);
};

const abrirArchivo = async (event, sesion, alcance) => {
    if (!alcance.documento) return error('No tienes permiso para ver este documento.', 403);
    const { id } = event.pathParameters || {};
    const doc = await documentoVisibleEnPapelera(id, sesion);
    if (!doc) return error('Documento no encontrado', 404);
    const clave = archivoDe(doc);
    if (!clave || almacenamiento.esArchivoDeIncidente(clave) || almacenamiento.esDeOtraEmpresa(clave, sesion.tenantId)
        || (almacenamiento.esInformeDeInvestigacion(clave) && !sesionPuede(sesion, PERMISSIONS.INCIDENTES_HISTORIAL))) {
        return error('El documento no tiene archivo', 404);
    }
    // Igual que en el repositorio (H-7): un original alterado no se entrega.
    if (await verificarEntrega(doc, clave) === 'alterada') {
        return error('El archivo guardado no coincide con su huella de integridad registrada. No se entrega.', 409);
    }
    anotarSiEsSalud(doc, TIPOS_ACCESO_SALUD.DESCARGA);
    const url = await getSignedUrl(s3Client, new GetObjectCommand({
        Bucket: almacenamiento.bucketDeClave(clave), Key: clave,
    }), { expiresIn: URL_VIGENCIA_SEGUNDOS });
    // El visor decide cómo mostrarlo por la extensión del nombre.
    return success({ url, nombre: doc.archivoNombre || clave.split('/').pop() });
};

const RUTAS = {
    'GET /papelera': listar,
    'GET /papelera/{tipo}/{id}': detalle,
    'PUT /papelera/{tipo}/{id}/restaurar': restaurar,
    'GET /papelera/documento/{id}/archivo': abrirArchivo,
};

module.exports.enrutar = conAuditoriaSalud(async (event) => {
    try {
        const atender = RUTAS[event?.routeKey];
        if (!atender) return error('Ruta no encontrada', 404);
        const ses = conSesion(event);
        if (!ses.ok) return ses.respuesta;
        const alcance = alcanceDe(ses.sesion);
        if (!alcance.documento && !alcance.encuesta) return error('No tienes permiso para ver la papelera.', 403);
        return await atender(event, ses.sesion, alcance);
    } catch (err) {
        console.error('Error en la papelera:', err);
        return error('No se pudo completar la operación de la papelera', 500);
    }
});
