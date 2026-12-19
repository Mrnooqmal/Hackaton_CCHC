// La captura de pantalla de un ticket de soporte.
//
// Quien reporta puede adjuntar una imagen: la sube con una URL prefirmada y en
// el ticket solo viaja su CLAVE en S3. Eso abre dos preguntas que estas pruebas
// contestan.
//
//   1. ¿Qué pasa si manda la clave de otro archivo suyo? El prefijo de la
//      empresa no alcanza: con solo eso, alguien podría mandar la clave de un
//      contrato o de una ficha de salud y hacer que el sistema se la muestre al
//      operador de la consola. Se exige también la carpeta `soporte/`, y lo que
//      no calza se RECHAZA en vez de ignorarse: nuestro formulario no puede
//      producir una clave así, de modo que o es un error del cliente o es
//      alguien pidiendo un archivo ajeno. Las dos cosas merecen un 400.
//   2. ¿Se borra la imagen cuando vence el ticket? El inventario de retención
//      declara `archivosDe`, y si la captura no estuviera ahí, el ticket se
//      borraría a los 12 meses y la imagen quedaría en el bucket para siempre.
//
// La imagen NO viaja en el correo: se mira en la consola, que es donde la
// lectura queda registrada en la auditoría. El correo solo dice que la hay.

process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.SOPORTE_EMAIL = 'soporte-de-prueba@ejemplo.cl';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { SESClient } = require('@aws-sdk/client-ses');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');

const { docClient } = require('../lib/clients/dynamodb');
const soporte = require('../handlers/soporte/handler');
const almacenamiento = require('../lib/almacenamiento');
const inventario = require('../lib/gobernanza/inventario');

const T = 'empresa-uno';
const OTRA = 'empresa-dos';
const NOMBRE = 'Constructora Vilicic SA';
const CAPTURA = `tenants/${T}/soporte/1765000000000-abcd1234-captura.png`;

let doble;
let enviados;
const sesOriginal = SESClient.prototype.send;

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    enviados = [];
    SESClient.prototype.send = async (cmd) => { enviados.push(cmd.input); return { MessageId: 'm-1' }; };
    await docClient.send(new PutCommand({
        TableName: process.env.TENANTS_TABLE,
        Item: { PK: `TENANT#${T}`, SK: `METADATA#${T}`, tenantId: T, nombre: NOMBRE },
    }));
});
afterEach(() => { doble.restaurar(); SESClient.prototype.send = sesOriginal; });

const evento = (cuerpo) => ({
    routeKey: 'POST /soporte/tickets',
    requestContext: {
        http: { method: 'POST', sourceIp: '200.1.2.3' },
        authorizer: { lambda: { sessionId: 's', personaId: 'p-ana', tenantId: T, rol: 'trabajador', permisos: '' } },
    },
    rawPath: '/soporte/tickets',
    headers: { 'user-agent': 'Mozilla/5.0 (Android 10) prueba' },
    body: JSON.stringify(cuerpo),
});

const cuerpoBase = {
    mensaje: 'La pantalla de firma queda cargando y no avanza.',
    bloqueo: 'funcion_caida',
    alcance: 'varias_personas',
    ruta: '/my-signatures',
};

const crear = (extra = {}) => soporte.enrutar(evento({ ...cuerpoBase, ...extra }));
const guardados = () => doble.items('SOPORTE_TABLE');
const correo = () => enviados[0];

/* ─── La clave válida se guarda ──────────────────────────────────────────── */

test('la captura queda guardada en el ticket', async () => {
    const r = await crear({ capturaClave: CAPTURA });
    assert.equal(r.statusCode, 201, r.body);

    const [t] = guardados();
    assert.equal(t.capturaClave, CAPTURA, 'la clave de la captura no quedó en el ticket');
});

test('sin captura el campo existe y es null', async () => {
    // El campo tiene que estar aunque esté vacío: la retención y la consola
    // preguntan por él, y un atributo ausente y uno nulo se leen distinto.
    await crear();

    const [t] = guardados();
    assert.ok('capturaClave' in t, 'falta el campo capturaClave en un ticket sin imagen');
    assert.equal(t.capturaClave, null);
});

/* ─── Una clave que no es una captura de esta empresa se rechaza ─────────── */

test('la clave de un documento de la empresa se rechaza', async () => {
    // El caso que importa: el prefijo de la empresa calza, la carpeta no.
    const r = await crear({ capturaClave: `tenants/${T}/documentos/contrato-juan.pdf` });

    assert.equal(r.statusCode, 400, 'se aceptó la clave de un documento como si fuera una captura');
    assert.equal(guardados().length, 0, 'se guardó un ticket apuntando a un archivo que no es captura');
    assert.equal(enviados.length, 0, 'se mandó el correo de un ticket que no se aceptó');
});

test('la captura de otra empresa se rechaza', async () => {
    const r = await crear({ capturaClave: `tenants/${OTRA}/soporte/1765000000000-abcd1234-captura.png` });

    assert.equal(r.statusCode, 400, 'se aceptó una clave del espacio de otra empresa');
    assert.equal(guardados().length, 0);
});

test('una clave con carpeta anidada se rechaza', async () => {
    // `tenants/<id>/soporte/` como PREFIJO no basta: con eso, cualquier ruta que
    // empiece así pasaría. La clave tiene que ser exactamente un archivo.
    const r = await crear({ capturaClave: `tenants/${T}/soporte/../documentos/contrato.pdf` });

    assert.equal(r.statusCode, 400, 'se aceptó una clave que se sale de la carpeta de capturas');
    assert.equal(guardados().length, 0);
});

/* ─── El correo avisa que hay captura, pero no la lleva ──────────────────── */

test('el correo dice que hay captura y no incluye la clave', async () => {
    await crear({ capturaClave: CAPTURA });

    const html = correo().Message.Body.Html.Data;
    assert.ok(/Captura/.test(html), 'el correo no menciona la captura');
    assert.ok(/se ve en la consola/.test(html), 'el correo no dice dónde se mira la captura');
    assert.ok(!html.includes(CAPTURA), 'la clave del archivo viajó en el correo');
    // Sin adjuntos: `lib/correo.js` manda un correo simple a propósito.
    assert.equal(correo().Content, undefined, 'el correo dejó de ser un envío simple');
});

test('sin captura el correo no promete una imagen', async () => {
    await crear();

    const html = correo().Message.Body.Html.Data;
    assert.ok(!/se ve en la consola/.test(html), 'el correo anuncia una captura que no existe');
});

/* ─── La categoría de almacenamiento ─────────────────────────────────────── */

test('las capturas son material de trabajo, no evidencia', async () => {
    // En el bucket de evidencia quedarían inmovilizadas cinco años por el
    // bloqueo de objetos, y la retención de 12 meses del ticket no podría
    // borrarlas: dos reglas de conservación en contra.
    const cat = almacenamiento.categoria('soporte');
    assert.ok(cat, 'la categoría `soporte` no está declarada: la subida se rechazaría');
    assert.equal(cat.clase, almacenamiento.TRABAJO, 'las capturas caerían en el bucket con bloqueo de 5 años');
    assert.equal(almacenamiento.claseDeClave(CAPTURA), almacenamiento.TRABAJO);
});

/* ─── La retención borra la imagen con el ticket ─────────────────────────── */

test('la retención de un ticket incluye su captura', async () => {
    const entrada = inventario.fuente('SOPORTE_TABLE');
    assert.ok(entrada, 'no está la entrada de tickets en el inventario de retención');

    assert.deepEqual(
        entrada.archivosDe({ ticketId: 't-1', capturaClave: CAPTURA }),
        [CAPTURA],
        'la captura no se borra cuando vence el ticket: quedaría en el bucket para siempre',
    );
    assert.deepEqual(entrada.archivosDe({ ticketId: 't-2' }), [], 'un ticket sin captura no tiene archivos');
});
