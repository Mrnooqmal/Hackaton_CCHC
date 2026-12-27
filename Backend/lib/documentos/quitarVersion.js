const { QueryCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../clients/dynamodb');
const { consultarPorTenant } = require('../utils/consultarPorTenant');
const { restaurarFirmas } = require('../services/superarFirmas');

const tablaDocumentos = () => process.env.DOCUMENTS_TABLE || 'Documents';
const tablaSolicitudes = () => process.env.SIGNATURE_REQUESTS_TABLE || 'SignatureRequests';
const tablaFirmas = () => process.env.SIGNATURES_TABLE || 'Signatures';

const versionAnterior = (doc) => {
    const anterior = Array.isArray(doc.versiones) ? doc.versiones[doc.versiones.length - 1] : null;
    return anterior?.s3Key ? anterior : null;
};

/** Las solicitudes de firma de una versión apuntan a su archivo, no al documento. */
async function solicitudesDelArchivo(doc) {
    const clave = doc.s3Key || doc.archivoUrl;
    if (!clave) return [];
    const solicitudes = await consultarPorTenant(docClient, tablaSolicitudes(), doc.tenantId);
    // Varias copias pueden compartir archivo: si la solicitud nombra un documento, manda ese.
    return solicitudes.filter((s) => (s.documentos || []).some((d) => d.url === clave)
        && (!(s.referenciaId || s.documentId) || (s.referenciaId || s.documentId) === doc.documentId));
}

const algunaFirmada = (solicitudes) => solicitudes.some((s) => s.totalFirmados > 0);

// La publicación corporativa archiva las firmas en `firmas` y sin asignaciones.
const firmasDe = (version) => version.firmasArchivadas || version.firmas || [];

const asignacionesDe = (version, doc) => {
    if (version.asignacionesArchivadas) return version.asignacionesArchivadas;
    const firmaron = new Set(firmasDe(version).map((f) => f.personaId));
    return (doc.asignaciones || []).map((a) => (firmaron.has(a.personaId) ? { ...a, estado: 'firmado' } : a));
};

async function firmasSuperadas(documentId, personaId) {
    const encontradas = [];
    let desde;
    do {
        const res = await docClient.send(new QueryCommand({
            TableName: tablaFirmas(),
            IndexName: 'personaId-index',
            KeyConditionExpression: 'personaId = :p',
            FilterExpression: 'referenciaId = :r AND #st = :s',
            ExpressionAttributeNames: { '#st': 'estado' },
            ExpressionAttributeValues: { ':p': personaId, ':r': documentId, ':s': 'superada' },
            ...(desde ? { ExclusiveStartKey: desde } : {}),
        }));
        encontradas.push(...(res.Items || []));
        desde = res.LastEvaluatedKey;
    } while (desde);
    return encontradas;
}

async function revivirFirmas(documentId, anterior) {
    const firmas = [...firmasDe(anterior), anterior.firmaRelator].filter(Boolean);
    const tokens = new Set(firmas.map((f) => f.token).filter(Boolean));
    const personas = [...new Set(firmas.map((f) => f.personaId).filter(Boolean))];
    for (const personaId of personas) {
        const superadas = await firmasSuperadas(documentId, personaId);
        await restaurarFirmas(superadas.filter((f) => tokens.has(f.token)).map((f) => f.signatureId));
    }
}

const cancelarAbiertas = (solicitudes, personaId) => Promise.all(solicitudes
    .filter((s) => ['pendiente', 'en_proceso'].includes(s.estado))
    .map((s) => docClient.send(new UpdateCommand({
        TableName: tablaSolicitudes(),
        Key: { requestId: s.requestId },
        UpdateExpression: 'SET estado = :estado, motivoCancelacion = :motivo, canceladaPor = :por, updatedAt = :ahora',
        ExpressionAttributeValues: {
            ':estado': 'cancelada',
            ':motivo': 'Se eliminó la versión del documento',
            ':por': personaId,
            ':ahora': new Date().toISOString(),
        },
    }))));

/** Deja vigente la versión anterior. La que se quita se conserva en `versionesQuitadas`. */
async function quitarVersionActual(doc, anterior, solicitudes, personaId) {
    const ahora = new Date().toISOString();
    const quitada = {
        version: doc.version || 1,
        s3Key: doc.s3Key || doc.archivoUrl || null,
        archivoNombre: doc.archivoNombre || null,
        archivoHuella: doc.archivoHuella || null,
        motivo: doc.ultimoMotivoVersion || null,
        asignacionesArchivadas: doc.asignaciones || [],
        quitadaPor: personaId,
        quitadaEn: ahora,
    };
    const cambios = {
        version: anterior.version,
        versiones: doc.versiones.slice(0, -1),
        versionesQuitadas: [...(doc.versionesQuitadas || []), quitada],
        s3Key: anterior.s3Key,
        archivoUrl: anterior.s3Key,
        archivoNombre: anterior.archivoNombre,
        archivoHuella: anterior.archivoHuella,
        ultimaPublicacionPor: anterior.publicadaPor,
        ultimaPublicacionNombre: anterior.publicadaPorNombre,
        ultimoMotivoVersion: anterior.motivo,
        ultimosParticipantesRevision: anterior.participantes || null,
        firmas: firmasDe(anterior),
        asignaciones: asignacionesDe(anterior, doc),
        ...(anterior.firmaRelator ? { firmaRelator: anterior.firmaRelator } : {}),
        ...('fechaCaducidad' in anterior ? { fechaCaducidad: anterior.fechaCaducidad } : {}),
        updatedAt: anterior.publicadaEn || ahora,
    };
    const campos = Object.keys(cambios);
    await docClient.send(new UpdateCommand({
        TableName: tablaDocumentos(),
        Key: { documentId: doc.documentId },
        ConditionExpression: '#tenant = :tenant AND version = :leida AND (attribute_not_exists(firmas) OR firmas = :vacio)',
        UpdateExpression: `SET ${campos.map((c, i) => `#c${i} = :c${i}`).join(', ')}`,
        ExpressionAttributeNames: { '#tenant': 'tenantId', ...Object.fromEntries(campos.map((c, i) => [`#c${i}`, c])) },
        ExpressionAttributeValues: {
            ':tenant': doc.tenantId,
            ':leida': doc.version,
            ':vacio': [],
            ...Object.fromEntries(campos.map((c, i) => [`:c${i}`, cambios[c] ?? null])),
        },
    }));
    // El documento ya cambió: un fallo acá se registra, no se informa como que no se eliminó.
    const pasos = await Promise.allSettled([revivirFirmas(doc.documentId, anterior), cancelarAbiertas(solicitudes, personaId)]);
    pasos.filter((p) => p.status === 'rejected')
        .forEach((p) => console.error(`[documentos] ${doc.documentId}: quedó incompleto al quitar la versión:`, p.reason?.message));
    return anterior.version;
}

module.exports = { versionAnterior, solicitudesDelArchivo, algunaFirmada, quitarVersionActual };
