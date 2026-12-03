// Los tickets de soporte vencen por su propio plazo, no por el de la persona.
//
// Decision del 2 de diciembre de 2026: 12 meses desde el cierre. El plazo de la
// persona (hasta 5 años desde el termino del vinculo) es el de la EVIDENCIA, y
// un ticket no acredita cumplimiento de nada: es texto libre que puede traer
// datos de salud, asi que el plazo tiene que ser proporcional a para que se
// recogio.

const test = require('node:test');
const assert = require('node:assert');
const { FUENTES } = require('../lib/gobernanza/inventario');
const { planDeRetencion } = require('../lib/gobernanza/retencion');

const fuente = FUENTES.find((f) => f.tabla === 'SOPORTE_TABLE');
const meses = (d, n) => { const x = new Date(d); x.setMonth(x.getMonth() + n); return x; };
const hace = (n) => meses(new Date(), -n).toISOString();

test('el plazo cuenta 12 meses desde el cierre', () => {
    const cerrado = '2026-03-10T12:00:00Z';
    const hasta = fuente.plazoPropio({ cerradoEl: cerrado, recibidoEl: '2026-01-01T00:00:00Z' });
    assert.equal(hasta.toISOString().slice(0, 10), '2027-03-10');
});

test('si nunca se cerro, cuenta desde que llego', () => {
    // A los 12 meses nadie lo está atendiendo. Dejarlo para siempre por no
    // haberlo cerrado sería conservar por descuido.
    const hasta = fuente.plazoPropio({ cerradoEl: null, recibidoEl: '2026-03-10T12:00:00Z' });
    assert.equal(hasta.toISOString().slice(0, 10), '2027-03-10');
});

test('sin ninguna fecha no se inventa un vencimiento', () => {
    assert.equal(fuente.plazoPropio({ cerradoEl: null, recibidoEl: null }), null);
    assert.equal(fuente.plazoPropio({ recibidoEl: 'cualquier cosa' }), null);
});

/* ─── El motor lo respeta ────────────────────────────────────────────────── */

const personaActiva = { personaId: 'p-1', estado: 'activo', fechaTerminoVinculo: null };

test('un ticket viejo se suprime aunque la persona siga activa', () => {
    // Es el punto entero: con el plazo de la persona, un ticket de hace dos años
    // de alguien que sigue trabajando no vencería nunca.
    const plan = planDeRetencion({
        empresa: { tenantId: 't-1' },
        personas: [personaActiva],
        registros: { SOPORTE_TABLE: [{ ticketId: 'tk-viejo', personaId: 'p-1', recibidoEl: hace(26), cerradoEl: hace(25) }] },
    });
    const accion = plan.acciones.find((a) => a.clave === 'tk-viejo' || JSON.stringify(a.clave).includes('tk-viejo'));
    assert.ok(accion, `no planificó suprimir el ticket viejo: ${JSON.stringify(plan.acciones)}`);
    assert.equal(accion.accion, 'suprimir');
});

test('un ticket reciente se conserva', () => {
    const plan = planDeRetencion({
        empresa: { tenantId: 't-1' },
        personas: [personaActiva],
        registros: { SOPORTE_TABLE: [{ ticketId: 'tk-nuevo', personaId: 'p-1', recibidoEl: hace(2), cerradoEl: hace(1) }] },
    });
    assert.ok(!plan.acciones.some((a) => JSON.stringify(a.clave).includes('tk-nuevo')),
        'suprimió un ticket de hace un mes');
});

test('la retencion legal le gana al plazo propio', () => {
    // Un juicio en curso manda sobre cualquier plazo nuestro.
    const plan = planDeRetencion({
        empresa: { tenantId: 't-1', retencionLegal: true },
        personas: [{ ...personaActiva, retencionLegal: true }],
        registros: { SOPORTE_TABLE: [{ ticketId: 'tk-viejo', personaId: 'p-1', recibidoEl: hace(26), cerradoEl: hace(25) }] },
    });
    assert.ok(!plan.acciones.some((a) => JSON.stringify(a.clave).includes('tk-viejo')),
        'suprimió un ticket bajo retención legal');
});

test('un ticket sin personaId tambien vence', () => {
    // La regla 5 conserva lo que no tiene personas identificables. Acá el plazo
    // es de la FUENTE y no de nadie, así que esa regla no debe taparlo.
    const plan = planDeRetencion({
        empresa: { tenantId: 't-1' },
        personas: [personaActiva],
        registros: { SOPORTE_TABLE: [{ ticketId: 'tk-anon', personaId: null, recibidoEl: hace(26), cerradoEl: hace(25) }] },
    });
    assert.ok(plan.acciones.some((a) => JSON.stringify(a.clave).includes('tk-anon')),
        'un ticket sin personaId quedó conservado para siempre');
});
