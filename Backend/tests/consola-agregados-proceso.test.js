// El proceso nocturno de agregados: lo que no se puede negociar.
//
//   1. Las consultas PROYECTAN. La consola no puede leer filas, pero el
//      agregador sí las lee para contarlas; lo que se reduce es la entrada, y si
//      una consulta dejara de proyectar, el nombre y el RUT cifrado entrarían a
//      la memoria del proceso y a sus registros de ejecución sin que nadie lo
//      note. Esta es la garantía que sostiene docs/consola-agregados.md §1.
//   2. Lo que se escribe son conteos. Ni un nombre, ni un RUT, ni un campo de
//      salud, ni un identificador de persona.
//   3. Una empresa que falla no detiene a las demás, y el global se calcula solo
//      con las que salieron bien: un total que contara a las fallidas como ceros
//      sería un total falso.

process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const fs = require('node:fs');
const path = require('node:path');

const { docClient } = require('../lib/clients/dynamodb');
const proceso = require('../handlers/consola/agregados');

const T = 'empresa-uno';
const OTRA = 'empresa-dos';

let doble;
let consultas;
let original;

beforeEach(() => {
    doble = crearDobleTablas(docClient, esquemas, { proyecciones: true });
    consultas = [];
    // Se anota cada consulta para poder exigir que lleve ProjectionExpression.
    original = docClient.send.bind(docClient);
    docClient.send = async (cmd) => {
        const tipo = cmd.constructor.name;
        if (tipo === 'QueryCommand' || tipo === 'ScanCommand') {
            consultas.push({
                tipo,
                tabla: cmd.input.TableName,
                proyeccion: cmd.input.ProjectionExpression || null,
            });
        }
        return original(cmd);
    };
});

afterEach(() => { doble.restaurar(); });

const empresa = (tenantId, nombre) => ({
    PK: `TENANT#${tenantId}`, SK: 'METADATA',
    tenantId, nombre, cantidadTrabajadores: 10, createdAt: '2026-06-22T14:00:00Z',
});

/* ─── 1. Las consultas proyectan ─────────────────────────────────────────── */

test('toda consulta del conteo pide solo los campos que va a contar', () => {
    for (const [env, params] of Object.entries(proceso._interno.CONTEO)) {
        const p = params('t-1');
        assert.ok(p.ProjectionExpression, `${env} consulta sin ProjectionExpression`);
        for (const campo of p.ProjectionExpression.split(',').map((c) => c.trim())) {
            assert.ok(
                ['createdAt', 'fecha', 'tipo', 'gravedad', 'diasPerdidos', 'eliminado.en', 'rechazado'].includes(campo),
                `${env} proyecta "${campo}", que no es un campo de conteo`,
            );
        }
    }
});

test('ninguna consulta del conteo pide un campo personal', () => {
    const PERSONALES = ['nombre', 'apellido', 'rut', 'rutCifrado', 'rutHmac', 'email',
        'fechaNacimiento', 'telefono', 'vigilanciaSalud', 'restriccionLaboral', 'relato', 'descripcion'];
    for (const [env, params] of Object.entries(proceso._interno.CONTEO)) {
        const proyeccion = params('t-1').ProjectionExpression.toLowerCase();
        for (const campo of PERSONALES) {
            assert.ok(!proyeccion.includes(campo.toLowerCase()), `${env} proyecta ${campo}`);
        }
    }
});

test('el conteo recorre las tablas de la operacion, no la bandeja ni los tickets', () => {
    const envs = Object.keys(proceso._interno.CONTEO);
    // La bandeja no tiene empresa y las notificaciones internas no son uso de la
    // plataforma por parte de la constructora (docs/consola-agregados.md §8).
    assert.ok(!envs.includes('INBOX_TABLE'));
    // Los tickets traen datos personales en texto libre: van por su propio camino.
    assert.ok(!envs.includes('SOPORTE_TABLE'));
    // Y sí están las que acreditan uso.
    for (const env of ['DOCUMENTS_TABLE', 'SIGNATURES_TABLE', 'ACTIVITIES_TABLE', 'INCIDENTS_TABLE']) {
        assert.ok(envs.includes(env), `falta ${env}`);
    }
});

test('al correr de verdad, toda consulta a DynamoDB llevo proyeccion', async () => {
    doble.tablas.TENANTS_TABLE.set('x', empresa(T, 'Una'));

    await proceso._interno.registrosDe(T);

    assert.ok(consultas.length >= 10, `se esperaban al menos 10 consultas, hubo ${consultas.length}`);
    const sinProyeccion = consultas.filter((c) => !c.proyeccion);
    assert.deepEqual(sinProyeccion, [], 'hubo consultas que traen el ítem completo');
});

/* ─── 2. Lo que se escribe son conteos ───────────────────────────────────── */

test('el documento guardado no lleva ningun dato personal ni identificador de persona', async () => {
    const agregados = require('../lib/consola/agregados');
    const item = agregados.agregadoDeEmpresa({
        empresa: { tenantId: T, nombre: 'EBCO', cantidadTrabajadores: 29 },
        personas: [{ rol: 'trabajador', estado: 'activo', ultimoAcceso: '2026-09-03T14:00:00Z' }],
        obras: [{ obraId: 'o-1', estado: 'activa', dotacionDeclarada: 134 }],
        registros: { SIGNATURES_TABLE: [{ createdAt: '2026-08-01T11:00:00Z' }] },
        incidentes: [{ tipo: 'accidente', diasPerdidos: 2 }],
        cumplimiento: {
            empresa: { cumplidos: 1, exigibles: 2 },
            obras: { 'o-1': { cumplidos: 40, exigibles: 100, progreso: 40 } },
        },
    });

    const texto = JSON.stringify(item);
    for (const prohibido of ['personaId', 'rut', 'email', 'nombreCompleto', 'apellido',
        'fechaNacimiento', 'salud', 'telefono']) {
        assert.ok(!texto.toLowerCase().includes(prohibido.toLowerCase()),
            `el documento guardado contiene "${prohibido}"`);
    }
    // El identificador de la OBRA sí va: no es una persona, y es lo que permite
    // mirar una obra concreta en la consola.
    assert.ok(texto.includes('o-1'));
});

/* ─── 3. Una empresa que falla no detiene a las demás ────────────────────── */

test('si una empresa falla, las demas se calculan y el global cuenta solo a las buenas', async () => {
    doble.tablas.TENANTS_TABLE.set('a', empresa(T, 'Una'));
    doble.tablas.TENANTS_TABLE.set('b', empresa(OTRA, 'Otra'));

    const agregados = require('../lib/consola/agregados');
    const real = proceso._interno.agregadoDe;
    // El cálculo real necesita el motor de cumplimiento, que no se simula acá.
    // Se sustituye por uno mínimo que rompe para OTRA, y se corre el proceso.
    proceso._interno.agregadoDe = async (e, calculadoEl) => {
        if (e.tenantId === OTRA) throw new Error('datos raros');
        return agregados.agregadoDeEmpresa({ empresa: e, calculadoEl });
    };

    try {
        const r = await proceso.agregadosDiarios();

        assert.equal(r.empresas, 2);
        assert.equal(r.calculadas, 1, 'la buena se calculó');
        assert.equal(r.fallidas, 1, 'la rota se contó como fallida');
    } finally {
        proceso._interno.agregadoDe = real;
    }

    const guardados = doble.items('AGREGADOS_TABLE');
    const porEmpresa = guardados.filter((x) => x.tenantId !== '#GLOBAL');
    const global = guardados.find((x) => x.tenantId === '#GLOBAL');

    assert.deepEqual(porEmpresa.map((x) => x.tenantId), [T], 'solo se escribió la que salió bien');
    assert.ok(global, 'el global se escribe igual');
    assert.equal(global.empresas, 1, 'el global dice que lo componen 1 empresa, no 2');
});

test('si fallan todas, no se escribe un global que diga cero', async () => {
    doble.tablas.TENANTS_TABLE.set('a', empresa(T, 'Una'));
    const real = proceso._interno.agregadoDe;
    proceso._interno.agregadoDe = async () => { throw new Error('todo mal'); };

    try {
        const r = await proceso.agregadosDiarios();
        assert.equal(r.calculadas, 0);
        assert.equal(r.fallidas, 1);
    } finally {
        proceso._interno.agregadoDe = real;
    }

    assert.deepEqual(doble.items('AGREGADOS_TABLE'), [],
        'un global en cero haría ver la plataforma vacía; mejor dejar el del día anterior');
});

test('empresas() pide solo lo publico de la ficha, y nada que identifique a la empresa por RUT', async () => {
    doble.tablas.TENANTS_TABLE.set('a', {
        ...empresa(T, 'Una'),
        rutEmpresa: '76.123.456-7',
        rutEmpresaHmac: 'hmac-secreto',
        representanteLegal: 'Alguien',
    });

    await proceso._interno.empresas();

    // Se comprueba la petición y no la respuesta: el doble en memoria no aplica
    // ProjectionExpression en un Scan, pero DynamoDB sí, y lo que este módulo
    // decide es qué pedir.
    const scan = consultas.find((c) => c.tipo === 'ScanCommand');
    assert.ok(scan, 'las empresas se enumeran con un Scan');
    assert.deepEqual(
        scan.proyeccion.split(',').map((c) => c.trim()).sort(),
        ['cantidadTrabajadores', 'createdAt', 'nombre', 'tenantId'],
    );
});

/* ─── La reducción de personas ───────────────────────────────────────────── */

// Eran cuatro campos hasta el 18 de diciembre de 2026; ahora son siete. Los tres
// que se sumaron son para `deAccesos`, y ninguno es un dato nuevo de la persona:
// «¿está pendiente?» (un booleano que resuelve el servidor), «¿tiene correo?»
// (un booleano, nunca la dirección) y cuándo vence su contraseña inicial.
const CAMPOS_REDUCIDOS = [
    'activacionPendiente', 'claveInicialVence', 'createdAt', 'estado', 'rol',
    'tieneCorreo', 'ultimoAcceso',
];

test('al calculo solo pasan los campos reducidos de cada persona, nunca la ficha', () => {
    // El motor de cumplimiento necesita la ficha completa (de la dotación sale si
    // corresponde comité paritario). De ahí no sale: lo que avanza al conteo es
    // esto y nada más.
    const reducidas = proceso._interno.soloConteos([{
        rol: 'trabajador', estado: 'activo', createdAt: '2026-09-01T10:00:00Z',
        ultimoAcceso: '2026-11-01T12:00:00Z',
        nombre: 'Juana', apellido: 'Pérez', rutCifrado: 'cifrado', rutHmac: 'hmac',
        email: 'juana@ejemplo.cl', fechaNacimiento: '1990-01-01',
        vigilanciaSalud: 'cifrado', restriccionLaboral: 'cifrado', personaId: 'p-1',
    }]);

    assert.deepEqual(Object.keys(reducidas[0]).sort(), CAMPOS_REDUCIDOS);
    const texto = JSON.stringify(reducidas);
    for (const prohibido of ['Juana', 'Pérez', 'cifrado', 'hmac', 'juana@ejemplo.cl',
        '1990-01-01', 'p-1', 'personaId', 'vigilanciaSalud']) {
        assert.ok(!texto.includes(prohibido), `la reducción dejó pasar "${prohibido}"`);
    }
});

test('del correo pasa si lo hay, nunca la dirección', () => {
    // La dirección es el campo más fácil de dejar pasar sin querer: se necesita
    // para preguntar por la supresión, y está a una letra de terminar guardada.
    const [r] = proceso._interno.soloConteos([{ email: 'juana@ejemplo.cl', passwordTemporal: true }]);
    assert.equal(r.tieneCorreo, true);
    assert.ok(!JSON.stringify(r).includes('@'), 'se filtró una dirección de correo');
});

test('la regla de «pendiente» es la del servidor, no una copia', () => {
    // Si esto se reimplementara acá, el día que cambie la regla del login la
    // consola seguiría contando con la vieja y nadie se enteraría.
    const pendiente = proceso._interno.soloConteos([{ activacionPendiente: true }]);
    const temporalSinVencimiento = proceso._interno.soloConteos([{ passwordTemporal: true }]);
    const yaEligio = proceso._interno.soloConteos([{ passwordTemporal: false }]);

    assert.equal(pendiente[0].activacionPendiente, true);
    assert.equal(temporalSinVencimiento[0].activacionPendiente, true, 'contraseña temporal sin vencimiento es pendiente');
    assert.equal(yaEligio[0].activacionPendiente, false);
});

test('una persona sin esos campos no inventa valores', () => {
    assert.deepEqual(proceso._interno.soloConteos([{}]),
        [{
            rol: null, estado: null, createdAt: null, ultimoAcceso: null,
            activacionPendiente: false, tieneCorreo: false, claveInicialVence: null,
        }]);
});

test('el cumplimiento entrega las personas reducidas, no las de la ficha', () => {
    // Esta es una comprobación sobre el CÓDIGO y no sobre el comportamiento, a
    // falta de algo mejor: ejercitar `cumplimientoDe` exige el motor de
    // cumplimiento completo (personas, documentos, actividades y el tenant), que
    // no se simula acá. Y el descuido que ataja es real y de una sola palabra:
    // devolver `base.personas` en vez de `soloConteos(base.personas)` metería la
    // ficha completa —con el RUT cifrado y los campos de salud— en el objeto que
    // viaja al cálculo, y ninguna otra prueba lo vería.
    const fuente = fs.readFileSync(
        path.join(__dirname, '..', 'handlers', 'consola', 'agregados.js'), 'utf8',
    );
    const cuerpo = fuente.slice(fuente.indexOf('async function cumplimientoDe'));
    const funcion = cuerpo.slice(0, cuerpo.indexOf('\nasync function agregadoDe'));
    // Solo el `return`: la LLAMADA al motor sí recibe la ficha completa, porque
    // de la dotación sale si corresponde comité paritario. Lo que no puede salir
    // de esta función es esa ficha.
    const devuelve = funcion.slice(funcion.lastIndexOf('return {'));

    assert.match(devuelve, /personas,/,
        'cumplimientoDe debe devolver la reducción, no otra cosa');
    assert.match(funcion, /const personas = soloConteos\(base\.personas\);/,
        'cumplimientoDe debe reducir las personas antes de devolverlas');
    assert.ok(!/personas: base\.personas\b/.test(devuelve),
        'cumplimientoDe devuelve la ficha completa de las personas');
});

/* ─── 4. Cargas, auditoría, licencias y supresión ────────────────────────── */
//
// Lo que se sumó el 18 de diciembre de 2026 para que la consola pueda contestar
// «¿se cargó bien?» y «¿salieron los correos?» sin que nadie abra una tabla.
// Las tres fuentes nuevas tienen el mismo riesgo: son tablas con datos crudos
// —RUT en las filas de una carga, direcciones en la supresión— y lo que puede
// salir de ellas está acotado por la consulta, no por la buena intención.

const { PutCommand } = require('@aws-sdk/lib-dynamodb');

const sembrar = (env, item) => original(new PutCommand({ TableName: process.env[env], Item: item }));

test('las cargas se leen por el índice de la empresa, que no contiene filas del Excel', async () => {
    // El índice es disperso: solo la cabecera lleva `tenantId`. Si esto consultara
    // la tabla, traería las filas, y cada fila lleva el RUT de una persona.
    await sembrar('CARGAS_TABLE', {
        cargaId: 'c-1', sk: 'CARGA', tenantId: T, creadaEn: '2026-12-10T10:00:00Z',
        estado: 'con_errores', total: 2, creadas: 0, fallidas: 2, enviarCorreo: false,
    });
    await sembrar('CARGAS_TABLE', { cargaId: 'c-1', sk: 'FILA#0001', rut: '11111111-1', estado: 'fallida' });

    const r = await proceso._interno.cargasDe(T);

    assert.equal(r.length, 1, 'trajo filas del Excel además de la cabecera');
    assert.equal(r[0].total, 2);

    const q = consultas.find((c) => c.tabla === process.env.CARGAS_TABLE);
    assert.ok(q, 'no consultó la tabla de cargas');
    assert.ok(q.proyeccion, 'la consulta de cargas dejó de proyectar');
    assert.ok(!/rut/i.test(q.proyeccion), `la proyección de cargas pide el RUT: ${q.proyeccion}`);
});

test('las cargas de otra empresa no se cuentan', async () => {
    await sembrar('CARGAS_TABLE', { cargaId: 'c-1', sk: 'CARGA', tenantId: T, creadaEn: '2026-12-10T10:00:00Z', total: 1 });
    await sembrar('CARGAS_TABLE', { cargaId: 'c-2', sk: 'CARGA', tenantId: OTRA, creadaEn: '2026-12-11T10:00:00Z', total: 9 });

    const r = await proceso._interno.cargasDe(T);
    assert.deepEqual(r.map((c) => c.total), [1]);
});

test('la auditoría se acota en la CLAVE, no con un filtro', async () => {
    // Una empresa con un año de actividad no puede leerse entera para contar los
    // envíos de los últimos meses: la ventana va en la clave de orden.
    const dentro = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();
    const fuera = new Date(Date.now() - (proceso._interno.DIAS_EVENTOS + 30) * 24 * 3600 * 1000).toISOString();
    await sembrar('AUDITORIA_ACCESOS_TABLE', { tenantId: T, sk: `EV#${dentro}#a`, operacion: 'credencial.enlace_activacion', en: dentro });
    await sembrar('AUDITORIA_ACCESOS_TABLE', { tenantId: T, sk: `EV#${fuera}#b`, operacion: 'credencial.enlace_activacion', en: fuera });

    const r = await proceso._interno.eventosDe(T, new Date().toISOString());

    assert.equal(r.length, 1, 'la ventana no dejó fuera lo viejo: estaría leyendo la historia entera');
    assert.equal(r[0].en, dentro);

    const q = consultas.find((c) => c.tabla === process.env.AUDITORIA_ACCESOS_TABLE);
    assert.ok(q.proyeccion, 'la consulta de auditoría dejó de proyectar');
    assert.ok(!/titulares|actor|detalle/i.test(q.proyeccion), `la proyección de auditoría trae de más: ${q.proyeccion}`);
});

test('la auditoría de otra empresa no se mezcla', async () => {
    const en = new Date().toISOString();
    await sembrar('AUDITORIA_ACCESOS_TABLE', { tenantId: T, sk: `EV#${en}#a`, operacion: 'credencial.enlace_activacion', en });
    await sembrar('AUDITORIA_ACCESOS_TABLE', { tenantId: OTRA, sk: `EV#${en}#b`, operacion: 'credencial.enlace_activacion', en });

    const r = await proceso._interno.eventosDe(T, en);
    assert.equal(r.length, 1);
});

test('de las licencias solo se leen el estado y la fecha, nunca el correo ni el token', async () => {
    await sembrar('LICENCIAS_TABLE', {
        licenciaHash: 'h-1', estado: 'emitida', expiresAt: '2026-12-25T00:00:00Z',
        email: 'contacto@constructora.cl', licenciaId: 'lic-1',
    });

    const r = await proceso._interno.licencias();
    assert.equal(r.length, 1);

    const q = consultas.find((c) => c.tabla === process.env.LICENCIAS_TABLE);
    assert.ok(q.proyeccion, 'el Scan de licencias dejó de proyectar');
    assert.ok(!/email|licenciaId|token/i.test(q.proyeccion), `la proyección de licencias trae de más: ${q.proyeccion}`);
});

/* ─── La supresión ───────────────────────────────────────────────────────── */

test('solo se pregunta por la supresión de quien está pendiente y tiene correo', async () => {
    // Son GetItem uno por uno: la tabla está indexada por HMAC del correo y no hay
    // forma de listar «las suprimidas de esta empresa». Preguntar por las 301
    // personas en vez de por las pendientes es trabajo que no sirve de nada.
    const fichas = [
        { email: 'suprimida@ejemplo.cl', activacionPendiente: true },
        { email: 'sana@ejemplo.cl', activacionPendiente: true },
        { email: 'ya-entro@ejemplo.cl', passwordTemporal: false },
        { activacionPendiente: true },
    ];
    const proyeccion = proceso._interno.soloConteos(fichas);

    const { hmacCorreo } = require('../lib/cifradoCampo');
    await sembrar('CORREOS_SUPRIMIDOS_TABLE', { correoHmac: await hmacCorreo('suprimida@ejemplo.cl'), motivo: 'rebote' });

    const pedidos = [];
    const send = docClient.send;
    docClient.send = async (cmd) => {
        if (cmd.input?.TableName === process.env.CORREOS_SUPRIMIDOS_TABLE) pedidos.push(cmd.input.Key.correoHmac);
        return send(cmd);
    };
    try {
        await proceso._interno.marcarSuprimidas(fichas, proyeccion);
    } finally {
        docClient.send = send;
    }

    assert.equal(pedidos.length, 2, 'preguntó por quien ya entró o por quien no tiene correo');
    assert.equal(proyeccion[0].correoSuprimido, true);
    assert.equal(proyeccion[1].correoSuprimido, false);
});

test('si la tabla de supresión falla, la marca queda null y el agregado sigue', async () => {
    // `null` y no `false`: un false diría «esta dirección está sana», que es una
    // afirmación sobre un dato que no se pudo leer.
    const fichas = [{ email: 'alguien@ejemplo.cl', activacionPendiente: true }];
    const proyeccion = proceso._interno.soloConteos(fichas);

    const send = docClient.send;
    docClient.send = async (cmd) => {
        if (cmd.input?.TableName === process.env.CORREOS_SUPRIMIDOS_TABLE) throw new Error('DynamoDB caído');
        return send(cmd);
    };
    try {
        await proceso._interno.marcarSuprimidas(fichas, proyeccion);
    } finally {
        docClient.send = send;
    }

    assert.equal(proyeccion[0].correoSuprimido, null);
});

test('la dirección de correo no queda en la proyección ni después de preguntar', async () => {
    const fichas = [{ email: 'alguien@ejemplo.cl', activacionPendiente: true }];
    const proyeccion = proceso._interno.soloConteos(fichas);
    await proceso._interno.marcarSuprimidas(fichas, proyeccion);

    assert.ok(!JSON.stringify(proyeccion).includes('@'), 'la consulta de supresión dejó la dirección en la proyección');
});
