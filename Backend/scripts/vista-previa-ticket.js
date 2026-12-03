#!/usr/bin/env node
/**
 * Vista previa de los correos de soporte. Ver docs/soporte-tickets.md §11.
 *
 *   node scripts/vista-previa-ticket.js [carpeta]
 *   AWS_PROFILE=... SOPORTE_EMAIL=... node scripts/vista-previa-ticket.js --enviar --stage dev
 */

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const plazos = require('../lib/soporte/plazos');
const { cuerpoDelCorreo, asuntoDe } = require('../handlers/soporte/handler');

const args = process.argv.slice(2);
const enviar = args.includes('--enviar');
const stage = args[args.indexOf('--stage') + 1];
// La carpeta es el primer suelto que no sea el valor de --stage.
const carpeta = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--stage') || '/tmp';

/** El que detiene una obra, el más común, y la duda que no es una falla. */
const EJEMPLOS = [
    {
        mensaje: 'No podemos firmar ninguna charla desde la mañana. Probamos con tres teléfonos '
            + 'distintos y en todos queda cargando. La cuadrilla está parada esperando.',
        bloqueo: plazos.BLOQUEO.NADIE_TRABAJA,
        alcance: plazos.ALCANCE.OBRA_COMPLETA,
        empresa: 'EBCO',
        obra: 'Edificio Las Condes 1420',
        persona: 'Gabriel Hinojosa',
        rol: 'jefe_obra',
        ruta: '/my-signatures',
        conSenal: true,
    },
    {
        mensaje: 'Al subir el plan de emergencias me dice que el archivo es muy grande, pero pesa 2 MB. '
            + 'Probé en PDF y en Word y pasa lo mismo.',
        bloqueo: plazos.BLOQUEO.FUNCION_CAIDA,
        alcance: plazos.ALCANCE.VARIAS_PERSONAS,
        empresa: 'EBCO',
        obra: 'Ampliación Clínica Maipú',
        persona: 'Esteban Maldonado',
        rol: 'prevencionista',
        ruta: '/obras/75c1d804/repositorio',
        conSenal: true,
    },
    {
        mensaje: '¿Se puede programar la charla de los lunes para todo el mes de una vez, '
            + 'en vez de crearla cada semana?',
        bloqueo: plazos.BLOQUEO.SIN_FALLA,
        alcance: null,
        empresa: 'EBCO',
        obra: 'Obra Los Pinos',
        persona: 'Felipe Flores',
        rol: 'supervisor',
        ruta: '/activities',
        conSenal: false,
    },
];

function armar(ej) {
    const prioridad = plazos.prioridadDe({ bloqueo: ej.bloqueo, alcance: ej.alcance });
    const recibidoEl = new Date().toISOString();
    const c = plazos.compromisosDe(prioridad, recibidoEl);
    return {
        ticketId: randomUUID(),
        tenantId: 'empresa-de-ejemplo',
        personaId: 'persona-de-ejemplo',
        mensaje: ej.mensaje,
        bloqueo: ej.bloqueo,
        alcance: ej.alcance,
        prioridad,
        recibidoEl,
        venceRespuesta: c.venceRespuesta,
        venceResolucion: c.venceResolucion,
        fueraDeCalendario: c.fueraDeCalendario,
        contexto: {
            ruta: ej.ruta,
            obraId: 'obra-de-ejemplo',
            version: 'fc0789a',
            conSenal: ej.conSenal,
            dispositivo: 'Mozilla/5.0 (Linux; Android 10; moto g(8) power) Chrome/119',
            ip: '190.44.12.7',
            rol: ej.rol,
        },
    };
}

async function main() {
    // El envío real necesita el entorno de la Lambda; la vista previa no toca AWS.
    if (enviar) {
        if (!['dev', 'prod'].includes(stage)) {
            console.error('\n  Para enviar hace falta --stage dev|prod.\n');
            process.exit(2);
        }
        require('./entorno').cargarEntornoDe(stage);
    }

    console.log('\n  Vista previa de los correos de soporte\n');
    const escritos = [];

    for (const ej of EJEMPLOS) {
        const ticket = armar(ej);
        const datos = { empresa: ej.empresa, obra: ej.obra, persona: ej.persona };
        const asunto = asuntoDe(ticket, ej.empresa, ej.obra);
        const { html, texto } = cuerpoDelCorreo(ticket, datos);

        console.log(`  ${ticket.prioridad}  ${asunto}`);
        console.log(`      responder antes de ${new Date(ticket.venceRespuesta).toLocaleString('es-CL', { timeZone: 'America/Santiago' })}`);
        console.log(`      resolver  antes de ${new Date(ticket.venceResolucion).toLocaleString('es-CL', { timeZone: 'America/Santiago' })}`);

        if (enviar) {
            const { enviarCorreo } = require('../lib/correo');
            const para = process.env.SOPORTE_EMAIL;
            if (!para) { console.error('\n  Falta SOPORTE_EMAIL para enviar.\n'); process.exit(2); }
            const r = await enviarCorreo({ para, asunto, html, texto });
            console.log(`      ${r.enviado ? `enviado a ${para}` : `no enviado: ${r.suprimida}`}`);
        } else {
            const archivo = path.join(carpeta, `ticket-${ticket.prioridad}.html`);
            // El correo va sin <html>; el navegador lo necesita para los acentos.
            fs.writeFileSync(archivo,
                `<!doctype html><meta charset="utf-8"><title>${asunto}</title>`
                + `<div style="background:#eef1f5;padding:24px">`
                + `<div style="max-width:680px;margin:0 auto;background:#fff;padding:24px;border-radius:8px">`
                + `<p style="font-family:Arial;color:#666;font-size:12px;margin:0 0 16px;border-bottom:1px solid #ddd;padding-bottom:12px">`
                + `<strong>Asunto:</strong> ${asunto}</p>${html}</div></div>`);
            escritos.push(archivo);
        }
        console.log('');
    }

    if (!enviar) {
        console.log('  Escritos (ábrelos en el navegador):');
        for (const a of escritos) console.log(`    ${a}`);
        console.log('\n  Para mandarlos de verdad: --enviar, con credenciales y SOPORTE_EMAIL.\n');
    }
}

main().catch((err) => { console.error(`\n  Error: ${err.message}\n`); process.exit(1); });
