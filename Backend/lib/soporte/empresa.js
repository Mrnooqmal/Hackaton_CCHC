// El nombre de la empresa que reporta: docs/soporte-tickets.md §3.

const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../clients/dynamodb');

const TABLA = () => process.env.TENANTS_TABLE;

const nombreDeEmpresa = async (tenantId) => {
    if (!tenantId) return null;
    const r = await docClient.send(new GetCommand({
        TableName: TABLA(),
        Key: { PK: `TENANT#${tenantId}`, SK: `METADATA#${tenantId}` },
        ProjectionExpression: '#n',
        ExpressionAttributeNames: { '#n': 'nombre' },
    }));
    return String(r.Item?.nombre || '').trim() || null;
};

module.exports = { nombreDeEmpresa };
