const { GetCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { consultarPorTenant } = require('../utils/consultarPorTenant');

const PREFIJO = 'PAPELERA#';
const tabla = () => process.env.DOCUMENTS_TABLE || 'Documents';
const particionDe = (tenantId) => `${PREFIJO}${tenantId}`;
const enPapelera = (doc) => String(doc?.tenantId || '').startsWith(PREFIJO);

const enviarAPapelera = (dynamo, doc, personaId) => dynamo.send(new UpdateCommand({
    TableName: tabla(),
    Key: { documentId: doc.documentId },
    ConditionExpression: 'tenantId = :actual AND (attribute_not_exists(firmas) OR firmas = :vacio) AND (attribute_not_exists(version) OR version = :version)',
    UpdateExpression: 'SET tenantId = :papelera, eliminado = :eliminado, updatedAt = :ahora',
    ExpressionAttributeValues: {
        ':actual': doc.tenantId,
        ':vacio': [],
        ':version': doc.version || 1,
        ':papelera': particionDe(doc.tenantId),
        ':eliminado': { en: new Date().toISOString(), por: personaId },
        ':ahora': new Date().toISOString(),
    },
}));

const restaurarDocumento = (dynamo, documentId, tenantId) => dynamo.send(new UpdateCommand({
    TableName: tabla(),
    Key: { documentId },
    ConditionExpression: 'tenantId = :papelera',
    UpdateExpression: 'SET tenantId = :t REMOVE eliminado',
    ExpressionAttributeValues: { ':papelera': particionDe(tenantId), ':t': tenantId },
}));

const reemplazadoPor = (doc, activos) => {
    if (!doc.kitItemKey) return null;
    const personas = new Set((doc.asignaciones || []).map((a) => a.personaId));
    return activos.find((d) => d.documentId !== doc.documentId && d.kitItemKey === doc.kitItemKey
        && (d.obraId || null) === (doc.obraId || null) && d.estado !== 'archivado'
        && (d.asignaciones || []).some((a) => personas.has(a.personaId))) || null;
};

const documentosActivos = (dynamo, tenantId) => consultarPorTenant(dynamo, tabla(), tenantId);

const documentosEnPapelera = (dynamo, tenantId) => consultarPorTenant(dynamo, tabla(), particionDe(tenantId));

async function documentoEnPapelera(dynamo, documentId, tenantId) {
    const { Item } = await dynamo.send(new GetCommand({ TableName: tabla(), Key: { documentId } }));
    return Item && Item.tenantId === particionDe(tenantId) ? Item : null;
}

const documentoPedido = (solicitud) => (solicitud.referenciaTipo === 'document' && (solicitud.referenciaId || solicitud.documentId)) || null;
const abierta = (solicitud) => ['pendiente', 'en_proceso'].includes(solicitud.estado);

async function sinDocumentosEliminados(dynamo, solicitudes, tenantId) {
    if (!solicitudes.some((s) => abierta(s) && documentoPedido(s))) return solicitudes;
    const eliminados = new Set((await documentosEnPapelera(dynamo, tenantId)).map((d) => d.documentId));
    return solicitudes.filter((s) => !(abierta(s) && eliminados.has(documentoPedido(s))));
}

module.exports = {
    sinDocumentosEliminados,
    particionDe, enPapelera, enviarAPapelera, restaurarDocumento,
    documentosEnPapelera, documentoEnPapelera, documentosActivos, reemplazadoPor,
};
