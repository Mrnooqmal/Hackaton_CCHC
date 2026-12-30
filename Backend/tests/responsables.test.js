// El responsable por empresa: de dónde sale, quién puede escribirlo, cómo
// queda congelado en el ticket y cómo lo ve la consola.

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { responsableDe, tenantsConResponsable, EQUIPO, POR_TENANT } = require('../lib/responsables');
const { cuerpoDelCorreo } = require('../handlers/soporte/handler');
const { Tenant } = require('../lib/models/Tenant');

const VILICIC = '74143917-2f6b-4d56-a5c6-c8f6332d05b7';   // Alonso Cárdenas
const BOTTAI = '89438528-4e4d-44d4-a1fa-68620eb34d9c';    // Benjamín Pinto
const SIN_DUENO = 'b049eb56-c44b-4ffb-9397-ee6fe09ec7fa'; // Ruz Montevero: sin asignar

const ticketDe = (tenantId, responsable = null) => ({
    ticketId: 't-1', tenantId, personaId: 'p-1', prioridad: 'P2', responsable,
    mensaje: 'no puedo entrar', recibidoEl: '2026-12-23T16:22:05.471Z',
    venceRespuesta: '2026-12-24T18:22:00.000Z', venceResolucion: '2026-12-30T16:22:00.000Z',
    bloqueo: 'sin_falla', alcance: null, capturaClave: null,
    contexto: { ruta: '/mi-empresa', rol: 'admin', version: 'abc', conSenal: true, dispositivo: 'Chrome' },
});

/* ─── El mapa de respaldo ────────────────────────────────────────────────── */

test('cada empresa del mapa cae en una persona del equipo', () => {
    for (const [tenantId, clave] of Object.entries(POR_TENANT)) {
        assert.ok(EQUIPO[clave], `${tenantId} apunta a "${clave}", que no está en EQUIPO`);
        assert.ok(responsableDe(tenantId)?.nombre, `${tenantId} quedó sin nombre`);
    }
});

test('resuelve la persona que corresponde a cada empresa', () => {
    assert.equal(responsableDe(VILICIC).nombre, 'Alonso Cárdenas');
    assert.equal(responsableDe(BOTTAI).nombre, 'Benjamín Pinto');
});

test('una empresa sin responsable devuelve null, no un error', () => {
    assert.equal(responsableDe(SIN_DUENO), null);
    assert.equal(responsableDe('no-existe'), null);
    assert.equal(responsableDe(undefined), null);
    assert.equal(responsableDe(''), null);
});

test('ninguna empresa aparece dos veces', () => {
    const ids = tenantsConResponsable();
    assert.equal(new Set(ids).size, ids.length);
});

/* ─── Seguridad: quién puede escribirlo ──────────────────────────────────── */

test('el cliente NO puede asignarse un responsable', () => {
    // `updateConfig` escribe solo esta lista. Si `responsable` entra acá, un
    // admin de la empresa elige quién de nosotros la atiende.
    const fuente = require('fs').readFileSync(require.resolve('../lib/services/TenantService.js'), 'utf8');
    const lista = fuente.match(/const allowedFields = \[([\s\S]*?)\];/);
    assert.ok(lista, 'no se encontró la lista blanca de updateConfig');
    assert.ok(!lista[1].includes('responsable'), 'responsable quedó en la lista blanca de updateConfig');
});

test('el responsable no se le devuelve al cliente', () => {
    const t = new Tenant({ tenantId: 'x', nombre: 'Empresa', responsable: 'Alonso Cárdenas' });
    assert.equal(t.responsable, 'Alonso Cárdenas');
    assert.ok(!('responsable' in t.toSafeFormat()), 'toSafeFormat expone el responsable');
});

test('el responsable sobrevive a una escritura del tenant', () => {
    const t = new Tenant({
        tenantId: 'x', nombre: 'Empresa', responsable: 'Alonso Cárdenas',
        rutEmpresaCifrado: 'c', rutEmpresaHmac: 'h',
    });
    assert.equal(t.toDynamoItem().responsable, 'Alonso Cárdenas');
});

/* ─── El ticket ──────────────────────────────────────────────────────────── */

test('el ticket nombra al responsable que se le grabó', () => {
    const { html, texto } = cuerpoDelCorreo(ticketDe(VILICIC, 'Alonso Cárdenas'), { empresa: 'Constructora Vilicic SA' });
    assert.match(html, /Responsable/);
    assert.match(html, /Alonso Cárdenas/);
    assert.match(texto, /Responsable: Alonso Cárdenas/);
});

test('el ticket usa lo grabado, no el mapa: el reparto de ese día manda', () => {
    // Bottai es de Benjamín Pinto en el mapa de hoy, pero el ticket entró
    // cuando la llevaba otra persona. El correo debe decir la de entonces.
    const { texto } = cuerpoDelCorreo(ticketDe(BOTTAI, 'Adrean Torres'), { empresa: 'Bottai hnos SA' });
    assert.match(texto, /Responsable: Adrean Torres/);
    assert.ok(!texto.includes('Benjamín Pinto'), 'se coló el responsable actual');
});

test('un ticket viejo, sin el campo, muestra un guion', () => {
    const { html, texto } = cuerpoDelCorreo(ticketDe(BOTTAI), { empresa: 'Bottai hnos SA' });
    assert.match(texto, /Responsable: —/);
    assert.ok(!html.includes('Pinto'), 'inventó un responsable que el ticket no trae');
});

test('el responsable va junto a la empresa, no al final de la ficha', () => {
    const { texto } = cuerpoDelCorreo(ticketDe(BOTTAI, 'Benjamín Pinto'), { empresa: 'Bottai hnos SA' });
    const lineas = texto.split('\n');
    const iEmpresa = lineas.findIndex((l) => l.startsWith('Empresa:'));
    const iResp = lineas.findIndex((l) => l.startsWith('Responsable:'));
    assert.ok(iEmpresa !== -1 && iResp === iEmpresa + 1, 'Responsable debe ir justo bajo Empresa');
});

test('el resto del ticket no cambia', () => {
    const { texto } = cuerpoDelCorreo(ticketDe(BOTTAI, 'Benjamín Pinto'), { empresa: 'Bottai hnos SA', obra: 'Casa Matriz' });
    assert.match(texto, /no puedo entrar/);
    assert.match(texto, /Obra: Casa Matriz/);
    assert.match(texto, /Ticket: t-1/);
});
