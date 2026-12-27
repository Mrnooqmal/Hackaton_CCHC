/**
 * Autorizador de la consola de administracion. Ver docs/consola-login.md.
 *
 * Es la PRIMERA de las dos llaves, igual que en la aplicacion: API Gateway no
 * deja llegar al handler una peticion sin token valido, y el handler vuelve a
 * comprobarlo por su cuenta. Una es para que el pedido ni siquiera entre; la
 * otra para que, si alguien quitara el autorizador de una ruta, la ruta quede
 * cerrada y no abierta.
 *
 * No comparte autorizador con la aplicacion a proposito: el de la aplicacion
 * resuelve `tenantId`, y quien entra a la consola no pertenece a ninguna
 * empresa. Dejarlo pasar por ahi obligaria a inventarle una ficha dentro de un
 * tenant, con el acceso a esa empresa que eso implica.
 */

const sesion = require('../../lib/consola/sesion');
const secretos = require('../../lib/consola/secretos');

module.exports.autorizar = async (event) => {
    const cab = event.headers?.authorization || event.headers?.Authorization || '';
    if (!cab.startsWith('Bearer ')) return { isAuthorized: false };
    const secreto = await secretos.firma();
    if (!secreto) return { isAuthorized: false };

    const { usuario } = sesion.leer(cab.slice(7).trim(), secreto);
    if (!usuario) return { isAuthorized: false };

    return { isAuthorized: true, context: { usuario } };
};
