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
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.join(aqui, '..');
const DIST = path.join(aqui, 'dist');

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

let HASHES = (process.env.CONSOLA_HASHES || '').trim();
let demo = null;
if (!HASHES) {
    demo = { usuario: 'prueba', clave: crypto.randomBytes(9).toString('base64url') };
    HASHES = crypto.createHash('sha256').update(`${demo.usuario}:${demo.clave}`).digest('hex');
}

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

    // Pasó la puerta: ahora sí, el archivo.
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
        console.log('  (generada para esta corrida; para las reales, CONSOLA_HASHES)\n');
    } else {
        console.log('  Con los hashes de CONSOLA_HASHES: usá las claves reales.\n');
    }
    console.log(`  Datos: ${DATOS || 'ninguno (la consola lo explica en pantalla)'}\n`);
});
