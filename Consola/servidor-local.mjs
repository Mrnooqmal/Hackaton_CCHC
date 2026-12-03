#!/usr/bin/env node
/**
 * Mira la consola en local, detras de la MISMA puerta que en CloudFront.
 *
 *   node Consola/servidor-local.mjs [--puerto 8099] [--datos <carpeta>]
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
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.join(aqui, '..');
const DIST = path.join(aqui, 'dist');

const requerir = createRequire(import.meta.url);
// Enraizado en Backend/: sus modulos y, sobre todo, SUS dependencias. El
// require de este archivo busca en Consola/node_modules, que no tiene el SDK.
const requerirBack = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'Backend', 'package.json'));
const arg = (n, pd) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : pd; };
const PUERTO = Number(arg('--puerto', 8099));
const DATOS = arg('--datos', null);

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
// El ingreso lo atiende el MISMO handler que corre en Lambda, con el mismo
// scrypt: no hay un login de mentira para desarrollo. Lo unico local son los
// agregados, porque su tabla todavia no existe en ningun ambiente.

let apiBackend = null;
let sesionBackend = null;
try {
    apiBackend = requerirBack('./handlers/consola/api.js');
    sesionBackend = requerirBack('./lib/consola/sesion.js');
} catch (e) {
    console.error(`No pude cargar el backend de la consola: ${e.message}`);
    console.error('Vive en la rama feat/consola-agregados; este servidor necesita esa rama y la de la app.');
    process.exit(1);
}

// Los tickets: el handler de verdad, contra una tabla EN MEMORIA.
//
// Se usa el mismo doble de DynamoDB que las pruebas (Backend/tests/
// doble-dynamo-tablas.js), asi que lo que corre es el handler de produccion
// —proyecciones, condiciones de escritura y traza incluidas— y lo unico
// simulado es el almacenamiento. Con `--tickets <archivo.json>` se siembra.
const SEMILLA = arg('--tickets', null);
if (SEMILLA) {
    const { prepararEntorno, crearDobleTablas } = requerirBack('./tests/doble-dynamo-tablas.js');
    const esquemas = prepararEntorno();
    const { docClient } = requerirBack('./lib/clients/dynamodb.js');
    crearDobleTablas(docClient, esquemas, { proyecciones: true });

    const { PutCommand } = requerirBack('@aws-sdk/lib-dynamodb');
    const semilla = JSON.parse(fs.readFileSync(SEMILLA, 'utf8'));
    for (const t of semilla) await docClient.send(new PutCommand({ TableName: process.env.SOPORTE_TABLE, Item: t }));
    console.log(`  Tickets en memoria: ${semilla.length} (del handler real, almacenamiento simulado)`);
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

    // Los agregados: su tabla no existe todavia, asi que salen de --datos. La
    // sesion SI se comprueba con el codigo real, para que la pantalla se
    // comporte igual que contra la API desplegada.
    if (uri === '/consola/agregados') {
        const cab = evento.headers.authorization || '';
        const { usuario } = cab.startsWith('Bearer ')
            ? sesionBackend.leer(cab.slice(7).trim(), process.env.CONSOLA_FIRMA)
            : { usuario: null };
        if (!usuario) { json(respuesta, 401, { success: false, error: 'Sesión inválida.' }); return; }

        const archivo = DATOS ? path.join(DATOS, 'agregados.json') : null;
        if (!archivo || !fs.existsSync(archivo)) { json(respuesta, 200, { success: true, data: { global: null, empresas: [] } }); return; }
        json(respuesta, 200, { success: true, data: JSON.parse(fs.readFileSync(archivo, 'utf8')) });
        return;
    }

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
    console.log(`  Datos: ${DATOS || 'ninguno (la consola lo explica en pantalla)'}\n`);
});
