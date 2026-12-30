// API de la consola de administracion: docs/consola-login.md.
//
// Dos rutas, una funcion. Es la unica puerta por la que los agregados salen del
// sistema, y no la atraviesa ninguna sesion de la aplicacion: quien entra aca
// no es una persona de ninguna constructora (lib/consola/sesion.js).

const { ScanCommand, GetCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../../lib/clients/dynamodb');
const { success, error, sinCache } = require('../../lib/utils/response');
const credenciales = require('../../lib/credenciales');
const { registrarFallo } = require('../../lib/degradacion');
const sesion = require('../../lib/consola/sesion');
const secretos = require('../../lib/consola/secretos');
const auditoria = require('../../lib/gobernanza/auditoria');
const estados = require('../../lib/soporte/estados');
const { GLOBAL } = require('../../lib/consola/agregados');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { s3Client } = require('../../lib/clients/s3');
const almacenamiento = require('../../lib/almacenamiento');

const TABLA = () => process.env.AGREGADOS_TABLE || 'Agregados';
const TABLA_SOPORTE = () => process.env.SOPORTE_TABLE || 'SoporteTickets';

/** Un solo texto para toda falla de ingreso: no se dice qué parte falló. */
const INGRESO_FALLIDO = 'Usuario o clave incorrectos.';

/* ─── Ingreso ────────────────────────────────────────────────────────────── */

/** Hash contra el que se verifica cuando el usuario no existe. Ver `ingresar`. */
let senueloGuardado = null;
async function senuelo() {
    if (!senueloGuardado) {
        const { randomBytes } = require('crypto');
        senueloGuardado = await credenciales.hashear(randomBytes(32).toString('hex'), 'consola:señuelo');
    }
    return senueloGuardado;
}

async function ingresar(event) {
    const usuarios = sesion.usuariosDe(await secretos.usuarios());
    const firma = await secretos.firma();
    if (!usuarios.size || !firma) {
        // Sin usuarios configurados nadie entra. No es un 500: es que la consola
        // todavía no tiene a quién dejar pasar, y decirlo ayuda a configurarla.
        registrarFallo('consola.sin-usuarios', new Error('usuarios o firma de la consola vacíos'), {});
        return error('La consola todavía no tiene usuarios configurados.', 503);
    }

    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return error('Cuerpo inválido.'); }
    const usuario = String(body.usuario || '').trim().toLowerCase();
    const clave = String(body.clave || '');
    if (!usuario || !clave) return error('Faltan el usuario y la clave.');

    const hash = usuarios.get(usuario);

    // Se verifica igual cuando el usuario NO existe, contra un hash señuelo: si
    // no, un usuario inexistente respondería en ~1 ms y uno real en ~100, y esa
    // diferencia de a poco dice qué usuarios existen. El señuelo se calcula una
    // vez por contenedor, con el mismo scrypt, para que cueste lo mismo.
    let valido = false;
    try {
        const r = await credenciales.verificar(clave, hash || await senuelo(), `consola:${usuario}`);
        valido = Boolean(hash) && Boolean(r && r.valido);
    } catch (err) {
        registrarFallo('consola.verificar', err, { usuario });
        return error(INGRESO_FALLIDO, 401);
    }
    if (!valido) return error(INGRESO_FALLIDO, 401);

    const token = sesion.emitir(usuario, firma);
    return sinCache(success({
        token,
        usuario,
        expiraEn: sesion.DURACION_HORAS * 3600,
    }));
}

/* ─── Lectura de la sesion ───────────────────────────────────────────────── */

async function quienEs(event) {
    const cab = event.headers?.authorization || event.headers?.Authorization || '';
    if (!cab.startsWith('Bearer ')) return null;
    const { usuario, motivo } = sesion.leer(cab.slice(7).trim(), await secretos.firma());
    // El motivo queda en el registro y no en la respuesta: al navegador siempre
    // le llega lo mismo, así que un token firmado mal no se distingue de uno
    // vencido desde afuera.
    if (!usuario) registrarFallo('consola.sesion', new Error(motivo || 'sin usuario'), {});
    return usuario;
}

/* ─── Agregados ──────────────────────────────────────────────────────────── */

/** La corrida más reciente de cada empresa. Igual que scripts/volcar-agregados. */
function ultimaPorEmpresa(filas) {
    const ultima = new Map();
    for (const f of filas) {
        const previa = ultima.get(f.tenantId);
        if (!previa || String(f.calculadoEl) > String(previa.calculadoEl)) ultima.set(f.tenantId, f);
    }
    return ultima;
}

async function agregados() {
    const filas = [];
    let desde;
    do {
        const r = await docClient.send(new ScanCommand({ TableName: TABLA(), ExclusiveStartKey: desde }));
        filas.push(...(r.Items || []));
        desde = r.LastEvaluatedKey;
    } while (desde);

    if (!filas.length) return sinCache(success({ global: null, empresas: [], motivo: 'sin-corridas' }));

    const ultima = ultimaPorEmpresa(filas);
    const global = ultima.get(GLOBAL) || null;
    ultima.delete(GLOBAL);
    const empresas = [...ultima.values()]
        .sort((a, b) => String(a.empresa || '').localeCompare(String(b.empresa || '')));

    return sinCache(success({ global, empresas }));
}


/* ─── Tickets de soporte ─────────────────────────────────────────────────── */
//
// Es la UNICA parte de la consola que toca datos personales: texto libre que
// escribio una persona, su rol, su obra y su dispositivo. Todo lo demas son
// conteos. De ahi las tres diferencias con el resto de la API:
//
//   1. La lista NO trae el texto completo ni el contexto: trae un resumen. Para
//      leer un ticket entero hay que pedirlo, y eso queda registrado.
//   2. Cada lectura del detalle se anota en la auditoria, con el usuario de la
//      consola como actor. Leer datos personales deja traza aunque sea para
//      atender a quien los escribio.
//   3. Los tickets vencen a los 12 meses del cierre, no con la persona
//      (lib/gobernanza/inventario.js).

const RESUMEN = 140;

/** Lo que va en la lista: sin el texto completo y sin el contexto. */
const aResumen = (t) => ({
    ticketId: t.ticketId,
    tenantId: t.tenantId,
    // Lo escribió el handler de soporte al crear el ticket. Los tickets
    // anteriores a ese cambio no lo traen: la consola cae al nombre que ya
    // tiene de los agregados, y si tampoco está, al tenantId.
    empresa: t.empresa || null,
    // A quién de nosotros le toca. Congelado al crear el ticket: los
    // anteriores a este cambio no lo traen y la consola muestra un guion.
    responsable: t.responsable || null,
    prioridad: t.prioridad,
    estado: t.estado || estados.ESTADOS.RECIBIDO,
    recibidoEl: t.recibidoEl,
    cerradoEl: t.cerradoEl || null,
    venceRespuesta: t.venceRespuesta,
    bloqueo: t.bloqueo,
    alcance: t.alcance || null,
    resumen: String(t.mensaje || '').split('\n')[0].slice(0, RESUMEN),
    recortado: String(t.mensaje || '').length > RESUMEN,
    // Si trae captura, pero NO la clave: la imagen se pide al abrir el ticket,
    // que es la lectura que queda registrada en la auditoría.
    conCaptura: Boolean(t.capturaClave),
});

async function tickets() {
    const filas = [];
    let desde;
    do {
        const r = await docClient.send(new ScanCommand({
            TableName: TABLA_SOPORTE(),
            // Sin el contexto: la IP y el dispositivo no salen de la tabla para
            // armar una lista.
            ProjectionExpression: 'ticketId, tenantId, empresa, responsable, prioridad, estado, recibidoEl, cerradoEl, venceRespuesta, bloqueo, alcance, mensaje, capturaClave',
            ExclusiveStartKey: desde,
        }));
        filas.push(...(r.Items || []));
        desde = r.LastEvaluatedKey;
    } while (desde);

    // Los sin resolver primero, y dentro de eso los mas urgentes: es el orden en
    // que hay que atenderlos, no el orden en que llegaron.
    const PESO = { recibido: 0, en_curso: 1, resuelto: 2 };
    filas.sort((a, b) => (PESO[a.estado || 'recibido'] - PESO[b.estado || 'recibido'])
        || String(a.prioridad).localeCompare(String(b.prioridad))
        || String(b.recibidoEl).localeCompare(String(a.recibidoEl)));

    return sinCache(success({ total: filas.length, tickets: filas.map(aResumen) }));
}

/**
 * El id sale de la MISMA ruta con la que se eligio el handler.
 *
 * Antes salia de `event.pathParameters.proxy`, que lo pone API Gateway: dos
 * fuentes para el mismo dato, y la que decide no es la que se lee.
 */
const idDeLaRuta = (event) => {
    const ruta = (event.rawPath || event.path || '').replace(/\/$/, '');
    return decodeURIComponent(ruta.split('/')[3] || '');
};

async function ticketPorId(event, usuario) {
    const id = idDeLaRuta(event);
    if (!id) return error('Falta el ticket.', 400);

    const r = await docClient.send(new GetCommand({ TableName: TABLA_SOPORTE(), Key: { ticketId: id } }));
    const t = r.Item;
    if (!t) return error('Ese ticket no existe.', 404);

    // La traza va ANTES de responder: si falla el registro, no se entrega el
    // dato. Es al reves que en el resto del sistema, donde un fallo de auditoria
    // no detiene la operacion; aca la operacion ES leer datos personales.
    try {
        await auditoria.registrar({
            tenantId: t.tenantId,
            operacion: 'consola.ticket.leer',
            actor: { id: usuario, tipo: 'operador', rol: 'consola' },
            titulares: t.personaId ? [t.personaId] : [],
            origen: auditoria.origenDe(event),
            detalle: { ticketId: t.ticketId },
        }, { estricto: true });
    } catch (err) {
        if (err.codigo === 'AUDITORIA_NO_DISPONIBLE') return error(err.message, 503);
        throw err;
    }

    // La captura se firma acá y no en la lista: mirarla es leer datos de la
    // pantalla de quien reporta, y esta es la llamada que deja traza. La URL dura
    // cinco minutos; al recargar el ticket se firma otra y se audita otra vez.
    //
    // Si firmar falla, el ticket se entrega igual sin imagen: el texto es lo que
    // hace falta para atender, y quedarse sin ticket por una captura sería peor.
    let capturaUrl = null;
    if (almacenamiento.esCapturaDeSoporte(t.capturaClave, t.tenantId)) {
        try {
            capturaUrl = await getSignedUrl(s3Client, new GetObjectCommand({
                Bucket: almacenamiento.nombreBucketTrabajo(),
                Key: t.capturaClave,
            }), { expiresIn: 300 });
        } catch (err) {
            registrarFallo('consola.captura', err, { ticketId: t.ticketId });
        }
    }

    // `capturaClave` no sale de la API: la consola muestra la imagen, no su ruta.
    const { capturaClave, ...resto } = t;
    return sinCache(success({
        ticket: {
            ...resto,
            estado: t.estado || estados.ESTADOS.RECIBIDO,
            conCaptura: Boolean(capturaClave),
            capturaUrl,
        },
    }));
}

async function cambiarEstado(event, usuario) {
    const id = idDeLaRuta(event);
    if (!id) return error('Falta el ticket.', 400);

    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return error('Cuerpo inválido.'); }
    const hacia = String(body.estado || '');

    const r = await docClient.send(new GetCommand({ TableName: TABLA_SOPORTE(), Key: { ticketId: id } }));
    const t = r.Item;
    if (!t) return error('Ese ticket no existe.', 404);

    const desde = t.estado || estados.ESTADOS.RECIBIDO;
    const motivo = estados.motivoSiNoPuede(desde, hacia);
    if (motivo) return error(`No se pudo cambiar el estado: ${motivo}.`, 409);

    // Al cerrar se fija `cerradoEl`, de donde cuelga el plazo de conservacion.
    // Al reabrir se borra: si quedara puesto, el ticket venceria contando desde
    // un cierre que ya no vale.
    const cerradoEl = estados.cierra(hacia) ? new Date().toISOString() : null;

    await docClient.send(new UpdateCommand({
        TableName: TABLA_SOPORTE(),
        Key: { ticketId: id },
        UpdateExpression: 'SET estado = :e, cerradoEl = :c, estadoPor = :u, estadoEl = :t',
        // Que nadie pise un cambio que otro hizo mientras miraba la pantalla.
        ConditionExpression: 'attribute_not_exists(estado) OR estado = :desde',
        ExpressionAttributeValues: { ':e': hacia, ':c': cerradoEl, ':u': usuario, ':t': new Date().toISOString(), ':desde': desde },
    }));

    await auditoria.registrar({
        tenantId: t.tenantId,
        operacion: 'consola.ticket.estado',
        actor: { id: usuario, tipo: 'operador', rol: 'consola' },
        titulares: t.personaId ? [t.personaId] : [],
        origen: auditoria.origenDe(event),
        detalle: { ticketId: id, desde, hacia },
    }).catch((err) => registrarFallo('consola.auditoria.estado', err, { ticketId: id }));

    return sinCache(success({ ticketId: id, estado: hacia, cerradoEl }));
}

/* ─── Enrutado ───────────────────────────────────────────────────────────── */

const RUTAS = {
    'POST /consola/ingresar': { publica: true, atender: ingresar },
    'GET /consola/agregados': { publica: false, atender: agregados },
    'GET /consola/tickets': { publica: false, atender: tickets },
    'GET /consola/tickets/:id': { publica: false, atender: ticketPorId },
    'PATCH /consola/tickets/:id': { publica: false, atender: cambiarEstado },
};

/** `/consola/tickets/abc` -> `GET /consola/tickets/:id`. */
function claveDeRuta(metodo, ruta) {
    const limpia = ruta.replace(/\/$/, '');
    if (RUTAS[`${metodo} ${limpia}`]) return `${metodo} ${limpia}`;
    const partes = limpia.split('/');
    if (partes.length === 4 && partes[2] === 'tickets') return `${metodo} /consola/tickets/:id`;
    return null;
}

module.exports._interno = { ultimaPorEmpresa, quienEs, RUTAS, INGRESO_FALLIDO, senuelo, claveDeRuta, aResumen, idDeLaRuta };

module.exports.enrutar = async (event) => {
    const metodo = event.requestContext?.http?.method || event.httpMethod;
    const ruta = event.rawPath || event.path || '';
    const clave = module.exports._interno.claveDeRuta(metodo, ruta);
    const definicion = clave ? RUTAS[clave] : null;
    if (!definicion) return error('Ruta no encontrada.', 404);

    try {
        const usuario = await module.exports._interno.quienEs(event);
        if (!definicion.publica && !usuario) return error('Sesión inválida.', 401);
        return await definicion.atender(event, usuario);
    } catch (err) {
        registrarFallo('consola.api', err, { ruta: clave });
        return error('No se pudo responder.', 500);
    }
};
