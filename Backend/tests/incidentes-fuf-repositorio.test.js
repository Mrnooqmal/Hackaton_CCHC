process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';
process.env.EVIDENCIA_BUCKET = process.env.EVIDENCIA_BUCKET || 'evidencia-de-prueba';
process.env.AWS_REGION = process.env.AWS_REGION || 'us-east-1';
process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'PRUEBA_SIN_AWS';
process.env.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY || 'PRUEBA_SIN_AWS';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');

const { docClient } = require('../lib/clients/dynamodb');
const { s3Client } = require('../lib/clients/s3');
const { PersonaService } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');
const { ObraService } = require('../lib/services/ObraService');
const { eventBus } = require('../lib/events/EventBus');
const C = require('../lib/completitud');
const { definicionesOperacionPara, evaluarItem66 } = require('../lib/completitud-operacion');
const { definicionesDocumentalesPara } = require('../lib/completitud-documental');
const { definicionesPara } = require('../lib/completitud-estructura');
const { resumenDelCaso } = require('../lib/casos-servidor');
const { cargarTs } = require('./cargar-ts');
const incidentes = require('../handlers/incidents-module/handler');
const estructura = require('../handlers/estructura-module/handler');

let doble; let emitir; let consola; let enviarS3; let objetos;
let A; let B; let obraA; let obraA2; let obraB;
let gestora; let prevencionista; let trabajadora; let ajena;

beforeEach(async () => {
    doble = crearDobleTablas(DynamoDBDocumentClient.prototype, esquemas, { proyecciones: true });
    emitir = eventBus.emit;
    eventBus.emit = async () => {};
    consola = { log: console.log, error: console.error, warn: console.warn };
    console.log = () => {}; console.error = () => {}; console.warn = () => {};

    objetos = new Map();
    enviarS3 = s3Client.send;
    s3Client.send = async function simulado(cmd) {
        if (cmd.constructor.name === 'HeadObjectCommand') {
            if (!objetos.has(cmd.input.Key)) throw Object.assign(new Error('NotFound'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
            return objetos.get(cmd.input.Key);
        }
        return enviarS3.call(s3Client, cmd);
    };

    A = (await new TenantService().setup({ nombre: 'Constructora A', rutEmpresa: '76.543.210-3' })).tenantId;
    B = (await new TenantService().setup({ nombre: 'Constructora B', rutEmpresa: '77.777.777-7' })).tenantId;
    obraA = (await new ObraService().crear(A, { nombre: 'Edificio Los Robles' })).obraId;
    obraA2 = (await new ObraService().crear(A, { nombre: 'Bodega Lampa' })).obraId;
    obraB = (await new ObraService().crear(B, { nombre: 'Obra de B' })).obraId;
    const svc = new PersonaService();
    gestora = (await svc.crear(A, { obraIds: [obraA, obraA2, 'o-1', 'o-2'], rut: '12.345.678-5', nombre: 'Sara', rol: 'supervisor' })).persona.personaId;
    prevencionista = (await svc.crear(A, { obraIds: [obraA, obraA2, 'o-1', 'o-2'], rut: '9.876.543-3', nombre: 'Pedro', rol: 'prevencionista' })).persona.personaId;
    trabajadora = (await svc.crear(A, { obraIds: [obraA, obraA2, 'o-1', 'o-2'], rut: '11.111.111-1', nombre: 'Rosa', rol: 'trabajador' })).persona.personaId;
    ajena = (await svc.crear(B, { obraIds: [obraB], rut: '22.222.222-2', nombre: 'Otra', rol: 'supervisor' })).persona.personaId;
    for (const p of [gestora, prevencionista, ajena]) {
        doble.items('PERSONAS_TABLE').find((x) => x.personaId === p).estado = 'activo';
    }
});
afterEach(() => {
    mock.restoreAll();
    s3Client.send = enviarS3;
    doble.restaurar();
    eventBus.emit = emitir;
    Object.assign(console, consola);
});

const GESTION = 'incidentes.reportar,incidentes.historial';
const PREVENCION = 'incidentes.reportar,incidentes.historial,incidentes.calificar_accidente';
const SOLO_REPORTAR = 'incidentes.reportar';
const SOLO_HISTORIAL = 'incidentes.historial';
const TRABAJADOR = 'actividades.ver';
const HUELLA = Buffer.alloc(32, 7).toString('base64');

const sesion = (quien) => ({
    authorizer: { lambda: { sessionId: 's', personaId: quien.personaId, tenantId: quien.tenantId, rol: 'x', permisos: quien.permisos, credencialProvisional: 'false' } },
});
const pedir = (quien, metodo, ruta, body, query = null) => incidentes.incidentsHandler({
    rawPath: ruta, rawQueryString: query ? new URLSearchParams(query).toString() : '', headers: { host: 'api.test' }, queryStringParameters: query,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method: metodo, path: ruta, sourceIp: '200.1.2.3' }, ...sesion(quien) },
});
const como = (personaId, permisos, tenantId = A) => ({ personaId, permisos, tenantId });
const gest = () => como(gestora, GESTION);
const prev = () => como(prevencionista, PREVENCION);
const datos = (res) => JSON.parse(res.body).data;
const guardado = (id) => doble.items('INCIDENTS_TABLE').find((i) => i.incidentId === id);
const resumen = (quien, obraId) => pedir(quien, 'GET', '/incidents/casos-resumen', undefined, obraId === undefined ? null : { obraId });

const RELATO = 'Se cayó Juan Pérez desde el andamio del piso 4';
const crear = async (extra = {}, quien = gest()) => {
    const res = await pedir(quien, 'POST', '/incidents', {
        tipo: 'accidente', gravedad: 'grave', descripcion: RELATO, obraId: obraA, centroTrabajo: 'Torre A',
        trabajador: { nombre: 'Juan Pérez', rut: '17.777.777-3' }, ...extra,
    });
    assert.equal(res.statusCode, 201, res.body);
    return datos(res).incidentId;
};
const papel = (tipo) => ({ papelId: `p-${tipo}`, tipo, nombreArchivo: `${tipo}-de-Juan-Perez.pdf`, s3Key: `tenants/${A}/incidentes/x/papeles/${tipo}-x.pdf` });

test('resumen: por cada caso de la obra entrega tipo, gravedad, fecha, estado, avance, papeles y si hay informe', async () => {
    const id = await crear({ fecha: '2026-11-10' });
    guardado(id).papeles = [papel('diat')];
    const res = await resumen(gest(), obraA);
    assert.equal(res.statusCode, 200, res.body);
    const lista = datos(res);
    assert.equal(lista.length, 1);
    const [c] = lista;
    assert.equal(c.incidentId, id);
    assert.equal(c.tipo, 'accidente');
    assert.equal(c.clasificacion, 'incidente');
    assert.equal(c.gravedad, 'grave');
    assert.equal(c.fecha, '2026-11-10');
    assert.equal(c.estado, 'abierto');
    assert.equal(c.clasificado, false);
    assert.equal(c.informeInvestigacion, false);
    assert.deepEqual(c.requeridos.map((p) => [p.clave, p.cumplido]), [
        ['diat', true], ['informe_investigacion', false], ['plan_medidas', false], ['constancia_aviso_autoridad', false],
    ]);
    assert.deepEqual(c.avance, { cumplidos: 1, total: 4, porcentaje: 25 });
    assert.equal(JSON.parse(res.body).total, 1);
});

test('resumen: un caso cerrado sale como cerrado y un informe subido se refleja', async () => {
    const id = await crear({ gravedad: 'leve' });
    const g = guardado(id);
    g.papeles = [papel('informe_investigacion')];
    g.estado = 'cerrado';
    const [c] = datos(await resumen(gest(), obraA));
    assert.equal(c.estado, 'cerrado');
    assert.equal(c.informeInvestigacion, true);
});

test('resumen: no trae nombres, RUT, relato, papeles, nombres de archivo ni claves de S3', async () => {
    const id = await crear();
    guardado(id).papeles = [papel('diat'), papel('informe_investigacion')];
    guardado(id).evidencias = [`tenants/${A}/incidentes/${id}/0b6f1c2e-3d4a-4b5c-8d9e-0f1a2b3c4d5e.jpg`];
    const res = await resumen(gest(), obraA);
    for (const prohibido of ['Juan', 'Pérez', 'Perez', '17.777', RELATO, 'Torre A', 'papeles', 'nombreArchivo', 's3Key', 'tenants/', '.pdf', 'evidencias', 'descripcion', 'trabajador', 'reportadoPor', 'huella']) {
        assert.ok(!res.body.includes(prohibido), `no debe contener «${prohibido}»`);
    }
    assert.deepEqual(Object.keys(datos(res)[0]).sort(), [
        'anonimizadoEl', 'avance', 'clasificacion', 'clasificado', 'createdAt', 'estado', 'fecha', 'gravedad', 'hora', 'incidentId',
        'informeInvestigacion', 'requeridos', 'tipo',
    ]);
    for (const p of datos(res)[0].requeridos) assert.deepEqual(Object.keys(p).sort(), ['cumplido', 'clave', 'etiqueta'].sort());
});

test('resumen: filtra por obra y deja fuera los casos de otra empresa', async () => {
    const enA = await crear();
    const enA2 = await crear({ obraId: obraA2 });
    await docClient.send(new PutCommand({ TableName: 'INCIDENTS_TABLE', Item: {
        incidentId: 'ajeno-1', tenantId: B, obraId: obraA, tipo: 'accidente', gravedad: 'fatal', fecha: '2026-11-01', estado: 'reportado',
    } }));
    const deB = await crear({ obraId: obraB }, como(ajena, GESTION, B));

    const idsA = datos(await resumen(gest(), obraA)).map((c) => c.incidentId);
    assert.deepEqual(idsA, [enA]);
    assert.deepEqual(datos(await resumen(gest(), obraA2)).map((c) => c.incidentId), [enA2]);
    assert.deepEqual(datos(await resumen(como(ajena, GESTION, B), obraB)).map((c) => c.incidentId), [deB]);
});

test('resumen: una obra de otra empresa responde 404, igual que si no existiera', async () => {
    await crear();
    const ajeno = await resumen(gest(), obraB);
    assert.equal(ajeno.statusCode, 404);
    const inexistente = await resumen(gest(), 'obra-que-no-existe');
    assert.equal(inexistente.statusCode, 404);
    assert.equal(ajeno.body, inexistente.body, 'no se distingue "ajena" de "inexistente"');
    assert.equal((await resumen(como(ajena, GESTION, B), obraA)).statusCode, 404);
});

test('resumen: exige incidentes.historial; reportar o ser quien reportó no alcanza', async () => {
    await crear();
    assert.equal((await resumen(como(gestora, SOLO_REPORTAR), obraA)).statusCode, 403);
    assert.equal((await resumen(como(trabajadora, TRABAJADOR), obraA)).statusCode, 403);
    assert.equal((await resumen(como(gestora, SOLO_HISTORIAL), obraA)).statusCode, 200);
    const sinSesion = await incidentes.incidentsHandler({
        rawPath: '/incidents/casos-resumen', rawQueryString: `obraId=${obraA}`, headers: { host: 'api.test' },
        queryStringParameters: { obraId: obraA }, requestContext: { http: { method: 'GET', path: '/incidents/casos-resumen' } },
    });
    assert.equal(sinSesion.statusCode, 401);
});

test('resumen: obraId es obligatorio, y la ruta no se confunde con un id de incidente', async () => {
    const sin = await resumen(gest(), undefined);
    assert.equal(sin.statusCode, 400);
    const vacio = await resumen(gest(), '');
    assert.equal(vacio.statusCode, 400);
    const ok = await resumen(gest(), obraA);
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(datos(ok), []);
});

test('resumen: sale ordenado del caso más reciente al más antiguo', async () => {
    const viejo = await crear({ fecha: '2026-01-05' });
    const nuevo = await crear({ fecha: '2026-11-05' });
    assert.deepEqual(datos(await resumen(gest(), obraA)).map((c) => c.incidentId), [nuevo, viejo]);
});

test('resumenDelCaso: un hallazgo no lleva gravedad y un caso sin papeles requeridos no divide por cero', () => {
    const h = resumenDelCaso({ incidentId: 'h', tipo: 'condicion_subestandar', gravedad: 'leve', fecha: '2026-11-01', evidencias: ['k'] });
    assert.equal(h.clasificacion, 'hallazgo');
    assert.equal(h.gravedad, null);
    const i = resumenDelCaso({ incidentId: 'i', tipo: 'incidente', gravedad: 'leve' });
    assert.deepEqual(i.avance, { cumplidos: 0, total: 0, porcentaje: 100 });
    assert.deepEqual(i.requeridos, []);
});

const documentos = (quien, id) => pedir(quien, 'GET', `/incidents/${id}/documents`);
const FOTO = (id) => `tenants/${A}/incidentes/${id}/0b6f1c2e-3d4a-4b5c-8d9e-0f1a2b3c4d5e.jpg`;

test('papeles del caso: las fotos de evidencia llegan como enlaces firmados, sin otro dato', async () => {
    const id = await crear();
    guardado(id).evidencias = [FOTO(id)];
    const res = await documentos(como(gestora, SOLO_HISTORIAL), id);
    assert.equal(res.statusCode, 200, res.body);
    const { fotos } = datos(res);
    assert.equal(fotos.length, 1);
    assert.deepEqual(Object.keys(fotos[0]), ['url']);
    assert.match(fotos[0].url, /X-Amz-Signature=/);
    for (const prohibido of ['Juan', '17.777', RELATO, 'Torre A']) {
        assert.ok(!res.body.includes(prohibido), `no debe contener «${prohibido}»`);
    }
});

test('papeles del caso: sin incidentes.historial no entrega las fotos', async () => {
    const id = await crear();
    guardado(id).evidencias = [FOTO(id)];
    const res = await documentos(como(gestora, SOLO_REPORTAR), id);
    assert.notEqual(res.statusCode, 200);
    assert.ok(!res.body.includes('X-Amz-Signature'));
});

test('caso anonimizado: el resumen lo marca y no se entregan fotos ni papeles', async () => {
    const id = await crear();
    Object.assign(guardado(id), { anonimizadoEl: '2040-01-01T00:00:00.000Z', evidencias: [FOTO(id)], papeles: undefined });
    const [c] = datos(await resumen(gest(), obraA));
    assert.equal(c.anonimizadoEl, '2040-01-01T00:00:00.000Z');
    const res = await documentos(gest(), id);
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(datos(res).fotos, []);
    assert.deepEqual(datos(res).archivos, []);
});

const casoResumido = (incidentId, extra = {}) => ({
    incidentId, tipo: 'incidente', clasificacion: 'incidente', gravedad: 'leve', fecha: '2026-11-10', hora: null, createdAt: null,
    anonimizadoEl: null, estado: 'abierto', clasificado: true, avance: { cumplidos: 0, total: 0, porcentaje: 100 },
    requeridos: [], informeInvestigacion: false, ...extra,
});

test('carpeta del repositorio: abiertos arriba, cerrados y anonimizados abajo, más recientes primero', () => {
    const { ordenarResumenes } = cargarTs('casosDelRepositorio.ts');
    const casos = [
        casoResumido('cerrado', { estado: 'cerrado', fecha: '2026-11-28' }),
        casoResumido('abierto-viejo', { fecha: '2026-01-02' }),
        casoResumido('anonimizado', { anonimizadoEl: '2040-01-01', fecha: '2026-11-29' }),
        casoResumido('hallazgo-cerrado', { clasificacion: 'hallazgo', tipo: 'accion_subestandar', gravedad: null, estado: 'cerrado', fecha: '2026-03-01' }),
        casoResumido('abierto-tarde', { hora: '17:00' }),
        casoResumido('abierto-temprano', { hora: '08:00' }),
        casoResumido('abierto-sin-fecha', { tipo: null, fecha: null }),
    ];
    assert.deepEqual(ordenarResumenes(casos).map((c) => c.incidentId), [
        'abierto-tarde', 'abierto-temprano', 'abierto-viejo', 'abierto-sin-fecha', 'anonimizado', 'cerrado', 'hallazgo-cerrado',
    ]);
    assert.equal(casos[0].incidentId, 'cerrado');
});

test('carpeta del repositorio: filtra por clase y busca por tipo, estado y fecha sin tildes', () => {
    const { filtrarPorClase, buscarCasos, estadoDelCaso, tituloDelCaso } = cargarTs('casosDelRepositorio.ts');
    const casos = [
        casoResumido('accidente', { tipo: 'accidente', gravedad: 'grave' }),
        casoResumido('hallazgo', { clasificacion: 'hallazgo', tipo: 'condicion_subestandar', gravedad: null, estado: 'cerrado', fecha: '2026-03-01' }),
    ];
    const ids = (lista) => lista.map((c) => c.incidentId);
    assert.deepEqual(ids(filtrarPorClase(casos, 'todos')), ['accidente', 'hallazgo']);
    assert.deepEqual(ids(filtrarPorClase(casos, 'incidente')), ['accidente']);
    assert.deepEqual(ids(filtrarPorClase(casos, 'hallazgo')), ['hallazgo']);
    assert.deepEqual(ids(buscarCasos(casos, 'condicion')), ['hallazgo']);
    assert.deepEqual(ids(buscarCasos(casos, 'CERRADO')), ['hallazgo']);
    assert.deepEqual(ids(buscarCasos(casos, 'grave')), ['accidente']);
    assert.deepEqual(ids(buscarCasos(casos, '2026-03')), ['hallazgo']);
    assert.deepEqual(ids(buscarCasos(casos, 'andamio')), []);
    assert.equal(tituloDelCaso(casos[0]), 'Accidente · grave');
    assert.equal(estadoDelCaso({ ...casos[0], anonimizadoEl: '2040-01-01' }), 'Anonimizado');
});

test('carpeta del repositorio: exige el permiso, carga cada caso al desplegarlo y usa solo las rutas del módulo', () => {
    const fs = require('fs');
    const path = require('path');
    const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', '..', 'Frontend', 'src', ...p), 'utf8');
    assert.match(leer('pages', 'DocumentsRepository.tsx'), /puedeVerIncidentes[\s\S]{0,160}PERMISSIONS\.INCIDENTES_HISTORIAL/);
    assert.match(leer('components', 'repositorio', 'CasoEnRepositorio.tsx'), /\{abierto && \(/);
    for (const archivo of ['CarpetaIncidentes', 'CasoEnRepositorio', 'DocumentosDelCaso', 'ListaDeCasos']) {
        assert.doesNotMatch(leer('components', 'repositorio', `${archivo}.tsx`), /uploadsApi|documentsApi|\/uploads/, archivo);
    }
    for (const archivo of [['components', 'ListaPapeles.tsx'], ['hooks', 'usePapelesDelCaso.ts'], ['hooks', 'useCasosDeLaObra.ts']]) {
        assert.doesNotMatch(leer(...archivo), /uploadsApi|documentsApi|\/uploads/, archivo.join('/'));
    }
});

const AHORA = new Date('2026-09-10T12:00:00.000Z');
const { ESTADO_REQUISITO: E } = C;
const doc = (tipo, over = {}) => ({
    documentId: `${tipo}-${Math.random()}`, tipo, s3Key: `${tipo}.pdf`, version: 1,
    createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', asignaciones: [], ...over,
});
const ctx66 = (over = {}) => ({
    ahora: AHORA, documentos: [doc('PROCEDIMIENTO_INVESTIGACION')], organos: [], obligaciones: {}, actividades: [], obra: {}, ...over,
});
const accidente66 = (informe) => ({ tipo: 'accidente', informeInvestigacion: informe });
const evaluarObra = (c) => C.evaluarCompletitud(
    [...definicionesPara('obra'), ...definicionesDocumentalesPara('obra'), ...definicionesOperacionPara('obra')], c,
).requisitos;
const req = (reqs, item) => reqs.find((r) => r.item === item);

test('ítem 66: con accidentes sin informe queda Parcial y dice cuántos faltan', () => {
    const r = evaluarItem66(ctx66({ casos: [accidente66(false), accidente66(false), accidente66(true)] }));
    assert.equal(r.estado, E.PARCIAL);
    assert.match(r.detalle, /2 accidentes sin informe de investigación/);
    const uno = evaluarItem66(ctx66({ casos: [accidente66(false), accidente66(true)] }));
    assert.match(uno.detalle, /1 accidente sin informe de investigación/);
});

test('ítem 66: si todos los accidentes tienen su informe queda Cumplido', () => {
    const r = evaluarItem66(ctx66({ casos: [accidente66(true), accidente66(true)] }));
    assert.equal(r.estado, E.CUMPLIDO);
    assert.match(r.detalle, /2 accidentes con su informe de investigación/);
});

test('ítem 66: sin accidentes queda Cumplido como siempre; los incidentes y hallazgos no cuentan', () => {
    const base = evaluarItem66(ctx66());
    assert.equal(base.estado, E.CUMPLIDO);
    assert.match(base.detalle, /Sin accidentes registrados en la obra/);
    const solo = evaluarItem66(ctx66({ casos: [], documentos: [doc('PROCEDIMIENTO_INVESTIGACION')] }));
    assert.deepEqual(solo, base);
    const otros = evaluarItem66(ctx66({ casos: [
        { tipo: 'incidente', informeInvestigacion: false }, { tipo: 'condicion_subestandar', informeInvestigacion: false },
    ] }));
    assert.equal(otros.estado, E.CUMPLIDO);
});

test('ítem 66: sin procedimiento sigue Pendiente, con o sin accidentes', () => {
    for (const casos of [undefined, [], [accidente66(false)], [accidente66(true)]]) {
        const r = evaluarItem66(ctx66({ documentos: [], casos }));
        assert.equal(r.estado, E.PENDIENTE);
        assert.match(r.detalle, /Sin procedimiento de investigación/);
    }
});

test('ítem 66: las investigaciones del repositorio siguen contando en el detalle', () => {
    const docs = [doc('PROCEDIMIENTO_INVESTIGACION'), doc('INVESTIGACION_ACCIDENTE'), doc('INVESTIGACION_ACCIDENTE')];
    const sinCasos = evaluarItem66(ctx66({ documentos: docs }));
    assert.equal(sinCasos.estado, E.CUMPLIDO);
    assert.match(sinCasos.detalle, /2 investigaciones registradas/);
    const conFaltantes = evaluarItem66(ctx66({ documentos: docs, casos: [accidente66(false)] }));
    assert.equal(conFaltantes.estado, E.PARCIAL);
    assert.match(conFaltantes.detalle, /2 investigaciones registradas/);
    assert.match(conFaltantes.detalle, /1 accidente sin informe/);
});

test('ítem 66: si los casos no se pudieron leer (null) no se da por cumplido', () => {
    const r = evaluarItem66(ctx66({ casos: null }));
    assert.equal(r.estado, E.PARCIAL);
    assert.match(r.detalle, /No se pudieron revisar los accidentes/);
});

test('ítem 66 en el motor completo: Parcial con accidentes sin informe; el ítem 60 sigue contando Parcial como con respaldo', () => {
    const sin = evaluarObra(ctx66({ casos: [accidente66(false)] }));
    assert.equal(req(sin, 66).estado, E.PARCIAL);
    const con = evaluarObra(ctx66({ casos: [accidente66(true)] }));
    assert.equal(req(con, 66).estado, E.CUMPLIDO);
    assert.equal(req(sin, 60).estado, req(con, 60).estado);
    assert.equal(req(sin, 60).detalle, req(con, 60).detalle);
});

const completitudDe = (quien, obraId) => estructura.estructuraHandler({
    rawPath: '/estructura/completitud', headers: { host: 'api.test' },
    queryStringParameters: { ambito: 'obra', obraId },
    requestContext: { http: { method: 'GET', path: '/estructura/completitud' }, ...sesion(quien) },
});
const item66 = async (quien, obraId) => {
    const res = await completitudDe(quien, obraId);
    assert.equal(res.statusCode, 200, res.body);
    return { res, r: req(JSON.parse(res.body).data.requisitos, 66) };
};
const ponerProcedimiento = (tenantId, obraId) => docClient.send(new PutCommand({ TableName: 'DOCUMENTS_TABLE', Item: {
    documentId: `proc-${tenantId}-${obraId}`, tenantId, obraId, tipo: 'PROCEDIMIENTO_INVESTIGACION', s3Key: 'p.pdf',
    version: 1, estado: 'activo', clasificacion: 'obra', createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z',
} }));

test('el panel del FUF cuenta los accidentes de la obra sin informe, solo de esa obra y esa empresa, sin datos personales', async () => {
    await ponerProcedimiento(A, obraA);
    const prim = await crear();
    const seg = await crear();
    const tercero = await crear();
    await crear({ obraId: obraA2 });
    await crear({ obraId: obraB }, como(ajena, GESTION, B));
    await crear({ tipo: 'incidente', gravedad: 'leve' });
    guardado(tercero).papeles = [papel('informe_investigacion')];

    let { res, r } = await item66(gest(), obraA);
    assert.equal(r.estado, 'Parcial');
    assert.match(r.detalle, /2 accidentes sin informe de investigación/);
    assert.ok(!res.body.includes('Juan') && !res.body.includes(RELATO) && !res.body.includes(prim), 'ni nombres, ni relato, ni ids de caso');

    guardado(prim).papeles = [papel('informe_investigacion')];
    guardado(seg).papeles = [papel('informe_investigacion')];
    ({ r } = await item66(gest(), obraA));
    assert.equal(r.estado, 'Cumplido');
    assert.match(r.detalle, /3 accidentes con su informe de investigación/);
});

test('el panel del FUF no da por cumplido el ítem 66 si no se pueden leer los casos', async () => {
    await ponerProcedimiento(A, obraA);
    await crear();
    const delDoble = DynamoDBDocumentClient.prototype.send;
    DynamoDBDocumentClient.prototype.send = async function (cmd) {
        if (cmd.input?.TableName === 'INCIDENTS_TABLE') throw new Error('DynamoDB no responde');
        return delDoble.call(this, cmd);
    };
    try {
        const { r } = await item66(gest(), obraA);
        assert.equal(r.estado, 'Parcial');
        assert.match(r.detalle, /No se pudieron revisar/);
    } finally {
        DynamoDBDocumentClient.prototype.send = delDoble;
    }
});

test('el panel del FUF cuenta los accidentes de TODAS las páginas de la consulta (la misma lectura que el listado de casos)', async () => {
    await ponerProcedimiento(A, obraA);
    for (let n = 0; n < 5; n++) await crear();
    const delDoble = DynamoDBDocumentClient.prototype.send;
    let consultas = 0;
    DynamoDBDocumentClient.prototype.send = async function (cmd) {
        if (cmd.constructor.name === 'QueryCommand' && cmd.input?.TableName === 'INCIDENTS_TABLE' && cmd.input.IndexName === 'tenantId-fecha-index') {
            const todo = (await delDoble.call(this, cmd)).Items;
            const desde = cmd.input.ExclusiveStartKey?.desde || 0;
            consultas += 1;
            return { Items: todo.slice(desde, desde + 2), LastEvaluatedKey: desde + 2 < todo.length ? { desde: desde + 2 } : undefined };
        }
        return delDoble.call(this, cmd);
    };
    try {
        const { r } = await item66(gest(), obraA);
        assert.equal(r.estado, 'Parcial');
        assert.match(r.detalle, /5 accidentes sin informe de investigación/);
        assert.ok(consultas >= 3, `se siguieron las páginas (${consultas} consultas)`);
    } finally {
        DynamoDBDocumentClient.prototype.send = delDoble;
    }
});

const triaje = (id, body, quien = prev()) => pedir(quien, 'PUT', `/incidents/${id}/triaje`, body);

test('calificar-accidente: si el caso ya estaba clasificado, la clasificación guardada también pasa a accidente y queda la anterior', async () => {
    const id = await crear({ tipo: 'incidente', gravedad: 'leve' });
    assert.equal((await triaje(id, { tipo: 'incidente', gravedad: 'leve', danoMayor: true, granSusto: false })).statusCode, 200);
    assert.equal(guardado(id).altoPotencial, true);

    const res = await pedir(prev(), 'PUT', `/incidents/${id}/calificar-accidente`, {});
    assert.equal(res.statusCode, 200, res.body);
    const g = guardado(id);
    assert.equal(g.tipo, 'accidente');
    assert.equal(g.clasificacion, 'incidente');
    assert.equal(g.triaje.tipo, 'accidente', 'triaje y tipo dicen lo mismo');
    assert.equal(g.triaje.clasificacion, 'incidente');
    assert.equal(g.triaje.gravedad, 'leve');
    assert.equal(g.triaje.danoMayor, null);
    assert.equal(g.altoPotencial, false, 'un accidente no es "de alto potencial"');
    assert.equal(g.triaje.clasificadoPor, prevencionista);
    assert.equal(g.triaje.anteriores.at(-1).tipo, 'incidente', 'la clasificación anterior queda en el historial');
    assert.equal(g.triaje.anteriores.at(-1).danoMayor, true);
    assert.ok(!res.body.includes('"papeles":'));
    const [c] = datos(await resumen(gest(), obraA));
    assert.equal(c.tipo, 'accidente');
    assert.deepEqual(c.requeridos.map((p) => p.clave).slice(0, 2), ['diat', 'informe_investigacion']);
});

test('calificar-accidente: un hallazgo clasificado conserva una gravedad válida; uno sin clasificar solo cambia el tipo', async () => {
    const id = await crear({ tipo: 'incidente', gravedad: 'grave' });
    assert.equal((await triaje(id, { tipo: 'incidente', gravedad: 'grave', danoMayor: false, granSusto: false })).statusCode, 200);
    await pedir(prev(), 'PUT', `/incidents/${id}/calificar-accidente`, {});
    assert.equal(guardado(id).triaje.gravedad, 'grave');

    const sinClasificar = await crear({ tipo: 'incidente', gravedad: 'leve' });
    assert.equal((await pedir(prev(), 'PUT', `/incidents/${sinClasificar}/calificar-accidente`, {})).statusCode, 200);
    const g = guardado(sinClasificar);
    assert.equal(g.tipo, 'accidente');
    assert.equal(g.triaje, undefined, 'no se inventa una clasificación que nadie hizo');
});

test('calificar-accidente: sigue exigiendo el permiso y no toca un caso cerrado', async () => {
    const id = await crear({ tipo: 'incidente', gravedad: 'leve' });
    assert.equal((await pedir(gest(), 'PUT', `/incidents/${id}/calificar-accidente`, {})).statusCode, 403);
    guardado(id).estado = 'cerrado';
    assert.equal((await pedir(prev(), 'PUT', `/incidents/${id}/calificar-accidente`, {})).statusCode, 409);
    assert.equal(guardado(id).tipo, 'incidente');
});

test('PUT /incidents/{id} rechaza `evidencias` y no toca la lista; lo demás se sigue editando', async () => {
    const id = await crear();
    const clave = `tenants/${A}/incidentes/${id}/0b6f1c2e-3d4a-4b5c-8d9e-0f1a2b3c4d5e.jpg`;
    objetos.set(clave, { ContentType: 'image/jpeg', ContentLength: 2048 });
    const adj = await pedir(gest(), 'POST', `/incidents/${id}/evidencias`, { evidencias: [clave] });
    assert.equal(adj.statusCode, 200, adj.body);

    for (const evidencias of [[`tenants/${B}/incidentes/otro/foto.jpg`], [], 'x']) {
        const res = await pedir(gest(), 'PUT', `/incidents/${id}`, { evidencias });
        assert.equal(res.statusCode, 400, JSON.stringify(evidencias));
        assert.match(JSON.parse(res.body).error, /POST \/incidents\/\{id\}\/evidencias/);
    }
    assert.deepEqual(guardado(id).evidencias, [clave], 'la lista quedó como estaba');

    const ok = await pedir(gest(), 'PUT', `/incidents/${id}`, { diasPerdidos: 4 });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(guardado(id).diasPerdidos, 4);
    assert.deepEqual(guardado(id).evidencias, [clave]);
});

const fijarReloj = (iso) => mock.method(Date, 'now', () => new Date(iso).getTime());
test('las medidas vencidas de una obra se miden contra el día de Chile', async () => {
    const { IncidentsRepository } = require('../handlers/incidents-module/incidents.repository');
    const id = await crear();
    guardado(id).medidasCorrectivas = [{ numero: 1, medida: 'x', estado: 'pendiente', fechaMaxEjecucion: '2026-11-22' }];
    const repo = new IncidentsRepository();
    fijarReloj('2026-11-23T01:30:00.000Z');
    assert.equal((await repo.getMedidasByObra(A, obraA)).resumen.vencidas, 0);
    fijarReloj('2026-11-23T04:30:00.000Z');
    assert.equal((await repo.getMedidasByObra(A, obraA)).resumen.vencidas, 1);
});
