/**
 * Tickets de soporte de la marcha blanca.
 *
 * ── Qué promete este módulo, y qué no ────────────────────────────────────────
 *
 * Promete tres cosas, y las tres son ciertas en el momento de escribirlas y
 * siguen siéndolo para siempre: que el ticket se recibió, a qué hora, con qué
 * prioridad, y hasta cuándo nos comprometimos a responder.
 *
 * **No promete un estado.** Un ticket con "en curso" que nadie mueve porque el
 * soporte se atiende por correo es peor que no mostrar nada: a las tres semanas
 * sigue diciendo "recibido", la constructora concluye que nadie lo leyó y deja
 * de usar el canal. El estado llega cuando exista la consola que lo mantenga.
 *
 * ── Lo que no se puede negociar ──────────────────────────────────────────────
 *
 *   - La empresa y la persona salen de la SESIÓN, nunca del cuerpo. Si vinieran
 *     del cuerpo, cualquiera abriría tickets a nombre de otra constructora.
 *   - La prioridad la deriva el servidor de dos preguntas. Si el cliente la
 *     mandara, todo sería P1 y la tabla de plazos no significaría nada.
 *   - El ticket se guarda aunque el correo falle, y el correo sale aunque la
 *     escritura falle. Ninguna de las dos puede perder el caso: quien reporta
 *     una falla no puede quedarse sin canal justo cuando lo necesita.
 *
 * ── Dónde se atiende ─────────────────────────────────────────────────────────
 *
 * El correo llega a la casilla de soporte con el asunto armado para rutear sin
 * desplegar nada: `[P1] EBCO · Obra Los Pinos · <resumen>`. Las reglas del buzón
 * reparten por prioridad, empresa u obra, y cambiar quién atiende qué no toca el
 * código.
 *
 * El P1 de verdad —la aplicación no abre— nunca va a llegar por acá: un
 * formulario dentro de la app no sirve para avisar que la app no carga. Por eso
 * el formulario muestra los canales directos cuando la respuesta es "nadie puede
 * trabajar", y este módulo cubre bien P2, P3 y P4.
 */

const { v4: uuidv4 } = require('uuid');
const { PutCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../../lib/clients/dynamodb');
const { enviarCorreo } = require('../../lib/correo');
const { success, created, error } = require('../../lib/utils/response');
const { conSesion, sesionPuede } = require('../../lib/auth/sesion');
const { PERMISSIONS } = require('../../lib/permissions');
const { escaparHtml } = require('../../lib/escaparHtml');
const { registrarFallo } = require('../../lib/degradacion');
const { fechaHoraChile } = require('../../lib/utils/fechaChile');
const plazos = require('../../lib/soporte/plazos');

const TABLA = () => process.env.SOPORTE_TABLE || 'SoporteTickets';
const INDICE_EMPRESA = 'tenantId-recibidoEl-index';

/**
 * Casilla que recibe los tickets: la misma que recibe las alarmas de operación,
 * que es una bandeja compartida y no el correo de una persona.
 *
 * Va fija en `serverless.yml` (apuntando a `custom.destinatarioAlertas`, sin
 * `${env:}`), y acá se repite como respaldo para que una Lambda a la que le
 * falte la variable mande el ticket a donde alguien lo va a leer, en vez de
 * perderlo. Se lee del entorno —y no se escribe la dirección directamente en el
 * envío— para que las pruebas puedan apuntarla a otra parte sin mandar correo de
 * verdad, y para que la vista previa pueda mandarse a uno mismo.
 */
const CASILLA = () => process.env.SOPORTE_EMAIL || 'soporte@buildandserve.cl';

/** Tope del texto libre. Un relato más largo que esto va por correo, no por el formulario. */
const LARGO_MENSAJE = 2000;

/* ─── Lectura de lo que llega ────────────────────────────────────────────── */

const texto = (v, max) => String(v ?? '').trim().slice(0, max);

/**
 * Contexto que el sistema captura solo.
 *
 * Vale más que cualquier pregunta: "no puedo firmar" no se resuelve, y "no puedo
 * firmar, Obra Los Pinos, pantalla Mis Firmas, rol trabajador, sin señal,
 * versión 5813205" se resuelve leyéndolo.
 *
 * Todo se acota: son datos de diagnóstico, no un lugar donde quepa un relato.
 */
function contextoDe(body, event, sesion) {
    return {
        ruta: texto(body.ruta, 200) || null,
        obraId: texto(body.obraId, 64) || null,
        version: texto(body.version, 60) || null,
        conSenal: typeof body.conSenal === 'boolean' ? body.conSenal : null,
        dispositivo: texto(event?.headers?.['user-agent'], 200) || null,
        ip: event?.requestContext?.http?.sourceIp || null,
        rol: sesion.rol || null,
    };
}

/* ─── El correo ──────────────────────────────────────────────────────────── */

const ETIQUETA_BLOQUEO = {
    nadie_trabaja: 'Nadie puede trabajar',
    funcion_caida: 'Una función no deja seguir',
    con_rodeo: 'Se puede, dando una vuelta',
    sin_falla: 'No hay falla: duda o idea',
};
const ETIQUETA_ALCANCE = {
    obra_completa: 'Toda la obra',
    varias_personas: 'Varias personas',
    solo_yo: 'Solo quien reporta',
};

/** Fecha y hora de Chile, que es como se lee un plazo en la obra. */
const enChile = (iso) => {
    const { fecha, horario } = fechaHoraChile(iso);
    return `${fecha} ${horario.slice(0, 5)}`;
};

/**
 * El asunto lleva todo lo necesario para rutear con una regla del buzón, sin
 * abrir el correo y sin desplegar nada cuando cambie quién atiende qué.
 */
function asuntoDe(ticket, empresa, obra) {
    const resumen = ticket.mensaje.split('\n')[0].slice(0, 70);
    const donde = [empresa, obra].filter(Boolean).join(' · ');
    return `[${ticket.prioridad}] ${donde ? `${donde} · ` : ''}${resumen}`;
}

function cuerpoDelCorreo(ticket, { empresa, obra, persona }) {
    const e = escaparHtml;
    const filas = [
        ['Prioridad', ticket.prioridad],
        ['Empresa', empresa || ticket.tenantId],
        ['Obra', obra || '—'],
        ['Quien reporta', `${persona || ticket.personaId} (${ticket.contexto.rol || 'sin rol'})`],
        ['Recibido', enChile(ticket.recibidoEl)],
        ['Responder antes de', enChile(ticket.venceRespuesta)],
        ['Resolver antes de', enChile(ticket.venceResolucion)],
        ['Puede trabajar', ETIQUETA_BLOQUEO[ticket.bloqueo] || ticket.bloqueo],
        ['A quiénes afecta', ETIQUETA_ALCANCE[ticket.alcance] || '—'],
        ['Pantalla', ticket.contexto.ruta || '—'],
        ['Señal', ticket.contexto.conSenal === null ? '—' : (ticket.contexto.conSenal ? 'sí' : 'sin señal')],
        ['Versión', ticket.contexto.version || '—'],
        ['Dispositivo', ticket.contexto.dispositivo || '—'],
        ['Ticket', ticket.ticketId],
    ];

    const html = `
<div style="font-family:Arial,Helvetica,sans-serif;color:#111;font-size:14px">
  <h2 style="color:#1F3864;margin:0 0 4px">Ticket ${e(ticket.prioridad)}</h2>
  <p style="color:#666;margin:0 0 16px">Responder antes de ${e(enChile(ticket.venceRespuesta))} (hora de Chile)</p>
  <div style="white-space:pre-wrap;background:#f5f7fa;border-left:3px solid #1F3864;padding:12px 14px;margin:0 0 16px">${e(ticket.mensaje)}</div>
  <table style="border-collapse:collapse;font-size:13px">
    ${filas.map(([k, v]) => `<tr>
      <td style="padding:3px 12px 3px 0;color:#666;vertical-align:top">${e(k)}</td>
      <td style="padding:3px 0"><strong>${e(String(v))}</strong></td>
    </tr>`).join('')}
  </table>
  <p style="color:#888;font-size:12px;margin-top:20px">
    Build &amp; Serve — ticket de soporte. La prioridad la calculó el sistema a partir
    de las respuestas de quien reporta, no la eligió esa persona.
  </p>
</div>`.trim();

    const texto = [
        `Ticket ${ticket.prioridad}`,
        `Responder antes de ${enChile(ticket.venceRespuesta)} (hora de Chile)`,
        '',
        ticket.mensaje,
        '',
        ...filas.map(([k, v]) => `${k}: ${v}`),
    ].join('\n');

    return { html, texto };
}

/* ─── POST /soporte/tickets ──────────────────────────────────────────────── */

module.exports.crear = async (event) => {
    const ses = conSesion(event);
    if (!ses.ok) return ses.respuesta;
    const sesion = ses.sesion;

    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return error('Cuerpo inválido'); }

    const mensaje = texto(body.mensaje, LARGO_MENSAJE);
    if (!mensaje) return error('Cuéntanos qué pasó para poder ayudarte.');

    // La prioridad se DERIVA. Lo que venga en el cuerpo como `prioridad` se
    // ignora: si el cliente pudiera fijarla, todo sería P1.
    const bloqueo = texto(body.bloqueo, 40);
    const alcance = texto(body.alcance, 40);
    const prioridad = plazos.prioridadDe({ bloqueo, alcance });

    const recibidoEl = new Date().toISOString();
    const compromiso = plazos.compromisosDe(prioridad, recibidoEl);

    const ticket = {
        ticketId: uuidv4(),
        // De la sesión, nunca del cuerpo.
        tenantId: sesion.tenantId,
        personaId: sesion.personaId,
        mensaje,
        bloqueo,
        alcance: alcance || null,
        prioridad,
        recibidoEl,
        venceRespuesta: compromiso.venceRespuesta,
        venceResolucion: compromiso.venceResolucion,
        // Verdadero si el plazo cruzó un año sin feriados cargados: el
        // vencimiento puede quedar antes de lo que corresponde.
        fueraDeCalendario: compromiso.fueraDeCalendario,
        contexto: contextoDe(body, event, sesion),
    };

    // Las dos salidas son independientes a propósito: si una falla, la otra
    // sigue. Un ticket perdido es una obra detenida que nadie sabe que lo está.
    let guardado = true;
    try {
        await docClient.send(new PutCommand({ TableName: TABLA(), Item: ticket }));
    } catch (err) {
        guardado = false;
        registrarFallo('soporte.guardar', err, { prioridad });
    }

    let avisado = true;
    try {
        const empresa = texto(body.empresaNombre, 120) || null;
        const obra = texto(body.obraNombre, 120) || null;
        const persona = texto(body.personaNombre, 120) || null;
        const { html, texto: plano } = cuerpoDelCorreo(ticket, { empresa, obra, persona });
        const r = await enviarCorreo({
            para: CASILLA(),
            asunto: asuntoDe(ticket, empresa, obra),
            html,
            texto: plano,
        });
        avisado = Boolean(r?.enviado);
    } catch (err) {
        avisado = false;
        registrarFallo('soporte.avisar', err, { prioridad, ticketId: ticket.ticketId });
    }

    if (!guardado && !avisado) {
        // Las dos fallaron: el ticket no existe en ninguna parte. Decirlo, para
        // que la persona use el canal directo en vez de creer que ya avisó.
        return error('No pudimos registrar tu reporte. Escríbenos directamente para que no se pierda.', 503);
    }

    return created({
        ticketId: ticket.ticketId,
        prioridad: ticket.prioridad,
        recibidoEl: ticket.recibidoEl,
        venceRespuesta: ticket.venceRespuesta,
        venceResolucion: ticket.venceResolucion,
    });
};

/* ─── GET /soporte/tickets ───────────────────────────────────────────────── */

/**
 * Los tickets que la persona puede ver: los suyos, y si administra la empresa,
 * los de su empresa. El `tenantId` de la consulta es el de la sesión, así que
 * una empresa nunca ve los de otra.
 */
module.exports.listar = async (event) => {
    const ses = conSesion(event);
    if (!ses.ok) return ses.respuesta;
    const sesion = ses.sesion;

    try {
        const r = await docClient.send(new QueryCommand({
            TableName: TABLA(),
            IndexName: INDICE_EMPRESA,
            KeyConditionExpression: 'tenantId = :t',
            ExpressionAttributeValues: { ':t': sesion.tenantId },
            ScanIndexForward: false,
            Limit: 100,
        }));

        const todos = r.Items || [];
        const veTodos = sesionPuede(sesion, PERMISSIONS.EMPRESA_VER);
        const mios = veTodos ? todos : todos.filter((t) => t.personaId === sesion.personaId);

        return success({
            total: mios.length,
            // El contexto de diagnóstico no vuelve a la pantalla: trae IP y
            // dispositivo, que no le sirven a quien reportó y son de la persona.
            tickets: mios.map(({ contexto, ...t }) => ({ ...t, ruta: contexto?.ruta || null })),
        });
    } catch (err) {
        registrarFallo('soporte.listar', err, {});
        return error('No se pudieron cargar los tickets', 500);
    }
};

/* ─── Enrutador ──────────────────────────────────────────────────────────── */

/**
 * Una sola función para el módulo: cada función con ruta HTTP suma 4 recursos al
 * stack (función, permiso, grupo de logs e integración) contra el tope de 500
 * (D-16), y el stack de prod va en 454. Las rutas se declaran una por una en
 * `serverless.yml`; acá solo se elige qué atiende cada una por `event.routeKey`,
 * que pone API Gateway y no el cliente. Una ruta que no está responde 404.
 */
const RUTAS = {
    'POST /soporte/tickets': module.exports.crear,
    'GET /soporte/tickets': module.exports.listar,
};

module.exports.enrutar = async (event, contexto) => {
    const atender = RUTAS[event?.routeKey];
    if (!atender) return error('Ruta no encontrada', 404);
    return atender(event, contexto);
};

module.exports.RUTAS = RUTAS;
module.exports.CASILLA = CASILLA;
module.exports.LARGO_MENSAJE = LARGO_MENSAJE;
// Se exportan para poder ver el correo sin mandarlo
// (`scripts/vista-previa-ticket.js`): ajustar cómo se lee un ticket no debería
// costar un envío real cada vez.
module.exports.cuerpoDelCorreo = cuerpoDelCorreo;
module.exports.asuntoDe = asuntoDe;
