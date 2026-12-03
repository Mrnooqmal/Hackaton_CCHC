/**
 * Sesiones de la consola de administracion. Ver docs/consola-login.md.
 *
 * Son sesiones PROPIAS y no las de la aplicacion, a proposito: quien entra a la
 * consola no es una persona de ninguna constructora. Darle una ficha dentro de
 * un tenant para que pueda mirarlos a todos seria mentir sobre quien es, y
 * dejaria esa ficha con acceso a su empresa.
 *
 * El token va firmado con HMAC y lleva su vencimiento adentro, asi que no hay
 * tabla de sesiones que consultar. La contracara, dicha de frente: un token
 * emitido vale hasta que vence y no se puede revocar antes. Por eso dura poco.
 */

const crypto = require('crypto');

/** Ocho horas: una jornada. Un token robado no sobrevive al dia siguiente. */
const DURACION_HORAS = 8;

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64url');
const deB64 = (s) => Buffer.from(s, 'base64url').toString('utf8');

function firmar(contenido, secreto) {
    return crypto.createHmac('sha256', secreto).update(contenido).digest('base64url');
}

/** Comparacion de largo fijo, para no filtrar cuanto coincide por el tiempo. */
function igual(a, b) {
    const ba = Buffer.from(String(a), 'utf8');
    const bb = Buffer.from(String(b), 'utf8');
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
}

/** Emite un token para `usuario`. `ahora` se inyecta para poder probar. */
function emitir(usuario, secreto, ahora = Date.now()) {
    if (!secreto) throw new Error('falta el secreto de firma');
    const cuerpo = b64(JSON.stringify({
        u: usuario,
        exp: Math.floor(ahora / 1000) + DURACION_HORAS * 3600,
    }));
    return `${cuerpo}.${firmar(cuerpo, secreto)}`;
}

/**
 * Devuelve el usuario del token, o `null` con el motivo.
 *
 * El motivo NO viaja al navegador: ahi todo es «sesión inválida». Sirve para el
 * registro, donde distinguir «firma mala» de «vencido» importa: lo primero es
 * alguien probando, lo segundo es una jornada que terminó.
 */
function leer(token, secreto, ahora = Date.now()) {
    if (!secreto) return { usuario: null, motivo: 'sin secreto configurado' };
    if (typeof token !== 'string' || !token.includes('.')) return { usuario: null, motivo: 'token mal formado' };

    const corte = token.lastIndexOf('.');
    const cuerpo = token.slice(0, corte);
    const firma = token.slice(corte + 1);
    if (!igual(firma, firmar(cuerpo, secreto))) return { usuario: null, motivo: 'firma inválida' };

    let datos;
    try { datos = JSON.parse(deB64(cuerpo)); } catch { return { usuario: null, motivo: 'contenido ilegible' }; }
    if (!datos || typeof datos.u !== 'string' || !datos.u) return { usuario: null, motivo: 'sin usuario' };
    if (!Number.isFinite(datos.exp) || datos.exp * 1000 <= ahora) return { usuario: null, motivo: 'vencido' };

    return { usuario: datos.u, motivo: null, expira: new Date(datos.exp * 1000).toISOString() };
}

/**
 * Los usuarios de la consola, leidos de la variable de entorno.
 *
 * Formato: `usuario:hash;usuario:hash`. El hash es el de `lib/credenciales.js`
 * (scrypt con pimienta), el mismo que la aplicacion usa para las personas: no
 * se inventa un segundo algoritmo para guardar contraseñas.
 *
 * El separador es `;` y NO `,` por una razon concreta: el hash de scrypt lleva
 * comas adentro (`$scrypt$ln=15,r=8,p=1,pv=0$...`). Con coma, cada hash se
 * partia en pedazos y ningun usuario podia entrar. Lo fija una prueba que
 * guarda un hash de verdad y no uno inventado.
 */
function usuariosDe(texto) {
    const salida = new Map();
    for (const par of String(texto || '').split(/[;\n]/)) {
        const limpio = par.trim();
        if (!limpio) continue;
        const i = limpio.indexOf(':');
        if (i < 1) continue;
        const usuario = limpio.slice(0, i).trim().toLowerCase();
        const hash = limpio.slice(i + 1).trim();
        if (usuario && hash) salida.set(usuario, hash);
    }
    return salida;
}

module.exports = { emitir, leer, usuariosDe, igual, DURACION_HORAS };
