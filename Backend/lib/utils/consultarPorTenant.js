const { QueryCommand } = require('@aws-sdk/lib-dynamodb');

async function consultarPorTenant(dynamo, TableName, tenantId) {
    const items = [];
    let desde;
    do {
        const res = await dynamo.send(new QueryCommand({
            TableName,
            IndexName: 'tenantId-index',
            KeyConditionExpression: 'tenantId = :t',
            ExpressionAttributeValues: { ':t': tenantId },
            ...(desde ? { ExclusiveStartKey: desde } : {}),
        }));
        items.push(...(res.Items || []));
        desde = res.LastEvaluatedKey;
    } while (desde);
    return items;
}

module.exports = { consultarPorTenant };
