process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { docClient } = require('../lib/clients/dynamodb');
const { crearDobleS3 } = require('./doble-s3');

let dobleS3;

// Reemplazar el archivo de un documento no debe destruir el anterior: la versión
// saliente se archiva en `versiones[]` y sube el contador `version`. Se mockea
// docClient.send para ejercitar el handler sin tocar DynamoDB.
const handler = require('../handlers/documents/handler');

let store;
let originalSend;

// Contexto de sesión que pone el autorizador. Los handlers de documentos exigen
// sesión y que el documento sea de la MISMA empresa, así que las pruebas firman
// sus llamadas como una persona de 't1' con permiso para subir documentos.
const SESION = {
    requestContext: {
        authorizer: {
            lambda: {
                sessionId: 's-1', personaId: 'p-editor', tenantId: 't1', rol: 'prevencionista',
                permisos: 'repositorio.subir,obra.subir_documentos',
            },
        },
    },
};

const ev = (id, body) => ({ ...SESION, pathParameters: { id }, body: JSON.stringify(body) });

/**
 * Reconstruye los valores escritos por el UpdateCommand capturado, resolviendo
 * cada par `nombre = :valor` de la UpdateExpression (los placeholders de nombre
 * y de valor no siempre coinciden).
 *
 * El lado izquierdo puede venir como placeholder (`#nombre`, que hay que resolver
 * contra ExpressionAttributeNames) o como nombre literal: `update` usa siempre lo
 * primero y `nuevaVersion` mezcla ambas formas.
 */
const escrito = (input) => {
    const out = {};
    const asignaciones = input.UpdateExpression.replace(/^SET\s+/, '').split(', ');
    for (const par of asignaciones) {
        const [ph, vh] = par.split(' = ');
        const campo = ph.startsWith('#') ? input.ExpressionAttributeNames[ph] : ph;
        out[campo] = input.ExpressionAttributeValues[vh];
    }
    return out;
};

beforeEach(() => {
    // Los escritores de documentos leen la huella del archivo de S3 (H-7).
    dobleS3 = crearDobleS3();
    store = { doc: null, updates: [], deletes: [] };
    originalSend = docClient.send;
    docClient.send = async (cmd) => {
        const name = cmd.constructor.name;
        const input = cmd.input || {};
        if (name === 'GetCommand') return { Item: store.doc };
        if (name === 'UpdateCommand') { store.updates.push(input); return { Attributes: store.doc }; }
        if (name === 'DeleteCommand') { store.deletes.push(input); return {}; }
        return {};
    };
});

afterEach(() => { docClient.send = originalSend; dobleS3.restaurar(); });

test('reemplazar el archivo archiva la versión anterior y sube el contador', async () => {
    store.doc = {
        documentId: 'd1',
        tenantId: 't1',
        s3Key: 'tenants/t1/obras/politica-v1.pdf',
        archivoNombre: 'politica-v1.pdf',
        version: 1,
        createdBy: 'p-1',
        creatorName: 'Ana Prevención',
        updatedAt: '2026-03-01T10:00:00.000Z',
        createdAt: '2026-02-01T10:00:00.000Z',
    };

    const res = await handler.update(ev('d1', { s3Key: 'tenants/t1/obras/politica-v2.pdf', archivoNombre: 'politica-v2.pdf' }));
    assert.equal(res.statusCode, 200);

    const w = escrito(store.updates[0]);
    assert.equal(w.version, 2, 'el contador de versión sube');
    assert.equal(w.versiones.length, 1, 'se archiva exactamente una versión');

    const [v1] = w.versiones;
    assert.equal(v1.version, 1);
    assert.equal(v1.s3Key, 'tenants/t1/obras/politica-v1.pdf', 'conserva el archivo anterior');
    assert.equal(v1.archivoNombre, 'politica-v1.pdf');
    assert.equal(v1.publicadaEn, '2026-03-01T10:00:00.000Z', 'conserva la fecha de subida');
    assert.equal(v1.publicadaPorNombre, 'Ana Prevención');
});

test('el historial se acumula: la segunda actualización deja dos versiones', async () => {
    store.doc = {
        documentId: 'd1',
        tenantId: 't1',
        s3Key: 'tenants/t1/obras/v2.pdf',
        version: 2,
        versiones: [{ version: 1, s3Key: 'tenants/t1/obras/v1.pdf', publicadaEn: '2026-02-01T00:00:00.000Z' }],
        updatedAt: '2026-03-01T00:00:00.000Z',
    };

    await handler.update(ev('d1', { s3Key: 'tenants/t1/obras/v3.pdf' }));

    const w = escrito(store.updates[0]);
    assert.equal(w.version, 3);
    assert.deepEqual(w.versiones.map((v) => v.version), [1, 2], 'conserva el historial previo y suma el actual');
    assert.equal(w.versiones[1].s3Key, 'tenants/t1/obras/v2.pdf');
});

test('actualizar metadatos sin cambiar el archivo no crea versiones', async () => {
    store.doc = { documentId: 'd1', tenantId: 't1', s3Key: 'tenants/t1/obras/v1.pdf', version: 1 };

    await handler.update(ev('d1', { fechaCaducidad: '2027-01-01' }));

    const w = escrito(store.updates[0]);
    assert.equal(w.versiones, undefined, 'no se archiva nada');
    assert.equal(w.version, undefined, 'el contador no se mueve');
    assert.equal(w.fechaCaducidad, '2027-01-01');
});

test('reenviar el mismo s3Key no crea una versión duplicada', async () => {
    store.doc = { documentId: 'd1', tenantId: 't1', s3Key: 'tenants/t1/obras/v1.pdf', version: 1 };

    await handler.update(ev('d1', { s3Key: 'tenants/t1/obras/v1.pdf', fechaCaducidad: '2027-01-01' }));

    const w = escrito(store.updates[0]);
    assert.equal(w.versiones, undefined);
    assert.equal(w.version, undefined);
});

test('la primera subida (documento sin archivo) no genera versión previa', async () => {
    store.doc = { documentId: 'd1', tenantId: 't1', s3Key: null, version: 1 };

    await handler.update(ev('d1', { s3Key: 'tenants/t1/obras/v1.pdf' }));

    const w = escrito(store.updates[0]);
    assert.equal(w.versiones, undefined, 'no hay nada anterior que archivar');
});

test('reemplazar el archivo cambia la clave del PDF estampado', async () => {
    // Antes el estampado vivía en una clave fija y había que acordarse de
    // anularlo acá, en `nuevaVersion` y en `nuevaVersionCorporativa`: bastaba con
    // que un cuarto camino lo olvidara para entregar como documento firmado un
    // PDF de otra versión. Ahora la clave se deriva del archivo y de las firmas,
    // así que la invalidación no depende de que nadie se olvide.
    const { claveEstampado } = require('../lib/almacenamiento');
    const firmas = [{ token: 'tok-1' }, { token: 'tok-2' }];

    const antes = claveEstampado({ tenantId: 't1', documentId: 'd1', s3KeyOriginal: 'tenants/t1/obras/v1.pdf', firmas });
    const despues = claveEstampado({ tenantId: 't1', documentId: 'd1', s3KeyOriginal: 'tenants/t1/obras/v2.pdf', firmas });

    assert.notEqual(antes, despues, 'otro archivo, otra clave');

    // Y el update ya no escribe ningún campo de caché.
    store.doc = { documentId: 'd1', tenantId: 't1', s3Key: 'tenants/t1/obras/v1.pdf', version: 1 };
    await handler.update(ev('d1', { s3Key: 'tenants/t1/obras/v2.pdf' }));
    const w = escrito(store.updates[0]);
    assert.equal('documentoFirmadoS3Key' in w, false);
    assert.equal('documentoFirmadoFirmaCount' in w, false);
});

test('una firma nueva cambia la clave del PDF estampado', async () => {
    const { claveEstampado } = require('../lib/almacenamiento');
    const base = { tenantId: 't1', documentId: 'd1', s3KeyOriginal: 'tenants/t1/obras/v1.pdf' };

    const conDos = claveEstampado({ ...base, firmas: [{ token: 'a' }, { token: 'b' }] });
    const conTres = claveEstampado({ ...base, firmas: [{ token: 'a' }, { token: 'b' }, { token: 'c' }] });
    // Mismo conteo, firmas distintas: por eso la huella usa los tokens y no la
    // cantidad.
    const otrasDos = claveEstampado({ ...base, firmas: [{ token: 'a' }, { token: 'z' }] });

    assert.notEqual(conDos, conTres);
    assert.notEqual(conDos, otrasDos);
    assert.equal(conDos, claveEstampado({ ...base, firmas: [{ token: 'a' }, { token: 'b' }] }),
        'sin cambios, la misma clave: diez descargas simultáneas reutilizan el archivo');
});

// ── MIPER versionada (FUF ítem 6, Art. 7 inc. 9). La MIPER es un documento de la
//    fase PLAN, pero al revisarla hay que re-informarla y re-firmarla igual que un
//    procedimiento, así que entra en TIPOS_PROCEDIMIENTO y acepta /nueva-version.

const evVersion = (id, body) => ({ ...SESION, pathParameters: { id }, body: JSON.stringify(body) });

test('la MIPER acepta publicar una nueva versión', async () => {
    store.doc = {
        documentId: 'd-miper', tenantId: 't1', tipo: 'MIPER', titulo: 'MIPER Obra Central',
        s3Key: 'tenants/t1/obras/miper-v1.pdf', version: 1,
        asignaciones: [
            { personaId: 'p-1', estado: 'firmado', fechaFirma: '2026-04-01T12:00:00.000Z' },
            { personaId: 'p-2', estado: 'firmado', fechaFirma: '2026-04-02T12:00:00.000Z' },
        ],
        firmas: [{ personaId: 'p-1', token: 'tok-1' }],
    };

    const res = await handler.nuevaVersion(evVersion('d-miper', {
        s3Key: 'tenants/t1/obras/miper-v2.pdf',
        motivo: 'Se incorporó el riesgo de sílice tras el cambio de faena',
    }));

    assert.equal(res.statusCode, 200);
    const w = escrito(store.updates[0]);
    assert.equal(w.version, 2);
    assert.equal(w.s3Key, 'tenants/t1/obras/miper-v2.pdf');
    assert.equal(w.versiones.length, 1, 'la v1 queda archivada');
    assert.equal(w.versiones[0].s3Key, 'tenants/t1/obras/miper-v1.pdf');
});

test('publicar una versión de la MIPER obliga a re-firmar', async () => {
    store.doc = {
        documentId: 'd-miper', tenantId: 't1', tipo: 'MIPER', titulo: 'MIPER Obra Central',
        s3Key: 'tenants/t1/obras/miper-v1.pdf', version: 1,
        asignaciones: [
            { personaId: 'p-1', estado: 'firmado', fechaFirma: '2026-04-01T12:00:00.000Z' },
            { personaId: 'p-2', estado: 'firmado', fechaFirma: '2026-04-02T12:00:00.000Z' },
        ],
        firmas: [{ personaId: 'p-1', token: 'tok-1' }],
    };

    await handler.nuevaVersion(evVersion('d-miper', { s3Key: 'tenants/t1/obras/miper-v2.pdf', motivo: 'Revisión anual' }));

    const w = escrito(store.updates[0]);
    assert.deepEqual(w.asignaciones.map((a) => a.estado), ['pendiente', 'pendiente']);
    assert.deepEqual(w.asignaciones.map((a) => a.fechaFirma), [null, null]);
    assert.deepEqual(w.firmas, [], 'las firmas de la v1 no valen sobre el archivo nuevo');
    assert.deepEqual(
        w.versiones[0].firmasArchivadas,
        [{ personaId: 'p-1', token: 'tok-1' }],
        'las firmas de la v1 quedan en el snapshot para auditoría',
    );
});

test('MATRIZ_MIPPER (alias histórico) también se versiona', async () => {
    store.doc = { documentId: 'd-old', tenantId: 't1', tipo: 'MATRIZ_MIPPER', s3Key: 'tenants/t1/obras/matriz-v1.pdf', version: 1 };

    const res = await handler.nuevaVersion(evVersion('d-old', { s3Key: 'tenants/t1/obras/matriz-v2.pdf', motivo: 'Actualización' }));

    assert.equal(res.statusCode, 200);
});

test('un documento no versionable sigue rechazando /nueva-version', async () => {
    store.doc = { documentId: 'd-mapa', tenantId: 't1', tipo: 'MAPA_RIESGOS', s3Key: 'tenants/t1/obras/mapa-v1.pdf', version: 1 };

    const res = await handler.nuevaVersion(evVersion('d-mapa', { s3Key: 'tenants/t1/obras/mapa-v2.pdf', motivo: 'Cambio' }));

    assert.equal(res.statusCode, 400);
    assert.equal(store.updates.length, 0);
});

test('publicar una versión exige motivo', async () => {
    store.doc = { documentId: 'd-miper', tenantId: 't1', tipo: 'MIPER', s3Key: 'tenants/t1/obras/miper-v1.pdf', version: 1 };

    const res = await handler.nuevaVersion(evVersion('d-miper', { s3Key: 'tenants/t1/obras/miper-v2.pdf' }));

    assert.equal(res.statusCode, 400);
    assert.match(JSON.parse(res.body).error, /motivo/i);
});

// ── Eliminar un documento (requisitos con varios documentos, ej. planes de
//    emergencia). Una firma es un registro con validez legal: no se borra.
test('elimina un documento sin firmas', async () => {
    store.doc = { documentId: 'd1', tenantId: 't1', titulo: 'Plan de evacuación torre A', firmas: [] };

    const res = await handler.remove({ ...SESION, pathParameters: { id: 'd1' }, queryStringParameters: null });

    assert.equal(res.statusCode, 200);
    assert.equal(store.deletes.length, 1, 'se envió el DeleteCommand');
    assert.deepEqual(store.deletes[0].Key, { documentId: 'd1' });
});

test('no elimina un documento ya firmado', async () => {
    store.doc = { documentId: 'd1', tenantId: 't1', firmas: [{ personaId: 'p1', token: 'abc' }] };

    const res = await handler.remove({ ...SESION, pathParameters: { id: 'd1' }, queryStringParameters: null });

    assert.equal(res.statusCode, 409);
    assert.equal(store.deletes.length, 0, 'no se borra nada');
    assert.match(JSON.parse(res.body).error, /firmas/i);
});

test('devuelve 404 si el documento no existe', async () => {
    store.doc = null;

    const res = await handler.remove({ ...SESION, pathParameters: { id: 'inexistente' }, queryStringParameters: null });

    assert.equal(res.statusCode, 404);
    assert.equal(store.deletes.length, 0);
});

// ─── Firmantes de la versión nueva ───────────────────────────────────────────
//
// Al publicar una versión se puede cambiar quién la firma. Sin `firmantes` se
// conservan las mismas personas; con la lista, esa lista manda.

const { PersonaService } = require('../lib/services/PersonaService');
const { eventBus } = require('../lib/events/EventBus');

const conFirmantes = async (doc, body, personas = {}) => {
    store.doc = doc;
    const getById = PersonaService.prototype.getById;
    const emit = eventBus.emit;
    const avisos = [];
    PersonaService.prototype.getById = async (id) => personas[id] || null;
    eventBus.emit = async (evento, data) => { avisos.push({ evento, data }); };
    try {
        const res = await handler.nuevaVersion(ev(doc.documentId, { s3Key: 'tenants/t1/obras/miper-v2.pdf', motivo: 'Revisión anual', versionEsperada: 1, ...body }));
        return { res, avisos, w: store.updates.length ? escrito(store.updates[0]) : null };
    } finally {
        PersonaService.prototype.getById = getById;
        eventBus.emit = emit;
    }
};
const miper = (asignaciones) => ({
    documentId: 'm1', tenantId: 't1', tipo: 'MIPER', titulo: 'MIPER', s3Key: 'tenants/t1/obras/miper-v1.pdf', version: 1, asignaciones,
});
const asig = (personaId, estado = 'firmado') => ({ personaId, nombre: personaId, estado, fechaFirma: estado === 'firmado' ? '2026-08-01' : null });

test('sin firmantes, la versión nueva la re-firman las mismas personas', async () => {
    const { res, w } = await conFirmantes(miper([asig('ana'), asig('luis')]), {});
    assert.equal(res.statusCode, 200);
    assert.deepEqual(w.asignaciones.map((a) => [a.personaId, a.estado]), [['ana', 'pendiente'], ['luis', 'pendiente']]);
});

test('con firmantes, se quita a quien sale y se agrega a quien entra', async () => {
    const { res, w, avisos } = await conFirmantes(
        miper([asig('ana'), asig('luis')]),
        { firmantes: ['ana', 'eva'] },
        { eva: { personaId: 'eva', tenantId: 't1', nombre: 'Eva', apellido: 'Díaz', rut: null } },
    );
    assert.equal(res.statusCode, 200);
    assert.deepEqual(w.asignaciones.map((a) => [a.personaId, a.estado]), [['ana', 'pendiente'], ['eva', 'pendiente']]);
    // Lo que Luis firmó de la v1 queda en el historial.
    assert.deepEqual(w.versiones[0].asignacionesArchivadas.map((a) => a.personaId), ['ana', 'luis']);
    const reFirma = avisos.find((a) => a.evento === 'document.version.updated');
    assert.deepEqual(reFirma.data.firmanteIds, ['ana'], 'la re-firma es solo para quien firmaba la anterior');
    const asignado = avisos.find((a) => a.evento === 'document.assigned');
    assert.deepEqual(asignado.data.userIds, ['eva'], 'la persona agregada recibe el aviso de asignación');
});

test('un firmante de otra empresa se rechaza y no se publica nada', async () => {
    const { res } = await conFirmantes(miper([asig('ana')]), { firmantes: ['ajeno'] },
        { ajeno: { personaId: 'ajeno', tenantId: 'otra', nombre: 'X' } });
    assert.equal(res.statusCode, 400);
    assert.equal(store.updates.length, 0);
});

// ─── Una firma solo existe si pasó por PIN o vale ────────────────────────────
//
// La carga masiva de onboarding mandaba `asignaciones` con cada persona en
// "firmado", creyendo que así la marcaba como firmada. La ruta lo descartaba en
// silencio. Ahora lo rechaza: editar el documento no es firmarlo.

test('editar el documento no puede marcar firmas: asignaciones, firmas o firma del relator', async () => {
    for (const campo of [
        { asignaciones: [{ personaId: 'p-1', estado: 'firmado', fechaFirma: '2026-09-26T00:00:00.000Z' }] },
        { firmas: [{ token: 'SIG-INVENTADA', personaId: 'p-1' }] },
        { firmaRelator: { personaId: 'p-2', estado: 'firmado' } },
    ]) {
        store.doc = { documentId: 'd-1', tenantId: 't1', tipo: 'PROCEDIMIENTO_TRABAJO', s3Key: 'tenants/t1/obras/v1.pdf', asignaciones: [], firmas: [] };
        store.updates = [];
        const res = await handler.update(ev('d-1', { s3Key: 'tenants/t1/obras/v2.pdf', ...campo }));
        assert.equal(res.statusCode, 400, `se rechaza ${Object.keys(campo)[0]}`);
        assert.equal(store.updates.length, 0, 'y no se escribe nada, ni siquiera el archivo');
    }
});

const firmadoPor = (personaId) => ({
    documentId: 'd1', tenantId: 't1', tipo: 'RESPONSABILIDADES', titulo: 'Responsabilidades',
    s3Key: 'tenants/t1/obras/v1.pdf', version: 1,
    firmas: [{ personaId, token: 'tok-1' }],
    asignaciones: [{ personaId, estado: 'firmado', fechaFirma: '2026-03-01T00:00:00.000Z' }],
});

test('reemplazar el archivo de un documento firmado archiva las firmas y pide firmar de nuevo', async () => {
    store.doc = firmadoPor('ana');
    const base = docClient.send;
    docClient.send = async (cmd) => {
        if (cmd.constructor.name === 'QueryCommand' && cmd.input.IndexName === 'personaId-index') {
            return { Items: [{ signatureId: 'sig-1' }] };
        }
        return base(cmd);
    };

    const res = await handler.update(ev('d1', { s3Key: 'tenants/t1/obras/v2.pdf' }));
    assert.equal(res.statusCode, 200);

    assert.deepEqual(store.updates[0].Key, { signatureId: 'sig-1' });
    assert.equal(store.updates[0].ExpressionAttributeValues[':s'], 'superada');
    const w = escrito(store.updates[1]);
    assert.deepEqual(w.firmas, []);
    assert.equal(w.asignaciones[0].estado, 'pendiente');
    assert.equal(w.asignaciones[0].fechaFirma, null);
    assert.equal(w.versiones[0].firmasArchivadas[0].token, 'tok-1');
    assert.equal(w.versiones[0].asignacionesArchivadas[0].estado, 'firmado');
});

test('editar metadatos o reenviar el mismo archivo no toca las firmas', async () => {
    for (const cuerpo of [{ titulo: 'Otro' }, { s3Key: 'tenants/t1/obras/v1.pdf' }]) {
        store.doc = firmadoPor('ana');
        store.updates = [];
        await handler.update(ev('d1', cuerpo));
        assert.equal(store.updates.length, 1);
        const w = escrito(store.updates[0]);
        assert.equal(w.firmas, undefined);
        assert.equal(w.asignaciones, undefined);
    }
});

test('la evidencia reutilizada no cuenta como firma al reemplazar', async () => {
    store.doc = {
        documentId: 'd1', tenantId: 't1', s3Key: 'tenants/t1/obras/v1.pdf', version: 1, firmas: [],
        asignaciones: [{ personaId: 'ana', estado: 'firmado', fechaFirma: '2026-03-01T00:00:00.000Z', reutilizado: true }],
    };
    await handler.update(ev('d1', { s3Key: 'tenants/t1/obras/v2.pdf' }));
    assert.equal(escrito(store.updates[0]).asignaciones, undefined);
});

const conFirmasValidas = () => {
    const superadas = [];
    const base = docClient.send;
    docClient.send = async (cmd) => {
        const { constructor, input } = cmd;
        if (constructor.name === 'QueryCommand' && input.IndexName === 'personaId-index') {
            return { Items: [{ signatureId: `sig-${input.ExpressionAttributeValues[':p']}` }] };
        }
        if (constructor.name === 'UpdateCommand' && input.Key.signatureId) {
            superadas.push(input.Key.signatureId);
            return {};
        }
        return base(cmd);
    };
    return superadas;
};

test('publicar una nueva versión supera las firmas de todas las personas del documento', async () => {
    const superadas = conFirmasValidas();
    const { res } = await conFirmantes(miper([asig('ana'), asig('luis', 'pendiente')]), {});
    assert.equal(res.statusCode, 200);
    assert.deepEqual(superadas.sort(), ['sig-ana', 'sig-luis']);
});

test('publicar una versión corporativa supera las firmas de cada copia', async () => {
    const superadas = conFirmasValidas();
    const base = docClient.send;
    docClient.send = async (cmd) => {
        if (cmd.constructor.name === 'QueryCommand' && cmd.input.IndexName === 'tenantId-index') {
            return { Items: ['ana', 'luis'].map((p) => ({ ...miper([asig(p)]), documentId: `copia-${p}`, tipo: 'REGLAMENTO_INTERNO' })) };
        }
        return base(cmd);
    };
    const res = await handler.nuevaVersionCorporativa({
        ...SESION, body: JSON.stringify({ tipo: 'REGLAMENTO_INTERNO', s3Key: 'tenants/t1/obras/ri-v2.pdf', motivo: 'Revisión anual' }),
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(superadas.sort(), ['sig-ana', 'sig-luis']);
});

test('la primera subida sobre un documento firmado no reabre firmas ni crea versión', async () => {
    store.doc = { ...firmadoPor('ana'), s3Key: null };
    const res = await handler.update(ev('d1', { s3Key: 'tenants/t1/obras/v1.pdf' }));
    assert.equal(res.statusCode, 200);
    const w = escrito(store.updates[0]);
    assert.equal(store.updates.length, 1);
    assert.equal(w.firmas, undefined);
    assert.equal(w.version, undefined);
});

test('si no se pueden superar las firmas, no se escribe el documento', async () => {
    store.doc = firmadoPor('ana');
    const base = docClient.send;
    docClient.send = async (cmd) => {
        if (cmd.constructor.name === 'QueryCommand' && cmd.input.IndexName === 'personaId-index') throw new Error('sin capacidad');
        return base(cmd);
    };
    const res = await handler.update(ev('d1', { s3Key: 'tenants/t1/obras/v2.pdf' }));
    assert.equal(res.statusCode, 500);
    assert.equal(store.updates.length, 0);
});

test('reemplazar exige que el documento no haya cambiado desde que se leyó', async () => {
    store.doc = { ...firmadoPor('ana'), updatedAt: '2026-03-02T00:00:00.000Z' };
    const base = docClient.send;
    docClient.send = async (cmd) => {
        if (cmd.constructor.name === 'UpdateCommand' && cmd.input.ConditionExpression) {
            assert.equal(cmd.input.ExpressionAttributeValues[':leido'], '2026-03-02T00:00:00.000Z');
            throw Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' });
        }
        return base(cmd);
    };
    const res = await handler.update(ev('d1', { s3Key: 'tenants/t1/obras/v2.pdf' }));
    assert.equal(res.statusCode, 409);
});

test('con solo persona.onboarding no se reemplaza un documento firmado por varias personas', async () => {
    const soloOnboarding = (cuerpo) => {
        const e = ev('d1', cuerpo);
        return { ...e, requestContext: { authorizer: { lambda: { ...e.requestContext.authorizer.lambda, permisos: 'persona.onboarding' } } } };
    };
    store.doc = { ...firmadoPor('ana'), clasificacion: 'obra' };
    assert.equal((await handler.update(soloOnboarding({ s3Key: 'tenants/t1/obras/v2.pdf' }))).statusCode, 403);
    assert.equal(store.updates.length, 0);

    store.doc = { ...firmadoPor('ana'), clasificacion: 'diario' };
    assert.equal((await handler.update(soloOnboarding({ s3Key: 'tenants/t1/obras/v2.pdf' }))).statusCode, 200);
});

test('reemplazar o publicar reinicia la firma del relator y quita la marca de asistida', async () => {
    const conRelator = () => ({
        ...miper([{ ...asig('ana'), asistidoPor: 'p-asiste' }]),
        firmaRelator: { personaId: 'rel', estado: 'firmado' },
    });
    const { w } = await conFirmantes(conRelator(), {});
    assert.equal(w.firmaRelator.estado, 'pendiente');
    assert.equal(w.versiones[0].firmaRelator.personaId, 'rel');
    assert.equal('asistidoPor' in w.asignaciones[0], false);

    store.doc = conRelator();
    store.updates = [];
    await handler.update(ev('m1', { s3Key: 'tenants/t1/obras/miper-v2.pdf' }));
    const u = escrito(store.updates.find((x) => x.Key.documentId));
    assert.equal(u.firmaRelator.estado, 'pendiente');
    assert.equal('asistidoPor' in u.asignaciones[0], false);
});

const falloAlEscribirElDocumento = (nombre) => {
    const estados = [];
    const base = docClient.send;
    docClient.send = async (cmd) => {
        const { constructor, input } = cmd;
        if (constructor.name === 'QueryCommand' && input.IndexName === 'personaId-index') return { Items: [{ signatureId: 'sig-1' }] };
        if (constructor.name === 'UpdateCommand' && input.Key.signatureId) {
            estados.push(input.ExpressionAttributeValues[':s'] || input.ExpressionAttributeValues[':v']);
            return {};
        }
        if (constructor.name === 'UpdateCommand') throw Object.assign(new Error('no se escribió'), { name: nombre });
        return base(cmd);
    };
    return estados;
};

test('si el documento no se puede escribir, las firmas vuelven a ser válidas', async () => {
    store.doc = firmadoPor('ana');
    let estados = falloAlEscribirElDocumento('ConditionalCheckFailedException');
    const res = await handler.update(ev('d1', { s3Key: 'tenants/t1/obras/v2.pdf' }));
    assert.ok(res.statusCode >= 400);
    assert.deepEqual(estados, ['superada', 'valida']);

    docClient.send = async (cmd) => (cmd.constructor.name === 'GetCommand' ? { Item: store.doc } : {});
    estados = falloAlEscribirElDocumento('InternalServerError');
    const publicada = await conFirmantes(miper([asig('ana')]), {});
    assert.equal(publicada.res.statusCode, 500);
    assert.deepEqual(estados, ['superada', 'valida']);
});
