process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { PutCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');

const { docClient } = require('../lib/clients/dynamodb');
const { TenantService } = require('../lib/services/TenantService');
const { PersonaService } = require('../lib/services/PersonaService');
const { rolDeEmpresa, idDeRol } = require('../lib/rolesEmpresa');
const { resolvePersonaPermisos } = require('../lib/permissions');
const { crearDobleCola } = require('./doble-cola');
const personas = require('../handlers/personas-module/handler');

const CATALOGO = {
    roles: [
        { id: 'admin', tipo: 'admin', nombre: 'Administrador', permisos: [] },
        { id: 'supervisor', tipo: 'supervisor', nombre: 'Capataz', permisos: ['actividades.ver'] },
        { id: 'trabajador', tipo: 'trabajador', nombre: 'Trabajador(a)', permisos: ['actividades.ver', 'firmas.crear'] },
        { id: 'jefe_de_bodega', tipo: null, nombre: 'Jefe de Bodega', permisos: ['obras.ver'] },
    ],
};

test('idDeRol: el nombre por omisión, el nombre actual y el código llevan al mismo código', () => {
    assert.equal(idDeRol('Persona trabajadora', CATALOGO), 'trabajador');
    assert.equal(idDeRol('Trabajador(a)', CATALOGO), 'trabajador');
    assert.equal(idDeRol('trabajador', CATALOGO), 'trabajador');
    assert.equal(idDeRol('Supervisor', CATALOGO), 'supervisor');
    assert.equal(idDeRol('capataz', CATALOGO), 'supervisor');
    assert.equal(idDeRol('Jefe de Bodega', CATALOGO), 'jefe_de_bodega');
    assert.equal(idDeRol('Administrador', CATALOGO), 'admin');
    assert.equal(idDeRol('Astronauta', CATALOGO), 'Astronauta');
    assert.equal(idDeRol('Persona trabajadora', null), 'Persona trabajadora');
});

test('rolDeEmpresa: el código exacto gana a un rol que se llama como ese código', () => {
    const catalogo = { roles: [
        { id: 'otro', tipo: 'supervisor', nombre: 'trabajador' },
        { id: 'trabajador', tipo: 'trabajador', nombre: 'Operario' },
    ] };
    assert.equal(rolDeEmpresa('trabajador', catalogo).id, 'trabajador');
    assert.equal(rolDeEmpresa('Operario', catalogo).id, 'trabajador');
    assert.equal(rolDeEmpresa('', catalogo), null);
    assert.equal(rolDeEmpresa(undefined, catalogo), null);
});

test('permisos: quien guardó «Persona trabajadora» conserva los permisos del rol renombrado', () => {
    const permisos = resolvePersonaPermisos({ rol: 'Persona trabajadora' }, CATALOGO);
    assert.ok(permisos.includes('firmas.crear'));
    assert.ok(permisos.includes('actividades.ver'));
});

let doble;
let cola;
let T;
let adminId;

const renombrarRoles = async (nombres) => {
    const meta = doble.items('TENANTS_TABLE').find((t) => t.SK === `METADATA#${T}`);
    const roles = meta.roles.map((r) => (nombres[r.id] ? { ...r, nombre: nombres[r.id] } : r));
    await docClient.send(new PutCommand({ TableName: 'TENANTS_TABLE', Item: { ...meta, roles } }));
};

const pedir = async (metodo, ruta, cuerpo) => {
    const r = await personas.personasHandler({
        requestContext: { http: { method: metodo }, authorizer: { lambda: { sessionId: 's', personaId: adminId, tenantId: T, rol: 'admin', permisos: 'personas.crear,personas.ver' } } },
        rawPath: ruta, body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    return { status: r.statusCode, data: JSON.parse(r.body).data, cuerpo: r.body };
};

const enLista = async (personaId) => (await pedir('GET', '/personas')).data.personas.find((p) => p.personaId === personaId);
const guardada = (personaId) => doble.items('PERSONAS_TABLE').find((p) => p.personaId === personaId);

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    cola = crearDobleCola();
    T = (await new TenantService().setup({ nombre: 'Constructora Roles', rutEmpresa: '76.543.210-3' })).tenantId;
    adminId = (await new PersonaService().crear(T, { rut: '9.876.543-3', nombre: 'Ana', rol: 'admin', email: 'ana@ejemplo.cl', password: 'clave-larga-1' })).persona.personaId;
});
afterEach(() => { cola.restaurar(); doble.restaurar(); });

test('alta: se guarda el código del rol, y renombrarlo después no saca a la persona de su tipo', async () => {
    const { persona } = await new PersonaService().crear(T, { rut: '11.111.111-1', nombre: 'Juan', rol: 'Persona trabajadora' });
    assert.equal(guardada(persona.personaId).rol, 'trabajador');

    await renombrarRoles({ trabajador: 'Trabajador(a)' });
    const visto = await enLista(persona.personaId);
    assert.equal(visto.rolTipo, 'trabajador');
    assert.equal(visto.rolNombre, 'Trabajador(a)');
});

test('alta con el nombre nuevo del rol: también queda el código', async () => {
    await renombrarRoles({ trabajador: 'Operario', supervisor: 'Capataz' });
    const svc = new PersonaService();
    const { persona: op } = await svc.crear(T, { rut: '11.111.111-1', nombre: 'Juan', rol: 'Operario' });
    const { persona: cap } = await svc.crear(T, { rut: '12.345.678-5', nombre: 'Rosa', rol: 'Capataz' });
    assert.equal(guardada(op.personaId).rol, 'trabajador');
    assert.equal(guardada(cap.personaId).rol, 'supervisor');
});

test('edición: cambiar el rol por su nombre guarda el código', async () => {
    const svc = new PersonaService();
    const { persona } = await svc.crear(T, { rut: '11.111.111-1', nombre: 'Juan', rol: 'trabajador' });
    await renombrarRoles({ supervisor: 'Capataz' });
    await svc.actualizar(T, persona.personaId, { rol: 'Capataz' });
    assert.equal(guardada(persona.personaId).rol, 'supervisor');
});

test('ficha antigua con «Persona trabajadora» y el rol renombrado: sigue siendo trabajadora en la lista', async () => {
    const { persona } = await new PersonaService().crear(T, { rut: '11.111.111-1', nombre: 'Juan', rol: 'trabajador' });
    const item = guardada(persona.personaId);
    await docClient.send(new UpdateCommand({
        TableName: 'PERSONAS_TABLE', Key: { PK: item.PK, SK: item.SK },
        UpdateExpression: 'SET #rol = :rol', ExpressionAttributeNames: { '#rol': 'rol' }, ExpressionAttributeValues: { ':rol': 'Persona trabajadora' },
    }));
    await renombrarRoles({ trabajador: 'Trabajador(a)' });
    const visto = await enLista(persona.personaId);
    assert.equal(visto.rolTipo, 'trabajador');
    assert.equal(visto.rolNombre, 'Trabajador(a)');
});

test('carga masiva con la plantilla vieja y el rol renombrado: se acepta y guarda el código', async () => {
    await renombrarRoles({ trabajador: 'Trabajador(a)' });
    const r = await pedir('POST', '/personas/carga-masiva/confirmar', { filas: [
        { filaExcel: 2, rut: '11.111.111-1', nombre: 'Juan', apellidoPaterno: 'Soto', rol: 'Persona trabajadora' },
        { filaExcel: 3, rut: '12.345.678-5', nombre: 'Rosa', apellidoPaterno: 'Soto', rol: 'Trabajador(a)' },
    ] });
    assert.equal(r.status, 202, r.cuerpo);
    await cola.drenar();
    const creadas = doble.items('PERSONAS_TABLE').filter((p) => p.apellidoPaterno === 'Soto');
    assert.equal(creadas.length, 2);
    assert.ok(creadas.every((p) => p.rol === 'trabajador'));
});

test('validación de la planilla: el rol se devuelve con su nombre actual, el mismo que ofrece el catálogo', async () => {
    await renombrarRoles({ trabajador: 'Trabajador(a)', supervisor: 'Capataz' });
    const XLSX = require('xlsx');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
        ['rut', 'nombre', 'apellidoPaterno', 'rol'],
        ['11.111.111-1', 'Juan', 'Soto', 'Persona trabajadora'],
        ['12.345.678-5', 'Rosa', 'Soto', 'trabajador'],
        ['13.131.313-6', 'Luis', 'Soto', 'Supervisor'],
        ['14.141.414-3', 'Eva', 'Soto', 'Astronauta'],
    ]), 'Personas');
    const fileBase64 = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }).toString('base64');
    const r = await pedir('POST', '/personas/carga-masiva/validar', { fileBase64, fileName: 'p.xlsx' });
    assert.equal(r.status, 200, r.cuerpo);
    const { filas, catalogos } = r.data;
    assert.deepEqual(filas.map((f) => f.rol), ['Trabajador(a)', 'Trabajador(a)', 'Capataz', 'Astronauta']);
    assert.deepEqual(filas.map((f) => f.estado), ['ok', 'ok', 'ok', 'error']);
    assert.ok(filas.slice(0, 3).every((f) => catalogos.roles.includes(f.rol)));
    assert.ok(catalogos.rolesSupervisor.includes('Capataz'));

    const { revalidar } = require('./cargar-ts').cargarTs('cargaMasivaLote.ts');
    const revisadas = revalidar(filas.map((f) => ({ ...f, incluir: true, _origRut: f.rut, _origTenantDup: false })), catalogos);
    assert.deepEqual(revisadas.map((f) => f.estado), ['ok', 'ok', 'ok', 'error']);
});

const { normalizarRoles } = require('../lib/normalizarRoles');

const conRolGuardado = async (rut, nombre, rol, tenant = T) => {
    const { persona } = await new PersonaService().crear(tenant, { rut, nombre, rol: 'trabajador' });
    const item = guardada(persona.personaId);
    await docClient.send(new UpdateCommand({
        TableName: 'PERSONAS_TABLE', Key: { PK: item.PK, SK: item.SK },
        UpdateExpression: 'SET #rol = :rol', ExpressionAttributeNames: { '#rol': 'rol' }, ExpressionAttributeValues: { ':rol': rol },
    }));
    return persona.personaId;
};

test('normalizar roles: el ensayo no escribe, la ejecución deja códigos, no toca lo que no reconoce y una segunda pasada no encuentra nada', async () => {
    const a = await conRolGuardado('11.111.111-1', 'Juan', 'Persona trabajadora');
    const b = await conRolGuardado('12.345.678-5', 'Rosa', 'Persona trabajadora');
    const s = await conRolGuardado('13.131.313-6', 'Luis', 'Supervisor');
    const x = await conRolGuardado('14.141.414-3', 'Eva', 'Astronauta');
    await renombrarRoles({ trabajador: 'Trabajador(a)' });

    const [ensayo] = await normalizarRoles({ tenantId: T });
    assert.equal(ensayo.cambios.length, 3);
    assert.deepEqual(ensayo.sinRol, { Astronauta: 1 });
    assert.equal(ensayo.aplicados, 0);
    assert.equal(guardada(a).rol, 'Persona trabajadora');

    const [hecho] = await normalizarRoles({ tenantId: T, ejecutar: true });
    assert.equal(hecho.aplicados, 3);
    assert.equal(guardada(a).rol, 'trabajador');
    assert.equal(guardada(b).rol, 'trabajador');
    assert.equal(guardada(s).rol, 'supervisor');
    assert.equal(guardada(x).rol, 'Astronauta');
    assert.equal((await enLista(a)).rolTipo, 'trabajador');

    const [otra] = await normalizarRoles({ tenantId: T, ejecutar: true });
    assert.equal(otra.cambios.length, 0);
});

test('normalizar roles: con --empresa no toca otras empresas, y no pisa un rol que cambió entre el plan y la escritura', async () => {
    const otraT = (await new TenantService().setup({ nombre: 'Otra Constructora', rutEmpresa: '77.777.777-7' })).tenantId;
    const ajena = await conRolGuardado('15.151.515-0', 'Ajena', 'Persona trabajadora', otraT);
    const a = await conRolGuardado('11.111.111-1', 'Juan', 'Persona trabajadora');
    const b = await conRolGuardado('12.345.678-5', 'Rosa', 'Persona trabajadora');

    const enviar = docClient.send;
    let primera = true;
    docClient.send = async function (cmd) {
        if (primera && cmd.constructor.name === 'UpdateCommand' && cmd.input.ConditionExpression === '#rol = :de') {
            primera = false;
            await enviar.call(this, new UpdateCommand({
                TableName: 'PERSONAS_TABLE', Key: cmd.input.Key,
                UpdateExpression: 'SET #rol = :rol', ExpressionAttributeNames: { '#rol': 'rol' }, ExpressionAttributeValues: { ':rol': 'jefe_obra' },
            }));
        }
        return enviar.call(this, cmd);
    };
    let r;
    try {
        r = await normalizarRoles({ tenantId: T, ejecutar: true });
    } finally {
        docClient.send = enviar;
    }
    assert.equal(r.length, 1);
    assert.equal(r[0].aplicados, 1);
    assert.equal(r[0].cambiaronEntretanto, 1);
    assert.deepEqual([guardada(a).rol, guardada(b).rol].sort(), ['jefe_obra', 'trabajador']);
    assert.equal(guardada(ajena).rol, 'Persona trabajadora');
});
