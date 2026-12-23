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

const fs = require('fs');
const path = require('path');
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');

const { s3Client } = require('../lib/clients/s3');
const { docClient } = require('../lib/clients/dynamodb');
const { PersonaService } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');
const { ObraService } = require('../lib/services/ObraService');
const { RegistroService } = require('../lib/services/RegistroService');
const { eventBus } = require('../lib/events/EventBus');
const { fuente } = require('../lib/gobernanza/inventario');
const { planDeRetencion } = require('../lib/gobernanza/retencion');
const { contenidoDesdePlan, huellaDe, validarTamano, validarAprobacion, validarEjecucion } = require('../lib/gobernanza/lotes');
const { TIPOS_SALUD } = require('../lib/documentos-salud');
const lotes = require('../handlers/gobernanza/lotes');
const incidentes = require('../handlers/incidents-module/handler');
const obras = require('../handlers/obras-module/handler');
const uploads = require('../handlers/uploads/handler');
const documentos = require('../handlers/documents/handler');

let doble; let emitir; let consola; let enviarS3; let objetos; let borrados; let informes; let generarInforme; let archivoDelInforme;
let A; let obraA; let gestora; let prevencionista; let trabajadora;

beforeEach(async () => {
    doble = crearDobleTablas(DynamoDBDocumentClient.prototype, esquemas, { proyecciones: true });
    emitir = eventBus.emit;
    eventBus.emit = async () => {};
    consola = { log: console.log, error: console.error, warn: console.warn };
    console.log = () => {}; console.error = () => {}; console.warn = () => {};
    objetos = new Map();
    borrados = [];
    enviarS3 = s3Client.send;
    s3Client.send = async function simulado(cmd) {
        if (cmd.constructor.name === 'HeadObjectCommand') {
            const objeto = objetos.get(cmd.input.Key);
            if (!objeto) throw Object.assign(new Error('NotFound'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
            return objeto;
        }
        if (cmd.constructor.name === 'DeleteObjectCommand') { borrados.push(cmd.input.Key); return {}; }
        return enviarS3.call(s3Client, cmd);
    };
    informes = [];
    archivoDelInforme = null;
    generarInforme = RegistroService.prototype.generarInformeInvestigacion;
    RegistroService.prototype.generarInformeInvestigacion = async function falso({ incident }) {
        informes.push(incident.incidentId);
        return { documentId: 'doc-informe', token: 't', hash: 'h', huella: {}, s3Key: archivoDelInforme };
    };
    A = (await new TenantService().setup({ nombre: 'Constructora A', rutEmpresa: '76.543.210-3' })).tenantId;
    obraA = (await new ObraService().crear(A, { nombre: 'Edificio Los Robles' })).obraId;
    const svc = new PersonaService();
    const crear = async (rut, nombre, rol) => (await svc.crear(A, { rut, nombre, rol, cargo: 'Enfierrador' })).persona.personaId;
    gestora = await crear('12.345.678-5', 'Sara', 'supervisor');
    prevencionista = await crear('9.876.543-3', 'Pedro', 'prevencionista');
    trabajadora = await crear('11.111.111-1', 'Rosa', 'trabajador');
    for (const p of doble.items('PERSONAS_TABLE')) if (p.personaId) p.estado = 'activo';
});
afterEach(() => {
    RegistroService.prototype.generarInformeInvestigacion = generarInforme;
    s3Client.send = enviarS3;
    doble.restaurar();
    eventBus.emit = emitir;
    Object.assign(console, consola);
});

const GESTION = 'incidentes.reportar,incidentes.historial';
const PREVENCION = 'incidentes.reportar,incidentes.historial,incidentes.calificar_accidente,obras.detalle';
const HUELLA = Buffer.alloc(32, 7).toString('base64');
const OTRA_HUELLA = Buffer.alloc(32, 9).toString('base64');
const UUID = '0b6f1c2e-3d4a-4b5c-8d9e-0f1a2b3c4d5e';

const sesion = (personaId, permisos) => ({ sessionId: 's', personaId, tenantId: A, rol: 'x', permisos, credencialProvisional: 'false' });
const ev = (permisos, { body, pathParameters, personaId = gestora, metodo = 'POST', ruta = '/' } = {}) => ({
    rawPath: ruta, pathParameters, queryStringParameters: null, headers: {},
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method: metodo, path: ruta }, authorizer: { lambda: sesion(personaId, permisos) } },
});
const pedir = (quien, metodo, ruta, body) => incidentes.incidentsHandler({
    rawPath: ruta, rawQueryString: '', headers: { host: 'api.test' }, queryStringParameters: null,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method: metodo, path: ruta, sourceIp: '200.1.2.3' }, authorizer: { lambda: sesion(quien.personaId, quien.permisos) } },
});
const gest = () => ({ personaId: gestora, permisos: GESTION });
const prev = () => ({ personaId: prevencionista, permisos: PREVENCION });
const datos = (res) => JSON.parse(res.body).data;
const ok = (res) => { assert.ok([200, 201].includes(res.statusCode), res.body); return res; };
const guardado = (id) => doble.items('INCIDENTS_TABLE').find((i) => i.incidentId === id);
const ponerDocumento = (documentId, extra) => docClient.send(new PutCommand({
    TableName: 'DOCUMENTS_TABLE', Item: { documentId, tenantId: A, tipo: 'OTRO', titulo: 'x', firmas: [], asignaciones: [], estado: 'activo', ...extra },
}));

const reportar = async (extra = {}) => datos(ok(await pedir(gest(), 'POST', '/incidents', {
    tipo: 'accidente', gravedad: 'leve', descripcion: 'Caída', obraId: obraA, ...extra,
}))).incidentId;

const accidenteListoParaCerrar = async () => {
    const id = await reportar();
    ok(await pedir(prev(), 'PUT', `/incidents/${id}/triaje`, { tipo: 'accidente', gravedad: 'leve' }));
    guardado(id).papeles = ['diat', 'plan_medidas'].map((tipo) => ({ papelId: tipo, tipo, s3Key: `k-${tipo}` }));
    return id;
};
const cerrarDesdeObra = (id) => {
    const ruta = `/obras/${obraA}/investigaciones/${id}/cerrar`;
    return obras.obrasHandler(ev(PREVENCION, { ruta, personaId: prevencionista, body: { firmante: { pin: '1234' } } }));
};

const persona = (personaId, estado, rutHmac) => ({
    personaId, estado, rutHmac, ...(estado === 'desvinculado' ? { fechaTerminoVinculo: '2020-01-15T00:00:00Z' } : {}),
});
const planDe = (incidente, personas) => planDeRetencion({ personas, registros: { INCIDENTS_TABLE: [incidente] }, hoy: new Date('2032-01-01T00:00:00Z') });
const casoGestionado = {
    incidentId: 'i1', tenantId: 't', createdAt: '2026-11-01T10:00:00.000Z', afectadoRutHmac: 'h-afectada',
    reportadoPor: 'reporta', realizadoPor: { personaId: 'reporta' },
    triaje: { clasificadoPor: 'prevencion', anteriores: [{ clasificadoPor: 'prevencion' }] },
    cierre: { cerradoPor: 'prevencion' },
    reaperturas: [{ reabiertoPor: 'prevencion', cierreAnterior: { cerradoPor: 'prevencion' } }],
    gobernanza: { verificadoPor: 'prevencion' },
    papeles: [{ subidoPor: 'prevencion', anulado: { anuladoPor: 'prevencion' } }],
};

test('quien solo gestionó el caso no fija su plazo, pero sigue figurando como persona que aparece', () => {
    const plan = planDe(casoGestionado, [
        persona('afectada', 'desvinculado', 'h-afectada'), persona('reporta', 'desvinculado'), persona('prevencion', 'activo'),
    ]);
    assert.deepEqual(plan.acciones.map((a) => a.accion), ['anonimizar']);
    assert.ok(fuente('INCIDENTS_TABLE').personasDe(casoGestionado, {}).includes('prevencion'));
});

test('el afectado registrado al clasificar sí fija el plazo', () => {
    const plan = planDe(casoGestionado, [
        persona('afectada', 'activo', 'h-afectada'), persona('reporta', 'desvinculado'), persona('prevencion', 'desvinculado'),
    ]);
    assert.deepEqual(plan.acciones, []);
});

test('la retención legal de quien solo gestionó el caso suspende su anonimización y el borrado de sus archivos', () => {
    const foto = 'tenants/t/incidentes/i1/foto.jpg';
    const papel = 'tenants/t/incidentes/i1/diat.pdf';
    const caso = { ...casoGestionado, evidencias: [foto], papeles: [{ ...casoGestionado.papeles[0], s3Key: papel }] };
    const sinMarca = [persona('afectada', 'desvinculado', 'h-afectada'), persona('reporta', 'desvinculado'), persona('prevencion', 'activo')];
    const conMarca = [sinMarca[0], sinMarca[1], { ...sinMarca[2], retencionLegal: { motivo: 'juicio' } }];
    const antes = planDe(caso, sinMarca);
    const despues = planDe(caso, conMarca);
    assert.deepEqual(antes.archivos.suprimir.sort(), [papel, foto]);
    assert.deepEqual(despues.acciones, []);
    assert.deepEqual(despues.archivos.suprimir, []);
    assert.deepEqual(despues.archivos.conservarHasta, { [foto]: 'indefinido', [papel]: 'indefinido' });
    assert.deepEqual(despues.conservados, [{ tabla: 'INCIDENTS_TABLE', clave: { incidentId: 'i1' }, conservarHasta: 'indefinido', porque: 'retencion_legal' }]);

    const propuesto = contenidoDesdePlan(antes, {});
    const actual = contenidoDesdePlan(despues, {});
    assert.deepEqual(actual, { operaciones: [], archivos: [], personas: [] });
    assert.throws(() => validarTamano(actual), { codigo: 'LOTE_VACIO' });
    const lote = { estado: 'propuesto', contenido: propuesto, huella: huellaDe(propuesto) };
    const vista = { huellaVista: lote.huella, huellaActual: huellaDe(actual) };
    assert.throws(() => validarAprobacion(lote, vista), { codigo: 'DESACTUALIZADO' });
    assert.throws(() => validarEjecucion({ ...lote, estado: 'aprobado' }, { ...vista, actor: { personaId: 'otra' } }), { codigo: 'DESACTUALIZADO' });
});

test('la retención legal se informa aunque ninguna persona del caso fije su plazo', () => {
    const plan = planDe({ incidentId: 'i2', tenantId: 't', cierre: { cerradoPor: 'prevencion' } },
        [{ ...persona('prevencion', 'activo'), retencionLegal: { motivo: 'juicio' } }]);
    assert.deepEqual(plan.conservados.map((c) => [c.clave.incidentId, c.porque]), [['i2', 'retencion_legal']]);
});

test('si el informe no quedó guardado, cerrar desde la obra responde 502 y no cierra ni enlaza', async () => {
    const id = await accidenteListoParaCerrar();
    const antes = JSON.stringify(guardado(id));
    const res = await cerrarDesdeObra(id);
    assert.equal(res.statusCode, 502, res.body);
    assert.match(JSON.parse(res.body).error, /no se cerró/);
    assert.equal(JSON.stringify(guardado(id)), antes);

    archivoDelInforme = `tenants/${A}/registros/${obraA}/investigaciones/doc-informe.html`;
    assert.equal((await cerrarDesdeObra(id)).statusCode, 201);
    assert.equal(guardado(id).informeDocumentId, 'doc-informe');
});

test('un hallazgo no genera informe de accidente desde la obra', async () => {
    const id = datos(ok(await pedir(gest(), 'POST', '/incidents', {
        tipo: 'condicion_subestandar', descripcion: 'Baranda suelta', obraId: obraA, responsableId: gestora, plazoRespuestaISO: '2027-01-10',
    }))).incidentId;
    ok(await pedir(prev(), 'PUT', `/incidents/${id}/triaje`, { tipo: 'condicion_subestandar' }));
    guardado(id).evidencias = ['foto'];
    archivoDelInforme = 'archivo';
    const res = await cerrarDesdeObra(id);
    assert.equal(res.statusCode, 400, res.body);
    assert.deepEqual(informes, []);
});

test('la obra solo ofrece firmar el informe a quien puede clasificar y si no es un hallazgo', () => {
    const leer = (...ruta) => fs.readFileSync(path.join(__dirname, '..', '..', 'Frontend', 'src', ...ruta), 'utf8').replace(/\r\n/g, '\n');
    // La página entrega el permiso y el módulo de investigaciones muestra el botón.
    const usos = leer('pages', 'ObraDetalle.tsx').match(/<Investigaciones\b[\s\S]*?\/>/g) || [];
    assert.equal(usos.length, 1);
    assert.match(usos[0], /\bpuedeCerrar=\{hasPermission\(PERMISSIONS\.INCIDENTES_CALIFICAR_ACCIDENTE\)\}/);
    const modulo = leer('components', 'obra', 'ModulosVerificar.tsx');
    assert.match(modulo, /\{puedeCerrar && !esHallazgo\(caso\) && \(\n\s*<button[^\n]*setPorCerrar\(caso\)/);
    // Es el único botón que abre la firma.
    assert.equal(modulo.match(/setPorCerrar\(caso\)/g).length, 1);
});

const conConsulta = async (responder, fn) => {
    const original = DynamoDBDocumentClient.prototype.send;
    DynamoDBDocumentClient.prototype.send = async function enviar(cmd) {
        if (cmd.constructor.name === 'QueryCommand' && cmd.input.TableName === 'DOCUMENTS_TABLE') return responder(cmd);
        return original.call(this, cmd);
    };
    try { return await fn(); } finally { DynamoDBDocumentClient.prototype.send = original; }
};

test('un archivo de salud que está en la segunda página conserva su resguardo', async () => {
    const clave = `tenants/${A}/documentos/examen.pdf`;
    const examen = { documentId: 'd', tenantId: A, tipo: [...TIPOS_SALUD][0], s3Key: clave, asignaciones: [{ personaId: trabajadora }] };
    const res = await conConsulta(
        (cmd) => (cmd.input.ExclusiveStartKey ? { Items: [examen] } : { Items: [], LastEvaluatedKey: { documentId: 'x' } }),
        () => uploads.getDownloadUrl(ev('repositorio.ver', { body: { fileKey: clave } })),
    );
    assert.equal(res.statusCode, 404, res.body);
});

test('si no se pueden consultar los documentos, ninguna ruta de archivos entrega ni borra', async () => {
    const clave = `tenants/${A}/documentos/examen.pdf`;
    const caida = () => { throw Object.assign(new Error('caída'), { name: 'InternalServerError' }); };
    const respuestas = await conConsulta(caida, async () => [
        await uploads.getDownloadUrl(ev('repositorio.ver', { body: { fileKey: clave } })),
        await uploads.getBatchDownloadUrls(ev('repositorio.ver', { body: { fileKeys: [clave] } })),
        await uploads.confirmUpload(ev('repositorio.subir', { body: { fileKey: clave, fileName: 'a.pdf', fileType: 'application/pdf', fileSize: 1 } })),
        await uploads.getLectura(ev('repositorio.ver', { body: { fileKey: clave } })),
        await uploads.deleteFile(ev('repositorio.subir', { pathParameters: { fileKey: encodeURIComponent(`tenants/${A}/logos/a.png`) } })),
    ]);
    for (const res of respuestas) {
        assert.equal(res.statusCode, 503, res.body);
        assert.ok(!res.body.includes('X-Amz-Signature'));
    }
    assert.deepEqual(borrados, []);
});

test('sin historial, ni el detalle ni el listado entregan afectados del reporte flash ni investigaciones', async () => {
    const id = datos(ok(await pedir(gest(), 'POST', '/incidents', {
        tipo: 'incidente', descripcion: 'Caída de material', obraId: obraA, esFlash: true, descripcionBreve: 'Caída',
        afectados: [{ nombre: 'Marta Soto', rut: '17.777.777-3' }],
    }))).incidentId;
    const afectados = [{ nombre: 'Marta Soto', rut: '17.777.777-3' }];
    Object.assign(guardado(id), {
        reportadoPor: trabajadora,
        investigaciones: { prevencionista: { hallazgos: 'Declaración de Marta Soto' } },
        reporteFlash: { esFlash: true, afectados },
    });
    const sinHistorial = { personaId: trabajadora, permisos: 'actividades.ver' };
    for (const res of [await pedir(sinHistorial, 'GET', `/incidents/${id}`), await pedir(sinHistorial, 'GET', '/incidents')]) {
        ok(res);
        for (const dato of ['Marta Soto', '17.777.777', '"afectados"', '"investigaciones"']) assert.ok(!res.body.includes(dato), dato);
        assert.ok(res.body.includes('"esFlash"'));
    }
    const completo = ok(await pedir(gest(), 'GET', `/incidents/${id}`)).body;
    assert.ok(completo.includes('Marta Soto') && completo.includes('"investigaciones"'));
});

test('una clave fuera de la carpeta propia solo se usa si un documento propio ya la referencia', async () => {
    const ajena = 'otra-empresa/documentos/secreto.pdf';
    const heredada = `${A}/documentos/antiguo.pdf`;
    const permisos = 'repositorio.subir';
    const crear = (extra) => documentos.create(ev(permisos, { body: { tipo: 'OTRO', titulo: 'x', ...extra } }));
    await ponerDocumento('d-heredado', { s3Key: heredada });
    await ponerDocumento('d-propio', { tipo: 'MIPER', s3Key: `tenants/${A}/documentos/a.pdf` });
    objetos.set(heredada, {});
    for (const campo of ['s3Key', 'archivoUrl']) {
        assert.equal((await crear({ [campo]: ajena })).statusCode, 400);
        assert.equal((await documentos.update(ev(permisos, { pathParameters: { id: 'd-propio' }, body: { [campo]: ajena }, metodo: 'PUT' }))).statusCode, 400);
    }
    assert.equal((await documentos.nuevaVersion(ev(permisos, { pathParameters: { id: 'd-propio' }, body: { s3Key: ajena, motivo: 'x' } }))).statusCode, 400);
    assert.equal((await documentos.nuevaVersionCorporativa(ev(permisos, { body: { tipo: 'POLITICA_SSO', s3Key: ajena, motivo: 'x' } }))).statusCode, 400);
    assert.ok(!JSON.stringify(doble.items('DOCUMENTS_TABLE')).includes(ajena));
    ok(await crear({ s3Key: heredada }));
    ok(await documentos.update(ev(permisos, { pathParameters: { id: 'd-heredado' }, body: { s3Key: heredada }, metodo: 'PUT' })));
});

test('un lote no borra la clave antigua de un incidente que no está en el lote', async () => {
    const operaciones = [{ tabla: 'INCIDENTS_TABLE', clave: { incidentId: 'i1' }, accion: 'anonimizar', campos: ['descripcion'] }];
    const resultado = await lotes._interno.ejecutarContenido(A, {
        operaciones,
        archivos: [
            { key: 'i1/documents/diat.pdf', versiones: ['v1'] },
            { key: 'otro/documents/diat.pdf', versiones: ['v1'] },
        ],
    });
    assert.deepEqual(borrados, ['i1/documents/diat.pdf']);
    assert.deepEqual(resultado.errores.map((e) => e.key), ['otro/documents/diat.pdf']);
});

test('el inventario no atribuye a un incidente la clave antigua de otro', () => {
    assert.deepEqual(fuente('INCIDENTS_TABLE').archivosDe({
        incidentId: 'i1', tenantId: 't',
        evidencias: ['otro/documents/a.jpg', 'i1/documents/b.jpg'],
        papeles: [{ s3Key: 'otro/documents/c.pdf' }],
    }), ['i1/documents/b.jpg']);
});

test('no se entrega el enlace de un papel cuyo archivo cambió', async () => {
    const id = await reportar();
    const { s3Key, papelId } = datos(ok(await pedir(gest(), 'POST', `/incidents/${id}/documents`, { tipo: 'informe_investigacion', fileType: 'application/pdf', checksumSha256: HUELLA })));
    objetos.set(s3Key, { ContentType: 'application/pdf', ContentLength: 10, ChecksumSHA256: HUELLA, VersionId: 'v1' });
    ok(await pedir(gest(), 'POST', `/incidents/${id}/documents/confirmar`, { s3Key, fileName: 'informe.pdf' }));
    const enlace = () => pedir(gest(), 'GET', `/incidents/${id}/documents/${papelId}/enlace`);
    ok(await enlace());
    objetos.set(s3Key, { ContentType: 'application/pdf', ContentLength: 10, ChecksumSHA256: OTRA_HUELLA, VersionId: 'v2' });
    const alterado = await enlace();
    assert.equal(alterado.statusCode, 409, alterado.body);
    objetos.delete(s3Key);
    assert.equal((await enlace()).statusCode, 409);
    guardado(id).papeles.push({ papelId: UUID, tipo: 'otro', s3Key: `tenants/${A}/incidentes/${id}/papeles/otro-${UUID}.pdf`, huella: null });
    ok(await pedir(gest(), 'GET', `/incidents/${id}/documents/${UUID}/enlace`));
});
