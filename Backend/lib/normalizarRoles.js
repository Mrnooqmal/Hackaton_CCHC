const { GetCommand, QueryCommand, ScanCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('./clients/dynamodb');
const { rolDeEmpresa, idDeRol } = require('./rolesEmpresa');
const { normalizeRol } = require('./utils/validation');

const tablaTenants = () => process.env.TENANTS_TABLE;
const tablaPersonas = () => process.env.PERSONAS_TABLE;

async function empresas(tenantId) {
    if (tenantId) {
        const r = await docClient.send(new GetCommand({
            TableName: tablaTenants(), Key: { PK: `TENANT#${tenantId}`, SK: `METADATA#${tenantId}` },
        }));
        return r.Item ? [r.Item] : [];
    }
    const out = [];
    let ExclusiveStartKey;
    do {
        const r = await docClient.send(new ScanCommand({ TableName: tablaTenants(), ExclusiveStartKey }));
        out.push(...(r.Items || []).filter((i) => String(i.SK || '').startsWith('METADATA#')));
        ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
}

async function personasDe(tenantId) {
    const out = [];
    let ExclusiveStartKey;
    do {
        const r = await docClient.send(new QueryCommand({
            TableName: tablaPersonas(),
            KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
            ExpressionAttributeValues: { ':pk': `TENANT#${tenantId}`, ':sk': 'PERSONA#' },
            ProjectionExpression: 'PK, SK, #rol',
            ExpressionAttributeNames: { '#rol': 'rol' },
            ExclusiveStartKey,
        }));
        out.push(...(r.Items || []));
        ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
}

function planDeEmpresa(tenant, personas) {
    const cambios = [];
    const sinRol = {};
    let yaConCodigo = 0;
    for (const p of personas) {
        if (typeof p.rol !== 'string' || !p.rol) { sinRol['(vacío)'] = (sinRol['(vacío)'] || 0) + 1; continue; }
        if (normalizeRol(p.rol) === 'admin') { if (p.rol === 'admin') yaConCodigo++; else cambios.push({ PK: p.PK, SK: p.SK, de: p.rol, a: 'admin' }); continue; }
        if (!rolDeEmpresa(p.rol, tenant)) { sinRol[p.rol] = (sinRol[p.rol] || 0) + 1; continue; }
        const a = idDeRol(p.rol, tenant);
        if (a === p.rol) yaConCodigo++;
        else cambios.push({ PK: p.PK, SK: p.SK, de: p.rol, a });
    }
    return { cambios, sinRol, yaConCodigo };
}

async function normalizarRoles({ tenantId, ejecutar = false } = {}) {
    const resultados = [];
    for (const tenant of await empresas(tenantId)) {
        const plan = planDeEmpresa(tenant, await personasDe(tenant.tenantId));
        let aplicados = 0;
        let cambiaronEntretanto = 0;
        if (ejecutar) {
            for (const c of plan.cambios) {
                try {
                    await docClient.send(new UpdateCommand({
                        TableName: tablaPersonas(), Key: { PK: c.PK, SK: c.SK },
                        UpdateExpression: 'SET #rol = :a',
                        ConditionExpression: '#rol = :de',
                        ExpressionAttributeNames: { '#rol': 'rol' },
                        ExpressionAttributeValues: { ':a': c.a, ':de': c.de },
                    }));
                    aplicados++;
                } catch (e) {
                    if (e.name !== 'ConditionalCheckFailedException') throw e;
                    cambiaronEntretanto++;
                }
            }
        }
        resultados.push({ tenantId: tenant.tenantId, nombre: tenant.nombre || '', ...plan, aplicados, cambiaronEntretanto });
    }
    return resultados;
}

module.exports = { normalizarRoles, planDeEmpresa };
