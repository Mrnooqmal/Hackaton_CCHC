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
const { crearDobleCola } = require('./doble-cola');
const personas = require('../handlers/personas-module/handler');
const { cargarTs } = require('./cargar-ts');

const { aplicarEnLote, revalidar, valorObras } = cargarTs('cargaMasivaLote.ts');

let doble;
let cola;
let T;
let adminId;

const OBRAS = [
    { obraId: 'o-norte', nombre: 'Edificio Norte', codigo: 'NORTE' },
    { obraId: 'o-casa', nombre: 'Casa, Lo Barnechea', codigo: null },
];

beforeEach(async () => {
    doble = crearDobleTablas(docClient, esquemas);
    cola = crearDobleCola();
    T = (await new TenantService().setup({ nombre: 'Constructora Lote', rutEmpresa: '76.543.210-3' })).tenantId;
    adminId = (await new PersonaService().crear(T, { rut: '9.876.543-3', nombre: 'Ana', rol: 'admin', email: 'ana@ejemplo.cl', password: 'clave-larga-1' })).persona.personaId;
    for (const o of OBRAS) {
        await docClient.send(new PutCommand({ TableName: 'OBRAS_TABLE', Item: { PK: `TENANT#${T}`, SK: `OBRA#${o.obraId}`, tenantId: T, ...o } }));
    }
});
afterEach(() => { cola.restaurar(); doble.restaurar(); });

const confirmar = async (filas) => {
    const r = await personas.personasHandler({
        requestContext: { http: { method: 'POST' }, authorizer: { lambda: { sessionId: 's', personaId: adminId, tenantId: T, rol: 'admin', permisos: 'personas.crear,personas.ver' } } },
        rawPath: '/personas/carga-masiva/confirmar',
        body: JSON.stringify({ filas }),
    });
    assert.equal(r.statusCode, 202, r.body);
};

const SUP = '11.111.111-1';
const CAT = {
    roles: ['Persona trabajadora', 'Supervisor'],
    cargos: [],
    obras: [
        { label: 'Edificio Norte (NORTE)', codigo: 'NORTE', obraId: 'o-norte' },
        { label: 'Casa, Lo Barnechea', codigo: null, obraId: 'o-casa' },
    ],
    supervisores: [{ rut: SUP, nombre: 'Sara', enSistema: false }],
};

const fila = (filaExcel, campos) => ({
    filaExcel, rut: '', nombre: '', apellidoPaterno: 'Prueba', rol: '', cargo: '', obra: '', supervisor: '',
    estado: 'ok', errores: [], advertencias: [], esDuplicado: false, obraIds: [], supervisorRutKey: null,
    incluir: true, _origRut: campos.rut, _origTenantDup: false, ...campos,
});

test('lo que corrige el lote en la revisión lo acepta el confirmar y queda en las personas creadas', async () => {
    let rows = revalidar([
        fila(2, { rut: '12.345.678-5', nombre: 'Beto', rol: '', incluir: false }),
        fila(3, { rut: '13.131.313-6', nombre: 'Carla', rol: 'Persona trabajadora', obra: 'Obra vieja', supervisor: '' }),
        fila(4, { rut: SUP, nombre: 'Sara', rol: 'Supervisor' }),
    ], CAT);
    rows = aplicarEnLote(rows, new Set([2, 3]), {
        rol: 'Persona trabajadora',
        obra: valorObras(['o-norte', 'o-casa'], CAT),
        supervisor: SUP,
    }, CAT);
    rows = aplicarEnLote(rows, new Set([4]), { obra: valorObras(['o-norte', 'o-casa'], CAT) }, CAT);
    assert.deepEqual(rows.map((r) => [r.filaExcel, r.estado, r.incluir]), [[2, 'ok', true], [3, 'ok', true], [4, 'ok', true]]);

    await confirmar(rows.filter((r) => r.incluir && r.estado !== 'error'));
    await cola.drenar();

    const creadas = doble.items('PERSONAS_TABLE').filter((p) => p.rol === 'Persona trabajadora');
    const sup = doble.items('PERSONAS_TABLE').find((p) => p.rol === 'Supervisor');
    assert.equal(creadas.length, 2);
    for (const p of creadas) {
        assert.deepEqual([...p.obraIds].sort(), ['o-casa', 'o-norte']);
        const asig = (p.asignaciones || []).find((a) => a.obraId === 'o-norte');
        assert.equal(asig?.supervisorPersonaId, sup.personaId);
    }
});
