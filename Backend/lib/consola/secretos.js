const { registrarFallo } = require('../degradacion');

const VIGENCIA_MS = 5 * 60 * 1000;

const PARAMETROS = {
    usuarios: { entorno: 'CONSOLA_USUARIOS', parametro: 'CONSOLA_USUARIOS_PARAM' },
    firma: { entorno: 'CONSOLA_FIRMA', parametro: 'CONSOLA_FIRMA_PARAM' },
};

const cache = new Map();

async function leerDeSSM(nombre) {
    const { SSMClient, GetParameterCommand } = require('@aws-sdk/client-ssm');
    try {
        const r = await new SSMClient({}).send(new GetParameterCommand({ Name: nombre, WithDecryption: true }));
        return r.Parameter?.Value || '';
    } catch (err) {
        if (err?.name === 'ParameterNotFound') return '';
        throw err;
    }
}

async function leer(clave, ahora = Date.now()) {
    const { entorno, parametro } = PARAMETROS[clave];
    const delEntorno = process.env[entorno];
    if (delEntorno) return delEntorno;

    const nombre = process.env[parametro];
    if (!nombre) return '';

    const guardado = cache.get(clave);
    if (guardado && guardado.nombre === nombre && guardado.hasta > ahora) return guardado.valor;

    let valor;
    try {
        valor = (await leerDeSSM(nombre)).trim();
    } catch (err) {
        registrarFallo('consola.parametro', err, { parametro: nombre });
        return '';
    }
    if (!valor) {
        registrarFallo('consola.parametro', new Error('parámetro ausente o vacío'), { parametro: nombre });
        return '';
    }
    cache.set(clave, { nombre, valor, hasta: ahora + VIGENCIA_MS });
    return valor;
}

module.exports = {
    firma: (ahora) => leer('firma', ahora),
    usuarios: (ahora) => leer('usuarios', ahora),
    VIGENCIA_MS,
    _olvidar: () => cache.clear(),
};
