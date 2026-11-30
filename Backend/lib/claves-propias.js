const { QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('./clients/dynamodb');
const almacenamiento = require('./almacenamiento');

const DOCUMENTS_TABLE = process.env.DOCUMENTS_TABLE || 'Documents';

const referenciaClavesPropias = async (claves, tenantId, actual) => {
    const pendientes = new Set(claves);
    almacenamiento.clavesDeDocumento(actual).forEach((c) => pendientes.delete(c));
    let desde;
    while (pendientes.size > 0) {
        const res = await docClient.send(new QueryCommand({
            TableName: DOCUMENTS_TABLE,
            IndexName: 'tenantId-index',
            KeyConditionExpression: 'tenantId = :t',
            ExpressionAttributeValues: { ':t': tenantId },
            ...(desde ? { ExclusiveStartKey: desde } : {}),
        }));
        for (const doc of (res.Items || [])) almacenamiento.clavesDeDocumento(doc).forEach((c) => pendientes.delete(c));
        desde = res.LastEvaluatedKey;
        if (!desde) break;
    }
    return pendientes.size === 0;
};

const archivoNoAdmitido = async (claves, tenantId, actual = null) => {
    const fuera = claves.filter(Boolean).map(String)
        .filter((c) => !almacenamiento.esDeLaEmpresa(c, tenantId));
    if (fuera.some((c) => almacenamiento.esDeOtraEmpresa(c, tenantId))) return true;
    return fuera.length > 0 && !await referenciaClavesPropias(fuera, tenantId, actual);
};

module.exports = { archivoNoAdmitido };
