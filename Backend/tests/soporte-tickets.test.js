// Tickets de soporte: lo que no se puede negociar.
//
//   1. La empresa y la persona salen de la SESIÓN. Si vinieran del cuerpo,
//      cualquiera abriría tickets a nombre de otra constructora, y durante la
//      marcha blanca eso es una constructora leyendo los problemas de otra.
//   2. La prioridad la deriva el servidor. Si el cliente pudiera fijarla, todo
//      sería P1 y la tabla de plazos no significaría nada.
//   3. Guardar y avisar son independientes: si una falla, la otra sigue. Un
//      ticket perdido es una obra detenida que nadie sabe que lo está.
//   4. Una empresa nunca ve los tickets de otra, y quien no administra solo ve
//      los suyos.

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
const OTRA = 'empresa-dos';

let doble;
let enviados;
const sesOriginal = SESClient.prototype.send;

beforeEach(() => {
    doble = crearDobleTablas(docClient, esquemas);
    enviados = [];
    SESClient.prototype.send = async (cmd) => { enviados.push(cmd.input); return { MessageId: 'm-1' }; };
});
afterEach(() => { doble.restaurar(); SESClient.prototype.send = sesOriginal; });

const evento = (sesion, metodo, ruta, cuerpo) => ({
    routeKey: `${metodo} ${ruta}`,
    requestContext: {
        http: { method: metodo, sourceIp: '200.1.2.3' },
        authorizer: { lambda: { sessionId: 's', ...sesion } },
    },
    rawPath: ruta,
    headers: { 'user-agent': 'Mozilla/5.0 (Android 10) prueba' },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
});

const trabajadora = { personaId: 'p-ana', tenantId: T, rol: 'trabajador', permisos: '' };
const admin = { personaId: 'p-jefa', tenantId: T, rol: 'admin', permisos: 'empresa.ver' };
const ajena = { personaId: 'p-otra', tenantId: OTRA, rol: 'admin', permisos: 'empresa.ver' };

const cuerpoBase = {
    mensaje: 'No puedo firmar la charla de hoy, la pantalla queda cargando.',
    bloqueo: 'funcion_caida',
    alcance: 'varias_personas',
    ruta: '/my-signatures',
    obraId: 'obra-1',
    version: '5813205',
    conSenal: false,
};

const crear = (sesion, cuerpo = cuerpoBase) =>
    soporte.enrutar(evento(sesion, 'POST', '/soporte/tickets', cuerpo));
const leer = (r) => JSON.parse(r.body).data;
const guardados = () => doble.items('SOPORTE_TABLE');

/* ─── La empresa sale de la sesión ───────────────────────────────────────── */

test('el ticket se atribuye a la empresa de la sesión, no a la del cuerpo', async () => {
    const r = await crear(trabajadora, { ...cuerpoBase, tenantId: OTRA, personaId: 'p-impostor' });
    assert.equal(r.statusCode, 201, r.body);

    const [t] = guardados();
    assert.equal(t.tenantId, T, 'se usó el tenantId del cuerpo: una empresa podría abrir tickets por otra');
    assert.equal(t.personaId, 'p-ana', 'se usó el personaId del cuerpo');
});

test('sin sesión no se abre ningún ticket', async () => {
    const sinAutorizador = { routeKey: 'POST /soporte/tickets', requestContext: { http: { method: 'POST' } }, headers: {}, body: JSON.stringify(cuerpoBase) };
    const r = await soporte.enrutar(sinAutorizador);
    assert.notEqual(r.statusCode, 201);
    assert.equal(guardados().length, 0);
});

/* ─── La prioridad la deriva el servidor ─────────────────────────────────── */

test('la prioridad enviada por el cliente se ignora', async () => {
    // Si esto no se cumpliera, bastaría con mandar P1 para saltarse la cola.
    const r = await crear(trabajadora, { ...cuerpoBase, prioridad: 'P1' });
    assert.equal(leer(r).prioridad, 'P2', 'el cliente logró fijar la prioridad');
    assert.equal(guardados()[0].prioridad, 'P2');
});

test('las dos respuestas derivan la prioridad y sus plazos', async () => {
    const r = await crear(trabajadora, { ...cuerpoBase, bloqueo: 'nadie_trabaja', alcance: 'obra_completa' });
    const d = leer(r);
    assert.equal(d.prioridad, 'P1');
    assert.ok(Date.parse(d.venceRespuesta) > Date.parse(d.recibidoEl));
    assert.ok(Date.parse(d.venceResolucion) > Date.parse(d.venceRespuesta));
});

/* ─── Guardar y avisar son independientes ────────────────────────────────── */

test('el correo lleva prioridad, empresa y obra en el asunto, para rutear sin abrirlo', async () => {
    // La empresa sale de la TABLA. Hasta el 15 de diciembre de 2026 esta prueba
    // la mandaba en el cuerpo (`empresaNombre: 'EBCO'`) y pasaba, mientras el
    // formulario real nunca la mandaba: el asunto salía sin empresa y nadie lo
    // notó en cinco tickets de producción. Ver docs/soporte-tickets.md §6.
    await docClient.send(new PutCommand({
        TableName: process.env.TENANTS_TABLE,
        Item: { PK: `TENANT#${T}`, SK: `METADATA#${T}`, tenantId: T, nombre: 'EBCO' },
    }));
    await crear(trabajadora, { ...cuerpoBase, obraNombre: 'Obra Los Pinos' });
    assert.equal(enviados.length, 1, 'no salió el aviso');
    const asunto = enviados[0].Message.Subject.Data;
    assert.match(asunto, /^\[P2\]/, `el asunto no empieza con la prioridad: ${asunto}`);
    assert.match(asunto, /EBCO/);
    assert.match(asunto, /Obra Los Pinos/);
    assert.equal(enviados[0].Destination.ToAddresses[0], 'soporte-de-prueba@ejemplo.cl');
});

test('si el correo falla, el ticket queda guardado igual', async () => {
    SESClient.prototype.send = async () => { throw new Error('SES caído'); };
    const r = await crear(trabajadora);
    assert.equal(r.statusCode, 201, 'se perdió el ticket porque falló el correo');
    assert.equal(guardados().length, 1);
});

test('si la escritura falla, el aviso sale igual', async () => {
    const real = docClient.send;
    docClient.send = async (cmd) => {
        if (cmd?.input?.TableName === process.env.SOPORTE_TABLE) throw new Error('tabla caída');
        return real.call(docClient, cmd);
    };
    try {
        const r = await crear(trabajadora);
        assert.equal(r.statusCode, 201, 'se perdió el aviso porque falló la escritura');
        assert.equal(enviados.length, 1, 'no salió el correo');
    } finally {
        docClient.send = real;
    }
});

test('si fallan las dos, se dice que no quedó registrado', async () => {
    // Lo peor que puede pasar es que la persona crea que ya avisó.
    SESClient.prototype.send = async () => { throw new Error('SES caído'); };
    const real = docClient.send;
    docClient.send = async (cmd) => {
        if (cmd?.input?.TableName === process.env.SOPORTE_TABLE) throw new Error('tabla caída');
        return real.call(docClient, cmd);
    };
    try {
        const r = await crear(trabajadora);
        assert.equal(r.statusCode, 503);
        assert.match(JSON.parse(r.body).error, /directamente/i, 'no se ofrece el canal directo');
    } finally {
        docClient.send = real;
    }
});

/* ─── Lo que se pide y lo que se guarda ──────────────────────────────────── */

test('sin mensaje no hay ticket', async () => {
    const r = await crear(trabajadora, { ...cuerpoBase, mensaje: '   ' });
    assert.equal(r.statusCode, 400);
    assert.equal(guardados().length, 0);
});

test('el mensaje tiene tope y el contexto no es un lugar para un relato', async () => {
    const largo = 'a'.repeat(soporte.LARGO_MENSAJE + 500);
    await crear(trabajadora, { ...cuerpoBase, mensaje: largo, ruta: 'b'.repeat(900), version: 'c'.repeat(400) });
    const [t] = guardados();
    assert.equal(t.mensaje.length, soporte.LARGO_MENSAJE);
    assert.ok(t.contexto.ruta.length <= 200);
    assert.ok(t.contexto.version.length <= 60);
});

test('el ticket guarda el contexto que ahorra preguntar', async () => {
    await crear(trabajadora);
    const [t] = guardados();
    assert.equal(t.contexto.ruta, '/my-signatures');
    assert.equal(t.contexto.obraId, 'obra-1');
    assert.equal(t.contexto.conSenal, false);
    assert.equal(t.contexto.rol, 'trabajador');
    assert.match(t.contexto.dispositivo, /Android/);
});

/* ─── Quién ve qué ───────────────────────────────────────────────────────── */

test('quien no administra ve solo sus tickets', async () => {
    await crear(trabajadora);
    await crear({ ...trabajadora, personaId: 'p-otro' });

    const r = await soporte.enrutar(evento(trabajadora, 'GET', '/soporte/tickets'));
    const d = leer(r);
    assert.equal(d.total, 1, 'vio tickets de otra persona de su empresa');
    assert.equal(d.tickets[0].personaId, 'p-ana');
});

test('quien administra la empresa ve los de su empresa', async () => {
    await crear(trabajadora);
    await crear({ ...trabajadora, personaId: 'p-otro' });

    const d = leer(await soporte.enrutar(evento(admin, 'GET', '/soporte/tickets')));
    assert.equal(d.total, 2);
});

test('una empresa nunca ve los tickets de otra', async () => {
    await crear(trabajadora);
    const d = leer(await soporte.enrutar(evento(ajena, 'GET', '/soporte/tickets')));
    assert.equal(d.total, 0, 'una constructora alcanzó los tickets de otra');
});

test('el listado no devuelve la IP ni el dispositivo', async () => {
    // Son datos de diagnóstico de la persona que reportó: no le sirven a quien
    // mira la lista y no tienen por qué viajar de vuelta.
    await crear(trabajadora);
    const d = leer(await soporte.enrutar(evento(admin, 'GET', '/soporte/tickets')));
    const texto = JSON.stringify(d);
    assert.ok(!texto.includes('200.1.2.3'), 'la IP volvió a la pantalla');
    assert.ok(!texto.includes('Android'), 'el dispositivo volvió a la pantalla');
    assert.equal(d.tickets[0].ruta, '/my-signatures', 'se perdió la pantalla, que sí es útil');
});

/* ─── El enrutador ───────────────────────────────────────────────────────── */

test('una ruta que no está declarada responde 404 y no cae en otra', async () => {
    const r = await soporte.enrutar(evento(admin, 'DELETE', '/soporte/tickets'));
    assert.equal(r.statusCode, 404);
});
