process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { PutCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');

const { docClient } = require('../lib/clients/dynamodb');
const { TenantService } = require('../lib/services/TenantService');
const { PersonaService } = require('../lib/services/PersonaService');
const { buildDefaultCargoCatalog } = require('../lib/ds44');
const { crearDobleCola } = require('./doble-cola');
const { crearDobleS3 } = require('./doble-s3');
const personas = require('../handlers/personas-module/handler');

let doble;
let cola;
let s3;
let paginas;
let T;
let adminId;

const dv = (n) => { let t = 0, m = 2; for (const d of String(n).split('').reverse()) { t += Number(d) * m; m = m === 7 ? 2 : m + 1; } const r = 11 - (t % 11); return r === 11 ? '0' : r === 10 ? 'K' : String(r); };
const rut = (n) => `${n}-${dv(n)}`;

const paginar = (tamano, si) => {
    const enviar = docClient.send;
    const lecturas = [];
    docClient.send = async function paginado(cmd) {
        if (cmd.constructor.name !== 'QueryCommand' || !si(cmd.input)) return enviar.call(docClient, cmd);
        const { ExclusiveStartKey, ...resto } = cmd.input;
        const desde = ExclusiveStartKey?.pagina || 0;
        if (!desde) lecturas.push(resto);
        const r = await enviar.call(docClient, new QueryCommand(resto));
        const items = (r.Items || []).slice(desde, desde + tamano);
        const siguiente = desde + tamano < (r.Items || []).length ? { LastEvaluatedKey: { pagina: desde + tamano } } : {};
        return { ...r, Items: items, Count: items.length, ...siguiente };
    };
    return { lecturas, restaurar: () => { docClient.send = enviar; } };
};

const esListaDeDocumentos = (input) => input.TableName === 'DOCUMENTS_TABLE' && input.IndexName === 'tenantId-index';
const esListaDePersonas = (input) => input.TableName === 'PERSONAS_TABLE' && !input.IndexName;

const documentosDe = (personaId) => doble.items('DOCUMENTS_TABLE')
    .filter((d) => (d.asignaciones || []).some((a) => a.personaId === personaId));

const relleno = async (n) => {
    for (let i = 0; i < n; i++) {
        await docClient.send(new PutCommand({ TableName: 'DOCUMENTS_TABLE', Item: {
            documentId: `relleno-${i}`, tenantId: T, obraId: 'o-1', clasificacion: 'diario', tipo: 'OTRO', estado: 'activo',
            asignaciones: [{ personaId: `otra-${i}`, estado: 'pendiente' }],
        } }));
    }
};

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    cola = crearDobleCola();
    s3 = crearDobleS3();
    paginas = null;
    T = (await new TenantService().setup({ nombre: 'Constructora Tanda', rutEmpresa: '76.543.210-3' })).tenantId;
    adminId = (await new PersonaService().crear(T, { rut: '9.876.543-3', nombre: 'Ana', rol: 'admin', email: 'ana@ejemplo.cl', password: 'clave-larga-1' })).persona.personaId;
    const plantilla = { fileKey: `tenants/${T}/documentos/plantilla.pdf`, nombre: 'plantilla.pdf' };
    const cargos = buildDefaultCargoCatalog().map((c) => ({
        ...c, kit: c.kit.map((it) => (it.alcancePlantilla === 'tenant' ? { ...it, plantilla } : it)),
    }));
    await new TenantService().updateConfig(T, { reglas: { cargos } });
    await docClient.send(new PutCommand({ TableName: 'OBRAS_TABLE', Item: { PK: `TENANT#${T}`, SK: 'OBRA#o-1', obraId: 'o-1', tenantId: T, nombre: 'Edificio Norte', codigo: 'NORTE' } }));
});
afterEach(() => { paginas?.restaurar(); s3.restaurar(); cola.restaurar(); doble.restaurar(); });

const pedir = async (metodo, ruta, cuerpo) => {
    const r = await personas.personasHandler({
        requestContext: { http: { method: metodo }, authorizer: { lambda: { sessionId: 's', personaId: adminId, tenantId: T, rol: 'admin', permisos: 'personas.crear,personas.ver' } } },
        rawPath: ruta, body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    return { status: r.statusCode, data: JSON.parse(r.body).data, cuerpo: r.body };
};

const fila = (n, extra = {}) => ({
    filaExcel: n, rut: rut(45_000_000 + n), nombre: `Persona ${n}`, apellidoPaterno: 'Tanda',
    rol: 'Persona trabajadora', cargo: 'Carpintero', obra: 'NORTE', ...extra,
});

const creadas = () => doble.items('PERSONAS_TABLE').filter((p) => p.rol === 'trabajador');

test('la lista de documentos se pide entera: quien ya tiene el Reglamento en una página posterior no lo recibe de nuevo', async () => {
    const persona = (await new PersonaService().crear(T, { rut: rut(45_100_000), nombre: 'Rosa', rol: 'Persona trabajadora' })).persona;
    await relleno(7);
    await personas.ensureCompanyDocsForPersona({ tenantId: T, persona, solicitante: null });
    const primera = documentosDe(persona.personaId).map((d) => d.tipo).sort();
    assert.deepEqual(primera, ['POLITICA_SSO', 'REGLAMENTO_INTERNO']);

    paginas = paginar(3, esListaDeDocumentos);
    await personas.ensureCompanyDocsForPersona({ tenantId: T, persona, solicitante: null });
    assert.deepEqual(documentosDe(persona.personaId).map((d) => d.tipo).sort(), primera, 'no se duplican');
});

test('una tanda de la carga lee la lista de documentos de la empresa una vez, no una o dos por fila', async () => {
    const r = await pedir('POST', '/personas/carga-masiva/confirmar', { filas: [2, 3, 4, 5, 6].map((n) => fila(n)) });
    assert.equal(r.status, 202, r.cuerpo);
    paginas = paginar(4, esListaDeDocumentos);
    await cola.drenar();

    assert.equal(creadas().length, 5);
    assert.equal(paginas.lecturas.length, 1, `se leyó la lista ${paginas.lecturas.length} veces`);
    for (const p of creadas()) {
        const tipos = documentosDe(p.personaId).map((d) => `${d.obraId || 'empresa'}|${d.tipo}`);
        assert.equal(new Set(tipos).size, tipos.length, `${p.nombre} tiene documentos repetidos`);
        assert.ok(tipos.includes('empresa|REGLAMENTO_INTERNO') && tipos.includes('empresa|POLITICA_SSO'), `${p.nombre} sin documentos de empresa`);
        assert.ok(tipos.some((t) => t.startsWith('o-1|')), `${p.nombre} sin su kit de obra`);
    }
});

test('cada tanda vuelve a leer la lista: lo que creó la anterior se ve y un reintento no duplica', async () => {
    const persona = (await new PersonaService().crear(T, { rut: rut(45_200_000), nombre: 'Luis', rol: 'Persona trabajadora', cargo: 'CARPINTERO', obraIds: ['o-1'] })).persona;
    paginas = paginar(5, esListaDeDocumentos);

    await personas.dependenciasCarga().despuesDeCrear({ tenantId: T, persona });
    const antes = documentosDe(persona.personaId).length;
    assert.ok(antes > 2);

    await personas.dependenciasCarga().despuesDeCrear({ tenantId: T, persona });
    assert.equal(paginas.lecturas.length, 2, 'una lectura por tanda');
    assert.equal(documentosDe(persona.personaId).length, antes, 'el reintento en otra tanda no duplica');
});

test('dentro de una misma tanda, la lista se lee una sola vez aunque pasen varias personas', async () => {
    const deps = personas.dependenciasCarga();
    paginas = paginar(5, esListaDeDocumentos);
    for (const n of [1, 2, 3]) {
        const persona = (await new PersonaService().crear(T, { rut: rut(45_300_000 + n), nombre: `P${n}`, rol: 'Persona trabajadora', cargo: 'CARPINTERO', obraIds: ['o-1'] })).persona;
        await deps.despuesDeCrear({ tenantId: T, persona });
    }
    assert.equal(paginas.lecturas.length, 1);
});

test('si la lectura de la tanda falla, la fila se reintenta en vez de crear documentos sin saber cuáles ya tiene', async () => {
    const persona = (await new PersonaService().crear(T, { rut: rut(45_400_000), nombre: 'Eva', rol: 'Persona trabajadora' })).persona;
    const enviar = docClient.send;
    docClient.send = async function fallando(cmd) {
        if (cmd.constructor.name === 'QueryCommand' && esListaDeDocumentos(cmd.input)) throw Object.assign(new Error('DynamoDB no disponible'), { name: 'InternalServerError' });
        return enviar.call(docClient, cmd);
    };
    try {
        await assert.rejects(personas.dependenciasCarga().despuesDeCrear({ tenantId: T, persona }), /no disponible/);
    } finally {
        docClient.send = enviar;
    }
    assert.equal(documentosDe(persona.personaId).length, 0);
});

test('el listado de personas de la empresa trae todas las páginas, y la carga detecta un RUT que ya está en una página posterior', async () => {
    for (let n = 1; n <= 6; n++) await new PersonaService().crear(T, { rut: rut(45_500_000 + n), nombre: `Q${n}`, rol: 'Persona trabajadora' });
    paginas = paginar(2, esListaDePersonas);
    const lista = await new PersonaService().listByTenant(T);
    assert.equal(lista.length, 7);

    const r = await pedir('POST', '/personas/carga-masiva/confirmar', { filas: [fila(2, { rut: rut(45_500_006) })] });
    assert.equal(r.status, 202, r.cuerpo);
    paginas.restaurar();
    paginas = null;
    const estado = (await pedir('GET', `/personas/cargas/${r.data.cargaId}`)).data;
    assert.equal(estado.fallidas, 0);
    assert.equal(estado.omitidas, 1);
    assert.match(estado.filasOmitidas[0].motivo, /Ya existe en la empresa/);
});

test('el trabajador arma la lectura por tanda: una fila que se reintenta en la tanda siguiente ve sus documentos y no los duplica', async () => {
    const r = await pedir('POST', '/personas/carga-masiva/confirmar', { filas: [fila(2)] });
    assert.equal(r.status, 202, r.cuerpo);
    paginas = paginar(4, esListaDeDocumentos);
    const enviar = docClient.send;
    let quedan = 1;
    docClient.send = async function unaVezFalla(cmd) {
        if (quedan > 0 && cmd.constructor.name === 'TransactWriteCommand') {
            quedan--;
            throw Object.assign(new Error('DynamoDB no disponible'), { name: 'InternalServerError' });
        }
        return enviar.call(docClient, cmd);
    };
    try {
        await cola.drenar();
    } finally {
        docClient.send = enviar;
    }
    const [p] = creadas();
    const tipos = documentosDe(p.personaId).map((d) => `${d.obraId || 'empresa'}|${d.tipo}`);
    assert.equal(new Set(tipos).size, tipos.length, 'documentos repetidos tras el reintento');
    assert.equal(paginas.lecturas.length, 2, 'una lectura en cada tanda');
});

test('al cambiar la plantilla del Reglamento, el cambio llega también a los documentos de páginas posteriores', async () => {
    const persona = (await new PersonaService().crear(T, { rut: rut(45_600_000), nombre: 'Iris', rol: 'Persona trabajadora' })).persona;
    await relleno(7);
    await personas.ensureCompanyDocsForPersona({ tenantId: T, persona, solicitante: null });
    const oldCargos = (await new TenantService().getById(T)).reglas.cargos;
    const nueva = { fileKey: `tenants/${T}/documentos/reglamento-2027.pdf`, nombre: 'reglamento-2027.pdf' };
    const newCargos = oldCargos.map((c) => ({ ...c, kit: c.kit.map((it) => (it.tipo === 'REGLAMENTO_INTERNO' ? { ...it, plantilla: nueva } : it)) }));

    paginas = paginar(3, esListaDeDocumentos);
    await personas.syncPlantillasToWorkers({ tenantId: T, oldCargos, newCargos });

    const reglamentos = documentosDe(persona.personaId).filter((d) => d.tipo === 'REGLAMENTO_INTERNO');
    assert.equal(reglamentos.length, 1);
    assert.equal(reglamentos[0].s3Key, nueva.fileKey);
});

const conflicto = () => Object.assign(new Error('Transaction cancelled'), {
    name: 'TransactionCanceledException',
    CancellationReasons: [{ Code: 'None' }, { Code: 'TransactionConflict' }, { Code: 'None' }],
});

const conConflictos = async (n, accion) => {
    const enviar = docClient.send;
    let quedan = n;
    docClient.send = async function enConflicto(cmd) {
        if (quedan > 0 && cmd.constructor.name === 'TransactWriteCommand') { quedan--; throw conflicto(); }
        return enviar.call(docClient, cmd);
    };
    try { return await accion(); } finally { docClient.send = enviar; }
};

test('un choque con otra fila al contarse se reintenta en el momento: la fila no vuelve a la cola ni espera seis minutos', async () => {
    const r = await pedir('POST', '/personas/carga-masiva/confirmar', { filas: [fila(2)] });
    assert.equal(r.status, 202, r.cuerpo);
    const handler = require('../handlers/cola/trabajador').handler;
    const [m] = cola.colas.cargas.splice(0);
    const salida = await conConflictos(3, () => handler({ Records: [{ messageId: m.messageId, body: m.body, attributes: { ApproximateReceiveCount: '1' } }] }));
    assert.deepEqual(salida.batchItemFailures, [], 'la fila no se devuelve a la cola');
    const e = (await pedir('GET', `/personas/cargas/${r.data.cargaId}`)).data;
    assert.deepEqual([e.procesadas, e.creadas, e.fallidas], [1, 1, 0]);
});

test('si el choque no cede, la fila se libera y la cola la reintenta, contada una sola vez', async () => {
    const r = await pedir('POST', '/personas/carga-masiva/confirmar', { filas: [fila(2)] });
    assert.equal(r.status, 202, r.cuerpo);
    const handler = require('../handlers/cola/trabajador').handler;
    const [m] = cola.colas.cargas.splice(0);
    const salida = await conConflictos(8, () => handler({ Records: [{ messageId: m.messageId, body: m.body, attributes: { ApproximateReceiveCount: '1' } }] }));
    assert.deepEqual(salida.batchItemFailures, [{ itemIdentifier: m.messageId }], 'tras ocho choques la fila vuelve a la cola');
    m.recibos = 1;
    cola.colas.cargas.push(m);
    await cola.drenar();
    const e = (await pedir('GET', `/personas/cargas/${r.data.cargaId}`)).data;
    assert.deepEqual([e.procesadas, e.creadas, e.fallidas], [1, 1, 0]);
    assert.equal(creadas().length, 1);
});
