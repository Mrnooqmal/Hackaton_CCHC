// El nombre de la empresa en un ticket de soporte.
//
// Quien atiende soporte recibe el correo y abre la consola: en las dos partes
// necesita saber QUÉ constructora reportó. Hasta que esto existió, las dos
// mostraban el `tenantId`, un UUID, porque el nombre se esperaba del cuerpo de
// la petición y el formulario nunca lo mandaba. El asunto del correo salía
// `[P2] 628b75d2-… · mensaje`, y las reglas del buzón rutean por el asunto.
//
// Tres cosas que esta prueba fija:
//
//   1. El nombre lo resuelve el SERVIDOR desde la tabla de empresas. No puede
//      venir del cuerpo: va al asunto de un correo, así que un nombre puesto
//      por el navegador desviaría el ruteo del buzón a nombre de otra empresa.
//   2. El nombre queda GUARDADO en el ticket. La consola lo necesita y su rol
//      no alcanza las tablas de la aplicación a propósito (RolConsolaApi).
//   3. Si la lectura del nombre falla, el ticket se guarda y el correo sale
//      igual. Avisar importa más que el nombre: un ticket perdido es una obra
//      detenida que nadie sabe que lo está.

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

const T = 'empresa-uno';
const NOMBRE = 'Constructora Vilicic SA';

let doble;
let enviados;
const sesOriginal = SESClient.prototype.send;

const sembrarEmpresa = (tenantId, nombre) => docClient.send(new PutCommand({
    TableName: process.env.TENANTS_TABLE,
    Item: { PK: `TENANT#${tenantId}`, SK: `METADATA#${tenantId}`, tenantId, nombre },
}));

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    enviados = [];
    SESClient.prototype.send = async (cmd) => { enviados.push(cmd.input); return { MessageId: 'm-1' }; };
    await sembrarEmpresa(T, NOMBRE);
});
afterEach(() => { doble.restaurar(); SESClient.prototype.send = sesOriginal; });

const evento = (sesion, cuerpo) => ({
    routeKey: 'POST /soporte/tickets',
    requestContext: {
        http: { method: 'POST', sourceIp: '200.1.2.3' },
        authorizer: { lambda: { sessionId: 's', ...sesion } },
    },
    rawPath: '/soporte/tickets',
    headers: { 'user-agent': 'Mozilla/5.0 (Android 10) prueba' },
    body: JSON.stringify(cuerpo),
});

const trabajadora = { personaId: 'p-ana', tenantId: T, rol: 'trabajador', permisos: '' };

const cuerpoBase = {
    mensaje: 'No puedo firmar la charla de hoy, la pantalla queda cargando.',
    bloqueo: 'funcion_caida',
    alcance: 'varias_personas',
    ruta: '/my-signatures',
};

const crear = (cuerpo = cuerpoBase) => soporte.enrutar(evento(trabajadora, cuerpo));
const guardados = () => doble.items('SOPORTE_TABLE');
const correo = () => enviados[0];

/* ─── El nombre sale de la tabla ─────────────────────────────────────────── */

test('el ticket guarda el nombre de la empresa, leído de la tabla', async () => {
    const r = await crear();
    assert.equal(r.statusCode, 201, r.body);

    const [t] = guardados();
    assert.equal(t.empresa, NOMBRE, 'el ticket no quedó con el nombre: la consola mostraría el UUID');
    assert.equal(t.tenantId, T, 'el identificador tiene que seguir estando: es con lo que se cruza');
});

test('el asunto del correo lleva el nombre y no el identificador', async () => {
    await crear();

    const asunto = correo().Message.Subject.Data;
    assert.ok(asunto.includes(NOMBRE), `el asunto no nombra la empresa: ${asunto}`);
    assert.ok(!asunto.includes(T), `el asunto todavía lleva el identificador: ${asunto}`);
});

test('el cuerpo del correo nombra la empresa', async () => {
    await crear();

    const html = correo().Message.Body.Html.Data;
    assert.ok(html.includes(NOMBRE), 'el correo no nombra la empresa');
});

/* ─── El cuerpo de la petición no puede fijarlo ──────────────────────────── */

test('el nombre que manda el cliente se ignora', async () => {
    // Va al ASUNTO de un correo: si el navegador pudiera fijarlo, una persona
    // abriría tickets que el buzón rutea como si fueran de otra constructora.
    await crear({ ...cuerpoBase, empresaNombre: 'Constructora Impostora SpA' });

    const [t] = guardados();
    assert.equal(t.empresa, NOMBRE, 'el cliente logró fijar el nombre guardado');

    const asunto = correo().Message.Subject.Data;
    assert.ok(asunto.includes(NOMBRE), `el asunto no lleva el nombre real: ${asunto}`);
    assert.ok(!asunto.includes('Impostora'), `el cliente logró fijar el asunto del correo: ${asunto}`);
});

/* ─── Si no se puede leer el nombre, el ticket igual llega ───────────────── */

test('si la tabla de empresas falla, el ticket se guarda y el correo sale igual', async () => {
    const send = docClient.send.bind(docClient);
    docClient.send = async (cmd) => {
        if (cmd.input?.TableName === process.env.TENANTS_TABLE) throw new Error('DynamoDB caído');
        return send(cmd);
    };
    try {
        const r = await crear();
        assert.equal(r.statusCode, 201, 'la falla al leer el nombre tumbó el ticket');
    } finally {
        docClient.send = send;
    }

    const [t] = guardados();
    assert.equal(t.empresa, null, 'sin nombre, el campo queda explícitamente vacío');
    assert.equal(t.tenantId, T);
    assert.equal(enviados.length, 1, 'no se avisó: el ticket quedaría sin que nadie se entere');
    // El asunto omite la empresa cuando no hay nombre; el cuerpo cae al
    // identificador, que es con lo que se puede buscar en la consola.
    assert.ok(correo().Message.Body.Html.Data.includes(T), 'sin nombre, el cuerpo tiene que caer al identificador');
});

test('una empresa sin nombre en la tabla no inventa uno', async () => {
    await sembrarEmpresa(T, '   ');
    const r = await crear();
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(guardados()[0].empresa, null, 'un nombre en blanco tiene que quedar como null, no como cadena vacía');
});
