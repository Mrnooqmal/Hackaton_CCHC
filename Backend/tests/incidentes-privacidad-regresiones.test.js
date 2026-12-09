process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';
process.env.EVIDENCIA_BUCKET = process.env.EVIDENCIA_BUCKET || 'evidencia-de-prueba';
process.env.TRABAJO_BUCKET = process.env.TRABAJO_BUCKET || 'trabajo-de-prueba';
process.env.AWS_REGION = process.env.AWS_REGION || 'us-east-1';
process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'PRUEBA_SIN_AWS';
process.env.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY || 'PRUEBA_SIN_AWS';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');

const { s3Client } = require('../lib/clients/s3');
const { docClient } = require('../lib/clients/dynamodb');
const { PersonaService } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');
const { eventBus } = require('../lib/events/EventBus');
const { PERMISSIONS } = require('../lib/permissions');
const { conTraza } = require('../lib/traza-sensible');
const { hmacRut } = require('../lib/cifradoCampo');
const { planDeRetencion } = require('../lib/gobernanza/retencion');
const { contenidoDesdePlan } = require('../lib/gobernanza/lotes');
const { resumenDelCaso, evaluarCierre } = require('../lib/casos-servidor');
const { estaCerrado, siguientePaso, MAX_BYTES_FOTO } = require('../lib/casos');
const lotes = require('../handlers/gobernanza/lotes');
const incidentes = require('../handlers/incidents-module/handler');
const uploads = require('../handlers/uploads/handler');
const documentos = require('../handlers/documents/handler');
const empresas = require('../handlers/tenants-module/handler');
const personasModulo = require('../handlers/personas-module/handler');

let doble; let emitir; let consola; let enviarS3; let objetos;
let A; let B; let gestora; let prevencionista; let trabajadora; let afectada; let bloqueada; let ajena;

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
            const objeto = objetos.get(cmd.input.Key);
            if (!objeto) throw Object.assign(new Error('NotFound'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
            if (objeto === 403) throw Object.assign(new Error('Forbidden'), { name: 'Forbidden', $metadata: { httpStatusCode: 403 } });
            return objeto;
        }
        return enviarS3.call(s3Client, cmd);
    };
    A = (await new TenantService().setup({ nombre: 'Constructora A', rutEmpresa: '76.543.210-3' })).tenantId;
    B = (await new TenantService().setup({ nombre: 'Constructora B', rutEmpresa: '77.777.777-7' })).tenantId;
    const svc = new PersonaService();
    const crear = async (tenantId, rut, nombre, rol) => (await svc.crear(tenantId, { obraIds: ['o-1', 'o-2'], rut, nombre, rol, cargo: 'Enfierrador' })).persona.personaId;
    gestora = await crear(A, '12.345.678-5', 'Sara', 'supervisor');
    prevencionista = await crear(A, '9.876.543-3', 'Pedro', 'prevencionista');
    trabajadora = await crear(A, '11.111.111-1', 'Rosa', 'trabajador');
    afectada = await crear(A, '15.555.555-6', 'Ana', 'trabajador');
    bloqueada = await crear(A, '16.666.666-K', 'Luis', 'trabajador');
    ajena = await crear(B, '22.222.222-2', 'Otra', 'trabajador');
    for (const p of doble.items('PERSONAS_TABLE')) if (p.personaId) p.estado = 'activo';
    doble.items('PERSONAS_TABLE').find((p) => p.personaId === bloqueada).solicitudesBloqueo = ['s-1'];
});
afterEach(() => {
    s3Client.send = enviarS3;
    doble.restaurar();
    eventBus.emit = emitir;
    Object.assign(console, consola);
});

const GESTION = 'incidentes.reportar,incidentes.historial';
const PREVENCION = 'incidentes.reportar,incidentes.historial,incidentes.calificar_accidente';
const HUELLA = Buffer.alloc(32, 7).toString('base64');
const UUID = '0b6f1c2e-3d4a-4b5c-8d9e-0f1a2b3c4d5e';

const sesion = (personaId, permisos, tenantId) => ({
    sessionId: 's', personaId, tenantId, rol: 'x', permisos, credencialProvisional: 'false',
});
const pedir = (quien, metodo, ruta, body) => incidentes.incidentsHandler({
    rawPath: ruta, rawQueryString: '', headers: { host: 'api.test' }, queryStringParameters: null,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method: metodo, path: ruta, sourceIp: '200.1.2.3' }, authorizer: { lambda: sesion(quien.personaId, quien.permisos, A) } },
});
const ev = (permisos, { body, pathParameters, personaId = gestora, tenantId = A, metodo = 'POST', ruta = '/', query = null } = {}) => ({
    rawPath: ruta, pathParameters, queryStringParameters: query, headers: {},
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method: metodo, path: ruta }, authorizer: { lambda: sesion(personaId, permisos, tenantId) } },
});
const gest = () => ({ personaId: gestora, permisos: GESTION });
const prev = () => ({ personaId: prevencionista, permisos: PREVENCION });
const trab = () => ({ personaId: trabajadora, permisos: 'actividades.ver' });
const datos = (res) => JSON.parse(res.body).data;
const ok = (res) => { assert.ok([200, 201].includes(res.statusCode), res.body); return res; };
const guardado = (id) => doble.items('INCIDENTS_TABLE').find((i) => i.incidentId === id);
const foto = (id) => `tenants/${A}/incidentes/${id}/${UUID}.jpg`;
const subida = (clave, extra = {}) => objetos.set(clave, { ContentType: 'image/jpeg', ContentLength: 2048, ChecksumSHA256: HUELLA, VersionId: 'v1', ...extra });

const reportarHallazgo = async () => datos(ok(await pedir(trab(), 'POST', '/incidents', {
    tipo: 'condicion_subestandar', descripcion: 'Baranda suelta', obraId: 'o-1', responsableId: gestora, plazoRespuestaISO: '2027-01-10',
}))).incidentId;
const reportarIncidente = async (extra = {}) => datos(ok(await pedir(gest(), 'POST', '/incidents', {
    tipo: 'incidente', descripcion: 'Caída de material', obraId: 'o-1', ...extra,
}))).incidentId;
const subirInforme = async (id) => {
    const { s3Key } = datos(ok(await pedir(gest(), 'POST', `/incidents/${id}/documents`, { tipo: 'informe_investigacion', fileType: 'application/pdf', checksumSha256: HUELLA })));
    subida(s3Key, { ContentType: 'application/pdf' });
    ok(await pedir(gest(), 'POST', `/incidents/${id}/documents/confirmar`, { s3Key, fileName: 'informe.pdf' }));
};

const anonimizar = async () => {
    const personas = doble.items('PERSONAS_TABLE').filter((p) => p.personaId)
        .map((p) => ({ personaId: p.personaId, rutHmac: p.rutHmac, estado: 'desvinculado', fechaTerminoVinculo: '2026-01-15T00:00:00Z' }));
    const incidentesGuardados = doble.items('INCIDENTS_TABLE').filter((i) => !String(i.incidentId).endsWith('#traza'));
    const plan = planDeRetencion({ personas, registros: { INCIDENTS_TABLE: incidentesGuardados.map((i) => structuredClone(i)) }, hoy: new Date('2040-01-01T00:00:00Z') });
    const contenido = contenidoDesdePlan({ ...plan, archivos: { suprimir: [] } }, {});
    const resultado = await lotes._interno.ejecutarContenido(A, contenido);
    assert.deepEqual(resultado.errores, []);
};

test('anonimizar conserva que el caso estaba cerrado y que tenía informe, sin datos personales', async () => {
    const hallazgo = await reportarHallazgo();
    ok(await pedir(prev(), 'PUT', `/incidents/${hallazgo}/triaje`, { tipo: 'condicion_subestandar' }));
    subida(foto(hallazgo));
    ok(await pedir(trab(), 'POST', `/incidents/${hallazgo}/evidencias`, { evidencias: [foto(hallazgo)] }));
    ok(await pedir(prev(), 'PUT', `/incidents/${hallazgo}/cerrar`, { comentarioCierre: 'Reparada por Sara' }));
    const accidente = await reportarIncidente();
    ok(await pedir(prev(), 'PUT', `/incidents/${accidente}/triaje`, { tipo: 'accidente', gravedad: 'leve', afectadoPersonaId: afectada }));
    await subirInforme(accidente);

    await anonimizar();
    await anonimizar();

    for (const id of [hallazgo, accidente]) {
        const it = guardado(id);
        assert.ok(it.anonimizadoEl);
        for (const campo of ['gobernanza', 'papeles', 'investigaciones', 'cierre', 'triaje', 'trabajadorNombre']) assert.equal(it[campo], undefined, campo);
        const texto = JSON.stringify(it);
        for (const dato of [gestora, prevencionista, trabajadora, afectada, 'Sara', 'Ana', 'informe.pdf']) assert.ok(!texto.includes(dato), dato);
    }
    assert.equal(estaCerrado(guardado(hallazgo)), true);
    assert.equal(estaCerrado(guardado(accidente)), false);
    assert.equal(guardado(accidente).teniaInforme, true);
    assert.equal(resumenDelCaso(guardado(accidente)).informeInvestigacion, true);
    assert.deepEqual(resumenDelCaso(guardado(accidente)).requeridos, []);
    assert.equal(siguientePaso(guardado(accidente)).permiso, null);
    assert.equal(evaluarCierre(guardado(accidente), 'x', { conInforme: true }).estado, 409);
});

test('un caso anonimizado no admite ninguna escritura', async () => {
    const id = await reportarIncidente();
    Object.assign(guardado(id), { anonimizadoEl: '2040-01-01T00:00:00.000Z' });
    subida(foto(id));
    const antes = JSON.stringify(guardado(id));
    const pedidos = [
        ['PUT', '', { diasPerdidos: 3 }],
        ['PUT', '/triaje', { tipo: 'accidente', gravedad: 'leve' }],
        ['PUT', '/cerrar', { comentarioCierre: 'x' }],
        ['PUT', '/reabrir', { motivo: 'x' }],
        ['PUT', '/calificar-accidente', {}],
        ['PUT', '/gobernanza', { estadoCierre: 'abierto' }],
        ['PUT', '/flash-completar', { diasPerdidos: 1 }],
        ['PUT', '/medidas/1', { estado: 'completada' }],
        ['POST', '/investigations', { tipo: 'prevencionista', hallazgos: 'a', recomendaciones: 'b', medidas: ['c'] }],
        ['POST', '/evidencias', { evidencias: [foto(id)] }],
        ['POST', '/documents', { tipo: 'diat', fileType: 'application/pdf', checksumSha256: HUELLA }],
        ['POST', '/documents/confirmar', { s3Key: `tenants/${A}/incidentes/${id}/papeles/diat-${UUID}.pdf`, fileName: 'a.pdf' }],
    ];
    for (const [metodo, ruta, body] of pedidos) {
        const res = await pedir(prev(), metodo, `/incidents/${id}${ruta}`, body);
        assert.equal(res.statusCode, 409, `${metodo} ${ruta}: ${res.body}`);
    }
    assert.equal((await pedir(prev(), 'POST', '/incidents/upload-evidence', { incidentId: id, fileName: 'a.jpg', fileType: 'image/jpeg', checksumSha256: HUELLA })).statusCode, 409);
    ok(await pedir(prev(), 'POST', `/incidents/${id}/viewed`, {}));
    assert.equal(JSON.stringify(guardado(id)), antes);
});

test('una foto que no está en S3, no es imagen o pesa demasiado no se adjunta', async () => {
    const id = await reportarHallazgo();
    const adjuntar = () => pedir(trab(), 'POST', `/incidents/${id}/evidencias`, { evidencias: [foto(id)] });
    assert.equal((await adjuntar()).statusCode, 400);
    objetos.set(foto(id), 403);
    assert.equal((await adjuntar()).statusCode, 400);
    subida(foto(id), { ContentType: 'text/html' });
    assert.equal((await adjuntar()).statusCode, 400);
    subida(foto(id), { ContentLength: MAX_BYTES_FOTO + 1 });
    assert.equal((await adjuntar()).statusCode, 413);
    assert.deepEqual(guardado(id).evidencias, []);
    subida(foto(id), { ContentLength: MAX_BYTES_FOTO });
    ok(await adjuntar());
});

test('al clasificar como accidente se registra el afectado en la traza y con el HMAC de su RUT', async () => {
    const id = await reportarIncidente({ esFlash: true, descripcionBreve: 'Caída' });
    ok(await pedir(prev(), 'PUT', `/incidents/${id}/triaje`, { tipo: 'accidente', gravedad: 'leve', afectadoPersonaId: afectada }));
    const it = guardado(id);
    assert.equal(it.trabajadorNombre, 'Ana');
    assert.equal(it.afectadoRutHmac, await hmacRut('15.555.555-6'));
    assert.ok(!JSON.stringify(doble.items('INCIDENTS_TABLE')).includes('15.555.555'));
    assert.ok(!JSON.stringify(doble.items('INCIDENTS_TABLE')).includes('155555556'));
    const completo = await conTraza('INCIDENTS_TABLE', 'incidentId', it);
    assert.equal(completo.trabajador.nombre, 'Ana');
    assert.ok(completo.trabajador.rut);
    assert.equal(completo.reporteFlash.esFlash, true);
    const eventos = doble.items('AUDITORIA_ACCESOS_TABLE').filter((e) => e.operacion === 'datos.modificacion');
    assert.equal(eventos.length, 1);
    assert.deepEqual(eventos[0].titulares, [afectada]);
    assert.equal(eventos[0].recurso.id, id);
    assert.equal(datos(await pedir(prev(), 'GET', `/incidents/${id}`)).trabajador.nombre, 'Ana');
});

test('quien reportó sin historial no recibe al afectado', async () => {
    const id = await reportarHallazgo();
    ok(await pedir(prev(), 'PUT', `/incidents/${id}/triaje`, { tipo: 'accidente', gravedad: 'leve', afectadoPersonaId: afectada }));
    for (const res of [await pedir(trab(), 'GET', `/incidents/${id}`), await pedir(trab(), 'GET', '/incidents')]) {
        ok(res);
        for (const campo of ['"trabajador"', 'trabajadorNombre', 'afectadoRutHmac', '15.555.555']) assert.ok(!res.body.includes(campo), campo);
    }
});

test('el afectado tiene que ser una persona de la empresa, no bloqueada, y de un accidente', async () => {
    const id = await reportarIncidente();
    const clasificar = (extra) => pedir(prev(), 'PUT', `/incidents/${id}/triaje`, { tipo: 'accidente', gravedad: 'leve', ...extra });
    assert.equal((await clasificar({ afectadoPersonaId: ajena })).statusCode, 404);
    assert.equal((await clasificar({ afectadoPersonaId: bloqueada })).statusCode, 400);
    assert.equal((await clasificar({ tipo: 'incidente', danoMayor: false, granSusto: false, afectadoPersonaId: afectada })).statusCode, 400);
    assert.equal(guardado(id).trabajadorNombre, '');
    assert.equal(guardado(id).triaje, undefined);
});

test('el listado para elegir al afectado es mínimo aunque quien pide vea fichas y salud', async () => {
    const res = await personasModulo.personasHandler(ev('personas.ver,persona.vigilancia_salud', { metodo: 'GET', ruta: '/personas', query: { minimo: '1' } }));
    assert.equal(res.statusCode, 200, res.body);
    const lista = datos(res).personas;
    assert.ok(lista.length >= 4);
    for (const p of lista) for (const campo of Object.keys(p)) assert.ok(['personaId', 'nombre', 'apellidoPaterno', 'apellidoMaterno', 'apellido', 'cargo'].includes(campo), campo);
    assert.ok(!lista.some((p) => p.personaId === bloqueada));
});

const ponerDocumento = (documentId, extra) => docClient.send(new PutCommand({
    TableName: 'DOCUMENTS_TABLE', Item: { documentId, tenantId: A, tipo: 'OTRO', titulo: 'x', firmas: [], asignaciones: [], estado: 'activo', ...extra },
}));

const respuestasGenericas = async (fileKey, permisos) => {
    const bajar = await uploads.getDownloadUrl(ev(permisos, { body: { fileKey } }));
    const lote = datos(await uploads.getBatchDownloadUrls(ev(permisos, { body: { fileKeys: [fileKey] } })));
    return [bajar.statusCode, Boolean(lote.urls[0].downloadUrl)];
};

test('las fotos de un incidente no se entregan por las rutas genéricas, ni referenciadas por un documento', async () => {
    const clave = `tenants/${A}/incidentes/inc-1/${UUID}.jpg`;
    await ponerDocumento('d-foto', { s3Key: clave });
    assert.deepEqual(await respuestasGenericas(clave, 'incidentes.historial,repositorio.subir'), [404, false]);
    const confirmado = await uploads.confirmUpload(ev('repositorio.subir', { body: { fileKey: clave, fileName: 'a.jpg', fileType: 'image/jpeg', fileSize: 1 } }));
    assert.equal(confirmado.statusCode, 404);
    const firmado = await documentos.downloadFirmado(ev('incidentes.historial', { pathParameters: { id: 'd-foto' }, metodo: 'GET' }));
    assert.equal(firmado.statusCode, 404, firmado.body);
});

test('el informe firmado de investigación solo se entrega con incidentes.historial', async () => {
    const clave = `tenants/${A}/registros/o-1/investigaciones/d-informe.html`;
    await ponerDocumento('d-informe', { tipo: 'INVESTIGACION_ACCIDENTE', s3Key: clave });
    const bajar = (permisos) => documentos.downloadFirmado(ev(permisos, { pathParameters: { id: 'd-informe' }, metodo: 'GET' }));
    assert.deepEqual(await respuestasGenericas(clave, 'repositorio.ver'), [404, false]);
    assert.equal((await bajar('repositorio.ver')).statusCode, 404);
    assert.deepEqual(await respuestasGenericas(clave, 'incidentes.historial'), [200, true]);
    assert.equal((await bajar('incidentes.historial')).statusCode, 200);
});

test('no se crea ni se edita un documento con el archivo de otra empresa', async () => {
    const ajeno = `tenants/${B}/documentos/secreto.pdf`;
    const permisos = 'repositorio.subir';
    for (const campo of ['s3Key', 'archivoUrl']) {
        const res = await documentos.create(ev(permisos, { body: { tipo: 'OTRO', titulo: 'x', [campo]: ajeno } }));
        assert.equal(res.statusCode, 400, res.body);
    }
    await ponerDocumento('d-propio', { tipo: 'MIPER', s3Key: `tenants/${A}/documentos/a.pdf` });
    for (const campo of ['s3Key', 'archivoUrl']) {
        const res = await documentos.update(ev(permisos, { pathParameters: { id: 'd-propio' }, body: { [campo]: ajeno }, metodo: 'PUT' }));
        assert.equal(res.statusCode, 400, res.body);
    }
    const version = await documentos.nuevaVersion(ev(permisos, { pathParameters: { id: 'd-propio' }, body: { s3Key: ajeno, motivo: 'x' } }));
    assert.equal(version.statusCode, 400, version.body);
    const corporativa = await documentos.nuevaVersionCorporativa(ev(permisos, { body: { tipo: 'POLITICA_SSO', s3Key: ajeno, motivo: 'x' } }));
    assert.equal(corporativa.statusCode, 400, corporativa.body);
    assert.ok(!JSON.stringify(doble.items('DOCUMENTS_TABLE')).includes(ajeno));
});

test('las claves heredadas de la empresa siguen sirviendo; una sin referencia propia no se puede reclamar', async () => {
    await ponerDocumento('d-heredado', { s3Key: 'general/antiguo.pdf' });
    subida('general/antiguo.pdf', { ContentType: 'application/pdf' });
    const crear = (s3Key) => documentos.create(ev('repositorio.subir', { body: { tipo: 'OTRO', titulo: 'x', s3Key } }));
    ok(await crear('general/antiguo.pdf'));
    ok(await documentos.update(ev('repositorio.subir', { pathParameters: { id: 'd-heredado' }, body: { s3Key: 'general/antiguo.pdf', titulo: 'y' }, metodo: 'PUT' })));
    assert.equal((await crear('general/de-otra-empresa.pdf')).statusCode, 400);
    assert.deepEqual(await respuestasGenericas('general/antiguo.pdf', 'repositorio.ver'), [200, true]);
});

test('un documento que ya apunta a otra empresa no entrega el archivo', async () => {
    const ajeno = `tenants/${B}/documentos/secreto.pdf`;
    await ponerDocumento('d-malo', { s3Key: ajeno });
    assert.deepEqual(await respuestasGenericas(ajeno, 'repositorio.ver'), [404, false]);
    const firmado = await documentos.downloadFirmado(ev('repositorio.ver', { pathParameters: { id: 'd-malo' }, metodo: 'GET' }));
    assert.equal(firmado.statusCode, 404, firmado.body);
});

test('la identidad de la empresa no acepta una clave de logo escrita por el cliente', async () => {
    const guardar = (preferencias) => empresas.tenantsHandler(ev(PERMISSIONS.EMPRESA_IDENTIDAD, { metodo: 'PUT', ruta: `/tenants/${A}`, body: { preferencias } }));
    ok(await guardar({ logoKey: `tenants/${B}/documentos/secreto.pdf`, logoOscuroKey: `tenants/${B}/documentos/otro.pdf`, colorPrimario: '#000000' }));
    const tenant = await new TenantService().getById(A);
    assert.equal(tenant.preferencias.colorPrimario, '#000000');
    assert.ok(!tenant.preferencias.logoKey);
    assert.ok(!tenant.preferencias.logoOscuroKey);
});

const kitJornal = (...items) => [{ codigo: 'JORNAL', label: 'Jornal', kit: items.map(([key, fileKey]) => ({ key, tipo: key, alcancePlantilla: 'tenant', plantilla: { fileKey, nombre: 'p.pdf' } })) }];
const capturarLogs = () => {
    const lineas = [];
    console.warn = (...a) => lineas.push(a.join(' '));
    console.error = (...a) => lineas.push(a.join(' '));
    return lineas;
};

test('una plantilla descartada queda en el log sin datos personales, al sincronizar y al crear el documento', async () => {
    const ajena = `tenants/${B}/plantillas/Rosa-11111111-1.pdf`;
    await ponerDocumento('d-kit', { tipo: 'IRL', clasificacion: 'diario', kitItemKey: 'IRL', cargosOrigen: ['JORNAL'], s3Key: null });
    const lineas = capturarLogs();
    await personasModulo.syncPlantillasToWorkers({ tenantId: A, oldCargos: [], newCargos: kitJornal(['IRL', ajena]) });
    assert.ok(lineas.some((l) => l.includes('Plantilla descartada') && l.includes('documento d-kit')), lineas.join('\n'));

    const original = TenantService.prototype.getById;
    TenantService.prototype.getById = async () => ({ reglas: { cargos: kitJornal(['REGLAMENTO_INTERNO', ajena]) } });
    try {
        await personasModulo.ensureCompanyDocsForPersona({ tenantId: A, persona: { tenantId: A, personaId: trabajadora, nombre: 'Rosa', rut: '11.111.111-1', rol: 'trabajador' } });
    } finally {
        TenantService.prototype.getById = original;
    }
    const creado = doble.items('DOCUMENTS_TABLE').find((d) => d.tipo === 'REGLAMENTO_INTERNO');
    assert.equal(creado.s3Key, null);
    assert.ok(lineas.some((l) => l.includes('Plantilla descartada') && l.includes(`documento ${creado.documentId}`)), lineas.join('\n'));
    for (const dato of ['Rosa', '11111111', '11.111.111']) assert.ok(!lineas.join('\n').includes(dato), lineas.join('\n'));
});

test('si falla la consulta de una plantilla, la sincronización sigue con los demás documentos', async () => {
    const buena = `tenants/${A}/plantillas/pts.pdf`;
    subida(buena, { ContentType: 'application/pdf' });
    for (const [id, tipo] of [['d-falla', 'IRL'], ['d-sigue', 'PTS']]) {
        await ponerDocumento(id, { tipo, clasificacion: 'diario', kitItemKey: tipo, cargosOrigen: ['JORNAL'], s3Key: null });
    }
    const lineas = capturarLogs();
    const enviar = docClient.send;
    let consultas = 0;
    docClient.send = async function conFalla(cmd) {
        if (cmd.constructor.name === 'QueryCommand' && cmd.input.IndexName === 'tenantId-index' && ++consultas === 2) {
            throw Object.assign(new Error('sin respuesta'), { name: 'TimeoutError' });
        }
        return enviar.call(this, cmd);
    };
    let resultado;
    try {
        resultado = await personasModulo.syncPlantillasToWorkers({ tenantId: A, oldCargos: [], newCargos: kitJornal(['IRL', 'general/irl.pdf'], ['PTS', buena]) });
    } finally {
        delete docClient.send;
    }
    const clave = (id) => doble.items('DOCUMENTS_TABLE').find((d) => d.documentId === id).s3Key;
    assert.equal(resultado.actualizados, 1);
    assert.equal(clave('d-falla'), null);
    assert.equal(clave('d-sigue'), buena);
    assert.ok(lineas.some((l) => l.includes('No se pudo comprobar la plantilla del documento d-falla')), lineas.join('\n'));
});

test('una plantilla con el archivo de otra empresa no llega a los documentos', async () => {
    await ponerDocumento('d-kit', { tipo: 'IRL', clasificacion: 'diario', kitItemKey: 'IRL', cargosOrigen: ['JORNAL'], s3Key: null });
    const kit = (fileKey) => [{ codigo: 'JORNAL', label: 'Jornal', kit: [{ key: 'IRL', tipo: 'IRL', alcancePlantilla: 'tenant', plantilla: { fileKey, nombre: 'p.pdf' } }] }];
    await personasModulo.syncPlantillasToWorkers({ tenantId: A, oldCargos: [], newCargos: kit(`tenants/${B}/plantillas/ajena.pdf`) });
    assert.equal(doble.items('DOCUMENTS_TABLE').find((d) => d.documentId === 'd-kit').s3Key, null);
});
