const { QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { conMedidasNumeradas, conVistoPor } = require('./casos-servidor');

const leido = (item) => conVistoPor(conMedidasNumeradas(item));

const vigente = (item) => !item.eliminado;

// Oculto: en la papelera, o informe de investigación de un caso que lo está.
const documentoVisible = (doc) => !doc.casoEliminado && !doc.eliminado;
// Lo que muestran las firmas ya estampadas en ese documento.
const TITULO_DE_CASO_ELIMINADO = 'Informe de un caso eliminado';

async function casosDeLaEmpresa(dynamo, tabla, tenantId, { eliminados = false } = {}) {
    const items = [];
    let desde;
    do {
        const result = await dynamo.send(new QueryCommand({
            TableName: tabla,
            IndexName: 'tenantId-fecha-index',
            KeyConditionExpression: 'tenantId = :tenantId',
            ExpressionAttributeValues: { ':tenantId': tenantId },
            ...(desde ? { ExclusiveStartKey: desde } : {})
        }));
        items.push(...(result.Items || []).filter((i) => vigente(i) !== eliminados).map(leido));
        desde = result.LastEvaluatedKey;
    } while (desde);
    return items;
}

module.exports = { leido, vigente, documentoVisible, TITULO_DE_CASO_ELIMINADO, casosDeLaEmpresa };
