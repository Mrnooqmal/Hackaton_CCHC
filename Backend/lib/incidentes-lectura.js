const { QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { conMedidasNumeradas, conVistoPor } = require('./casos-servidor');

const leido = (item) => conVistoPor(conMedidasNumeradas(item));

const vigente = (item) => !item?.anuladoEl;

async function casosDeLaEmpresa(dynamo, tabla, tenantId) {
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
        items.push(...(result.Items || []).filter(vigente).map(leido));
        desde = result.LastEvaluatedKey;
    } while (desde);
    return items;
}

module.exports = { leido, vigente, casosDeLaEmpresa };
