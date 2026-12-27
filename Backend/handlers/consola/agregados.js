// Proceso nocturno que calcula los agregados de la consola.
// Qué calcula y por qué: docs/consola-agregados.md.

const { QueryCommand, ScanCommand, PutCommand, GetCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../../lib/clients/dynamodb');
const { vigente } = require('../../lib/incidentes-lectura');
const { esRechazado } = require('../../lib/casos');
const { registrarFallo } = require('../../lib/degradacion');
const agregados = require('../../lib/consola/agregados');
const { EstructuraPreventivaService } = require('../../lib/services/EstructuraPreventivaService');
const { ObraService } = require('../../lib/services/ObraService');
const { contextoDelTenant } = require('../estructura-module/handler');
const EP = require('../../lib/estructura-preventiva');
const credenciales = require('../../lib/credenciales');
const { hmacCorreo } = require('../../lib/cifradoCampo');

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
        ProjectionExpression: 'fecha, tipo, gravedad, diasPerdidos, eliminado.en, rechazado',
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
        registros[env] = await consultarTodo({ TableName: tabla(env), ...params(tenantId) });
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
    // Para `deAccesos`. La regla de «pendiente» es la del servidor, no una copia:
    // se resuelve acá con la misma función que usa el login.
    activacionPendiente: credenciales.pendienteDeActivacion(p),
    // Si HAY correo, no cuál: a quien no tiene hay que activarla en terreno.
    tieneCorreo: Boolean(p.email),
    claveInicialVence: p.passwordTemporalVence || null,
}));

/**
 * Marca qué direcciones están suprimidas, sin sacar ninguna del proceso.
 *
 * La tabla de supresión está indexada por HMAC del correo, no por empresa ni por
 * persona: no hay forma de listar «las suprimidas de esta constructora». Hay que
 * preguntar una por una. Se pregunta SOLO por quien está pendiente de activación
 * y tiene correo, que es a quien se le mandaría un enlace: en prod son unas
 * decenas, no las 301 personas.
 *
 * Importa porque a una dirección que rebotó de forma permanente `lib/correo.js`
 * no le vuelve a escribir nunca. Sin este conteo, alguien pulsa «enviar enlace»
 * y le falla, y no hay dónde ver por qué.
 *
 * Un fallo acá no detiene el agregado: la marca queda `null`, que la consola
 * distingue de cero. Un cero inventado diría «no hay ninguna suprimida».
 */
async function marcarSuprimidas(fichas, proyeccion) {
    const tablaSupresion = process.env.CORREOS_SUPRIMIDOS_TABLE;
    if (!tablaSupresion) return;

    for (let i = 0; i < proyeccion.length; i += 1) {
        const p = proyeccion[i];
        if (!p.activacionPendiente || !p.tieneCorreo) continue;
        const correo = fichas[i]?.email;
        if (!correo) continue;
        try {
            const r = await docClient.send(new GetCommand({
                TableName: tablaSupresion,
                Key: { correoHmac: await hmacCorreo(correo) },
                ProjectionExpression: 'motivo',
            }));
            p.correoSuprimido = Boolean(r.Item);
        } catch (err) {
            registrarFallo('agregados.supresion', err, {});
            p.correoSuprimido = null;
        }
    }
}

/** Cabeceras de las cargas masivas de una empresa, sin una sola fila del Excel. */
async function cargasDe(tenantId) {
    // El índice es disperso a propósito: solo el ítem CARGA lleva `tenantId`, así
    // que esta consulta no puede devolver filas con RUT (ver CargasTable).
    return consultarTodo({
        TableName: tabla('CARGAS_TABLE'),
        IndexName: 'tenantId-creadaEn-index',
        KeyConditionExpression: 'tenantId = :t',
        ExpressionAttributeValues: { ':t': tenantId },
        ProjectionExpression: 'creadaEn, estado, #t, creadas, fallidas, enviarCorreo',
        ExpressionAttributeNames: { '#t': 'total' },
        ScanIndexForward: false,
    });
}

/** Días de auditoría que se miran para contar envíos. */
const DIAS_EVENTOS = 90;

/**
 * Eventos de auditoría recientes de una empresa.
 *
 * La partición es la empresa y la clave de orden empieza con la fecha
 * (`EV#<iso>#<id>`), así que la ventana se acota en la CLAVE y no con un filtro:
 * una empresa con un año de actividad no se lee entera para contar los envíos
 * de los últimos tres meses.
 */
async function eventosDe(tenantId, calculadoEl) {
    const desde = new Date(new Date(calculadoEl).getTime() - DIAS_EVENTOS * 24 * 3600 * 1000).toISOString();
    return consultarTodo({
        TableName: tabla('AUDITORIA_ACCESOS_TABLE'),
        KeyConditionExpression: 'tenantId = :t AND sk BETWEEN :desde AND :hasta',
        ExpressionAttributeValues: {
            ':t': tenantId,
            ':desde': `EV#${desde}`,
            // `EV#\uffff` queda después de cualquier fecha ISO.
            ':hasta': 'EV#\uffff',
        },
        ProjectionExpression: 'operacion, en',
    });
}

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

    const personas = soloConteos(base.personas);
    await marcarSuprimidas(base.personas, personas);

    return {
        empresa: soloResumen(empresa),
        obras: Object.fromEntries(obras.map((o, i) => [o.obraId, soloResumen(porObra[i])])),
        personas,
    };
}

async function agregadoDe(empresa, calculadoEl) {
    const obras = await obraService.listByTenant(empresa.tenantId);
    const { personas, ...cumplimiento } = await cumplimientoDe(empresa.tenantId, obras);
    const registros = await registrosDe(empresa.tenantId);
    const cargas = await cargasDe(empresa.tenantId);
    const eventos = await eventosDe(empresa.tenantId, calculadoEl);

    return agregados.agregadoDeEmpresa({
        empresa,
        personas,
        obras: obras.map((o) => ({
            obraId: o.obraId,
            estado: o.estado || null,
            dotacionDeclarada: o.dotacionDeclarada ?? null,
        })),
        registros,
        incidentes: (registros.INCIDENTS_TABLE || []).filter((i) => vigente(i) && !esRechazado(i)),
        cumplimiento,
        cargas,
        eventos,
        calculadoEl,
    });
}

const guardar = (item) => docClient.send(new PutCommand({ TableName: tabla('AGREGADOS_TABLE'), Item: item }));

// El bucle llama el cálculo a través de este objeto para que una prueba pueda
// hacer fallar UNA empresa y comprobar que las demás se calculan igual.
// `licencias`, `cargasDe` y `eventosDe` se declaran más abajo: son declaraciones
// de función, así que ya existen cuando se arma este objeto.
module.exports._interno = {
    CONTEO, empresas, registrosDe, cumplimientoDe, agregadoDe, guardar, soloConteos,
    cargasDe, eventosDe, licencias, marcarSuprimidas, DIAS_EVENTOS,
};

/**
 * Las licencias de enrolamiento. Son pocas y no cuelgan de ninguna empresa —se
 * emiten ANTES de que exista—, así que van al agregado global y se leen con un
 * Scan completo de una tabla con una decena de ítems.
 *
 * Si falla, el global se guarda igual con `licencias: null`: un cero diría que
 * no hay licencias emitidas, que es una afirmación, no una ausencia de dato.
 */
async function licencias() {
    const items = [];
    let desde;
    do {
        const r = await docClient.send(new ScanCommand({
            TableName: tabla('LICENCIAS_TABLE'),
            // Sin el correo ni el token: acá solo se cuentan estados.
            ProjectionExpression: 'estado, expiresAt',
            ExclusiveStartKey: desde,
        }));
        items.push(...(r.Items || []));
        desde = r.LastEvaluatedKey;
    } while (desde);
    return items;
}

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
        let lic = null;
        try {
            lic = await licencias();
        } catch (err) {
            registrarFallo('consola.agregados.licencias', err, {});
        }
        try {
            await module.exports._interno.guardar(agregados.agregadoGlobal(listos, calculadoEl, lic));
        } catch (err) {
            resultado.fallidas += 1;
            registrarFallo('consola.agregados.global', err, {});
        }
    }

    console.log('[consola-agregados]', JSON.stringify(resultado));
    return resultado;
};
