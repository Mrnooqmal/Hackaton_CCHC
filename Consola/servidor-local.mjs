#!/usr/bin/env node
/**
 * Mira la consola en local, detras de la MISMA puerta que en CloudFront.
 *
 *   node Consola/servidor-local.mjs [--puerto 8099] [--datos <carpeta>] [--tickets <archivo.json>] [--ejemplo] [--dist <carpeta>]
 *
 * Nunca llega a AWS: todas las tablas viven en memoria y cualquier salida del
 * SDK se corta (Backend/tests/sin-aws.js), aunque la terminal tenga AWS_PROFILE.
 * `--ejemplo` carga los datos inventados de Consola/datos-ejemplo/.
 *
 * No simula la autenticacion: saca el codigo de la funcion de borde de
 * infra/consola.yml y lo corre tal cual en cada peticion. Si la puerta se
 * rompiera, se rompe aca tambien.
 *
 * Sirve `Consola/dist`, asi que antes hay que `npm run build`.
 *
 * Las credenciales salen de CONSOLA_HASHES (los mismos hashes del despliegue).
 * Sin esa variable genera un usuario de prueba y lo imprime: sirve para ver la
 * puerta, no para publicar nada.
 */

import http from 'node:http';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.join(aqui, '..');

const requerir = createRequire(import.meta.url);
// Enraizado en Backend/: sus modulos y, sobre todo, SUS dependencias. El
// require de este archivo busca en Consola/node_modules, que no tiene el SDK.
const requerirBack = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'Backend', 'package.json'));
const arg = (n, pd) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : pd; };
const PUERTO = Number(arg('--puerto', 8099));
const DIST = path.resolve(arg('--dist', path.join(aqui, 'dist')));
const EJEMPLO = process.argv.includes('--ejemplo') ? path.join(aqui, 'datos-ejemplo') : null;
const SEMILLA = arg('--tickets', EJEMPLO && path.join(EJEMPLO, 'tickets.json'));

for (const k of Object.keys(process.env)) if (/^AWS_/.test(k)) delete process.env[k];
requerirBack('./tests/sin-aws.js');
process.env.CAMPO_HMAC_KEY = process.env.CAMPO_HMAC_KEY || crypto.randomBytes(32).toString('hex');

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    console.error('Falta el build: cd Consola && npm run build');
    process.exit(1);
}

/* ─── La puerta, sacada de la plantilla ──────────────────────────────────── */

const YML = path.join(RAIZ, 'infra', 'consola.yml');
if (!fs.existsSync(YML)) {
    console.error(`No encontré ${YML}.`);
    console.error('La función de borde vive en la rama feat/consola-infra y la consola en feat/consola-app:');
    console.error('este servidor necesita las dos. Después de que ambas estén en pruebas, funciona solo.');
    process.exit(1);
}

// La puerta del borde queda APAGADA salvo que se pidan hashes a mano. La
// puerta de la consola es su pantalla de ingreso; la del borde es una capa
// extra para los archivos estaticos, no una segunda clave que recordar.
const HASHES = (process.env.CONSOLA_HASHES || '').trim();
let demo = null;

const plantilla = fs.readFileSync(YML, 'utf8');
const desde = plantilla.indexOf('      FunctionCode: !Sub');
const hasta = plantilla.indexOf('        - ConDominioJs:', desde);
if (desde < 0 || hasta < 0) { console.error('No encontré el código de la función en infra/consola.yml'); process.exit(1); }
const js = plantilla.slice(desde, hasta).split('\n').slice(2)
    .map((l) => l.replace(/^ {10}/, '')).join('\n')
    .replace(/\$\{Dominio\}/g, 'localhost')
    .replace(/\$\{ConDominioJs\}/g, 'false')   // sin dominio propio: no redirige
    .replace(/\$\{HashesUsuarios\}/g, HASHES);
if (js.includes('${')) { console.error('Quedó una variable sin resolver en el código de la función.'); process.exit(1); }
// eslint-disable-next-line no-new-func
const puerta = new Function('require', 'Buffer', `${js}\nreturn handler;`)(
    (m) => ({ crypto }[m] ?? (() => { throw new Error(`módulo no disponible en el borde: ${m}`); })()),
    Buffer,
);

/* ─── La API, con el handler de verdad ───────────────────────────────────── */
//
// El ingreso, los agregados y los tickets los atiende el MISMO handler que corre
// en Lambda. Lo unico simulado es el almacenamiento: el doble de DynamoDB de las
// pruebas (Backend/tests/doble-dynamo-tablas.js), vacio salvo lo que se siembre.

const { prepararEntorno, crearDobleTablas } = requerirBack('./tests/doble-dynamo-tablas.js');
const esquemas = prepararEntorno();
const { docClient } = requerirBack('./lib/clients/dynamodb.js');
crearDobleTablas(docClient, esquemas, { proyecciones: true });
const { PutCommand } = requerirBack('@aws-sdk/lib-dynamodb');

let apiBackend = null;
try {
    apiBackend = requerirBack('./handlers/consola/api.js');
} catch (e) {
    console.error(`No pude cargar el backend de la consola: ${e.message}`);
    process.exit(1);
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
function desplazar(valor, ms) {
    if (typeof valor === 'string' && ISO.test(valor)) return new Date(Date.parse(valor) + ms).toISOString();
    if (Array.isArray(valor)) return valor.map((v) => desplazar(v, ms));
    if (valor && typeof valor === 'object') return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, desplazar(v, ms)]));
    return valor;
}

const corrimiento = (() => {
    if (!EJEMPLO) return 0;
    const { global } = JSON.parse(fs.readFileSync(path.join(EJEMPLO, 'agregados.json'), 'utf8'));
    return Date.now() - 3 * 3600000 - Date.parse(global.calculadoEl);
})();
const leerJson = (archivo) => desplazar(JSON.parse(fs.readFileSync(archivo, 'utf8')), corrimiento);

let DATOS = arg('--datos', null);
if (EJEMPLO && !DATOS) {
    DATOS = fs.mkdtempSync(path.join(os.tmpdir(), 'consola-ejemplo-'));
    for (const f of ['salud.json', 'agregados.json']) fs.writeFileSync(path.join(DATOS, f), JSON.stringify(leerJson(path.join(EJEMPLO, f))));
    process.on('exit', () => fs.rmSync(DATOS, { recursive: true, force: true }));
}
for (const senal of ['SIGINT', 'SIGTERM']) process.on(senal, () => process.exit(0));

const guardar = (tabla, item) => docClient.send(new PutCommand({ TableName: process.env[tabla], Item: item }));

let sembrados = { agregados: 0, tickets: 0 };
const archivoAgregados = DATOS && path.join(DATOS, 'agregados.json');
if (archivoAgregados && fs.existsSync(archivoAgregados)) {
    const { global, empresas } = JSON.parse(fs.readFileSync(archivoAgregados, 'utf8'));
    for (const fila of [...(global ? [global] : []), ...(empresas || [])]) await guardar('AGREGADOS_TABLE', fila);
    sembrados.agregados = (empresas || []).length;
}
if (SEMILLA) {
    const tickets = leerJson(SEMILLA);
    for (const t of tickets) await guardar('SOPORTE_TABLE', t);
    sembrados.tickets = tickets.length;
}

// Usuarios de prueba para el servidor local. Si CONSOLA_USUARIOS ya viene
// puesto, se respeta: sirve para probar con los hashes reales.
if (!process.env.CONSOLA_USUARIOS) {
    const credenciales = requerirBack('./lib/credenciales.js');
    const claveDemo = crypto.randomBytes(9).toString('base64url');
    process.env.CONSOLA_USUARIOS = `prueba:${await credenciales.hashear(claveDemo, 'consola:prueba')}`;
    demo = { usuario: 'prueba', clave: claveDemo };
}
process.env.CONSOLA_FIRMA = process.env.CONSOLA_FIRMA || crypto.randomBytes(32).toString('hex');

const leerCuerpo = (pedido) => new Promise((res) => {
    let b = ''; pedido.on('data', (c) => { b += c; }); pedido.on('end', () => res(b));
});

async function atenderApi(pedido, respuesta, uri) {
    const evento = {
        requestContext: { http: { method: pedido.method } },
        rawPath: uri,
        // Cualquier metodo que pueda traer cuerpo, no solo POST: con PATCH
        // el cambio de estado llegaba vacio y el servidor lo rechazaba.
        body: ['POST', 'PATCH', 'PUT'].includes(pedido.method) ? await leerCuerpo(pedido) : undefined,
        headers: Object.fromEntries(Object.entries(pedido.headers)
            .map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : String(v)])),
    };
    const r = await apiBackend.enrutar(evento);
    respuesta.writeHead(r.statusCode, { ...(r.headers || {}), 'content-type': 'application/json; charset=utf-8' });
    respuesta.end(r.body || '');
}

const json = (respuesta, codigo, cuerpo) => {
    respuesta.writeHead(codigo, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    respuesta.end(JSON.stringify(cuerpo));
};

/* ─── El servidor ────────────────────────────────────────────────────────── */

const TIPO = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.png': 'image/png',
};

http.createServer((pedido, respuesta) => {
    const uri = decodeURIComponent((pedido.url || '/').split('?')[0]);

    const evento = {
        request: {
            uri,
            querystring: {},
            headers: Object.fromEntries(Object.entries(pedido.headers)
                .map(([k, v]) => [k.toLowerCase(), { value: Array.isArray(v) ? v[0] : String(v) }])),
        },
    };

    const r = puerta(evento);
    if (r && r.statusCode) {
        const cab = Object.fromEntries(Object.entries(r.headers || {}).map(([k, v]) => [k, v.value]));
        respuesta.writeHead(r.statusCode, cab);
        respuesta.end(r.statusCode === 401 ? 'Se necesita clave.\n' : '');
        console.log(`  ${r.statusCode}  ${uri}`);
        return;
    }

    // Pasó la puerta. Las rutas de la API las atiende el backend de verdad.
    if (uri.startsWith('/consola/')) {
        void atenderApi(pedido, respuesta, uri).catch((e) => {
            console.error(e);
            json(respuesta, 500, { success: false, error: e.message });
        });
        console.log(`  api  ${pedido.method} ${uri}`);
        return;
    }

    let archivo = path.join(DIST, uri);
    if (DATOS && uri.startsWith('/datos/')) archivo = path.join(DATOS, path.basename(uri));
    if (!archivo.startsWith(DIST) && !(DATOS && archivo.startsWith(path.resolve(DATOS)))) {
        respuesta.writeHead(403); respuesta.end(); return;
    }
    if (!fs.existsSync(archivo) || fs.statSync(archivo).isDirectory()) {
        // Como el 404 -> index.html de CloudFront, salvo para los datos: ahí la
        // ausencia es un dato en sí (la consola distingue «no está» de «falló»).
        if (uri.startsWith('/datos/')) { respuesta.writeHead(404); respuesta.end(); console.log(`  404  ${uri}`); return; }
        archivo = path.join(DIST, 'index.html');
    }
    respuesta.writeHead(200, { 'content-type': TIPO[path.extname(archivo)] || 'application/octet-stream' });
    fs.createReadStream(archivo).pipe(respuesta);
    console.log(`  200  ${uri}`);
}).listen(PUERTO, () => {
    console.log(`\n  Consola en http://localhost:${PUERTO}\n`);
    if (demo) {
        console.log(`  Usuario de prueba:  ${demo.usuario}`);
        console.log(`  Clave:              ${demo.clave}`);
        console.log('  (generada para esta corrida; para las reales, CONSOLA_USUARIOS)\n');
    }
    console.log(HASHES
        ? '  Puerta del borde: ACTIVA (pide clave básica antes de la pantalla).\n'
        : '  Puerta del borde: apagada. La puerta es la pantalla de ingreso.\n');
    console.log(`  Datos: ${EJEMPLO ? 'de ejemplo (Consola/datos-ejemplo, inventados)' : DATOS || 'ninguno (la consola lo explica en pantalla)'}`);
    console.log(`  En memoria: ${sembrados.agregados} empresa(s) en agregados, ${sembrados.tickets} ticket(s). AWS bloqueado.\n`);
});
