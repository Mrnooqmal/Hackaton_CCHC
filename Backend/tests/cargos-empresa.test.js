// Los cargos de la empresa: un cargo propio, duplicado o renombrado recibe SU
// kit, y ninguno (de fábrica o propio) se elimina mientras alguien lo tenga.

process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');

const { docClient } = require('../lib/clients/dynamodb');
const { TenantService } = require('../lib/services/TenantService');
const { PersonaService } = require('../lib/services/PersonaService');
const { eventBus } = require('../lib/events/EventBus');
const ds44 = require('../lib/ds44');
const { RegistroService } = require('../lib/services/RegistroService');
const { exportarTitular } = require('../handlers/gobernanza/exportar');
const { crearDobleCola } = require('./doble-cola');
const { crearDobleS3 } = require('./doble-s3');
const { cargarTs } = require('./cargar-ts');
const empresas = require('../handlers/tenants-module/handler');
const personas = require('../handlers/personas-module/handler');

const front = cargarTs('ds44.ts');
const { computeOnboardingSummary } = cargarTs('onboardingObra.ts');
const { revalidar } = cargarTs('cargaMasivaLote.ts');

const item = (key, archivo) => ({
    key, tipo: key, titulo: key, naturaleza: 'procedimiento_corporativo', alcancePlantilla: 'tenant', accion: 'DIFUSION_FIRMA',
    ...(archivo ? { plantilla: { fileKey: archivo, nombre: 'p.pdf' } } : {}),
});
const fabrica = (codigo) => ds44.buildDefaultCargoCatalog().find((c) => c.codigo === codigo);

let doble; let s3; let cola; let emitir; let consolaError; let T; let admin;
const archivo = (n) => `tenants/${T}/plantillas/${n}.pdf`;
/** Renombró uno de fábrica, creó dos, duplicó uno y conserva otros tres. */
const catalogo = () => [
    { ...fabrica('JORNAL_ASEO'), label: 'Enfierrador', kit: [item('PTS_ENFIERRADURA', archivo('enfierradura'))] },
    { codigo: 'GASFITER', label: 'Gásfiter', kit: [item('PTS_AGUA', archivo('agua'))] },
    { codigo: 'RIGGER', label: 'Rigger', kit: [item('PTS_IZAJE', archivo('izaje'))] },
    { codigo: 'CARPINTERO_COPIA', label: 'Carpintero de moldaje', kit: [item('PTS_MOLDAJE', archivo('moldaje'))] },
    { ...fabrica('CARPINTERO'), kit: [item('PTS_MADERA', archivo('madera'))] },
    { ...fabrica('ALBANIL'), kit: [item('PTS_ALBANIL')] },
    { ...fabrica('OTRO'), kit: [item('PTS_OTRO', archivo('otro'))] },
];

const RUTS = ['11.111.111-1', '12.345.678-5', '15.555.555-6', '16.666.666-K', '22.222.222-2'];
const crear = async (n, extra) => (await new PersonaService().crear(T, { rut: RUTS[n], nombre: `Persona ${n}`, rol: 'trabajador', ...extra })).persona;
const llamar = async (handler, metodo, ruta, { cuerpo, query = null, permisos = 'empresa.cargos,cargos.gestionar,personas.crear,personas.ver,obras.asignar_personas' } = {}) => {
    const r = await handler({
        rawPath: ruta, queryStringParameters: query, headers: {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        requestContext: { http: { method: metodo, path: ruta, sourceIp: '200.1.2.3' }, authorizer: { lambda: { sessionId: 's', personaId: admin, tenantId: T, rol: 'admin', permisos } } },
    });
    return { status: r.statusCode, ...JSON.parse(r.body) };
};
const guardar = (cargos) => llamar(empresas.tenantsHandler, 'PUT', `/tenants/${T}/cargos`, { cuerpo: { cargos } });
const leer = (query) => llamar(empresas.tenantsHandler, 'GET', `/tenants/${T}/cargos`, { query });
const asignar = (id, cargos) => llamar(personas.personasHandler, 'POST', `/personas/${id}/asignaciones`, { cuerpo: { obraId: 'o-1', cargos } });
const documentos = (id) => doble.items('DOCUMENTS_TABLE').filter((d) => d.asignaciones?.[0]?.personaId === id);
const activos = (id) => documentos(id).filter((d) => d.estado === 'activo').map((d) => d.kitItemKey).sort();

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    s3 = crearDobleS3();
    cola = crearDobleCola();
    emitir = eventBus.emit;
    eventBus.emit = async () => {};
    consolaError = console.error;
    T = (await new TenantService().setup({ nombre: 'Constructora Cargos', rutEmpresa: '76.543.210-3' })).tenantId;
    admin = (await new PersonaService().crear(T, { rut: '9.876.543-3', nombre: 'Ana', rol: 'admin', email: 'ana@ejemplo.cl', password: 'clave-larga-1' })).persona.personaId;
    await docClient.send(new PutCommand({ TableName: 'OBRAS_TABLE', Item: { PK: `TENANT#${T}`, SK: 'OBRA#o-1', obraId: 'o-1', tenantId: T, nombre: 'Edificio Norte', codigo: 'NORTE' } }));
    const r = await guardar([...catalogo(), ...ds44.buildDefaultCargoCatalog().filter((c) => !catalogo().some((x) => x.codigo === c.codigo))]);
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal((await guardar(catalogo())).status, 200, 'los de fábrica que nadie usa se pueden eliminar');
});
afterEach(() => {
    console.error = consolaError;
    eventBus.emit = emitir;
    cola.restaurar();
    s3.restaurar();
    doble.restaurar();
});

test('backend y frontend resuelven igual cada cargo, por código o por nombre', () => {
    const casos = [
        ['GASFITER', 'GASFITER'], ['gasfiter', 'GASFITER'], ['  Gásfiter ', 'GASFITER'],
        ['CARPINTERO_COPIA', 'CARPINTERO_COPIA'], ['Carpintero de moldaje', 'CARPINTERO_COPIA'],
        ['JORNAL_ASEO', 'JORNAL_ASEO'], ['Enfierrador', 'JORNAL_ASEO'],
        ['Albañil', 'ALBANIL'], ['albanil', 'ALBANIL'],
        ['Carpintero de seguridad', 'CARPINTERO'],
        // Ese cargo ahora es «Enfierrador»: no se adivina por su nombre de fábrica.
        ['Jornal de aseo y acarreo', null],
        // Eliminado, desconocido o vacío.
        ['SOLDADOR', null], ['Astronauta', null], ['', null], [null, null],
    ];
    for (const [entrada, esperado] of casos) {
        assert.equal(ds44.resolverCargo(entrada, catalogo()), esperado, `backend: ${entrada}`);
        assert.equal(front.resolverCargo(entrada, catalogo()), esperado, `frontend: ${entrada}`);
        assert.equal(ds44.normalizeCargoCodigo(entrada, catalogo()), front.normalizeCargoCodigo(entrada, catalogo()), `normalizado: ${entrada}`);
        assert.equal(ds44.avisoCargoDesconocido(entrada, catalogo()), front.avisoCargoDesconocido(entrada, catalogo()), `aviso: ${entrada}`);
    }
    for (const c of ds44.DS44_CARGOS) assert.equal(ds44.resolverCargo(c.label), c.codigo, `sin catálogo propio: ${c.label}`);
});

test('cada persona recibe el kit de su cargo, también si es propio, duplicado o renombrado', async () => {
    const casos = [['GASFITER', 'PTS_AGUA'], ['CARPINTERO_COPIA', 'PTS_MOLDAJE'], ['JORNAL_ASEO', 'PTS_ENFIERRADURA'], ['CARPINTERO', 'PTS_MADERA']];
    for (const [n, [cargo, kit]] of casos.entries()) {
        const { personaId } = await crear(n, { cargo });
        assert.equal((await asignar(personaId, [cargo])).status, 200);
        assert.deepEqual(activos(personaId), [kit], cargo);
        assert.deepEqual(documentos(personaId)[0].cargosOrigen, [cargo]);
        const resumen = computeOnboardingSummary({
            trabajadores: [{ personaId, nombre: 'X', rol: 'trabajador', asignaciones: [{ obraId: 'o-1', cargos: [cargo] }] }],
            documentosPrevencion: [], obraSignatureRequests: [], actividades: [], encuestas: [], obraId: 'o-1', cargoCatalog: catalogo(),
        });
        assert.ok(JSON.stringify(resumen).includes(kit), `el avance de la obra muestra el kit de ${cargo}`);
    }
});

test('cambiar entre dos cargos propios archiva los documentos del anterior y crea los del nuevo', async () => {
    const { personaId } = await crear(0, { cargo: 'GASFITER' });
    await asignar(personaId, ['GASFITER']);
    await asignar(personaId, ['RIGGER']);
    assert.deepEqual(activos(personaId), ['PTS_IZAJE']);
    assert.equal(documentos(personaId).find((d) => d.kitItemKey === 'PTS_AGUA').estado, 'archivado');
});

test('al cambiar de cargo se recibe el IRL del nuevo, y al volver se recupera el que ya tenía', async () => {
    await guardar([['CARPINTERO', 'irl-carpintero'], ['TRAZADOR', 'irl-trazador']].map(([c, a]) => ({ ...fabrica(c), kit: [item('IRL', archivo(a))] })));
    const { personaId } = await crear(0, { cargo: 'CARPINTERO' });
    const irlActivo = () => documentos(personaId).filter((d) => d.estado === 'activo').map((d) => d.s3Key);
    await asignar(personaId, ['CARPINTERO']);
    await asignar(personaId, ['TRAZADOR']);
    assert.deepEqual(irlActivo(), [archivo('irl-trazador')]);
    await asignar(personaId, ['CARPINTERO']);
    assert.deepEqual(irlActivo(), [archivo('irl-carpintero')]);
    assert.equal(documentos(personaId).length, 2, 'no se duplica al volver');
});

test('la plantilla de un cargo propio llega solo a ese cargo, incluidos los documentos anotados antes como «Otro»', async () => {
    const gasfiter = (await crear(0, { cargo: 'GASFITER' })).personaId;
    const rigger = (await crear(1, { cargo: 'RIGGER' })).personaId;
    const otro = (await crear(2, { cargo: 'OTRO' })).personaId;
    for (const id of [gasfiter, rigger, otro]) {
        await docClient.send(new PutCommand({ TableName: 'DOCUMENTS_TABLE', Item: {
            documentId: `irl-${id}`, tenantId: T, obraId: 'o-1', clasificacion: 'diario', tipo: 'IRL', kitItemKey: 'IRL', titulo: 'IRL',
            cargosOrigen: ['OTRO'], s3Key: null, estado: 'activo', version: 1, firmas: [], asignaciones: [{ personaId: id, estado: 'pendiente' }],
        } }));
    }
    const con = (plantilla) => catalogo().map((c) => (['GASFITER', 'RIGGER', 'OTRO'].includes(c.codigo)
        ? { ...c, kit: [...c.kit, item('IRL', c.codigo === 'GASFITER' ? plantilla : null)] } : c));
    await personas.syncPlantillasToWorkers({ tenantId: T, oldCargos: con(null), newCargos: con(archivo('irl-gasfiter')) });
    const clave = (id) => doble.items('DOCUMENTS_TABLE').find((d) => d.documentId === `irl-${id}`).s3Key;
    assert.equal(clave(gasfiter), archivo('irl-gasfiter'));
    assert.equal(clave(rigger), null);
    assert.equal(clave(otro), null);
});

test('sin poder leer el catálogo no se crean documentos de otro cargo', async () => {
    const { personaId } = await crear(0, { cargo: 'GASFITER' });
    const original = TenantService.prototype.getById;
    TenantService.prototype.getById = async () => { throw new Error('sin respuesta'); };
    console.error = () => {};
    try { await asignar(personaId, ['GASFITER']); } finally { TenantService.prototype.getById = original; }
    assert.deepEqual(documentos(personaId), []);
});

test('la carga masiva guarda el cargo elegido por su nombre y avisa de los que no existen', async () => {
    const fila = (n, cargo) => ({ filaExcel: n + 2, rut: RUTS[n], nombre: `Persona ${n}`, rol: 'Persona trabajadora', cargo });
    const filas = ['Enfierrador', 'Gásfiter', 'Albañil', 'Astronauta'].map((c, n) => fila(n, c));
    const r = await llamar(personas.personasHandler, 'POST', '/personas/carga-masiva/confirmar', { cuerpo: { filas } });
    assert.equal(r.status, 202, JSON.stringify(r));
    await cola.drenar();
    const cargoDe = (n) => doble.items('PERSONAS_TABLE').find((p) => p.nombre === `Persona ${n}`).cargo || '';
    assert.deepEqual([0, 1, 2, 3].map(cargoDe), ['JORNAL_ASEO', 'GASFITER', 'ALBANIL', '']);

    const cat = { roles: [], cargos: [], obras: [], supervisores: [], catalogoCargos: catalogo() };
    const avisos = revalidar(filas.map((f) => ({ ...f, incluir: true, _origRut: f.rut, _origTenantDup: false })), cat).map((f) => f.advertencias);
    assert.deepEqual(avisos, [[], [], [], ['El cargo «Astronauta» no está entre los de la empresa: quedará sin cargo']]);
});

test('no se elimina un cargo que alguien tiene, en su ficha o solo en una obra, y el aviso dice quién y no el código', async () => {
    await crear(0, { cargo: 'JORNAL_ASEO' });
    const enObra = await crear(1, { cargo: 'CARPINTERO' });
    await new PersonaService().setAsignacionObra(T, enObra.personaId, 'o-1', ['GASFITER']);

    const sin = (...codigos) => catalogo().filter((c) => !codigos.includes(c.codigo));
    for (const [codigo, nombre, quien] of [['JORNAL_ASEO', 'Enfierrador', 'Persona 0'], ['GASFITER', 'Gásfiter', 'Persona 1'], ['CARPINTERO', 'Carpintero', 'Persona 1']]) {
        const r = await guardar(sin(codigo));
        assert.equal(r.status, 409, codigo);
        assert.ok(r.error.includes(`«${nombre}»`) && r.error.includes(quien), r.error);
        assert.ok(!r.error.includes(codigo), r.error);
    }
    assert.equal((await leer()).data.cargos.length, catalogo().length, 'no se guardó nada');
    assert.equal((await guardar(sin('RIGGER', 'OTRO'))).status, 200, 'los que nadie tiene sí');
});

test('al cambiarle el cargo a la persona, el cargo se puede eliminar y su nombre se sigue recordando', async () => {
    const { personaId } = await crear(0, { cargo: 'JORNAL_ASEO' });
    const sin = catalogo().filter((c) => c.codigo !== 'JORNAL_ASEO');
    assert.equal((await guardar(sin)).status, 409);
    await new PersonaService().actualizar(T, personaId, { cargo: 'GASFITER' });
    assert.equal((await guardar(sin)).status, 200);
    assert.equal((await leer()).data.eliminados.JORNAL_ASEO, 'Enfierrador');
    assert.equal((await guardar(catalogo())).status, 200);
    assert.equal((await leer()).data.eliminados.JORNAL_ASEO, undefined, 'si vuelve, deja de estar eliminado');
});

test('quitar a todos no se acepta: la empresa volvería a ver los de fábrica', async () => {
    const r = await guardar([]);
    assert.equal(r.status, 400);
    assert.match(r.error, /al menos un cargo/);
});

test('la ruta general de la empresa no permite saltarse la revisión de cargos', async () => {
    await llamar(empresas.tenantsHandler, 'PUT', `/tenants/${T}`, { permisos: 'empresa.identidad', cuerpo: { reglas: { cargos: [], cargosEliminados: {} } } });
    assert.equal((await leer()).data.cargos.length, catalogo().length);
});

test('quiénes tienen cada cargo se entrega solo a quien administra los cargos', async () => {
    const { personaId } = await crear(0, { cargo: 'GASFITER' });
    assert.deepEqual((await leer({ conPersonas: '1' })).data.personas, { GASFITER: [{ personaId, nombre: 'Persona 0' }] });
    assert.equal((await leer()).data.personas, undefined);
    const sinPermiso = await llamar(empresas.tenantsHandler, 'GET', `/tenants/${T}/cargos`, { query: { conPersonas: '1' }, permisos: 'actividades.ver' });
    assert.equal(sinPermiso.status, 200);
    assert.equal(sinPermiso.data.personas, undefined);
});

test('el informe de investigación y la exportación de datos dicen el nombre del cargo, también si ya se eliminó', async () => {
    const { personaId } = await crear(0, { cargo: 'JORNAL_ASEO' });
    await asignar(personaId, ['JORNAL_ASEO', 'RIGGER']);
    const reglas = (await new TenantService().getById(T)).reglas;
    const nombreCargo = ds44.nombradorDeCargos({ ...reglas, cargosEliminados: { SOLDADOR_2: 'Soldador de turno' } });

    const informe = RegistroService.construirSnapshotInvestigacion(
        { afectado: { cargo: 'JORNAL_ASEO' }, entrevistados: [{ nombre: 'Eva', cargo: 'SOLDADOR_2' }, { nombre: 'Luis' }] },
        { tenantId: T, obraId: 'o-1', generadoEn: 'x', nombreCargo },
    );
    assert.equal(informe.afectado.cargo, 'Enfierrador');
    assert.deepEqual(informe.entrevistados, [{ nombre: 'Eva', cargo: 'Soldador de turno' }, { nombre: 'Luis' }]);

    const { datos } = (await exportarTitular(T, await new PersonaService().getById(personaId))).secciones.ficha;
    assert.equal(datos.cargo, 'Enfierrador');
    assert.deepEqual(datos.asignaciones[0].cargos, ['Enfierrador', 'Rigger']);
});
