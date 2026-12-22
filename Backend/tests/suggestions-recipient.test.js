const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const correo = require('../lib/correo');
const { docClient } = require('../lib/clients/dynamodb');

const sent = [];
const originals = { enviarCorreo: correo.enviarCorreo, send: docClient.send };

const event = {
    requestContext: { http: { method: 'POST' }, authorizer: { lambda: { sessionId: 's', personaId: 'p', tenantId: 't', rol: 'trabajador', permisos: '' } } },
    body: JSON.stringify({ userName: 'Ana', message: 'Una idea', source: '/' }),
};

const loadHandler = () => {
    delete require.cache[require.resolve('../handlers/suggestions/handler')];
    return require('../handlers/suggestions/handler');
};

beforeEach(() => {
    sent.length = 0;
    correo.enviarCorreo = async (msg) => { sent.push(msg); return { enviado: true }; };
    docClient.send = async () => ({});
});

afterEach(() => {
    correo.enviarCorreo = originals.enviarCorreo;
    docClient.send = originals.send;
    delete process.env.SUGGESTIONS_RECIPIENT;
});

test('the suggestion email goes to the configured recipient', async () => {
    process.env.SUGGESTIONS_RECIPIENT = 'soporte@example.cl';
    const res = await loadHandler().create(event);
    assert.equal(res.statusCode, 201);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].para, 'soporte@example.cl');
});

test('without a configured recipient the suggestion is saved and no email is sent', async () => {
    const res = await loadHandler().create(event);
    assert.equal(res.statusCode, 201);
    assert.equal(sent.length, 0);
});
