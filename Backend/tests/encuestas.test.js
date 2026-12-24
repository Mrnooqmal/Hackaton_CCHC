// Encuestas: a quién le llegan, qué trae el listado y quién ve las respuestas.
//
// El 23 de septiembre de 2026 `tenantId-index` dejó de proyectar `recipients`
// (llevaba el RUT de cada destinatario al índice). El listado se sirve desde ese
// índice, y la pantalla sacaba de ahí tres cosas: las encuestas asignadas a
// quien mira, las preguntas del detalle y el avance de los ítems del kit. Desde
// entonces a nadie "le llegaba" una encuesta y el detalle salía sin preguntas.
// El doble de pruebas devolvía el ítem completo desde el índice, así que nada lo
// vio: estas pruebas proyectan como DynamoDB.
//
// Además, `GET /surveys/{id}` entregaba las respuestas de todos los
// destinatarios a cualquiera de la empresa, incluida la Ficha Básica de Salud,
// cuyo id es predecible.

process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();   // antes de cargar servicios: leen el nombre de la tabla al importarse

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { docClient } = require('../lib/clients/dynamodb');
const { PersonaService } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');
const { idEncuestaSalud } = require('../lib/health/healthSurvey');
const { construirDestinatario, llaveDe, llaveSaludDe } = require('../lib/arregloSensible');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');
const encuestas = require('../handlers/surveys/handler');

// El admin del reporte: se asignó una encuesta a sí mismo y no le llegó.
const RUT_ADMIN = '24.681.357-4';
const RUT_TRABAJADOR = '12.345.678-5';
const RUT_OTRO = '11.111.111-1';

let doble;
let tenantId;
let admin;
let trabajador;
let otro;

beforeEach(async () => {
    require('../lib/llaveTenant')._olvidarCache();
    doble = crearDobleTablas(docClient, esquemas, { proyecciones: true });
    const tenant = await new TenantService().setup({ nombre: 'Constructora Prueba', rutEmpresa: '76.543.210-3' });
    tenantId = tenant.tenantId;
    const personas = new PersonaService();
    admin = (await personas.crear(tenantId, { rut: RUT_ADMIN, nombre: 'Ana', rol: 'admin', cargo: 'ADMINISTRATIVO', email: 'ana@ejemplo.cl', password: 'una-clave-larga' })).persona;
    trabajador = (await personas.crear(tenantId, { rut: RUT_TRABAJADOR, nombre: 'Juan', rol: 'trabajador', cargo: 'CARPINTERO' })).persona;
    otro = (await personas.crear(tenantId, { rut: RUT_OTRO, nombre: 'Luis', rol: 'trabajador', cargo: 'CARPINTERO' })).persona;
});
afterEach(() => doble.restaurar());

const PERMISOS_ADMIN = 'encuestas.crear,personas.ver,personas.detalle,persona.vigilancia_salud';

const ev = (persona, { permisos = '', pathParameters = {}, body } = {}) => ({
    pathParameters,
    queryStringParameters: null,
    headers: { 'user-agent': 'prueba' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    requestContext: {
        http: { method: 'GET', sourceIp: '127.0.0.1' },
        authorizer: { lambda: { sessionId: 's-1', personaId: persona.personaId, tenantId, rol: persona.rol, permisos } },
    },
});

const cuerpo = (res) => JSON.parse(res.body).data;

const PREGUNTAS = [
    { titulo: '¿Qué tan expuesto te sientes?', tipo: 'multiple', opciones: ['Mucho', 'Poco'] },
    { titulo: 'Limpieza del frente', tipo: 'escala', escalaMax: 5 },
];

const crearEncuesta = async (extra = {}) => {
    const res = await encuestas.create(ev(admin, {
        permisos: PERMISOS_ADMIN,
        body: { titulo: 'Percepción de riesgos', preguntas: PREGUNTAS, ...extra },
    }));
    assert.equal(res.statusCode, 201, res.body);
    return cuerpo(res);
};

const listar = async (persona, permisos = '') => {
    const res = await encuestas.list(ev(persona, { permisos }));
    assert.equal(res.statusCode, 200, res.body);
    return cuerpo(res).surveys;
};

const detalle = (persona, surveyId, permisos = '') =>
    encuestas.get(ev(persona, { permisos, pathParameters: { id: surveyId } }));

// ─── El reporte: asignada por RUT y "no le llegó" ───────────────────────────

test('la encuesta asignada por RUT le aparece a quien se asignó, aunque sea admin', async () => {
    const encuesta = await crearEncuesta({ audienceType: 'personalizado', ruts: [RUT_ADMIN] });

    const [enLista] = await listar(admin, PERMISOS_ADMIN);
    assert.equal(enLista.surveyId, encuesta.surveyId);
    assert.deepEqual(enLista.miAsignacion, { estado: 'pendiente', respondedAt: null });

    // A quien no se le asignó, la encuesta se le lista sin asignación.
    const [paraOtro] = await listar(trabajador);
    assert.equal(paraOtro.miAsignacion, null);
});

// ─── Varios cargos, cuadrillas y personas quitadas ──────────────────────────

const ids = (encuesta) => encuesta.recipients.map((r) => r.personaId).sort();

test('por cargo admite varios cargos y quita a las personas excluidas', async () => {
    const encuesta = await crearEncuesta({
        audienceType: 'cargo', cargosDestino: ['CARPINTERO', 'ADMINISTRATIVO'], excluidos: [otro.personaId],
    });
    assert.deepEqual(ids(encuesta), [admin.personaId, trabajador.personaId].sort());
    assert.deepEqual(encuesta.audience.cargos, ['CARPINTERO', 'ADMINISTRATIVO']);
    assert.equal(encuesta.audience.totalExcluidos, 1);

    // La forma anterior, con un solo cargo, sigue sirviendo.
    const deUno = await crearEncuesta({ audienceType: 'cargo', cargoDestino: 'carpintero' });
    assert.deepEqual(ids(deUno), [trabajador.personaId, otro.personaId].sort());
});

test('por cuadrilla llega al supervisor y a su gente en esa obra, sin repetir y sin los excluidos', async () => {
    const personas = new PersonaService();
    const antonio = (await personas.crear(tenantId, { rut: '15.555.555-6', nombre: 'Antonio', rol: 'supervisor', cargo: 'CARPINTERO' })).persona;
    await personas.setAsignacionObra(tenantId, antonio.personaId, 'o-1', ['CARPINTERO']);
    await personas.setAsignacionObra(tenantId, trabajador.personaId, 'o-1', ['CARPINTERO'], antonio.personaId);
    // El mismo supervisor en otra obra es otra cuadrilla.
    await personas.setAsignacionObra(tenantId, otro.personaId, 'o-2', ['CARPINTERO'], antonio.personaId);
    const cuadrilla = { obraId: 'o-1', supervisorPersonaId: antonio.personaId };

    const completa = await crearEncuesta({ audienceType: 'cuadrilla', cuadrillas: [cuadrilla, cuadrilla] });
    assert.deepEqual(ids(completa), [antonio.personaId, trabajador.personaId].sort());
    assert.equal(completa.recipients[0].asignaciones, undefined);

    const sinSupervisor = await crearEncuesta({ audienceType: 'cuadrilla', cuadrillas: [cuadrilla], excluidos: [antonio.personaId] });
    assert.deepEqual(ids(sinSupervisor), [trabajador.personaId]);

    // El supervisor no está asignado a o-2: en Equipo su gente sale "Sin cuadrilla".
    const pedir = (body) => encuestas.create(ev(admin, { permisos: PERMISOS_ADMIN, body: { titulo: 'x', preguntas: PREGUNTAS, ...body } }));
    assert.equal((await pedir({ audienceType: 'cuadrilla', cuadrillas: [{ ...cuadrilla, obraId: 'o-2' }] })).statusCode, 400);
    assert.equal((await pedir({ audienceType: 'cuadrilla', cuadrillas: [] })).statusCode, 400);
    assert.equal((await pedir({ audienceType: 'cargo', cargosDestino: [] })).statusCode, 400);
});

test('por rol llega a quienes lo tienen, con el nombre que le da la empresa y dentro de la obra', async () => {
    const personas = new PersonaService();
    // Una ficha antigua, con el nombre del rol en vez de su código.
    const antigua = (await personas.crear(tenantId, { rut: '15.555.555-6', nombre: 'Rosa', rol: 'Persona trabajadora', cargo: 'JORNAL' })).persona;
    const sup = (await personas.crear(tenantId, { rut: '16.666.666-K', nombre: 'Sara', rol: 'supervisor', cargo: 'CAPATAZ' })).persona;

    const dos = await crearEncuesta({ audienceType: 'rol', rolesDestino: ['trabajador', 'supervisor'], excluidos: [otro.personaId] });
    assert.deepEqual(ids(dos), [trabajador.personaId, antigua.personaId, sup.personaId].sort());
    assert.deepEqual(dos.audience.roles, [{ id: 'trabajador', nombre: 'Persona trabajadora' }, { id: 'supervisor', nombre: 'Supervisor' }]);
    assert.equal(dos.audience.totalExcluidos, 1);
    assert.equal(dos.recipients[0].rol, undefined);

    await personas.setAsignacionObra(tenantId, trabajador.personaId, 'o-1', ['CARPINTERO']);
    const enObra = await crearEncuesta({ audienceType: 'rol', rolesDestino: ['trabajador'], obraDestino: 'o-1' });
    assert.deepEqual(ids(enObra), [trabajador.personaId]);

    const pedir = (body) => encuestas.create(ev(admin, { permisos: PERMISOS_ADMIN, body: { titulo: 'x', preguntas: PREGUNTAS, audienceType: 'rol', ...body } }));
    for (const body of [{}, { rolesDestino: [] }, { rolesDestino: [7, ''] }, { rolesDestino: ['jefe_obra'] }]) assert.equal((await pedir(body)).statusCode, 400);
});

test('por obra llega solo a quienes están asignados a ella', async () => {
    const personas = new PersonaService();
    await personas.setAsignacionObra(tenantId, trabajador.personaId, 'o-1', ['CARPINTERO']);
    await personas.setAsignacionObra(tenantId, otro.personaId, 'o-2', ['CARPINTERO']);

    const encuesta = await crearEncuesta({ audienceType: 'obra', obraDestino: 'o-1' });
    assert.deepEqual(ids(encuesta), [trabajador.personaId]);
    assert.equal(encuesta.audience.obraId, 'o-1');
    assert.equal(encuesta.obraId, null);

    // Un cargo dentro de la obra: no le llega a quien lo tiene en otra.
    const porCargo = await crearEncuesta({ audienceType: 'cargo', cargosDestino: ['CARPINTERO'], obraDestino: 'o-1' });
    assert.deepEqual(ids(porCargo), [trabajador.personaId]);

    const pedir = (body) => encuestas.create(ev(admin, { permisos: PERMISOS_ADMIN, body: { titulo: 'x', preguntas: PREGUNTAS, audienceType: 'obra', ...body } }));
    assert.equal((await pedir({})).statusCode, 400);
    assert.equal((await pedir({ obraDestino: 'o-sin-gente' })).statusCode, 400);
});

test('el listado cuenta las preguntas y no expone a los destinatarios', async () => {
    await crearEncuesta({ audienceType: 'todos' });
    const [enLista] = await listar(admin, PERMISOS_ADMIN);
    assert.equal(enLista.totalPreguntas, 2);
    assert.equal(enLista.recipients, undefined);
    assert.equal(enLista.preguntas, undefined);
    assert.equal(enLista.stats.totalRecipients, 3);
});

// ─── Prueba en terreno del 11 de noviembre de 2026: "48 de 0 en la obra" ─────

test('el alcance cuenta personas distintas, de las que siguen en la empresa, y solo a quien gestiona', async () => {
    // Tres encuestas a todos (3 personas) y una personalizada: 10 destinatarios
    // sumados, 3 personas distintas.
    await crearEncuesta({ audienceType: 'todos' });
    await crearEncuesta({ audienceType: 'todos' });
    await crearEncuesta({ audienceType: 'todos' });
    await crearEncuesta({ audienceType: 'personalizado', ruts: [RUT_ADMIN] });
    const res = await encuestas.list(ev(admin, { permisos: PERMISOS_ADMIN }));
    assert.deepEqual(cuerpo(res).alcance, { personasAlcanzadas: 3, totalPersonas: 3 });

    // Quien deja la empresa no cuenta en ninguno de los dos.
    await new PersonaService().eliminar(tenantId, otro.personaId, admin.personaId);
    const despues = cuerpo(await encuestas.list(ev(admin, { permisos: PERMISOS_ADMIN }))).alcance;
    assert.deepEqual(despues, { personasAlcanzadas: 2, totalPersonas: 2 });

    // Sin permiso de gestión no viene.
    assert.equal(cuerpo(await encuestas.list(ev(trabajador))).alcance, undefined);
});

test('el listado no se rompe si una encuesta del índice ya no está en la tabla', async () => {
    const encuesta = await crearEncuesta({ audienceType: 'todos' });
    // Consistencia eventual del índice: la fila existe allá y no acá.
    doble.tablas.SURVEYS_TABLE.delete(JSON.stringify([encuesta.surveyId]));
    doble.tablas.SURVEYS_TABLE.set('fantasma', { surveyId: 'fantasma', tenantId, titulo: 'x', createdAt: '2026-01-01' });
    const lista = await listar(admin, PERMISOS_ADMIN);
    const fantasma = lista.find((s) => s.surveyId === 'fantasma');
    assert.equal(fantasma.totalPreguntas, 0);
    assert.equal(fantasma.miAsignacion, null);
});

test('verdadero o falso se guarda siempre con sus dos opciones, vengan o no en el pedido', async () => {
    const encuesta = await crearEncuesta({
        audienceType: 'todos',
        preguntas: [
            { titulo: 'El arnés se revisa antes de cada uso', tipo: 'verdadero_falso' },
            { titulo: 'El casco vence', tipo: 'verdadero_falso', opciones: ['Quizás'] },
        ],
    });
    const { preguntas } = cuerpo(await detalle(trabajador, encuesta.surveyId));
    assert.deepEqual(preguntas.map((p) => [p.tipo, p.opciones]), [
        ['verdadero_falso', ['Verdadero', 'Falso']],
        ['verdadero_falso', ['Verdadero', 'Falso']],
    ]);
});

// ─── El detalle trae las preguntas ──────────────────────────────────────────

test('el detalle trae las preguntas y, a quien gestiona, todos los destinatarios', async () => {
    const encuesta = await crearEncuesta({ audienceType: 'todos' });
    const res = await detalle(admin, encuesta.surveyId, PERMISOS_ADMIN);
    assert.equal(res.statusCode, 200, res.body);
    const data = cuerpo(res);
    assert.equal(data.preguntas.length, 2);
    assert.equal(data.preguntas[0].titulo, '¿Qué tan expuesto te sientes?');
    assert.equal(data.recipients.length, 3);
});

test('un destinatario sin permiso de gestión ve las preguntas y solo lo suyo', async () => {
    const encuesta = await crearEncuesta({ audienceType: 'todos' });
    const res = await detalle(trabajador, encuesta.surveyId);
    assert.equal(res.statusCode, 200, res.body);
    const data = cuerpo(res);
    assert.equal(data.preguntas.length, 2);
    assert.deepEqual(data.recipients.map((r) => r.personaId), [trabajador.personaId]);
    assert.equal(data.stats.totalRecipients, 3);
});

test('quien no es destinatario ni gestiona no ve la encuesta', async () => {
    const encuesta = await crearEncuesta({ audienceType: 'personalizado', ruts: [RUT_TRABAJADOR] });
    const res = await detalle(otro, encuesta.surveyId);
    assert.equal(res.statusCode, 404);
});

// ─── Anónima o con nombre ───────────────────────────────────────────────────

const PREGUNTA_ANIMO = [{ questionId: 'q1', titulo: '¿Cómo estás?', tipo: 'multiple', opciones: ['Bien', 'Mal'] }];

/** Responden el trabajador ("Mal") y el otro ("Bien"), con la firma simulada. */
const responderAmbos = async (surveyId) => {
    const { FirmaService } = require('../lib/services/FirmaService');
    const crearOriginal = FirmaService.crear;
    FirmaService.crear = async () => ({ signatureId: 'f-1', token: 't-1', fecha: '2026-12-19', timestamp: '2026-12-19T12:00:00.000Z' });
    try {
        for (const [persona, value] of [[trabajador, 'Mal'], [otro, 'Bien']]) {
            const res = await encuestas.updateResponseStatus(ev(persona, {
                pathParameters: { id: surveyId, workerId: persona.personaId },
                body: { pin: '1234', responses: [{ questionId: 'q1', value }] },
            }));
            assert.equal(res.statusCode, 200, res.body);
        }
    } finally {
        FirmaService.crear = crearOriginal;
    }
};
const respuestaDe = (data, persona) => data.recipients.find((r) => r.personaId === persona.personaId).responses;

test('anónima: quien gestiona recibe los resultados, no qué respondió cada persona', async () => {
    const { surveyId } = await crearEncuesta({ audienceType: 'todos', preguntas: PREGUNTA_ANIMO, anonima: true });
    await responderAmbos(surveyId);
    const data = cuerpo(await detalle(admin, surveyId, PERMISOS_ADMIN));
    assert.equal(data.anonima, true);
    // Por valor, no en el orden en que están los destinatarios.
    assert.deepEqual(data.respuestas, { q1: ['Bien', 'Mal'] });
    assert.equal(respuestaDe(data, trabajador), undefined);
    assert.equal(respuestaDe(data, otro), undefined);

    // Cada persona sigue viendo lo suyo, y nada más.
    const propia = cuerpo(await detalle(trabajador, surveyId));
    assert.deepEqual(respuestaDe(propia, trabajador), [{ questionId: 'q1', value: 'Mal' }]);
    assert.equal(propia.respuestas, undefined);
});

test('una encuesta que no dice si es anónima (las anteriores) se trata como anónima', async () => {
    const { surveyId } = await crearEncuesta({ audienceType: 'todos', preguntas: PREGUNTA_ANIMO });
    await responderAmbos(surveyId);
    const clave = JSON.stringify([surveyId]);
    const { anonima, ...anterior } = doble.tablas.SURVEYS_TABLE.get(clave);
    assert.equal(anonima, true);
    doble.tablas.SURVEYS_TABLE.set(clave, anterior);
    const data = cuerpo(await detalle(admin, surveyId, PERMISOS_ADMIN));
    assert.equal(data.anonima, true);
    assert.equal(respuestaDe(data, trabajador), undefined);
    assert.deepEqual(data.respuestas, { q1: ['Bien', 'Mal'] });
});

test('con nombre: quien gestiona ve qué respondió cada persona; un destinatario, solo lo suyo', async () => {
    const { surveyId } = await crearEncuesta({ audienceType: 'todos', preguntas: PREGUNTA_ANIMO, anonima: false });
    await responderAmbos(surveyId);
    const data = cuerpo(await detalle(admin, surveyId, PERMISOS_ADMIN));
    assert.equal(data.anonima, false);
    assert.deepEqual(respuestaDe(data, trabajador), [{ questionId: 'q1', value: 'Mal' }]);
    assert.deepEqual(respuestaDe(data, otro), [{ questionId: 'q1', value: 'Bien' }]);

    const propia = cuerpo(await detalle(trabajador, surveyId));
    assert.deepEqual(propia.recipients.map((r) => r.personaId), [trabajador.personaId]);
    assert.equal(propia.anonima, false);
});

// ─── La Ficha Básica de Salud ───────────────────────────────────────────────

const sembrarFichaSalud = async () => {
    // Los dos respondieron con su consentimiento vigente (finalidad
    // `ficha_basica_salud`): sin él, sus respuestas se retienen.
    const { consentir } = require('./consentir');
    await consentir(trabajador, ['ficha_basica_salud']);
    await consentir(otro, ['ficha_basica_salud']);
    const [llave, llaveSalud] = await Promise.all([llaveDe(tenantId), llaveSaludDe(tenantId)]);
    const respuestas = [{ questionId: 'health-01', value: 'Sí' }];
    await docClient.send(new PutCommand({
        TableName: 'SURVEYS_TABLE',
        Item: {
            surveyId: idEncuestaSalud(tenantId),
            tenantId,
            titulo: 'Ficha Básica de Salud',
            preguntas: [{ questionId: 'health-01', titulo: '¿Tiene alergias?', tipo: 'multiple', opciones: ['Sí', 'No'], required: true }],
            recipients: [
                { ...construirDestinatario(trabajador, { responses: respuestas, estado: 'respondida' }, llave, llaveSalud) },
                { ...construirDestinatario(otro, { responses: respuestas, estado: 'respondida' }, llave, llaveSalud) },
            ],
            stats: { totalRecipients: 2, responded: 2, pending: 0, completionRate: 100 },
            createdAt: '2026-09-01T00:00:00.000Z',
        },
    }));
    return idEncuestaSalud(tenantId);
};

test('la ficha de salud no entrega respuestas ajenas sin el permiso de vigilancia de salud', async () => {
    const id = await sembrarFichaSalud();

    const sinPermiso = cuerpo(await detalle(admin, id, 'encuestas.crear'));
    assert.equal(sinPermiso.recipients.length, 2);
    assert.ok(sinPermiso.recipients.every((r) => r.responses === undefined), 'las respuestas de salud no viajan');

    const conPermiso = cuerpo(await detalle(admin, id, 'encuestas.crear,persona.vigilancia_salud'));
    assert.deepEqual(conPermiso.recipients[0].responses, [{ questionId: 'health-01', value: 'Sí' }]);

    // La propia persona siempre ve lo que declaró.
    const propia = cuerpo(await detalle(trabajador, id));
    assert.deepEqual(propia.recipients.map((r) => r.personaId), [trabajador.personaId]);
    assert.deepEqual(propia.recipients[0].responses, [{ questionId: 'health-01', value: 'Sí' }]);
});

test('el listado marca la ficha de salud', async () => {
    await sembrarFichaSalud();
    const lista = await listar(trabajador);
    assert.equal(lista.find((s) => s.surveyId === idEncuestaSalud(tenantId)).esFichaSalud, true);
});

// ─── Ítems del kit: el avance por persona ───────────────────────────────────

test('con permiso de ver personas, el listado trae quién respondió cada ítem del kit', async () => {
    await crearEncuesta({ audienceType: 'todos', kitItemKey: 'ENCUESTA_INGRESO' });
    const [conPermiso] = await listar(admin, PERMISOS_ADMIN);
    assert.deepEqual(new Set(conPermiso.avanceKit.asignados), new Set([admin.personaId, trabajador.personaId, otro.personaId]));
    assert.deepEqual(conPermiso.avanceKit.respondidos, []);

    const [sinPermiso] = await listar(trabajador);
    assert.equal(sinPermiso.avanceKit, undefined);
});

test('el aviso a la bandeja usa el nombre de la sesión, no el del cuerpo', async () => {
    const eventos = [];
    const { eventBus } = require('../lib/events/EventBus');
    const emitOriginal = eventBus.emit;
    eventBus.emit = async (nombre, data) => { eventos.push({ nombre, data }); };
    try {
        await crearEncuesta({ audienceType: 'personalizado', ruts: [RUT_ADMIN], creatorName: 'Gerencia General' });
    } finally {
        eventBus.emit = emitOriginal;
    }
    const aviso = eventos.find((e) => e.nombre === 'survey.assigned');
    assert.deepEqual(aviso.data.userIds, [admin.personaId]);
    assert.equal(aviso.data.creatorName, 'Ana');
});

test('al responder, se recibe lo propio y no las respuestas de los demás', async () => {
    const id = await sembrarFichaSalud();
    const { FirmaService } = require('../lib/services/FirmaService');
    const crearOriginal = FirmaService.crear;
    FirmaService.crear = async () => ({ signatureId: 'f-1', token: 't-1', fecha: '2026-09-28', timestamp: '2026-09-28T12:00:00.000Z' });
    try {
        const res = await encuestas.updateResponseStatus(ev(trabajador, {
            pathParameters: { id, workerId: trabajador.personaId },
            body: { estado: 'respondida', pin: '1234', responses: [{ questionId: 'health-01', value: 'No' }] },
        }));
        assert.equal(res.statusCode, 200, res.body);
        const data = cuerpo(res);
        assert.deepEqual(data.survey.recipients.map((r) => r.personaId), [trabajador.personaId]);
        assert.deepEqual(data.recipient.responses, [{ questionId: 'health-01', value: 'No' }]);
    } finally {
        FirmaService.crear = crearOriginal;
    }
});

test('un rechazo de la firma responde 400, no 401: el cliente lee 401 como sesión vencida', async () => {
    const encuesta = await crearEncuesta({ audienceType: 'todos' });
    const { FirmaService } = require('../lib/services/FirmaService');
    const crearOriginal = FirmaService.crear;
    const intentar = () => encuestas.updateResponseStatus(ev(trabajador, {
        pathParameters: { id: encuesta.surveyId, workerId: trabajador.personaId },
        body: { estado: 'respondida', pin: '0000', responses: [] },
    }));
    try {
        FirmaService.crear = async () => { throw new Error('Validación de PIN fallida'); };
        assert.equal((await intentar()).statusCode, 400);

        FirmaService.crear = async () => { throw Object.assign(new Error('bloqueado'), { codigo: 'TRATAMIENTO_BLOQUEADO' }); };
        assert.equal((await intentar()).statusCode, 400);

        FirmaService.crear = async () => { throw Object.assign(new Error('espera'), { codigo: 'PIN_BLOQUEADO' }); };
        assert.equal((await intentar()).statusCode, 423);
    } finally {
        FirmaService.crear = crearOriginal;
    }
});

// ─── La ficha de una persona lista sus encuestas ────────────────────────────

const listarDe = (persona, personaId, permisos = '') => {
    const evento = ev(persona, { permisos });
    evento.queryStringParameters = { asignadoA: personaId };
    return encuestas.list(evento);
};

test('con asignadoA, el listado trae solo las encuestas de esa persona y su estado, sin respuestas', async () => {
    await crearEncuesta({ audienceType: 'todos' });
    await crearEncuesta({ audienceType: 'personalizado', ruts: [RUT_ADMIN] });
    const res = await listarDe(admin, trabajador.personaId, PERMISOS_ADMIN);
    assert.equal(res.statusCode, 200, res.body);
    const { surveys } = cuerpo(res);
    assert.equal(surveys.length, 1);
    assert.deepEqual(surveys[0].asignacionDe, { estado: 'pendiente', respondedAt: null });
    assert.equal(surveys[0].recipients, undefined);
    assert.equal(surveys[0].alcance, undefined);
});

test('sin permiso de ver personas, asignadoA de otra persona se rechaza; la propia sí', async () => {
    await crearEncuesta({ audienceType: 'todos' });
    const ajena = await listarDe(trabajador, admin.personaId);
    assert.equal(ajena.statusCode, 403);
    const propia = await listarDe(trabajador, trabajador.personaId);
    assert.equal(propia.statusCode, 200, propia.body);
    assert.equal(cuerpo(propia).surveys.length, 1);
});

// ─── Eliminar ───────────────────────────────────────────────────────────────

const eliminar = (persona, id, permisos = 'encuestas.eliminar') =>
    encuestas.eliminar(ev(persona, { permisos, pathParameters: { id } }));

test('eliminar tiene su propio permiso: por defecto, solo el administrador', async () => {
    const { DEFAULT_ROLE_PRESETS } = require('../lib/permissions');
    assert.deepEqual(Object.keys(DEFAULT_ROLE_PRESETS).filter((r) => DEFAULT_ROLE_PRESETS[r].includes('encuestas.eliminar')), ['admin']);

    const { surveyId } = await crearEncuesta({ audienceType: 'todos' });
    // Ni crear encuestas ni haberla creado alcanza.
    assert.equal((await eliminar(admin, surveyId, 'encuestas.crear')).statusCode, 403);
    assert.equal((await listar(admin, PERMISOS_ADMIN)).length, 1);
});

test('eliminada no se lista, no se abre ni se responde; el registro y las respuestas se conservan', async () => {
    const { surveyId } = await crearEncuesta({ audienceType: 'todos', preguntas: PREGUNTA_ANIMO, anonima: false });
    await responderAmbos(surveyId);
    const queda = await crearEncuesta({ audienceType: 'personalizado', ruts: [RUT_ADMIN] });
    const res = await eliminar(admin, surveyId);
    assert.equal(res.statusCode, 200, res.body);

    assert.deepEqual((await listar(admin, PERMISOS_ADMIN)).map((s) => s.surveyId), [queda.surveyId]);
    assert.deepEqual((await listar(trabajador)).map((s) => s.surveyId), [queda.surveyId]);
    assert.equal(cuerpo(await encuestas.list(ev(admin, { permisos: PERMISOS_ADMIN }))).alcance.personasAlcanzadas, 1);
    assert.equal(cuerpo(await listarDe(admin, trabajador.personaId, PERMISOS_ADMIN)).surveys.length, 0);
    assert.equal((await detalle(admin, surveyId, PERMISOS_ADMIN)).statusCode, 404);
    assert.equal((await encuestas.updateResponseStatus(ev(admin, {
        pathParameters: { id: surveyId, workerId: admin.personaId }, body: { pin: '1234', responses: [] },
    }))).statusCode, 404);
    assert.equal((await eliminar(admin, surveyId)).statusCode, 404);

    const guardada = doble.items('SURVEYS_TABLE').find((s) => s.surveyId === surveyId);
    assert.equal(guardada.eliminadaPor, admin.personaId);
    assert.equal(guardada.recipients.filter((r) => r.firma && r.responsesCifradas).length, 2);
    const registro = doble.items('AUDITORIA_ACCESOS_TABLE').find((e) => e.operacion === 'admin.encuesta_eliminada');
    assert.equal(registro.recurso.id, surveyId);
    assert.deepEqual(registro.detalle, { destinatarios: 3, respondidas: 2 });
});

test('no se elimina la encuesta de otra empresa ni la ficha de salud', async () => {
    const { surveyId } = await crearEncuesta({ audienceType: 'todos' });
    const deOtra = ev(admin, { permisos: 'encuestas.eliminar', pathParameters: { id: surveyId } });
    deOtra.requestContext.authorizer.lambda.tenantId = 'otra-empresa';
    assert.equal((await encuestas.eliminar(deOtra)).statusCode, 404);

    const ficha = await sembrarFichaSalud();
    assert.equal((await eliminar(admin, ficha)).statusCode, 409);
    assert.equal((await detalle(trabajador, ficha)).statusCode, 200);
});
