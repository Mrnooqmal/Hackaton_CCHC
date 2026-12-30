process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { docClient } = require('../lib/clients/dynamodb');
const { EstructuraPreventivaService } = require('../lib/services/EstructuraPreventivaService');
const { InboxRepository } = require('../handlers/inbox-module/inbox.repository');
const { PersonaService } = require('../lib/services/PersonaService');
const { TenantService } = require('../lib/services/TenantService');
const { ObraService } = require('../lib/services/ObraService');
const { revisarEstructuraFaltante } = require('../handlers/scheduler/estructura-alertas');
const { definicionesPara } = require('../lib/completitud-estructura');
const C = require('../lib/completitud');
const EP = require('../lib/estructura-preventiva');

const T = EP.TIPO_ORGANO;
const E = C.ESTADO_REQUISITO;
const TENANT = 't-bozco';
const AHORA = new Date('2026-12-28T13:00:00.000Z');

const enObra = (obraId, n, prefijo = obraId) => Array.from({ length: n }, (_, i) => ({
    personaId: `${prefijo}-${i}`, estado: 'activo', rol: 'trabajador',
    asignaciones: [{ obraId, estado: 'activa' }],
}));
const obra = (obraId, nombre, extra = {}) => ({ obraId, nombre, estado: 'activa', ...extra });

const OBRAS_CLIENTE = [
    obra('mar', 'Marchigüe'), obra('pol', 'Polpaico'), obra('hue', 'El Huertón'), obra('ofi', 'Oficina Central'),
];
const PERSONAS_CLIENTE = [
    ...enObra('mar', 50), ...enObra('pol', 30), ...enObra('hue', 35), ...enObra('ofi', 10),
];

const empresa = (personas, obras, organos = []) => {
    const entidad = EP.dotacionDeEntidad({ personas, obras, organos, ahora: AHORA });
    return { entidad, ob: EP.obligacionesDeAmbito({ ambito: EP.AMBITO.EMPRESA, entidad }) };
};
const requieren = (ob, tipo) => ob[tipo].centros.filter((c) => c.requiere).map((c) => c.nombre);

test('caso Bozco: comité en las tres obras, ni en la oficina central ni en la empresa', () => {
    const { entidad, ob } = empresa(PERSONAS_CLIENTE, OBRAS_CLIENTE);
    assert.equal(entidad.total, 125);
    assert.equal(ob[T.COMITE_PARITARIO].obligatorio, false);
    assert.equal(ob[T.COMITE_PARITARIO].porCentro, true);
    assert.deepEqual(requieren(ob, T.COMITE_PARITARIO), ['Marchigüe', 'Polpaico', 'El Huertón']);
    assert.match(ob[T.COMITE_PARITARIO].motivo, /^No aplica a nivel empresa: .*Lo requieren Marchigüe, Polpaico y El Huertón\.$/);
    assert.deepEqual(
        entidad.centros.map((c) => [c.nombre, c.dotacion.dotacion]),
        [['Marchigüe', 50], ['Polpaico', 30], ['El Huertón', 35], ['Oficina Central', 10]],
    );
    assert.equal(ob[T.DEPARTAMENTO_PREVENCION].obligatorio, true);
});

test('caso Bozco: la oficina central como obra requiere delegado y la empresa no', () => {
    const { ob } = empresa(PERSONAS_CLIENTE, OBRAS_CLIENTE);
    assert.equal(ob[T.DELEGADO_SST].obligatorio, false);
    assert.deepEqual(requieren(ob, T.DELEGADO_SST), ['Oficina Central']);
    assert.match(ob[T.DELEGADO_SST].motivo, /Lo requiere Oficina Central\.$/);
});

test('caso Bozco: la oficina central sin obra cuenta en el total y se avisa como sin obra', () => {
    const sinObra = Array.from({ length: 10 }, (_, i) => ({ personaId: `of-${i}`, estado: 'activo', asignaciones: [] }));
    const personas = [...enObra('mar', 50), ...enObra('pol', 30), ...enObra('hue', 35), ...sinObra];
    const { entidad, ob } = empresa(personas, OBRAS_CLIENTE.slice(0, 3));
    assert.equal(entidad.total, 125);
    assert.equal(entidad.sinObra, 10);
    assert.equal(entidad.centros.length, 3);
    assert.deepEqual(requieren(ob, T.DELEGADO_SST), []);
    assert.equal(ob[T.DEPARTAMENTO_PREVENCION].obligatorio, true);
});

test('un centro con 25 exactas no requiere comité y uno con 26 sí', () => {
    const { ob } = empresa([...enObra('a', 25), ...enObra('b', 26)], [obra('a', 'Obra 25'), obra('b', 'Obra 26')]);
    assert.deepEqual(requieren(ob, T.COMITE_PARITARIO), ['Obra 26']);
    assert.deepEqual(requieren(ob, T.DELEGADO_SST), ['Obra 25']);
});

test('125 personas con todos los centros bajo 26: sin comité en ninguna parte y con Departamento de Prevención', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const { entidad, ob } = empresa(ids.flatMap((id) => enObra(id, 25)), ids.map((id) => obra(id, `Obra ${id}`)));
    assert.equal(entidad.total, 125);
    assert.equal(ob[T.COMITE_PARITARIO].obligatorio, false);
    assert.deepEqual(requieren(ob, T.COMITE_PARITARIO), []);
    assert.match(ob[T.COMITE_PARITARIO].motivo, /ninguna obra tiene más de 25/);
    assert.equal(ob[T.DEPARTAMENTO_PREVENCION].obligatorio, true);
});

test('Departamento de Prevención: 100 exactas no, 101 sí, medido sobre el total', () => {
    const cien = empresa([...enObra('a', 50), ...enObra('b', 50)], [obra('a', 'A'), obra('b', 'B')]).ob;
    const cientoUno = empresa([...enObra('a', 50), ...enObra('b', 51)], [obra('a', 'A'), obra('b', 'B')]).ob;
    assert.equal(cien[T.DEPARTAMENTO_PREVENCION].obligatorio, false);
    assert.equal(cientoUno[T.DEPARTAMENTO_PREVENCION].obligatorio, true);
});

test('una persona en dos obras cuenta en cada una y una sola vez en el total', () => {
    const doble = { personaId: 'doble', estado: 'activo', asignaciones: [{ obraId: 'a', estado: 'activa' }, { obraId: 'b', estado: 'activa' }] };
    const { entidad, ob } = empresa([...enObra('a', 25), ...enObra('b', 3), doble], [obra('a', 'A'), obra('b', 'B')]);
    assert.equal(entidad.total, 29);
    assert.equal(entidad.enVariasObras, 1);
    assert.deepEqual(entidad.centros.map((c) => c.dotacion.dotacion), [26, 4]);
    assert.deepEqual(requieren(ob, T.COMITE_PARITARIO), ['A']);
});

test('una persona sin obra entra al total y a ningún centro', () => {
    const suelta = { personaId: 'suelta', estado: 'activo', asignaciones: [] };
    const { entidad } = empresa([...enObra('a', 25), suelta], [obra('a', 'A')]);
    assert.equal(entidad.total, 26);
    assert.equal(entidad.sinObra, 1);
    assert.equal(entidad.centros[0].dotacion.dotacion, 25);
    assert.equal(entidad.centros[0].requiere[T.COMITE_PARITARIO], false);
});

test('cuentan activas y pendientes, no inactivas ni desvinculadas', () => {
    const personas = [
        ...enObra('a', 24),
        { personaId: 'pend', estado: 'pendiente', asignaciones: [{ obraId: 'a', estado: 'activa' }] },
        { personaId: 'act', estado: 'activo', asignaciones: [{ obraId: 'a', estado: 'activa' }] },
        { personaId: 'inac', estado: 'inactivo', asignaciones: [{ obraId: 'a', estado: 'activa' }] },
        { personaId: 'desv', estado: 'desvinculado', asignaciones: [{ obraId: 'a', estado: 'activa' }] },
    ];
    const { entidad } = empresa(personas, [obra('a', 'A')]);
    assert.equal(entidad.total, 26);
    assert.equal(entidad.centros[0].dotacion.dotacion, 26);
    assert.equal(EP.dotacionDeObra(personas, 'a'), 26);
    assert.equal(EP.dotacionDeEmpresa(personas), 26);
});

test('una empresa sin obras se evalúa como su único centro', () => {
    const personas = Array.from({ length: 30 }, (_, i) => ({ personaId: `p${i}`, estado: 'activo' }));
    const { entidad, ob } = empresa(personas, []);
    assert.equal(entidad.empresaEsCentroUnico, true);
    assert.equal(ob[T.COMITE_PARITARIO].obligatorio, true);
    assert.equal(ob[T.COMITE_PARITARIO].porCentro, undefined);
    const chica = empresa(personas.slice(0, 15), []).ob;
    assert.equal(chica[T.DELEGADO_SST].obligatorio, true);
});

test('una obra finalizada no es centro de trabajo', () => {
    const { entidad } = empresa(enObra('fin', 40), [obra('fin', 'Terminada', { estado: 'finalizada' }), obra('a', 'A')]);
    assert.equal(entidad.centros.length, 1);
    assert.equal(entidad.sinObra, 40);
});

test('la dotación declarada de la obra manda en su centro', () => {
    const { ob } = empresa(enObra('a', 5), [obra('a', 'A', { dotacionDeclarada: 40, dotacionObservacion: 'Peak de obra' })]);
    assert.deepEqual(requieren(ob, T.COMITE_PARITARIO), ['A']);
    assert.equal(ob[T.COMITE_PARITARIO].centros[0].dotacion, 40);
});

test('el ámbito empresa no se evalúa sin la dotación de la entidad', () => {
    assert.throws(() => EP.obligacionesDeAmbito({ dotacion: 125, ambito: EP.AMBITO.EMPRESA }));
    assert.throws(() => EP.dotacionDeEntidad({ personas: null, obras: [] }));
    assert.throws(() => EP.dotacionDeEntidad({ personas: [], obras: null }));
});

const ctxEmpresa = (organos = []) => {
    const { entidad, ob } = empresa(PERSONAS_CLIENTE, OBRAS_CLIENTE, organos);
    return {
        ahora: AHORA, dotacion: entidad.total, obligaciones: ob,
        organos: organos.filter((o) => o.ambito === EP.AMBITO.EMPRESA),
        miembros: [], reuniones: [], documentos: [],
    };
};
const req = (res, item) => res.requisitos.find((r) => r.item === item);

test('formulario de empresa: comité y delegado no aplican y nombran las obras que los requieren', () => {
    const res = C.evaluarCompletitud(definicionesPara('empresa'), ctxEmpresa());
    for (const item of [30, 31, 32, 34, 35, 36, 38]) {
        assert.equal(req(res, item).estado, E.NO_APLICA, `ítem ${item}`);
        assert.match(req(res, item).justificacion, /Marchigüe, Polpaico y El Huertón/, `ítem ${item}`);
    }
    for (const item of [39, 40]) {
        assert.equal(req(res, item).estado, E.NO_APLICA, `ítem ${item}`);
        assert.match(req(res, item).justificacion, /Oficina Central/, `ítem ${item}`);
    }
});

test('un comité ya registrado a nivel empresa se conserva y no cubre a las obras', () => {
    const comiteEmpresa = {
        organoId: 'cphs-emp', tipo: T.COMITE_PARITARIO, ambito: EP.AMBITO.EMPRESA, obraId: null,
        origen: EP.ORIGEN.OBLIGATORIO, estado: EP.ESTADO_ORGANO.VIGENTE,
        fechaEleccionODesignacion: '2026-03-01T00:00:00.000Z', fechaTerminoMandato: '2028-03-01T00:00:00.000Z',
    };
    const res = C.evaluarCompletitud(definicionesPara('empresa'), ctxEmpresa([comiteEmpresa]));
    assert.equal(req(res, 30).estado, E.CUMPLIDO);
    assert.match(req(res, 30).detalle, /Registrado a nivel empresa.*No reemplaza al de cada obra/);
    const { ob } = empresa(PERSONAS_CLIENTE, OBRAS_CLIENTE, [comiteEmpresa]);
    assert.deepEqual(requieren(ob, T.COMITE_PARITARIO), ['Marchigüe', 'Polpaico', 'El Huertón']);
    assert.ok(ob[T.COMITE_PARITARIO].centros.every((c) => c.estado === null));
});

let tabla;
let avisos;
let originales;

beforeEach(() => {
    tabla = new Map();
    avisos = [];
    originales = {
        send: docClient.send,
        sendMessage: InboxRepository.prototype.sendMessage,
        listPersonas: PersonaService.prototype.listByTenant,
        getTenant: TenantService.prototype.getById,
        listAll: TenantService.prototype.listAll,
        listObras: ObraService.prototype.listByTenant,
    };
    docClient.send = async (cmd) => {
        const name = cmd.constructor.name;
        const i = cmd.input || {};
        if (name === 'PutCommand') { tabla.set(i.Item.sk, { ...i.Item }); return {}; }
        if (name === 'GetCommand') return { Item: tabla.get(i.Key?.sk) || undefined };
        if (name === 'QueryCommand') {
            const prefijo = i.ExpressionAttributeValues?.[':p'];
            return { Items: prefijo ? [...tabla.values()].filter((it) => String(it.sk).startsWith(prefijo)) : [] };
        }
        if (name === 'UpdateCommand') {
            const item = tabla.get(i.Key.sk) || { sk: i.Key.sk, tenantId: i.Key.tenantId };
            if (/alertas\.#c/.test(i.UpdateExpression)) {
                item.alertas = { ...(item.alertas || {}), [i.ExpressionAttributeNames['#c']]: true };
            } else if (/alertas = if_not_exists/.test(i.UpdateExpression)) {
                item.alertas = item.alertas || {};
            }
            tabla.set(i.Key.sk, item);
            return { Attributes: item };
        }
        return { Items: [] };
    };
    InboxRepository.prototype.sendMessage = async (body) => { avisos.push(body); return { ok: true }; };
    TenantService.prototype.getById = async () => ({ toSafeFormat: () => ({ tenantId: TENANT, roles: [] }) });
    TenantService.prototype.listAll = async () => ([{ tenantId: TENANT, nombre: 'Bozco', estado: 'activo' }]);
    ObraService.prototype.listByTenant = async () => OBRAS_CLIENTE;
    PersonaService.prototype.listByTenant = async () => ([
        { personaId: 'admin-1', estado: 'activo', rol: 'admin', asignaciones: [] },
        ...PERSONAS_CLIENTE,
    ]);
});

afterEach(() => {
    docClient.send = originales.send;
    InboxRepository.prototype.sendMessage = originales.sendMessage;
    PersonaService.prototype.listByTenant = originales.listPersonas;
    TenantService.prototype.getById = originales.getTenant;
    TenantService.prototype.listAll = originales.listAll;
    ObraService.prototype.listByTenant = originales.listObras;
});

const LUNES = new Date('2026-12-28T13:00:00.000Z');

test('mismo cálculo en Mi Empresa, formulario de cada obra, alertas y constitución', async () => {
    const personas = await new PersonaService().listByTenant(TENANT);
    const svc = new EstructuraPreventivaService();

    const resumen = await svc.resumenAmbito({ tenantId: TENANT, ambito: EP.AMBITO.EMPRESA, personas, obras: OBRAS_CLIENTE, ahora: AHORA });
    const enMiEmpresa = requieren(resumen.obligaciones, T.COMITE_PARITARIO).sort();
    assert.equal(resumen.entidad.total, 126);
    assert.equal(resumen.dotacion.dotacion, 126);
    assert.equal(resumen.dotacion.origen, 'calculada');

    const formularioEmpresa = await svc.completitudAmbito({
        tenantId: TENANT, ambito: EP.AMBITO.EMPRESA, personas, obras: OBRAS_CLIENTE, ahora: AHORA,
    });
    assert.equal(req(formularioEmpresa, 30).estado, E.NO_APLICA);

    const enFormularioDeObra = [];
    const alConstituir = [];
    for (const o of OBRAS_CLIENTE) {
        const c = await svc.completitudAmbito({
            tenantId: TENANT, ambito: EP.AMBITO.OBRA, obraId: o.obraId, obra: o, personas, ahora: AHORA,
        });
        if (req(c, 30).estado === E.PENDIENTE) enFormularioDeObra.push(o.nombre);
        const p = await svc.obligacionesParaConstituir({
            tenantId: TENANT, ambito: EP.AMBITO.OBRA, obraId: o.obraId, obra: o, personas,
        });
        const ob = EP.obligacionesDeAmbito({ dotacion: p.dotacion, ambito: EP.AMBITO.OBRA, hayCphsVigente: p.hayCphsVigente });
        if (ob[T.COMITE_PARITARIO].obligatorio) alConstituir.push(o.nombre);
    }

    await revisarEstructuraFaltante(LUNES);
    const enAlertas = avisos
        .filter((a) => /Comité Paritario/.test(a.content))
        .map((a) => a.subject.replace(/^Falta constituir (un órgano|órganos) en /, ''));

    const esperado = ['El Huertón', 'Marchigüe', 'Polpaico'];
    assert.deepEqual(enMiEmpresa, esperado);
    assert.deepEqual(enFormularioDeObra.sort(), esperado);
    assert.deepEqual(alConstituir.sort(), esperado);
    assert.deepEqual(enAlertas.sort(), esperado);
    assert.ok(!avisos.some((a) => /Bozco/.test(a.subject) && /Comité Paritario/.test(a.content)),
        'la empresa no recibe aviso de comité por el total');
});

test('constituir un comité a nivel empresa con obras queda como voluntario', async () => {
    const svc = new EstructuraPreventivaService();
    const p = await svc.obligacionesParaConstituir({
        tenantId: TENANT, ambito: EP.AMBITO.EMPRESA, personas: PERSONAS_CLIENTE, obras: OBRAS_CLIENTE,
    });
    assert.equal(p.dotacion, 125);
    const ob = EP.obligacionesDeAmbito({ ambito: EP.AMBITO.EMPRESA, entidad: p.entidad });
    assert.equal(ob[T.COMITE_PARITARIO].obligatorio, false);
    assert.equal(ob[T.DEPARTAMENTO_PREVENCION].obligatorio, true);
});

test('si no se pueden leer las personas, la alerta no cuenta cero ni avisa', async () => {
    PersonaService.prototype.listByTenant = async () => { throw new Error('DynamoDB no responde'); };
    const r = await revisarEstructuraFaltante(LUNES);
    assert.equal(avisos.length, 0);
    assert.equal(r.errores, 1);
});

test('si no se pueden leer los órganos, la alerta no supone que faltan', async () => {
    const send = docClient.send;
    docClient.send = async (cmd) => {
        if (cmd.constructor.name === 'QueryCommand' && cmd.input?.ExpressionAttributeValues?.[':p'] === 'ORG#') {
            throw new Error('timeout');
        }
        return send(cmd);
    };
    const r = await revisarEstructuraFaltante(LUNES);
    assert.equal(avisos.length, 0);
    assert.equal(r.errores, 1);
});

test('el resumen de empresa no se calcula sin la lista de obras', async () => {
    const svc = new EstructuraPreventivaService();
    await assert.rejects(() => svc.resumenAmbito({
        tenantId: TENANT, ambito: EP.AMBITO.EMPRESA, personas: PERSONAS_CLIENTE, obras: null, ahora: AHORA,
    }));
});
