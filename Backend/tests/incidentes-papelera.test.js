process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';
process.env.EVIDENCIA_BUCKET = process.env.EVIDENCIA_BUCKET || 'evidencia-de-prueba';
process.env.AWS_REGION = process.env.AWS_REGION || 'us-east-1';
process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'PRUEBA_SIN_AWS';
process.env.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY || 'PRUEBA_SIN_AWS';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const { crearDobleS3 } = require('./doble-s3');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');

const { PersonaService } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');
const { ObraService } = require('../lib/services/ObraService');
const { eventBus } = require('../lib/events/EventBus');
const incidentes = require('../handlers/incidents-module/handler');

let doble; let emitir; let consola; let s3;
let A; let B; let obraA;
let gestora; let prevencionista; let responsable; let pendiente; let inactiva; let trabajadora; let ajena;

const activar = (personaId, estado = 'activo') => {
    doble.items('PERSONAS_TABLE').find((x) => x.personaId === personaId).estado = estado;
};

beforeEach(async () => {
    doble = crearDobleTablas(DynamoDBDocumentClient.prototype, esquemas, { proyecciones: true });
    s3 = crearDobleS3();
    emitir = eventBus.emit;
    eventBus.emit = async () => {};
    consola = { log: console.log, error: console.error, warn: console.warn };
    console.log = () => {}; console.error = () => {}; console.warn = () => {};

    A = (await new TenantService().setup({ nombre: 'Constructora A', rutEmpresa: '76.543.210-3' })).tenantId;
    B = (await new TenantService().setup({ nombre: 'Constructora B', rutEmpresa: '77.777.777-7' })).tenantId;
    obraA = (await new ObraService().crear(A, { nombre: 'Edificio Los Robles' })).obraId;
    const svc = new PersonaService();
    gestora = (await svc.crear(A, { rut: '12.345.678-5', nombre: 'Sara', rol: 'supervisor' })).persona.personaId;
    prevencionista = (await svc.crear(A, { rut: '9.876.543-3', nombre: 'Pedro', rol: 'prevencionista' })).persona.personaId;
    responsable = (await svc.crear(A, { rut: '15.555.555-6', nombre: 'Ana', apellido: 'Rojas', rol: 'supervisor' })).persona.personaId;
    pendiente = (await svc.crear(A, { rut: '13.333.333-9', nombre: 'Nora', rol: 'supervisor' })).persona.personaId;
    inactiva = (await svc.crear(A, { rut: '14.444.444-2', nombre: 'Ines', rol: 'supervisor' })).persona.personaId;
    trabajadora = (await svc.crear(A, { rut: '11.111.111-1', nombre: 'Rosa', rol: 'trabajador' })).persona.personaId;
    ajena = (await svc.crear(B, { rut: '22.222.222-2', nombre: 'Otra', rol: 'supervisor' })).persona.personaId;
    for (const p of [gestora, prevencionista, responsable, ajena]) activar(p);
    activar(inactiva, 'inactivo');
});
afterEach(() => {
    doble.restaurar();
    s3.restaurar();
    eventBus.emit = emitir;
    Object.assign(console, consola);
});

const GESTION = 'incidentes.reportar,incidentes.historial';
const PREVENCION = 'incidentes.reportar,incidentes.historial,incidentes.calificar_accidente';
const SOLO_CALIFICAR = 'incidentes.calificar_accidente';
const TRABAJADOR = 'actividades.ver';

const pedir = (quien, metodo, ruta, body) => incidentes.incidentsHandler({
    rawPath: ruta, rawQueryString: '', headers: { host: 'api.test' }, queryStringParameters: null,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: {
        http: { method: metodo, path: ruta, sourceIp: '200.1.2.3' },
        authorizer: { lambda: { sessionId: 's', personaId: quien.personaId, tenantId: quien.tenantId, rol: quien.rol || 'x', permisos: quien.permisos, credencialProvisional: 'false' } },
    },
});
const como = (personaId, permisos, tenantId = A, rol = 'x') => ({ personaId, permisos, tenantId, rol });
const gest = () => como(gestora, GESTION);
const prev = () => como(prevencionista, PREVENCION);
const datos = (res) => JSON.parse(res.body).data;
const cuerpo = (res) => JSON.parse(res.body);
const guardado = (id) => doble.items('INCIDENTS_TABLE').find((i) => i.incidentId === id);
const bandejaDe = (personaId) => doble.items('INBOX_TABLE').filter((m) => m.recipientId === personaId);

const RELATO = 'Se cayó Juan Pérez desde el andamio del piso 4';
const crear = async (extra = {}) => {
    const res = await pedir(gest(), 'POST', '/incidents', {
        tipo: 'accidente', gravedad: 'grave', descripcion: RELATO, obraId: obraA, centroTrabajo: 'Torre A',
        trabajador: { nombre: 'Juan Pérez', rut: '17.777.777-3' }, ...extra,
    });
    assert.equal(res.statusCode, 201, res.body);
    return datos(res).incidentId;
};
const crearHallazgo = async (quien = como(trabajadora, TRABAJADOR), extra = {}) => {
    const res = await pedir(quien, 'POST', '/incidents', {
        clasificacion: 'hallazgo', tipo: 'condicion_subestandar', descripcion: 'Baranda suelta', obraId: obraA, ...extra,
    });
    assert.equal(res.statusCode, 201, res.body);
    return datos(res).incidentId;
};
const triaje = (id, body, quien = prev()) => pedir(quien, 'PUT', `/incidents/${id}/triaje`, body);
const hoyMas = (dias) => new Date(Date.now() + dias * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const cerrar = (id, body = { comentarioCierre: 'Se corrigió y se verificó en terreno' }, quien = prev()) => pedir(quien, 'PUT', `/incidents/${id}/cerrar`, body);
const papel = (tipo) => ({ papelId: `p-${tipo}`, tipo, nombreArchivo: `${tipo}.pdf`, s3Key: `tenants/${A}/incidentes/x/papeles/${tipo}-x.pdf` });


const { hashPassword } = require('../lib/utils/validation');
const MOTIVO = 'Reporte de prueba creado por error';
const PAPELERA = PREVENCION + ',incidentes.eliminar,empresa.ver';
const quitador = () => como(prevencionista, PAPELERA);
const CLAVE = 'Clave.Prueba.2026';
const eliminar = async (id, quien = quitador(), motivo = MOTIVO, password = CLAVE) => {
    const fila = doble.items('PERSONAS_TABLE').find((x) => x.personaId === quien.personaId);
    fila.passwordHash = await hashPassword(CLAVE, quien.personaId);
    return pedir(quien, 'POST', `/incidents/${id}/eliminar`, { motivo, password });
};
const restaurar = (id, quien = quitador()) => pedir(quien, 'PUT', `/incidents/${id}/restaurar`);
const listado = async () => (await pedir(quitador(), 'GET', '/incidents')).body;
const papelera = (quien = quitador()) => pedir(quien, 'GET', '/incidents/papelera');
const leve = () => crear({ tipo: 'incidente', gravedad: 'leve' });

test('eliminar: sale del listado y del detalle, pero queda guardado en la papelera', async () => {
    const id = await leve();
    const res = await eliminar(id);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(guardado(id).descripcion !== undefined || guardado(id).cifrado !== undefined, true);
    assert.equal(guardado(id).eliminado.por, prevencionista);
    assert.ok(!(await listado()).includes(id));
    assert.equal((await pedir(quitador(), 'PUT', `/incidents/${id}/cerrar`, { comentarioCierre: MOTIVO })).statusCode, 404);
    const [item] = datos(await papelera()).incidents;
    assert.deepEqual([item.incidentId, item.motivoEliminacion], [id, MOTIVO]);
});

test('restaurar: vuelve al listado y sale de la papelera', async () => {
    const id = await leve();
    await eliminar(id);
    const res = await restaurar(id);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(guardado(id).eliminado, undefined);
    assert.equal(guardado(id).motivoEliminacion, undefined);
    assert.ok((await listado()).includes(id));
    assert.deepEqual(datos(await papelera()).incidents, []);
    assert.equal((await restaurar(id)).statusCode, 404);
});

test('sin permiso no se elimina, ni se ve ni se usa la papelera', async () => {
    const id = await leve();
    assert.equal((await eliminar(id, prev())).statusCode, 403);
    await eliminar(id);
    assert.equal((await papelera(prev())).statusCode, 403);
    assert.equal((await restaurar(id, prev())).statusCode, 403);
});

test('el motivo es obligatorio', async () => {
    const id = await leve();
    assert.equal((await eliminar(id, quitador(), '  ')).statusCode, 400);
    assert.equal(guardado(id).eliminado, undefined);
});

test('otra empresa no elimina, ni ve ni restaura', async () => {
    const id = await leve();
    const otra = como(ajena, PAPELERA, B);
    assert.equal((await eliminar(id, otra)).statusCode, 404);
    await eliminar(id);
    assert.deepEqual(datos(await papelera(otra)).incidents, []);
    assert.equal((await restaurar(id, otra)).statusCode, 404);
});

test('un accidente grave solo lo elimina el administrador', async () => {
    const id = await crear();
    assert.equal((await eliminar(id)).statusCode, 403);
    assert.equal((await eliminar(id, como(prevencionista, PAPELERA, A, 'admin'))).statusCode, 200);
});

test('eliminar y restaurar quedan en la auditoría', async () => {
    const id = await leve();
    await eliminar(id);
    await restaurar(id);
    const ops = doble.items('AUDITORIA_ACCESOS_TABLE').map((e) => e.operacion);
    assert.ok(ops.includes('caso.eliminacion') && ops.includes('caso.restauracion'), ops.join());
});

test('sin la contraseña correcta no se elimina, y el intento queda en la auditoría', async () => {
    const id = await leve();
    assert.equal((await eliminar(id, quitador(), MOTIVO, '')).statusCode, 400);
    assert.equal((await eliminar(id, quitador(), MOTIVO, 'otra-clave')).statusCode, 403);
    assert.equal(guardado(id).eliminado, undefined);
    assert.ok(doble.items('AUDITORIA_ACCESOS_TABLE').some((e) => e.operacion === 'identidad.verificacion_fallida'));
});

test('un caso en la papelera se lee completo solo con el permiso, y no se puede modificar', async () => {
    const id = await leve();
    await eliminar(id);
    const ficha = await pedir(quitador(), 'GET', `/incidents/${id}`);
    assert.equal(ficha.statusCode, 200, ficha.body);
    assert.equal(datos(ficha).motivoEliminacion, MOTIVO);
    assert.equal((await pedir(quitador(), 'GET', `/incidents/${id}/documents`)).statusCode, 200);
    assert.equal((await pedir(prev(), 'GET', `/incidents/${id}`)).statusCode, 404);
    assert.equal((await pedir(prev(), 'GET', `/incidents/${id}/documents`)).statusCode, 404);
    assert.equal((await pedir(quitador(), 'POST', `/incidents/${id}/documents`, { tipo: 'otro' })).statusCode, 404);
});

test('sin ver el historial no se usa la papelera ni se lee lo eliminado', async () => {
    const id = await leve();
    await eliminar(id);
    const sinHistorial = como(prevencionista, 'incidentes.eliminar,empresa.ver');
    assert.equal((await papelera(sinHistorial)).statusCode, 403);
    assert.equal((await restaurar(id, sinHistorial)).statusCode, 403);
    assert.equal((await pedir(sinHistorial, 'GET', `/incidents/${id}`)).statusCode, 404);
});

test('un accidente grave eliminado solo lo restaura el administrador', async () => {
    const id = await crear();
    const admin = como(prevencionista, PAPELERA, A, 'admin');
    assert.equal((await eliminar(id, admin)).statusCode, 200);
    assert.equal(datos(await papelera()).incidents[0].restriccion, 'reservado');
    assert.equal((await restaurar(id)).statusCode, 403);
    assert.equal(datos(await papelera(admin)).incidents[0].restriccion, null);
    assert.equal((await restaurar(id, admin)).statusCode, 200);
});

test('sin Ver Mi Empresa se puede eliminar, pero no ver ni restaurar la papelera', async () => {
    const id = await leve();
    const sinEmpresa = como(prevencionista, PREVENCION + ',incidentes.eliminar');
    assert.equal((await eliminar(id, sinEmpresa)).statusCode, 200);
    assert.equal((await papelera(sinEmpresa)).statusCode, 403);
    assert.equal((await restaurar(id, sinEmpresa)).statusCode, 403);
    assert.equal((await pedir(sinEmpresa, 'GET', `/incidents/${id}`)).statusCode, 404);
    assert.equal((await restaurar(id)).statusCode, 200);
});

test('bajar la gravedad no levanta la reserva al administrador', async () => {
    const id = await crear();
    const res = await pedir(quitador(), 'PUT', `/incidents/${id}/triaje`, { tipo: 'accidente', gravedad: 'leve', danoMayor: false, granSusto: false });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal((await eliminar(id)).statusCode, 403);
});

test('anular la DIAT no levanta la reserva al administrador', async () => {
    const id = await leve();
    guardado(id).papeles = [{ ...papel('diat'), anulado: { anuladoEn: new Date().toISOString(), anuladoPor: gestora, motivo: 'x' } }];
    assert.equal((await eliminar(id)).statusCode, 403);
});

test('restaurar conserva quién eliminó, cuándo y por qué', async () => {
    const id = await leve();
    await eliminar(id);
    await restaurar(id);
    const [paso] = guardado(id).historialPapelera;
    assert.deepEqual([paso.por, paso.motivo, paso.restauradoPor], [prevencionista, MOTIVO, prevencionista]);
    assert.ok(paso.en && paso.restauradoEn);
});

const { PutCommand } = require('@aws-sdk/lib-dynamodb');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const repositorio = require('../handlers/documents/handler');

const informeDe = async (id) => {
    const documentId = `informe-${id}`;
    await DynamoDBDocumentClient.from(new DynamoDBClient({})).send(new PutCommand({
        TableName: process.env.DOCUMENTS_TABLE,
        Item: { documentId, tenantId: A, tipo: 'INVESTIGACION_ACCIDENTE', incidentId: id, titulo: 'Informe', estado: 'activo' },
    }));
    return documentId;
};
const documento = (documentId) => doble.items('DOCUMENTS_TABLE').find((d) => d.documentId === documentId);
const enRepositorio = async (documentId) => (await repositorio.list({
    queryStringParameters: null, headers: {},
    requestContext: { authorizer: { lambda: { personaId: prevencionista, tenantId: A, rol: 'x', permisos: 'repositorio.ver,incidentes.historial', credencialProvisional: 'false' } } },
})).body.includes(documentId);

test('el informe de investigación se oculta con su caso y vuelve al restaurarlo', async () => {
    const id = await leve();
    const informe = await informeDe(id);
    const ajeno = await informeDe('otro-caso');
    assert.equal(await enRepositorio(informe), true);

    assert.equal((await eliminar(id)).statusCode, 200);
    assert.equal(documento(informe).casoEliminado, true);
    assert.equal(documento(ajeno).casoEliminado, undefined);
    assert.equal(await enRepositorio(informe), false);

    assert.equal((await restaurar(id)).statusCode, 200);
    assert.equal(documento(informe).casoEliminado, undefined);
    assert.equal(await enRepositorio(informe), true);
});

const { cifrarSobre } = require('../lib/cifradoCampo');
const { IncidentsRepository } = require('../handlers/incidents-module/incidents.repository');

test('también se oculta un informe antiguo, que solo nombra su caso en el contenido firmado', async () => {
    const id = await leve();
    const informe = await informeDe('antiguo');
    Object.assign(documento(informe), { incidentId: undefined, snapshotCifrado: await cifrarSobre({ incidentId: id }) });
    await eliminar(id);
    assert.equal(documento(informe).casoEliminado, true);
});

test('si la eliminación no se llega a guardar, el informe vuelve a la vista', async (t) => {
    const id = await leve();
    const informe = await informeDe(id);
    t.mock.method(IncidentsRepository.prototype, 'eliminar', async () => { throw Object.assign(new Error('cambió'), { statusCode: 409 }); });
    assert.equal((await eliminar(id)).statusCode, 409);
    assert.equal(documento(informe).casoEliminado, undefined);
});
