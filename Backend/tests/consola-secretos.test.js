const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { SSMClient } = require('@aws-sdk/client-ssm');
const secretos = require('../lib/consola/secretos');
const sesion = require('../lib/consola/sesion');
const credenciales = require('../lib/credenciales');
const api = require('../handlers/consola/api');
const autorizador = require('../handlers/consola/autorizador');

const RUTA_USUARIOS = '/BuildAndServe/dev/consola/usuarios';
const RUTA_FIRMA = '/BuildAndServe/dev/consola/firma';
const FIRMA = crypto.randomBytes(32).toString('hex');

const sendOriginal = SSMClient.prototype.send;
let parametros;
let pedidos;
let fallaCon;

beforeEach(() => {
    delete process.env.CONSOLA_USUARIOS;
    delete process.env.CONSOLA_FIRMA;
    process.env.CONSOLA_USUARIOS_PARAM = RUTA_USUARIOS;
    process.env.CONSOLA_FIRMA_PARAM = RUTA_FIRMA;
    secretos._olvidar();
    parametros = new Map();
    pedidos = [];
    fallaCon = null;
    SSMClient.prototype.send = async function enMemoria(cmd) {
        pedidos.push({ nombre: cmd.input.Name, descifrar: cmd.input.WithDecryption });
        if (fallaCon) throw fallaCon;
        if (!parametros.has(cmd.input.Name)) {
            const err = new Error(`Parameter ${cmd.input.Name} not found.`);
            err.name = 'ParameterNotFound';
            throw err;
        }
        return { Parameter: { Name: cmd.input.Name, Type: 'SecureString', Value: parametros.get(cmd.input.Name) } };
    };
});

afterEach(() => {
    SSMClient.prototype.send = sendOriginal;
    delete process.env.CONSOLA_USUARIOS_PARAM;
    delete process.env.CONSOLA_FIRMA_PARAM;
});

const pedido = (metodo, ruta, { cuerpo, token } = {}) => ({
    requestContext: { http: { method: metodo } },
    rawPath: ruta,
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    headers: token ? { authorization: `Bearer ${token}` } : {},
});
const ingresar = (usuario, clave) => api.enrutar(pedido('POST', '/consola/ingresar', { cuerpo: { usuario, clave } }));
const pasa = async (token) => (await autorizador.autorizar({ headers: { authorization: `Bearer ${token}` } })).isAuthorized;

async function configurar() {
    parametros.set(RUTA_USUARIOS, `adrean:${await credenciales.hashear('la-correcta', 'consola:adrean')}`);
    parametros.set(RUTA_FIRMA, FIRMA);
}

test('con los parametros en SSM se entra, y el token sirve en las dos llaves', async () => {
    await configurar();
    const r = await ingresar('adrean', 'la-correcta');
    assert.equal(r.statusCode, 200, r.body);
    const { token } = JSON.parse(r.body).data;

    assert.equal(sesion.leer(token, FIRMA).usuario, 'adrean', 'el token no va firmado con la firma de SSM');
    assert.equal(await pasa(token), true);
    assert.equal(await api._interno.quienEs(pedido('GET', '/consola/agregados', { token })), 'adrean');
    assert.ok(pedidos.length > 0 && pedidos.every((p) => p.descifrar === true), 'leyó un SecureString sin descifrar');
    assert.deepEqual([...new Set(pedidos.map((p) => p.nombre))].sort(), [RUTA_FIRMA, RUTA_USUARIOS]);
});

test('sin el parametro de usuarios, el ingreso responde 503 y no emite token', async () => {
    parametros.set(RUTA_FIRMA, FIRMA);
    const r = await ingresar('adrean', 'la-correcta');
    assert.equal(r.statusCode, 503);
    assert.equal(JSON.parse(r.body).data, undefined);
});

test('sin el parametro de firma, el ingreso responde 503 y el autorizador no deja pasar a nadie', async () => {
    parametros.set(RUTA_USUARIOS, `adrean:${await credenciales.hashear('la-correcta', 'consola:adrean')}`);
    assert.equal((await ingresar('adrean', 'la-correcta')).statusCode, 503);

    const cuerpo = Buffer.from(JSON.stringify({ u: 'adrean', exp: 9999999999 }), 'utf8').toString('base64url');
    const forjado = `${cuerpo}.${crypto.createHmac('sha256', '').update(cuerpo).digest('base64url')}`;
    assert.equal(await pasa(forjado), false, 'el autorizador aceptó un token firmado con la clave vacía');
    assert.equal(await pasa(sesion.emitir('adrean', 'cualquiera')), false);
    assert.equal((await api.enrutar(pedido('GET', '/consola/tickets', { token: forjado }))).statusCode, 401);
});

test('un parametro vacio o en blanco cuenta como ausente', async () => {
    await configurar();
    parametros.set(RUTA_FIRMA, '   ');
    assert.equal((await ingresar('adrean', 'la-correcta')).statusCode, 503);
    assert.equal(await secretos.firma(), '');
});

test('si SSM falla, la consola se cierra y no se guarda el fallo', async () => {
    await configurar();
    fallaCon = Object.assign(new Error('User is not authorized to perform: ssm:GetParameter'), { name: 'AccessDeniedException' });
    assert.equal((await ingresar('adrean', 'la-correcta')).statusCode, 503);
    assert.equal(await pasa(sesion.emitir('adrean', FIRMA)), false);

    fallaCon = null;
    assert.equal((await ingresar('adrean', 'la-correcta')).statusCode, 200, 'quedó cerrada después de que SSM volvió');
});

test('el valor se guarda unos minutos por contenedor y despues se vuelve a leer', async () => {
    await configurar();
    const t0 = Date.now();
    assert.equal(await secretos.firma(t0), FIRMA);
    assert.equal(await secretos.firma(t0 + 1000), FIRMA);
    assert.equal(pedidos.filter((p) => p.nombre === RUTA_FIRMA).length, 1, 'cada pedido fue a SSM');

    parametros.set(RUTA_FIRMA, 'firma-rotada');
    assert.equal(await secretos.firma(t0 + secretos.VIGENCIA_MS - 1), FIRMA);
    assert.equal(await secretos.firma(t0 + secretos.VIGENCIA_MS + 1), 'firma-rotada', 'la rotación no llega nunca');
    assert.ok(secretos.VIGENCIA_MS <= 5 * 60 * 1000, 'una vigencia larga demora la rotación y quitar un acceso');
});

test('una firma rotada en SSM invalida los tokens anteriores', async () => {
    await configurar();
    const r = await ingresar('adrean', 'la-correcta');
    const { token } = JSON.parse(r.body).data;
    assert.equal(await pasa(token), true);

    parametros.set(RUTA_FIRMA, crypto.randomBytes(32).toString('hex'));
    secretos._olvidar();
    assert.equal(await pasa(token), false);
    assert.equal((await api.enrutar(pedido('GET', '/consola/agregados', { token }))).statusCode, 401);
});

test('el entorno gana sobre SSM, para las pruebas y el servidor local', async () => {
    process.env.CONSOLA_FIRMA = 'firma-local';
    try {
        assert.equal(await secretos.firma(), 'firma-local');
        assert.equal(pedidos.length, 0);
    } finally {
        delete process.env.CONSOLA_FIRMA;
    }
});

test('sin nombre de parametro ni entorno no hay a donde preguntar, y no se pregunta', async () => {
    delete process.env.CONSOLA_FIRMA_PARAM;
    assert.equal(await secretos.firma(), '');
    assert.equal(pedidos.length, 0);
});

/* ─── Los permisos que hacen falta para leerlos ──────────────────────────── */

const YML = fs.readFileSync(path.join(__dirname, '..', 'serverless.yml'), 'utf8');

const bloqueDe = (desde, hasta) => {
    const i = YML.indexOf(desde);
    assert.ok(i >= 0, `no encontré ${desde.trim()} en serverless.yml`);
    const j = YML.indexOf(hasta, i + desde.length);
    assert.ok(j > i, `no encontré el final del bloque ${desde.trim()}`);
    return YML.slice(i, j);
};
const funcion = (nombre) => {
    const desde = YML.indexOf(`\n  ${nombre}:\n`);
    assert.ok(desde >= 0, `no encontré la función ${nombre}`);
    const siguiente = /\n {2}[a-zA-Z][A-Za-z0-9]*:\n/.exec(YML.slice(desde + nombre.length + 4));
    return YML.slice(desde, desde + nombre.length + 4 + siguiente.index);
};
const parametrosDe = (texto) => [...texto.matchAll(/^\s+([A-Z_]+_PARAM): (\S+)\s*$/gm)].map((m) => ({ variable: m[1], ruta: m[2] }));
const permite = (rol, ruta) => rol.includes(`:parameter${ruta}'`);

const PROVEEDOR = bloqueDe('\nprovider:', '\nfunctions:');
const ROL_COMPARTIDO = bloqueDe('\n  iam:\n', '\npackage:');
const ROL_CONSOLA = bloqueDe('    RolConsolaApi:', '    RolAgregados:');
const ENTORNO_GENERAL = parametrosDe(PROVEEDOR.slice(0, PROVEEDOR.indexOf('\n  iam:\n')));

test('la API de la consola tiene permiso sobre cada parametro que lee, y sobre la llave que los cifra', () => {
    const api = funcion('consolaApi');
    assert.match(api, /role: RolConsolaApi/);
    const propios = parametrosDe(api);
    assert.deepEqual(propios.map((p) => p.variable).sort(), ['CONSOLA_FIRMA_PARAM', 'CONSOLA_USUARIOS_PARAM']);
    for (const { variable, ruta } of [...ENTORNO_GENERAL, ...propios]) {
        assert.ok(permite(ROL_CONSOLA, ruta), `RolConsolaApi no puede leer ${variable} (${ruta}): el ingreso o la auditoría fallarían en AWS`);
    }
    assert.match(ROL_CONSOLA, /Action: \[kms:Decrypt[^\]]*\]\s*\n\s*Resource: !GetAtt ClaveDatos\.Arn/,
        'sin kms:Decrypt sobre ClaveDatos no se descifra ningún SecureString');
});

test('el autorizador de la consola tiene permiso sobre la firma, y sobre la llave que la cifra', () => {
    const aut = funcion('consolaAuthorizer');
    assert.ok(!/\n {4}role:/.test(aut), 'el autorizador cambió de rol: revisar esta prueba');
    const propios = parametrosDe(aut);
    assert.deepEqual(propios.map((p) => p.variable), ['CONSOLA_FIRMA_PARAM']);
    for (const { variable, ruta } of [...ENTORNO_GENERAL, ...propios]) {
        assert.ok(permite(ROL_COMPARTIDO, ruta), `el rol compartido no puede leer ${variable} (${ruta})`);
    }
    assert.match(ROL_COMPARTIDO, /kms:Decrypt[\s\S]{0,120}Resource:\s*\n\s*- !GetAtt ClaveDatos\.Arn/);
});

test('los permisos de SSM nombran rutas exactas, sin comodines', () => {
    for (const [nombre, rol] of [['RolConsolaApi', ROL_CONSOLA], ['rol compartido', ROL_COMPARTIDO]]) {
        for (const arn of rol.match(/arn:aws:ssm:[^']*/g) || []) {
            assert.ok(!arn.includes('*'), `${nombre} tiene un comodín en ${arn}`);
        }
    }
    assert.ok(!permite(ROL_COMPARTIDO, '/${self:service}/${self:provider.stage}/consola/usuarios'),
        'el rol compartido no necesita la lista de usuarios: solo la lee el ingreso');
});

test('los secretos de la consola no viajan en la plantilla', () => {
    assert.ok(!/CONSOLA_(USUARIOS|FIRMA): /.test(YML), 'un valor de la consola se resuelve al desplegar y queda en claro en CloudFormation');
    assert.ok(!/\$\{ssm:[^}]*consola/.test(YML), 'leer el parámetro con ${ssm:...} lo deja en claro en las variables de la Lambda');
});
