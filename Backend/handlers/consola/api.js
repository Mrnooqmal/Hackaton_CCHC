// API de la consola de administracion: docs/consola-login.md.
//
// Dos rutas, una funcion. Es la unica puerta por la que los agregados salen del
// sistema, y no la atraviesa ninguna sesion de la aplicacion: quien entra aca
// no es una persona de ninguna constructora (lib/consola/sesion.js).

const { QueryCommand, ScanCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../../lib/clients/dynamodb');
const { success, error, sinCache } = require('../../lib/utils/response');
const credenciales = require('../../lib/credenciales');
const { registrarFallo } = require('../../lib/degradacion');
const sesion = require('../../lib/consola/sesion');
const { GLOBAL } = require('../../lib/consola/agregados');

const TABLA = () => process.env.AGREGADOS_TABLE || 'Agregados';
const SECRETO = () => process.env.CONSOLA_FIRMA || '';
const USUARIOS = () => sesion.usuariosDe(process.env.CONSOLA_USUARIOS);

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
    const usuarios = USUARIOS();
    if (!usuarios.size || !SECRETO()) {
        // Sin usuarios configurados nadie entra. No es un 500: es que la consola
        // todavía no tiene a quién dejar pasar, y decirlo ayuda a configurarla.
        registrarFallo('consola.sin-usuarios', new Error('CONSOLA_USUARIOS o CONSOLA_FIRMA vacíos'), {});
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

    const token = sesion.emitir(usuario, SECRETO());
    return sinCache(success({
        token,
        usuario,
        expiraEn: sesion.DURACION_HORAS * 3600,
    }));
}

/* ─── Lectura de la sesion ───────────────────────────────────────────────── */

function quienEs(event) {
    const cab = event.headers?.authorization || event.headers?.Authorization || '';
    if (!cab.startsWith('Bearer ')) return null;
    const { usuario, motivo } = sesion.leer(cab.slice(7).trim(), SECRETO());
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

/* ─── Enrutado ───────────────────────────────────────────────────────────── */

const RUTAS = {
    'POST /consola/ingresar': { publica: true, atender: ingresar },
    'GET /consola/agregados': { publica: false, atender: agregados },
};

module.exports._interno = { ultimaPorEmpresa, quienEs, RUTAS, INGRESO_FALLIDO, senuelo };

module.exports.enrutar = async (event) => {
    const metodo = event.requestContext?.http?.method || event.httpMethod;
    const ruta = event.rawPath || event.path || '';
    const clave = `${metodo} ${ruta.replace(/\/$/, '')}`;
    const definicion = RUTAS[clave];
    if (!definicion) return error('Ruta no encontrada.', 404);

    try {
        if (!definicion.publica && !module.exports._interno.quienEs(event)) {
            return error('Sesión inválida.', 401);
        }
        return await definicion.atender(event);
    } catch (err) {
        registrarFallo('consola.api', err, { ruta: clave });
        return error('No se pudo responder.', 500);
    }
};
