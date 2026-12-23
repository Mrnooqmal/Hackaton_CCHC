// Los tickets en la consola: lo que no se puede negociar.
//
// Es la UNICA parte de la consola que toca datos personales. Todo lo demas son
// conteos; aca hay texto que escribio una persona, su rol, su obra, su IP y su
// dispositivo. De ahi las tres garantias que esta prueba sostiene:
//
//   1. La LISTA no saca de la tabla el contexto ni el texto completo. Si la
//      consulta dejara de proyectar, la IP y el dispositivo de cada persona
//      entrarian a la memoria del proceso y a sus registros sin que nadie lo
//      note, solo para dibujar una lista.
//   2. Leer un ticket entero DEJA TRAZA, y la traza se escribe ANTES de
//      responder: si falla el registro, el dato no se entrega. Es al reves que
//      en el resto del sistema, donde un fallo de auditoria no detiene la
//      operacion; aca la operacion ES leer datos personales.
//   3. El estado no se puede pisar ni saltar, y `cerradoEl` sigue al estado:
//      de esa fecha cuelga el plazo de conservacion de 12 meses.

process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
// Para firmar la URL de una captura. Firmar es puro cálculo local: no sale una
// sola petición a AWS, pero el SDK no firma sin credenciales ni sin bucket.
process.env.TRABAJO_BUCKET = 'buildandserve-trabajo-pruebas';
process.env.AWS_REGION = process.env.AWS_REGION || 'us-east-1';
process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'prueba';
process.env.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY || 'prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { docClient } = require('../lib/clients/dynamodb');
const api = require('../handlers/consola/api');
const sesion = require('../lib/consola/sesion');
const auditoria = require('../lib/gobernanza/auditoria');
const { ESTADOS } = require('../lib/soporte/estados');

const SECRETO = 'secreto-de-prueba-largo';
const TABLA = process.env.SOPORTE_TABLE;

let doble;
let consultas;
let anotado;
let registrarOriginal;
let original;

beforeEach(() => {
    process.env.CONSOLA_FIRMA = SECRETO;
    doble = crearDobleTablas(docClient, esquemas, { proyecciones: true });
    consultas = [];
    original = docClient.send.bind(docClient);
    docClient.send = async (cmd) => {
        const tipo = cmd.constructor.name;
        if (tipo === 'ScanCommand' || tipo === 'QueryCommand') {
            consultas.push({ tipo, tabla: cmd.input.TableName, proyeccion: cmd.input.ProjectionExpression || null });
        }
        return original(cmd);
    };
    anotado = [];
    registrarOriginal = auditoria.registrar;
    auditoria.registrar = async (x) => { anotado.push(x); };
});

afterEach(() => {
    doble.restaurar();
    auditoria.registrar = registrarOriginal;
});

const token = (u = 'adrean') => sesion.emitir(u, SECRETO);
const pedir = (metodo, ruta, { cuerpo, sin } = {}) => api.enrutar({
    requestContext: { http: { method: metodo } },
    rawPath: ruta,
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    headers: sin ? {} : { authorization: `Bearer ${token()}` },
});
const cuerpoDe = (r) => JSON.parse(r.body).data;

const ticket = (id, extra = {}) => ({
    ticketId: id,
    tenantId: 't-1',
    personaId: 'p-1',
    mensaje: 'Al firmar la charla de hoy la pantalla queda cargando.\nY no pasa nada.',
    bloqueo: 'funcion_caida',
    alcance: 'varias_personas',
    prioridad: 'P2',
    estado: ESTADOS.RECIBIDO,
    cerradoEl: null,
    recibidoEl: '2026-11-28T11:00:00Z',
    venceRespuesta: '2026-11-28T17:00:00Z',
    venceResolucion: '2026-11-30T17:00:00Z',
    contexto: { ip: '190.1.2.3', dispositivo: 'Android 14', ruta: '/obra/123', rol: 'supervisor' },
    ...extra,
});

const sembrar = async (...ts) => {
    const { PutCommand } = require('@aws-sdk/lib-dynamodb');
    for (const t of ts) await original(new PutCommand({ TableName: TABLA, Item: t }));
};

/* ─── 1. La lista no saca datos personales de la tabla ───────────────────── */

test('la lista proyecta: la IP y el dispositivo no salen de la tabla', async () => {
    await sembrar(ticket('tk-1'));
    const r = await pedir('GET', '/consola/tickets');
    assert.equal(r.statusCode, 200);

    const scan = consultas.find((c) => c.tabla === TABLA && c.tipo === 'ScanCommand');
    assert.ok(scan, 'no consultó la tabla de tickets');
    assert.ok(scan.proyeccion, 'el Scan de la lista dejó de proyectar: trae el contexto entero');
    assert.ok(!/contexto/.test(scan.proyeccion), 'la proyección incluye el contexto');
});

test('la lista entrega un resumen y nunca el texto completo ni el contexto', async () => {
    const largo = 'x'.repeat(400);
    await sembrar(ticket('tk-1', { mensaje: largo }));
    const { tickets } = cuerpoDe(await pedir('GET', '/consola/tickets'));

    const t = tickets[0];
    assert.equal(t.resumen.length, 140);
    assert.equal(t.recortado, true, 'no avisa que el texto está recortado');
    assert.equal(t.mensaje, undefined, 'la lista trae el mensaje completo');
    assert.equal(t.contexto, undefined, 'la lista trae el contexto');
    assert.equal(t.personaId, undefined, 'la lista trae el identificador de la persona');

    const texto = JSON.stringify(tickets);
    for (const prohibido of ['190.1.2.3', 'Android 14', 'p-1']) {
        assert.ok(!texto.includes(prohibido), `la lista filtró ${prohibido}`);
    }
});

test('el resumen corta en la primera linea', async () => {
    await sembrar(ticket('tk-1'));
    const { tickets } = cuerpoDe(await pedir('GET', '/consola/tickets'));
    assert.equal(tickets[0].resumen, 'Al firmar la charla de hoy la pantalla queda cargando.');
});

test('el orden es el de atencion: sin resolver primero, y los mas urgentes antes', async () => {
    await sembrar(
        ticket('resuelto-p1', { estado: ESTADOS.RESUELTO, prioridad: 'P1' }),
        ticket('recibido-p3', { prioridad: 'P3' }),
        ticket('recibido-p1', { prioridad: 'P1' }),
        ticket('encurso-p1', { estado: ESTADOS.EN_CURSO, prioridad: 'P1' }),
    );
    const { tickets } = cuerpoDe(await pedir('GET', '/consola/tickets'));
    assert.deepEqual(tickets.map((t) => t.ticketId),
        ['recibido-p1', 'recibido-p3', 'encurso-p1', 'resuelto-p1']);
});

/* ─── 2. Leer un ticket deja traza, y la traza va antes ──────────────────── */

test('ver un ticket anota quien lo leyo, con el titular', async () => {
    await sembrar(ticket('tk-1'));
    const r = await pedir('GET', '/consola/tickets/tk-1');
    assert.equal(r.statusCode, 200);
    assert.equal(cuerpoDe(r).ticket.mensaje.startsWith('Al firmar'), true, 'el detalle sí trae el texto');

    assert.equal(anotado.length, 1, 'no quedó traza de la lectura');
    const a = anotado[0];
    assert.equal(a.operacion, 'consola.ticket.leer');
    assert.equal(a.actor.id, 'adrean');
    assert.equal(a.actor.tipo, 'operador');
    assert.deepEqual(a.titulares, ['p-1'], 'la traza no dice de quién eran los datos');
    assert.equal(a.tenantId, 't-1');
});

test('si no se puede anotar la lectura, el dato NO se entrega', async () => {
    // Es la diferencia con el resto del sistema: acá la operación es leer datos
    // personales, así que sin traza no hay lectura.
    await sembrar(ticket('tk-1'));
    auditoria.registrar = async () => { throw new Error('auditoría caída'); };

    const r = await pedir('GET', '/consola/tickets/tk-1');
    assert.notEqual(r.statusCode, 200, 'entregó el ticket sin poder registrar quién lo leyó');
    assert.ok(!String(r.body).includes('Al firmar'), 'el texto del ticket viajó igual');
});

test('con la auditoria real, si la escritura de la traza falla, el ticket no se entrega', async () => {
    await sembrar(ticket('tk-1'));
    auditoria.registrar = registrarOriginal;
    const tablaAuditoria = process.env.AUDITORIA_ACCESOS_TABLE;
    const intentos = [];
    const previo = docClient.send;
    docClient.send = async (cmd) => {
        if (cmd.constructor.name === 'PutCommand' && cmd.input.TableName === tablaAuditoria) {
            intentos.push(cmd.input.Item.operacion);
            throw new Error('auditoría caída');
        }
        return previo(cmd);
    };

    const r = await pedir('GET', '/consola/tickets/tk-1');
    assert.deepEqual(intentos, ['consola.ticket.leer'], 'no intentó escribir la traza de la lectura');
    assert.equal(r.statusCode, 503, 'entregó el ticket sin poder registrar quién lo leyó');
    const texto = String(r.body);
    for (const prohibido of ['Al firmar', '190.1.2.3', 'Android 14', 'p-1']) {
        assert.ok(!texto.includes(prohibido), `la respuesta trae ${prohibido}`);
    }
});

test('la lista NO deja traza: no entrega datos personales', async () => {
    await sembrar(ticket('tk-1'));
    await pedir('GET', '/consola/tickets');
    assert.equal(anotado.length, 0, 'anotar cada listado llenaría la traza de ruido y escondería las lecturas reales');
});

test('un ticket que no existe no deja traza de lectura', async () => {
    const r = await pedir('GET', '/consola/tickets/no-existe');
    assert.equal(r.statusCode, 404);
    assert.equal(anotado.length, 0);
});

/* ─── 3. El estado ───────────────────────────────────────────────────────── */

test('el estado avanza y queda registrado quien lo cambio', async () => {
    await sembrar(ticket('tk-1'));
    const r = await pedir('PATCH', '/consola/tickets/tk-1', { cuerpo: { estado: ESTADOS.EN_CURSO } });
    assert.equal(r.statusCode, 200);
    assert.equal(cuerpoDe(r).estado, ESTADOS.EN_CURSO);

    const guardado = doble.tablas[TABLA].get(JSON.stringify(['tk-1']));
    assert.equal(guardado.estado, ESTADOS.EN_CURSO);
    assert.equal(guardado.estadoPor, 'adrean');
    assert.ok(guardado.estadoEl, 'no guardó cuándo se cambió');
    assert.equal(anotado.at(-1).operacion, 'consola.ticket.estado');
});

test('cerrar fija cerradoEl, y reabrir lo borra', async () => {
    // De esa fecha cuelga el plazo de 12 meses. Si quedara puesta al reabrir, el
    // ticket vencería contando desde un cierre que ya no vale.
    await sembrar(ticket('tk-1'));
    await pedir('PATCH', '/consola/tickets/tk-1', { cuerpo: { estado: ESTADOS.RESUELTO } });
    const cerrado = doble.tablas[TABLA].get(JSON.stringify(['tk-1']));
    assert.ok(cerrado.cerradoEl, 'cerró sin fechar el cierre');

    await pedir('PATCH', '/consola/tickets/tk-1', { cuerpo: { estado: ESTADOS.EN_CURSO } });
    const reabierto = doble.tablas[TABLA].get(JSON.stringify(['tk-1']));
    assert.equal(reabierto.cerradoEl, null, 'al reabrir quedó la fecha de cierre vieja');
});

test('una transicion que no existe se rechaza y no toca el ticket', async () => {
    await sembrar(ticket('tk-1', { estado: ESTADOS.RESUELTO, cerradoEl: '2026-11-29T10:00:00Z' }));
    const r = await pedir('PATCH', '/consola/tickets/tk-1', { cuerpo: { estado: ESTADOS.RECIBIDO } });
    assert.equal(r.statusCode, 409);

    const sigue = doble.tablas[TABLA].get(JSON.stringify(['tk-1']));
    assert.equal(sigue.estado, ESTADOS.RESUELTO);
    assert.equal(sigue.cerradoEl, '2026-11-29T10:00:00Z', 'un rechazo le movió la fecha de cierre');
});

test('un estado inventado se rechaza', async () => {
    await sembrar(ticket('tk-1'));
    for (const estado of ['', 'cerrado', 'RESUELTO', 'borrado', null]) {
        const r = await pedir('PATCH', '/consola/tickets/tk-1', { cuerpo: { estado } });
        assert.equal(r.statusCode, 409, `aceptó «${estado}»`);
    }
});

test('si el ticket cambia entre la lectura y la escritura, no se pisa', async () => {
    // La ventana real: el handler lee el estado, decide que la transición vale,
    // y recién entonces escribe. Si otra persona cambió el ticket en ese
    // intervalo, la condición sobre el estado anterior tiene que detenerlo.
    //
    // Se simula moviendo la fila JUSTO después del Get del handler, que es lo
    // único que reproduce esa ventana: dos llamadas seguidas no la abren,
    // porque la segunda vuelve a leer el estado nuevo.
    await sembrar(ticket('tk-1'));

    const { PutCommand } = require('@aws-sdk/lib-dynamodb');
    const antes = docClient.send;
    let yaMovida = false;
    docClient.send = async (cmd) => {
        const r = await antes(cmd);
        if (!yaMovida && cmd.constructor.name === 'GetCommand' && cmd.input.TableName === TABLA) {
            yaMovida = true;
            await original(new PutCommand({ TableName: TABLA, Item: ticket('tk-1', { estado: ESTADOS.RESUELTO, cerradoEl: '2026-11-29T10:00:00Z' }) }));
        }
        return r;
    };

    let fallo = null;
    try {
        fallo = await pedir('PATCH', '/consola/tickets/tk-1', { cuerpo: { estado: ESTADOS.EN_CURSO } });
    } finally {
        docClient.send = antes;
    }

    assert.notEqual(fallo.statusCode, 200, 'pisó un cambio que otra persona ya había hecho');
    const guardado = doble.tablas[TABLA].get(JSON.stringify(['tk-1']));
    assert.equal(guardado.estado, ESTADOS.RESUELTO, 'quedó el estado del segundo escritor, no el del primero');
    assert.equal(guardado.cerradoEl, '2026-11-29T10:00:00Z', 'le borró la fecha de cierre a un cambio ajeno');
});

test('dos cambios seguidos: el segundo ve el estado nuevo y lo rechaza', async () => {
    await sembrar(ticket('tk-1'));
    await pedir('PATCH', '/consola/tickets/tk-1', { cuerpo: { estado: ESTADOS.RESUELTO } });
    const segundo = await pedir('PATCH', '/consola/tickets/tk-1', { cuerpo: { estado: ESTADOS.RESUELTO } });
    assert.equal(segundo.statusCode, 409, 'aceptó pasar al estado en el que ya estaba');
});

/* ─── Nada de esto sale sin sesion ───────────────────────────────────────── */

test('sin sesion no se lista, no se ve y no se cambia nada', async () => {
    await sembrar(ticket('tk-1'));
    for (const [metodo, ruta] of [['GET', '/consola/tickets'], ['GET', '/consola/tickets/tk-1'], ['PATCH', '/consola/tickets/tk-1']]) {
        const r = await api.enrutar({ requestContext: { http: { method: metodo } }, rawPath: ruta, headers: {}, body: '{"estado":"en_curso"}' });
        assert.equal(r.statusCode, 401, `${metodo} ${ruta} respondió sin sesión`);
    }
    assert.equal(doble.tablas[TABLA].get(JSON.stringify(['tk-1'])).estado, ESTADOS.RECIBIDO);
    assert.equal(anotado.length, 0);
});

/* ─── El nombre de la empresa llega a la pantalla ────────────────────────── */
//
// Quien atiende soporte necesita saber qué constructora reportó. El rol de esta
// función NO alcanza la tabla de empresas, a propósito (RolConsolaApi: «si esta
// función se compromete, lo que entrega son números»), así que el nombre no se
// puede resolver acá: viene guardado en el ticket desde que lo creó el handler
// de soporte. Si la consulta dejara de proyectarlo, la pantalla volvería a
// mostrar el UUID sin que nada fallara.

test('la lista trae el nombre de la empresa', async () => {
    await sembrar(ticket('tk-1', { empresa: 'Constructora Vilicic SA' }));
    const r = await pedir('GET', '/consola/tickets');

    const [t] = cuerpoDe(r).tickets;
    assert.equal(t.empresa, 'Constructora Vilicic SA', 'la lista no trae el nombre: la pantalla mostraría el UUID');
    assert.equal(t.tenantId, 't-1', 'el identificador tiene que seguir estando');

    // Sobre la proyección misma, y no solo sobre lo que vuelve: el doble no
    // recorta los atributos en un Scan de tabla, así que si `empresa` saliera de
    // la ProjectionExpression el ítem sembrado la traería igual y esta prueba
    // pasaría con la consulta rota. Contra DynamoDB de verdad volvería vacía.
    const scan = consultas.find((c) => c.tabla === TABLA && c.tipo === 'ScanCommand');
    assert.ok(/\bempresa\b/.test(scan.proyeccion), 'el Scan dejó de proyectar el nombre: la pantalla volvería al UUID');
});

test('un ticket anterior al cambio no trae nombre, y eso se distingue', async () => {
    // Los cinco tickets que ya existían en producción no lo tienen. La pantalla
    // cae al nombre que saca de los agregados, así que acá el campo tiene que
    // llegar como null y no desaparecer del objeto.
    await sembrar(ticket('tk-viejo'));
    const r = await pedir('GET', '/consola/tickets');

    const [t] = cuerpoDe(r).tickets;
    assert.ok('empresa' in t, 'el campo no viene: la pantalla no puede distinguir «sin nombre» de «no se pidió»');
    assert.equal(t.empresa, null);
});

test('el detalle también trae el nombre', async () => {
    await sembrar(ticket('tk-1', { empresa: 'Concremag SA' }));
    const r = await pedir('GET', '/consola/tickets/tk-1');
    assert.equal(cuerpoDe(r).ticket.empresa, 'Concremag SA');
});

/* ─── 4. La captura: se mira en la consola, y mirarla deja traza ─────────── */

const CLAVE = 'tenants/t-1/soporte/1765000000000-abcd1234-captura.png';

test('la lista avisa que hay captura, sin entregar la clave', async () => {
    await sembrar(ticket('tk-1', { capturaClave: CLAVE }), ticket('tk-2'));
    const { tickets } = cuerpoDe(await pedir('GET', '/consola/tickets'));

    const con = tickets.find((t) => t.ticketId === 'tk-1');
    const sin = tickets.find((t) => t.ticketId === 'tk-2');
    assert.equal(con.conCaptura, true, 'la lista no marca el ticket que trae captura');
    assert.equal(sin.conCaptura, false, 'marca como con captura un ticket que no tiene');
    assert.equal(con.capturaClave, undefined, 'la lista entrega la ruta del archivo');
    assert.equal(con.capturaUrl, undefined, 'la lista firma la imagen: eso es del detalle, que se audita');

    // Sin el campo en la proyección, el Scan vuelve sin él y la marca sería
    // siempre falsa contra DynamoDB de verdad.
    const scan = consultas.find((c) => c.tabla === TABLA && c.tipo === 'ScanCommand');
    assert.ok(/\bcapturaClave\b/.test(scan.proyeccion), `la proyección no pide capturaClave: ${scan.proyeccion}`);
});

test('el detalle firma la captura y no devuelve su ruta', async () => {
    await sembrar(ticket('tk-1', { capturaClave: CLAVE }));
    const { ticket: t } = cuerpoDe(await pedir('GET', '/consola/tickets/tk-1'));

    assert.equal(t.conCaptura, true);
    assert.equal(t.capturaClave, undefined, 'el detalle entrega la ruta del archivo en el bucket');
    assert.ok(t.capturaUrl, 'el detalle no trae la imagen firmada: la consola no podría mostrarla');
    assert.ok(t.capturaUrl.includes(encodeURI(CLAVE)) || t.capturaUrl.includes(CLAVE), 'la URL no apunta a la captura');
    assert.ok(/X-Amz-Signature=/.test(t.capturaUrl), 'la URL no viene firmada');
    assert.ok(/X-Amz-Expires=300\b/.test(t.capturaUrl), 'la URL no dura cinco minutos');

    // Mirar la captura es leer datos de la pantalla de quien reporta: tiene que
    // quedar la misma traza que leer el texto.
    assert.equal(anotado.length, 1, 'la lectura del detalle con captura no quedó auditada');
    assert.equal(anotado[0].operacion, 'consola.ticket.leer');
});

test('un ticket sin captura no trae imagen', async () => {
    await sembrar(ticket('tk-1'));
    const { ticket: t } = cuerpoDe(await pedir('GET', '/consola/tickets/tk-1'));

    assert.equal(t.conCaptura, false);
    assert.equal(t.capturaUrl, null, 'inventa una URL para un ticket sin captura');
});

test('una clave que no es una captura de esa empresa no se firma', async () => {
    // Defensa en profundidad: el handler de soporte ya rechaza estas claves al
    // crear, pero si alguna entrara por otra vía —un ticket viejo, una escritura
    // a mano— la consola no debe convertirla en una URL de descarga.
    await sembrar(ticket('tk-1', { capturaClave: 'tenants/t-1/documentos/contrato.pdf' }));
    const { ticket: t } = cuerpoDe(await pedir('GET', '/consola/tickets/tk-1'));

    assert.equal(t.capturaUrl, null, 'la consola firmó un documento de la empresa como si fuera una captura');
});
