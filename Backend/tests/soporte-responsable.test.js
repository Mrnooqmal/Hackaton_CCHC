// El responsable de la empresa, de extremo a extremo: quién lo fija, de dónde
// sale y dónde queda.
//
// La fuente de verdad es el campo `responsable` del tenant, editable en la
// tabla sin desplegar. El mapa de `lib/responsables.js` es el respaldo para
// las empresas que todavía no lo tienen escrito.
//
// Tres cosas que esta prueba fija:
//
//   1. El responsable lo resuelve el SERVIDOR. Si viniera del cuerpo, el
//      cliente elegiría quién de nosotros lo atiende.
//   2. Queda GUARDADO en el ticket, como el nombre de la empresa: la consola
//      lo necesita y su rol no alcanza la tabla de empresas (RolConsolaApi).
//   3. Si no hay responsable por ningún lado, el ticket se guarda y el correo
//      sale igual. Avisar importa más que saber a quién le toca.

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

// Una empresa del mapa en código: sirve para probar el respaldo.
const VILICIC = '74143917-2f6b-4d56-a5c6-c8f6332d05b7';
const DEL_MAPA = 'Alonso Cárdenas';
// Una que no está en el mapa: sin campo en la tabla no tiene responsable.
const DESCONOCIDA = 'empresa-sin-mapa';

let doble;
let enviados;
const sesOriginal = SESClient.prototype.send;

const sembrar = (tenantId, nombre, responsable) => docClient.send(new PutCommand({
    TableName: process.env.TENANTS_TABLE,
    Item: {
        PK: `TENANT#${tenantId}`, SK: `METADATA#${tenantId}`, tenantId, nombre,
        ...(responsable === undefined ? {} : { responsable }),
    },
}));

beforeEach(() => {
    doble = crearDobleTablas(docClient, esquemas);
    enviados = [];
    SESClient.prototype.send = async (cmd) => { enviados.push(cmd.input); return { MessageId: 'm-1' }; };
});
afterEach(() => { doble.restaurar(); SESClient.prototype.send = sesOriginal; });

const evento = (tenantId, cuerpo) => ({
    routeKey: 'POST /soporte/tickets',
    requestContext: {
        http: { method: 'POST', sourceIp: '200.1.2.3' },
        authorizer: { lambda: { sessionId: 's', personaId: 'p-ana', tenantId, rol: 'trabajador', permisos: '' } },
    },
    rawPath: '/soporte/tickets',
    headers: { 'user-agent': 'Mozilla/5.0 (Android 10) prueba' },
    body: JSON.stringify(cuerpo),
});

const cuerpoBase = {
    mensaje: 'No puedo firmar la charla de hoy, la pantalla queda cargando.',
    bloqueo: 'funcion_caida',
    alcance: 'varias_personas',
    ruta: '/my-signatures',
};

const crear = (tenantId, cuerpo = cuerpoBase) => soporte.enrutar(evento(tenantId, cuerpo));
const guardados = () => doble.items('SOPORTE_TABLE');
const correo = () => enviados[0];

/* ─── La tabla manda ─────────────────────────────────────────────────────── */

test('el responsable sale del campo del tenant y queda en el ticket', async () => {
    await sembrar(DESCONOCIDA, 'Constructora Nueva SpA', 'Benjamín Sánchez');

    const r = await crear(DESCONOCIDA);
    assert.equal(r.statusCode, 201, r.body);

    const [t] = guardados();
    assert.equal(t.responsable, 'Benjamín Sánchez', 'el ticket no quedó con el responsable');
    assert.match(correo().Message.Body.Text.Data, /Responsable: Benjamín Sánchez/);
});

test('el campo de la tabla le gana al mapa en código', async () => {
    // Vilicic está en el mapa como Alonso Cárdenas; la tabla dice otra cosa.
    // Mandar el mapa haría que editar la tabla no sirviera de nada.
    await sembrar(VILICIC, 'Constructora Vilicic SA', 'Adrean Torres');

    await crear(VILICIC);
    const [t] = guardados();
    assert.equal(t.responsable, 'Adrean Torres');
    assert.ok(!correo().Message.Body.Text.Data.includes(DEL_MAPA), 'ganó el mapa en vez de la tabla');
});

/* ─── El respaldo en código ──────────────────────────────────────────────── */

test('sin campo en la tabla cae al mapa', async () => {
    await sembrar(VILICIC, 'Constructora Vilicic SA');

    await crear(VILICIC);
    const [t] = guardados();
    assert.equal(t.responsable, DEL_MAPA, 'una empresa sin migrar quedó sin responsable');
});

test('un campo vacío no se toma por bueno', async () => {
    await sembrar(VILICIC, 'Constructora Vilicic SA', '   ');

    await crear(VILICIC);
    const [t] = guardados();
    assert.equal(t.responsable, DEL_MAPA, 'un campo en blanco tapó el respaldo');
});

/* ─── El cliente no puede fijarlo ────────────────────────────────────────── */

test('el responsable que manda el cliente se ignora', async () => {
    await sembrar(VILICIC, 'Constructora Vilicic SA', 'Adrean Torres');

    await crear(VILICIC, { ...cuerpoBase, responsable: 'Quien Yo Elija' });

    const [t] = guardados();
    assert.equal(t.responsable, 'Adrean Torres', 'el cliente logró elegir quién lo atiende');
    assert.ok(!correo().Message.Body.Text.Data.includes('Quien Yo Elija'));
});

/* ─── Sin responsable, el ticket igual llega ─────────────────────────────── */

test('una empresa sin responsable no bloquea el ticket', async () => {
    await sembrar(DESCONOCIDA, 'Constructora Nueva SpA');

    const r = await crear(DESCONOCIDA);
    assert.equal(r.statusCode, 201, r.body);

    const [t] = guardados();
    assert.equal(t.responsable, null);
    assert.match(correo().Message.Body.Text.Data, /Responsable: —/);
});
