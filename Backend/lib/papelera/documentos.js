/**
 * Documentos en la papelera.
 *
 * Eliminar no borra: el documento cambia de partición (`tenantId`), así que sale
 * de golpe de todos los listados, descargas y cálculos de la empresa, que
 * consultan por la suya. Restaurar lo devuelve como estaba.
 */
const { GetCommand, QueryCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');

const PREFIJO = 'PAPELERA#';
const tabla = () => process.env.DOCUMENTS_TABLE || 'Documents';
const particionDe = (tenantId) => `${PREFIJO}${tenantId}`;
const enPapelera = (doc) => String(doc?.tenantId || '').startsWith(PREFIJO);

/** Falla con ConditionalCheckFailedException si entretanto lo firmaron o ya no es de la empresa. */
const enviarAPapelera = (dynamo, doc, personaId) => dynamo.send(new UpdateCommand({
    TableName: tabla(),
    Key: { documentId: doc.documentId },
    ConditionExpression: 'tenantId = :actual AND (attribute_not_exists(firmas) OR firmas = :vacio)',
    UpdateExpression: 'SET tenantId = :papelera, eliminado = :eliminado, updatedAt = :ahora',
    ExpressionAttributeValues: {
        ':actual': doc.tenantId,
        ':vacio': [],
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

/**
 * ¿La plataforma ya volvió a generar este documento de onboarding? Restaurarlo
 * dejaría a la persona con dos copias del mismo por firmar.
 */
const reemplazadoPor = (doc, activos) => {
    if (!doc.kitItemKey) return null;
    const personas = new Set((doc.asignaciones || []).map((a) => a.personaId));
    return activos.find((d) => d.documentId !== doc.documentId && d.kitItemKey === doc.kitItemKey
        && (d.obraId || null) === (doc.obraId || null) && d.estado !== 'archivado'
        && (d.asignaciones || []).some((a) => personas.has(a.personaId))) || null;
};

const documentosActivos = (dynamo, tenantId) => consultar(dynamo, tenantId);

async function consultar(dynamo, particion) {
    const items = [];
    let desde;
    do {
        const res = await dynamo.send(new QueryCommand({
            TableName: tabla(),
            IndexName: 'tenantId-index',
            KeyConditionExpression: 'tenantId = :t',
            ExpressionAttributeValues: { ':t': particion },
            ...(desde ? { ExclusiveStartKey: desde } : {}),
        }));
        items.push(...(res.Items || []));
        desde = res.LastEvaluatedKey;
    } while (desde);
    return items;
}

const documentosEnPapelera = (dynamo, tenantId) => consultar(dynamo, particionDe(tenantId));

async function documentoEnPapelera(dynamo, documentId, tenantId) {
    const { Item } = await dynamo.send(new GetCommand({ TableName: tabla(), Key: { documentId } }));
    return Item && Item.tenantId === particionDe(tenantId) ? Item : null;
}

module.exports = {
    particionDe, enPapelera, enviarAPapelera, restaurarDocumento,
    documentosEnPapelera, documentoEnPapelera, documentosActivos, reemplazadoPor,
};
