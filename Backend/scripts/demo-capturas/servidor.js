#!/usr/bin/env node
// Backend en memoria para las capturas del manual. Ver docs/capturas-manual.md.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PUERTO = Number(process.env.DEMO_PUERTO || 3011);
const BASE = `http://localhost:${PUERTO}`;
const RAIZ = path.join(__dirname, '..', '..');

for (const k of Object.keys(process.env)) if (/^AWS_|_QUEUE_URL$/.test(k)) delete process.env[k];
Object.assign(process.env, {
    CAMPO_HMAC_KEY: 'clave-de-capturas',
    CAMPO_CIFRADO_LOCAL_KEY: crypto.randomBytes(32).toString('base64'),
    CREDENCIAL_PEPPER: 'pimienta-de-capturas',
    PIN_SALT: 'sal-de-capturas',
    CREDENCIAL_SCRYPT_LN: '12',
    FRONTEND_URL: 'http://localhost:5184',
    EVIDENCIA_BUCKET: 'evidencia',
    TRABAJO_BUCKET: 'trabajo',
    DICTADOS_BUCKET: 'dictados',
    IS_OFFLINE: 'false',
});
require(path.join(RAIZ, 'tests', 'sin-aws.js'));

const { prepararEntorno, crearDobleTablas } = require(path.join(RAIZ, 'tests', 'doble-dynamo-tablas'));
const esquemas = prepararEntorno();
const { pdfDeUnaPagina } = require(path.join(RAIZ, 'scripts', 'e2e', 'pdf-minimo'));

const desde = (m) => require(require.resolve(m, { paths: [RAIZ] }));

// ─── S3 en memoria ───────────────────────────────────────────────────────────

const objetos = new Map();
const idDe = (Bucket, Key) => `${Bucket || 'trabajo'}/${Key}`;
const sha = (b) => crypto.createHash('sha256').update(b).digest('base64');
const tipoDe = (k) => (/\.png$/i.test(k) ? 'image/png' : /\.jpe?g$/i.test(k) ? 'image/jpeg' : /\.webp$/i.test(k) ? 'image/webp' : /\.json$/i.test(k) ? 'application/json' : 'application/pdf');
const objetoPorOmision = (Key) => ({ cuerpo: Buffer.from(pdfDeUnaPagina('Documento de ejemplo')), tipo: tipoDe(Key) });
const noExiste = () => Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });

async function s3Simulado(cmd) {
    const i = cmd.input || {};
    const n = cmd.constructor.name;
    const id = idDe(i.Bucket, i.Key);
    if (n === 'PutObjectCommand') {
        const cuerpo = Buffer.from(i.Body || '');
        objetos.set(id, { cuerpo, tipo: i.ContentType || tipoDe(i.Key) });
        return { VersionId: 'v1', ETag: '"x"', ChecksumSHA256: sha(cuerpo) };
    }
    if (n === 'HeadObjectCommand' || n === 'GetObjectCommand') {
        let o = objetos.get(id);
        if (!o) {
            if (/\.(pdf|png|jpe?g|webp)$/i.test(i.Key)) o = objetoPorOmision(i.Key);
            else throw noExiste();
        }
        const meta = { ContentLength: o.cuerpo.length, ContentType: o.tipo, VersionId: 'v1', ETag: '"x"', ChecksumSHA256: sha(o.cuerpo), Metadata: {} };
        if (n === 'HeadObjectCommand') return meta;
        const { Readable } = require('stream');
        const Body = Readable.from(o.cuerpo);
        Body.transformToString = async () => o.cuerpo.toString('utf8');
        Body.transformToByteArray = async () => new Uint8Array(o.cuerpo);
        return { ...meta, Body };
    }
    if (n === 'CopyObjectCommand') {
        const origen = decodeURIComponent(String(i.CopySource).replace(/^\//, '').split('?')[0]);
        objetos.set(id, objetos.get(origen) || objetoPorOmision(i.Key));
        return { VersionId: 'v1', CopyObjectResult: {} };
    }
    if (n === 'DeleteObjectCommand') { objetos.delete(id); return {}; }
    if (n === 'ListObjectsV2Command' || n === 'ListObjectsCommand') {
        const pre = idDe(i.Bucket, i.Prefix || '');
        const Contents = [...objetos].filter(([k]) => k.startsWith(pre)).map(([k, o]) => ({ Key: k.slice(k.indexOf('/') + 1), Size: o.cuerpo.length, LastModified: new Date() }));
        return { Contents, KeyCount: Contents.length, IsTruncated: false };
    }
    return {};
}

desde('@aws-sdk/client-s3').S3Client.prototype.send = s3Simulado;

const rutaPresigner = require.resolve('@aws-sdk/s3-request-presigner', { paths: [RAIZ] });
const presigner = require(rutaPresigner);
require.cache[rutaPresigner].exports = {
    ...presigner,
    getSignedUrl: async (_c, cmd) => `${BASE}/__s3/${cmd.input.Bucket || 'trabajo'}/${cmd.input.Key.split('/').map(encodeURIComponent).join('/')}`,
};

// ─── DynamoDB en memoria y servicios que no hacen nada ───────────────────────

const { docClient } = require(path.join(RAIZ, 'lib', 'clients', 'dynamodb'));
const doble = crearDobleTablas(docClient, esquemas);
const { DynamoDBDocumentClient } = desde('@aws-sdk/lib-dynamodb');
const enMemoria = docClient.send.bind(docClient);
DynamoDBDocumentClient.prototype.send = enMemoria;

const correos = [];
desde('@aws-sdk/client-ses').SESClient.prototype.send = async (cmd) => { correos.push(cmd.input); return { MessageId: crypto.randomUUID() }; };
desde('@aws-sdk/client-sns').SNSClient.prototype.send = async () => ({});

// ─── Rutas de serverless.yml ─────────────────────────────────────────────────

function leerRutas() {
    const lineas = fs.readFileSync(path.join(RAIZ, 'serverless.yml'), 'utf8').split(/\r?\n/);
    const rutas = [];
    let dentro = false;
    let handler = null;
    let ruta = null;
    for (const l of lineas) {
        if (/^\S/.test(l)) dentro = l.startsWith('functions:');
        if (!dentro || /^\s*#/.test(l)) continue;
        let m;
        if (/^ {2}\w+:\s*$/.test(l)) { handler = null; ruta = null; }
        else if ((m = /^ {4}handler:\s*(\S+)/.exec(l))) handler = m[1];
        else if ((m = /^\s+path:\s*(\S+)/.exec(l))) { ruta = { handler, plantilla: m[1], metodo: 'ANY', sesion: false }; rutas.push(ruta); }
        else if (ruta && (m = /^\s+method:\s*['"]?([A-Za-z*]+)/.exec(l))) ruta.metodo = m[1] === '*' ? 'ANY' : m[1].toUpperCase();
        else if (ruta && /name:\s*sesionUsuario/.test(l)) ruta.sesion = true;
    }
    return rutas.map((r) => ({ ...r, segmentos: r.plantilla.split('/').filter(Boolean) }));
}
const RUTAS = leerRutas();

function buscar(metodo, pathname) {
    const partes = pathname.split('/').filter(Boolean).map(decodeURIComponent);
    let mejor = null;
    for (const r of RUTAS) {
        if (r.metodo !== 'ANY' && r.metodo !== metodo) continue;
        const params = {};
        let puntos = r.metodo === 'ANY' ? 0 : 1;
        let calza = true;
        for (let i = 0; i < r.segmentos.length && calza; i++) {
            const s = r.segmentos[i];
            const m = /^\{(\w+)(\+?)\}$/.exec(s);
            if (m && m[2]) { if (partes.length <= i) calza = false; else params[m[1]] = partes.slice(i).join('/'); break; }
            if (partes[i] === undefined) calza = false;
            else if (m) { params[m[1]] = partes[i]; puntos += 10; }
            else if (s === partes[i]) puntos += 100;
            else calza = false;
        }
        const codiciosa = r.segmentos.some((s) => s.endsWith('+}'));
        if (!codiciosa && r.segmentos.length !== partes.length) calza = false;
        if (calza && (!mejor || puntos > mejor.puntos)) mejor = { r, params, puntos };
    }
    return mejor;
}

const funcion = (ref) => {
    const i = ref.lastIndexOf('.');
    return require(path.join(RAIZ, ref.slice(0, i)))[ref.slice(i + 1)];
};

function armarEvento(req, url, cuerpo, ruta, params) {
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)]));
    const consulta = Object.fromEntries(url.searchParams);
    return {
        version: '2.0',
        routeKey: ruta ? `${req.method} ${ruta.plantilla}` : '$default',
        rawPath: url.pathname,
        path: url.pathname,
        httpMethod: req.method,
        rawQueryString: url.search.slice(1),
        headers,
        queryStringParameters: Object.keys(consulta).length ? consulta : undefined,
        pathParameters: Object.keys(params).length ? params : undefined,
        requestContext: {
            http: { method: req.method, path: url.pathname, sourceIp: '192.0.2.10', userAgent: headers['user-agent'] || '' },
            requestId: crypto.randomUUID(),
            timeEpoch: Date.now(),
        },
        body: cuerpo.length ? cuerpo.toString('utf8') : undefined,
        isBase64Encoded: false,
    };
}

async function atender(req, res) {
    const url = new URL(req.url, BASE);
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', '*');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    const trozos = [];
    for await (const t of req) trozos.push(t);
    const cuerpo = Buffer.concat(trozos);

    if (url.pathname.startsWith('/__s3/')) {
        const [bucket, ...resto] = url.pathname.slice(6).split('/').map(decodeURIComponent);
        const id = idDe(bucket, resto.join('/'));
        if (req.method === 'PUT') { objetos.set(id, { cuerpo, tipo: req.headers['content-type'] || tipoDe(id) }); res.writeHead(200); return res.end(); }
        const o = objetos.get(id) || objetoPorOmision(id);
        res.writeHead(200, { 'Content-Type': o.tipo, 'Content-Length': o.cuerpo.length });
        return res.end(o.cuerpo);
    }
    if (url.pathname === '/__demo/correos') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(correos)); }
    if (url.pathname === '/__demo/estado') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(module.exports.estado || null)); }

    const hallada = buscar(req.method, url.pathname);
    if (!hallada) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"message":"Not Found"}'); }
    const evento = armarEvento(req, url, cuerpo, hallada.r, hallada.params);
    if (hallada.r.sesion) {
        const a = await funcion('handlers/auth/authorizer.autorizar')(evento);
        if (!a.isAuthorized) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end('{"message":"Unauthorized"}'); }
        evento.requestContext.authorizer = { lambda: a.context };
    }
    const r = await funcion(hallada.r.handler)(evento, { getRemainingTimeInMillis: () => 29000 });
    const estado = r?.statusCode || 200;
    if (estado >= 400) console.log(`${estado} ${req.method} ${url.pathname} ${String(r.body).slice(0, 300)}`);
    for (const [k, v] of Object.entries(r?.headers || {})) if (!/^access-control/i.test(k)) res.setHeader(k, v);
    res.writeHead(estado);
    res.end(r?.isBase64Encoded ? Buffer.from(r.body, 'base64') : (typeof r?.body === 'string' ? r.body : JSON.stringify(r?.body ?? r)));
}

const servidor = http.createServer((req, res) => {
    atender(req, res).catch((e) => {
        console.error(`500 ${req.method} ${req.url}: ${e.stack}`);
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end('{"success":false,"error":"error interno"}');
    });
});

module.exports = { BASE, doble, objetos, correos, estado: null };

if (require.main === module) {
    servidor.listen(PUERTO, 'localhost', async () => {
        const { sembrar } = require('./semilla');
        module.exports.estado = await sembrar(BASE);
        console.log(`Backend de capturas listo en ${BASE}`);
    });
}
