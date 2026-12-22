const { GetCommand, QueryCommand, ScanCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('./clients/dynamodb');
const credenciales = require('./credenciales');

const ESTADOS_SIN_ACCESO = ['desvinculado', 'suspendido', 'inactivo'];
const MARGEN_YA_RENOVADA_MS = 24 * 3600 * 1000;
const CAMBIOS_ENTRETANTO = ['TEMPORAL_CONFLICTO', 'TEMPORAL_VIGENTE', 'PERSONA_NO_ENCONTRADA', 'SIN_ACCESO_WEB'];

const tablaPersonas = () => process.env.PERSONAS_TABLE;
const tablaTenants = () => process.env.TENANTS_TABLE;

async function pendientes(tenantId) {
    const base = {
        TableName: tablaPersonas(),
        FilterExpression: `tieneAccesoWeb = :si AND ${credenciales.CONDICION_PENDIENTE}`,
        ProjectionExpression: 'PK, SK, personaId, tenantId, #estado, tieneAccesoWeb, activacionPendiente, credencialInicial, passwordTemporal, passwordTemporalVence, updatedAt',
        ExpressionAttributeNames: { '#estado': 'estado' },
    };
    const out = [];
    let ExclusiveStartKey;
    do {
        const r = await docClient.send(tenantId
            ? new QueryCommand({
                ...base,
                KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
                ExpressionAttributeValues: { ':pk': `TENANT#${tenantId}`, ':sk': 'PERSONA#', ':si': true },
                ExclusiveStartKey,
            })
            : new ScanCommand({
                ...base,
                FilterExpression: `begins_with(SK, :sk) AND ${base.FilterExpression}`,
                ExpressionAttributeValues: { ':sk': 'PERSONA#', ':si': true },
                ExclusiveStartKey,
            }));
        out.push(...(r.Items || []));
        ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
}

function clasificar(p, ahora) {
    if (ESTADOS_SIN_ACCESO.includes(p.estado)) return 'sinVinculo';
    if (!p.tieneAccesoWeb || !credenciales.pendienteDeActivacion(p)) return 'activada';
    const vence = p.passwordTemporalVence ? Date.parse(p.passwordTemporalVence) : NaN;
    const vigente = Boolean(p.passwordTemporal) && Number.isFinite(vence) && vence > ahora.getTime();
    if (vigente && !p.credencialInicial) return 'temporalVigente';
    if (vigente && vence >= Date.parse(credenciales.venceInicial(ahora)) - MARGEN_YA_RENOVADA_MS) return 'yaRenovada';
    return vigente ? 'vigente' : 'vencida';
}

async function nombreDeEmpresa(tenantId) {
    const r = await docClient.send(new GetCommand({
        TableName: tablaTenants(), Key: { PK: `TENANT#${tenantId}`, SK: `METADATA#${tenantId}` },
    }));
    return r.Item ? (r.Item.nombre || '') : null;
}

const resumenVacio = (tenantId, nombre) => ({
    tenantId, nombre, vigentes: 0, vencidas: 0, yaRenovadas: 0, temporalVigente: 0, renovar: [],
    renovadas: 0, cambiaronEntretanto: 0, sinInicial: 0,
});

async function planear({ tenantId, ahora = new Date() } = {}) {
    const porEmpresa = new Map();
    for (const p of await pendientes(tenantId)) {
        const clase = clasificar(p, ahora);
        if (clase === 'sinVinculo' || clase === 'activada') continue;
        if (!porEmpresa.has(p.tenantId)) porEmpresa.set(p.tenantId, resumenVacio(p.tenantId, null));
        const r = porEmpresa.get(p.tenantId);
        if (clase === 'yaRenovada') r.yaRenovadas += 1;
        else if (clase === 'temporalVigente') r.temporalVigente += 1;
        else {
            r[clase === 'vigente' ? 'vigentes' : 'vencidas'] += 1;
            r.renovar.push({ tenantId: p.tenantId, personaId: p.personaId, vistoEn: p.updatedAt ?? null });
        }
    }
    const resultados = [...porEmpresa.values()].sort((a, b) => a.tenantId.localeCompare(b.tenantId));
    for (const r of resultados) r.nombre = await nombreDeEmpresa(r.tenantId);
    return resultados;
}

async function renovar(plan, { actor, ahora = new Date(), servicio } = {}) {
    if (!actor?.id || !actor?.nombre) throw new Error('Falta el operador que renueva');
    const svc = servicio || new (require('./services/PersonaService').PersonaService)();
    for (const r of plan) {
        for (const p of r.renovar) {
            try {
                await svc.reactivarInicial(p.tenantId, p.personaId, { actor, origen: { canal: 'operador' }, ahora, vistoEn: p.vistoEn });
                r.renovadas += 1;
            } catch (err) {
                if (err.codigo === 'SIN_INICIAL') r.sinInicial += 1;
                else if (CAMBIOS_ENTRETANTO.includes(err.codigo)) r.cambiaronEntretanto += 1;
                else {
                    err.parcial = plan;
                    throw err;
                }
            }
        }
    }
    return plan;
}

module.exports = { planear, renovar, clasificar, nombreDeEmpresa, ESTADOS_SIN_ACCESO };
