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
                ['createdAt', 'fecha', 'tipo', 'gravedad', 'diasPerdidos', 'anuladoEl', 'noCorrespondeEl'].includes(campo),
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

test('al calculo solo pasan cuatro campos de cada persona, nunca la ficha', () => {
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

    assert.deepEqual(Object.keys(reducidas[0]).sort(), ['createdAt', 'estado', 'rol', 'ultimoAcceso']);
    const texto = JSON.stringify(reducidas);
    for (const prohibido of ['Juana', 'Pérez', 'cifrado', 'hmac', 'juana@ejemplo.cl',
        '1990-01-01', 'p-1', 'personaId', 'vigilanciaSalud']) {
        assert.ok(!texto.includes(prohibido), `la reducción dejó pasar "${prohibido}"`);
    }
});

test('una persona sin esos campos no inventa valores', () => {
    assert.deepEqual(proceso._interno.soloConteos([{}]),
        [{ rol: null, estado: null, createdAt: null, ultimoAcceso: null }]);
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

    assert.match(devuelve, /personas: soloConteos\(base\.personas\)/,
        'cumplimientoDe debe reducir las personas antes de devolverlas');
    assert.ok(!/personas: base\.personas\b/.test(devuelve),
        'cumplimientoDe devuelve la ficha completa de las personas');
});
