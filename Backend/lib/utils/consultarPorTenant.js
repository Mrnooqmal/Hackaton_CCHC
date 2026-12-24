const { QueryCommand } = require('@aws-sdk/lib-dynamodb');

/**
 * Todos los ítems de una consulta, página por página. DynamoDB corta cada
 * respuesta en 1 MB leído ANTES de filtrar: con una sola página, lo que queda
 * más allá no falla, simplemente no aparece.
 */
async function consultarTodo(dynamo, params) {
    const items = [];
    let desde;
    do {
        const res = await dynamo.send(new QueryCommand({
            ...params,
            ...(desde ? { ExclusiveStartKey: desde } : {}),
        }));
        items.push(...(res.Items || []));
        desde = res.LastEvaluatedKey;
    } while (desde);
    return items;
}

const consultarPorTenant = (dynamo, TableName, tenantId) => consultarTodo(dynamo, {
    TableName,
    IndexName: 'tenantId-index',
    KeyConditionExpression: 'tenantId = :t',
    ExpressionAttributeValues: { ':t': tenantId },
});

module.exports = { consultarPorTenant, consultarTodo };
