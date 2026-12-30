// Tickets de soporte de la marcha blanca: docs/soporte-tickets.md.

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
const { ESTADOS } = require('../../lib/soporte/estados');
const { datosDeEmpresa } = require('../../lib/soporte/empresa');
const almacenamiento = require('../../lib/almacenamiento');

const TABLA = () => process.env.SOPORTE_TABLE || 'SoporteTickets';
const INDICE_EMPRESA = 'tenantId-recibidoEl-index';

// La casilla va fija en serverless.yml; esto es el respaldo si falta la variable.
const CASILLA = () => process.env.SOPORTE_EMAIL || 'soporte@buildandserve.cl';

const LARGO_MENSAJE = 2000;

/* ─── Lectura de lo que llega ────────────────────────────────────────────── */

const texto = (v, max) => String(v ?? '').trim().slice(0, max);

/** Contexto de diagnóstico que el sistema captura solo. */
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

/** `[P1] Empresa · Obra · resumen`: con esto rutean las reglas del buzón. */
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
        // A quién de nosotros le toca. Sirve para repartir el ticket; no se le
        // dice al cliente. Una empresa sin responsable muestra un guion.
        ['Responsable', ticket.responsable || '—'],
        ['Obra', obra || '—'],
        ['Quien reporta', `${persona || ticket.personaId} (${ticket.contexto.rol || 'sin rol'})`],
        ['Recibido', enChile(ticket.recibidoEl)],
        ['Responder antes de', enChile(ticket.venceRespuesta)],
        ['Resolver antes de', enChile(ticket.venceResolucion)],
        ['Puede trabajar', ETIQUETA_BLOQUEO[ticket.bloqueo] || ticket.bloqueo],
        ['A quiénes afecta', ETIQUETA_ALCANCE[ticket.alcance] || '—'],
        ['Pantalla', ticket.contexto.ruta || '—'],
        // La imagen no viaja en el correo: se mira en la consola, donde la
        // lectura del ticket queda registrada en la auditoría.
        ['Captura', ticket.capturaClave ? 'Sí, se ve en la consola' : '—'],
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

    // La prioridad se deriva: lo que venga en el cuerpo como `prioridad` se ignora.
    const bloqueo = texto(body.bloqueo, 40);
    const alcance = texto(body.alcance, 40);
    const prioridad = plazos.prioridadDe({ bloqueo, alcance });

    // La captura ya está en S3: el navegador la subió con una URL prefirmada y
    // acá llega solo su clave. Una clave que no sea una captura DE ESTA empresa
    // se rechaza en vez de ignorarse: nuestro propio formulario no puede
    // producirla, así que o es un error del cliente o es alguien pidiendo que le
    // reenviemos un archivo ajeno. Ver `esCapturaDeSoporte`.
    const capturaClave = texto(body.capturaClave, 300) || null;
    if (capturaClave && !almacenamiento.esCapturaDeSoporte(capturaClave, sesion.tenantId)) {
        return error('La captura adjunta no es válida. Vuelve a adjuntarla.');
    }

    const recibidoEl = new Date().toISOString();
    const compromiso = plazos.compromisosDe(prioridad, recibidoEl);

    // El nombre de la empresa y su responsable salen de la tabla, no del
    // cuerpo: un nombre puesto por el navegador podría desviar las reglas del
    // buzón, y un responsable puesto por el cliente sería elegir quién de
    // nosotros lo atiende. Si la lectura falla, el ticket se guarda igual y el
    // correo cae al tenantId: avisar importa más que el nombre.
    let empresa = null;
    let responsable = null;
    try {
        ({ nombre: empresa, responsable } = await datosDeEmpresa(sesion.tenantId));
    } catch (err) {
        registrarFallo('soporte.empresa', err, { tenantId: sesion.tenantId });
    }

    const ticket = {
        ticketId: uuidv4(),
        // De la sesión, nunca del cuerpo.
        tenantId: sesion.tenantId,
        // Guardados en el ticket a propósito: la consola los necesita y su rol
        // no alcanza las tablas de la aplicación (RolConsolaApi en
        // serverless.yml). El responsable queda congelado en el ticket: dice a
        // quién le tocaba CUANDO entró, no quién lleva la empresa hoy.
        empresa,
        responsable,
        personaId: sesion.personaId,
        mensaje,
        // Solo la clave: la imagen vive en el bucket de trabajo y la retención la
        // borra junto con el ticket (`archivosDe` en lib/gobernanza/inventario.js).
        capturaClave,
        bloqueo,
        alcance: alcance || null,
        prioridad,
        recibidoEl,
        venceRespuesta: compromiso.venceRespuesta,
        venceResolucion: compromiso.venceResolucion,
        fueraDeCalendario: compromiso.fueraDeCalendario,
        // El estado lo mantiene el panel de la consola; nace en `recibido`.
        // `cerradoEl` es de donde cuelga el plazo de conservación (12 meses,
        // lib/gobernanza/inventario.js), así que no puede faltar el campo.
        estado: ESTADOS.RECIBIDO,
        cerradoEl: null,
        contexto: contextoDe(body, event, sesion),
    };

    // Guardar y avisar son independientes a propósito: si una falla, la otra sigue.
    let guardado = true;
    try {
        await docClient.send(new PutCommand({ TableName: TABLA(), Item: ticket }));
    } catch (err) {
        guardado = false;
        registrarFallo('soporte.guardar', err, { prioridad });
    }

    let avisado = true;
    try {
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

/** Los suyos, y si administra la empresa, los de su empresa. */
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
            // El contexto de diagnóstico (IP, dispositivo) no vuelve a la pantalla.
            // Los tickets viejos no tienen `estado`: se informan como recibidos
            // en vez de llegar sin campo y dibujarse como un hueco.
            tickets: mios.map(({ contexto, ...t }) => ({
                ...t,
                estado: t.estado || ESTADOS.RECIBIDO,
                ruta: contexto?.ruta || null,
            })),
        });
    } catch (err) {
        registrarFallo('soporte.listar', err, {});
        return error('No se pudieron cargar los tickets', 500);
    }
};

/* ─── Enrutador ──────────────────────────────────────────────────────────── */

// Una sola función para las dos rutas, por el tope de recursos del stack (D-16).
// `routeKey` lo pone API Gateway, no el cliente.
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
// Para scripts/vista-previa-ticket.js: ver el correo sin mandarlo.
module.exports.cuerpoDelCorreo = cuerpoDelCorreo;
module.exports.asuntoDe = asuntoDe;
