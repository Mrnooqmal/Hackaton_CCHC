// Proceso nocturno que calcula los agregados de la consola.
// Qué calcula y por qué: docs/consola-agregados.md.

const { QueryCommand, ScanCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../../lib/clients/dynamodb');
const { registrarFallo } = require('../../lib/degradacion');
const agregados = require('../../lib/consola/agregados');
const { EstructuraPreventivaService } = require('../../lib/services/EstructuraPreventivaService');
const { ObraService } = require('../../lib/services/ObraService');
const { contextoDelTenant } = require('../estructura-module/handler');
const EP = require('../../lib/estructura-preventiva');

const estructuraService = new EstructuraPreventivaService();
const obraService = new ObraService();

const tabla = (env) => {
    const t = process.env[env];
    if (!t) throw new Error(`Falta ${env}`);
    return t;
};

/**
 * Cada consulta pide solo los campos que se van a contar: nunca el nombre, el
 * RUT cifrado ni los campos de salud. Lo que no entra no puede salir.
 */
const CONTEO = {
    DOCUMENTS_TABLE: (t) => ({ IndexName: 'tenantId-index', KeyConditionExpression: 'tenantId = :t', ExpressionAttributeValues: { ':t': t }, ProjectionExpression: 'createdAt' }),
    SIGNATURES_TABLE: (t) => ({ IndexName: 'tenantId-index', KeyConditionExpression: 'tenantId = :t', ExpressionAttributeValues: { ':t': t }, ProjectionExpression: 'createdAt' }),
    SIGNATURE_REQUESTS_TABLE: (t) => ({ IndexName: 'tenantId-index', KeyConditionExpression: 'tenantId = :t', ExpressionAttributeValues: { ':t': t }, ProjectionExpression: 'createdAt' }),
    ACTIVITIES_TABLE: (t) => ({ IndexName: 'tenantId-index', KeyConditionExpression: 'tenantId = :t', ExpressionAttributeValues: { ':t': t }, ProjectionExpression: 'createdAt' }),
    SURVEYS_TABLE: (t) => ({ IndexName: 'tenantId-index', KeyConditionExpression: 'tenantId = :t', ExpressionAttributeValues: { ':t': t }, ProjectionExpression: 'createdAt' }),
    SUGGESTIONS_TABLE: (t) => ({ IndexName: 'tenantId-createdAt-index', KeyConditionExpression: 'tenantId = :t', ExpressionAttributeValues: { ':t': t }, ProjectionExpression: 'createdAt' }),
    AUSENCIAS_TABLE: (t) => ({ KeyConditionExpression: 'tenantId = :t', ExpressionAttributeValues: { ':t': t }, ProjectionExpression: 'createdAt' }),
    ESTRUCTURA_TABLE: (t) => ({ KeyConditionExpression: 'tenantId = :t', ExpressionAttributeValues: { ':t': t }, ProjectionExpression: 'createdAt' }),
    EPP_TABLE: (t) => ({ KeyConditionExpression: 'tenantId = :t', ExpressionAttributeValues: { ':t': t }, ProjectionExpression: 'createdAt' }),
    // Los incidentes se fechan con `fecha`, y de ellos salen las tasas.
    INCIDENTS_TABLE: (t) => ({
        IndexName: 'tenantId-fecha-index',
        KeyConditionExpression: 'tenantId = :t',
        ExpressionAttributeValues: { ':t': t },
        ProjectionExpression: 'fecha, tipo, gravedad, diasPerdidos, anuladoEl, noCorrespondeEl',
    }),
};

async function consultarTodo(params) {
    const items = [];
    let desde;
    do {
        const r = await docClient.send(new QueryCommand({ ...params, ExclusiveStartKey: desde }));
        items.push(...(r.Items || []));
        desde = r.LastEvaluatedKey;
    } while (desde);
    return items;
}

/** Empresas y lo que de ellas es público: nombre y dotación de la ficha. */
async function empresas() {
    const res = [];
    let desde;
    do {
        const r = await docClient.send(new ScanCommand({
            TableName: tabla('TENANTS_TABLE'),
            FilterExpression: 'begins_with(PK, :pk) AND begins_with(SK, :sk)',
            ExpressionAttributeValues: { ':pk': 'TENANT#', ':sk': 'METADATA' },
            ProjectionExpression: 'tenantId, nombre, cantidadTrabajadores, createdAt',
            ExclusiveStartKey: desde,
        }));
        res.push(...(r.Items || []));
        desde = r.LastEvaluatedKey;
    } while (desde);
    return res.filter((e) => e.tenantId);
}

async function registrosDe(tenantId) {
    const registros = {};
    for (const [env, params] of Object.entries(CONTEO)) {
        registros[env] = (await consultarTodo({ TableName: tabla(env), ...params(tenantId) })).filter((r) => !r.anuladoEl && !r.noCorrespondeEl);
    }
    return registros;
}

/**
 * Los cuatro campos de una persona que el conteo necesita. El motor de
 * cumplimiento sí recibe la ficha completa —la necesita para decidir si
 * corresponde comité paritario—, pero de ahí no sale: lo que pasa al cálculo de
 * agregados es solo esto.
 */
const soloConteos = (personas = []) => personas.map((p) => ({
    rol: p.rol || null,
    estado: p.estado || null,
    createdAt: p.createdAt || null,
    ultimoAcceso: p.ultimoAcceso || null,
}));

/**
 * Cumplimiento de la entidad y de cada obra, del motor del servidor: es el único
 * lugar donde se decide si un requisito está cumplido. Acá no se recalcula nada.
 */
async function cumplimientoDe(tenantId, obras) {
    const base = await contextoDelTenant(tenantId);
    const evaluar = (ambito, obra) => estructuraService.completitudAmbito({
        tenantId,
        ambito,
        obraId: obra?.obraId || null,
        personas: base.personas,
        documentos: base.documentos,
        actividades: base.actividades,
        dotacionDeclarada: obra
            ? (obra.dotacionDeclarada ?? null)
            : (base.tenantSafe?.cantidadTrabajadores || null),
        reglas: base.tenantSafe?.reglas || {},
        obra: obra || null,
    });

    const soloResumen = (c) => ({
        progreso: c.resumen.progreso,
        cumplidos: c.resumen.cumplidos,
        exigibles: c.resumen.exigibles,
        excluidos: c.resumen.excluidos,
    });

    const [empresa, ...porObra] = await Promise.all([
        evaluar(EP.AMBITO.EMPRESA, null),
        ...obras.map((o) => evaluar(EP.AMBITO.OBRA, o)),
    ]);

    return {
        empresa: soloResumen(empresa),
        obras: Object.fromEntries(obras.map((o, i) => [o.obraId, soloResumen(porObra[i])])),
        personas: soloConteos(base.personas),
    };
}

async function agregadoDe(empresa, calculadoEl) {
    const obras = await obraService.listByTenant(empresa.tenantId);
    const { personas, ...cumplimiento } = await cumplimientoDe(empresa.tenantId, obras);
    const registros = await registrosDe(empresa.tenantId);

    return agregados.agregadoDeEmpresa({
        empresa,
        personas,
        obras: obras.map((o) => ({
            obraId: o.obraId,
            estado: o.estado || null,
            dotacionDeclarada: o.dotacionDeclarada ?? null,
        })),
        registros,
        incidentes: registros.INCIDENTS_TABLE || [],
        cumplimiento,
        calculadoEl,
    });
}

const guardar = (item) => docClient.send(new PutCommand({ TableName: tabla('AGREGADOS_TABLE'), Item: item }));

// El bucle llama el cálculo a través de este objeto para que una prueba pueda
// hacer fallar UNA empresa y comprobar que las demás se calculan igual.
module.exports._interno = { CONTEO, empresas, registrosDe, cumplimientoDe, agregadoDe, guardar, soloConteos };

module.exports.agregadosDiarios = async () => {
    const calculadoEl = new Date().toISOString();
    const resultado = { empresas: 0, calculadas: 0, fallidas: 0 };
    const listos = [];

    for (const empresa of await empresas()) {
        resultado.empresas += 1;
        try {
            const item = await module.exports._interno.agregadoDe(empresa, calculadoEl);
            await module.exports._interno.guardar(item);
            listos.push(item);
            resultado.calculadas += 1;
        } catch (err) {
            // Una empresa que falla no detiene a las demás: su documento anterior
            // queda intacto y la consola sigue mostrando su fecha de cálculo, que
            // es cierta. Perder la corrida completa por una empresa, no.
            resultado.fallidas += 1;
            registrarFallo('consola.agregados', err, { tenantId: empresa.tenantId });
        }
    }

    // El global se calcula solo con las que salieron bien, y dice cuántas son:
    // un total que incluyera a las fallidas como ceros sería un total falso.
    if (listos.length) {
        try {
            await module.exports._interno.guardar(agregados.agregadoGlobal(listos, calculadoEl));
        } catch (err) {
            resultado.fallidas += 1;
            registrarFallo('consola.agregados.global', err, {});
        }
    }

    console.log('[consola-agregados]', JSON.stringify(resultado));
    return resultado;
};
