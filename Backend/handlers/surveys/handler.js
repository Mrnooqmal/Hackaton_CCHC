const { v4: uuidv4 } = require('uuid');
const { PutCommand, GetCommand, QueryCommand, UpdateCommand, BatchGetCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../../lib/clients/dynamodb');
const { success, error, created } = require('../../lib/utils/response');
const { validateRequired } = require('../../lib/utils/validation');
const { ensureDefaultHealthSurvey, idEncuestaSalud } = require('../../lib/health/healthSurvey');
const { conAuditoriaSalud, anotarAccesoSalud, TIPOS: TIPOS_ACCESO_SALUD } = require('../../lib/gobernanza/auditoriaSalud');

/**
 * Las respuestas de la ficha de salud que se entregan quedan en la auditoría.
 * Cuenta solo a quien viaja CON respuestas: sin el permiso de vigilancia se
 * quitan y queda `respondedAt`, que no es salud.
 */
const anotarRespuestasSalud = (encuestas, tenantId) => {
    for (const e of encuestas) {
        if (!e || e.surveyId !== idEncuestaSalud(tenantId)) continue;
        const titulares = (e.recipients || []).filter((r) => r.responses).map((r) => r.personaId || r.workerId).filter(Boolean);
        if (titulares.length) anotarAccesoSalud({ tipo: TIPOS_ACCESO_SALUD.RESPUESTAS, titulares, documentos: [e.surveyId] });
    }
    return encuestas;
};
const { PersonaService } = require('../../lib/services/PersonaService');
const { TenantService } = require('../../lib/services/TenantService');
const { consentimientoVigente } = require('../../lib/gobernanza/consentimiento');
const auditoria = require('../../lib/gobernanza/auditoria');
const { eventBus } = require('../../lib/events/EventBus');
const { FirmaService } = require('../../lib/services/FirmaService');
const { ValeFirmaService } = require('../../lib/services/ValeFirmaService');
const { conSesion, sesionPuede } = require('../../lib/auth/sesion');
const { PERMISSIONS } = require('../../lib/permissions');
const { rolDeEmpresa, idDeRol } = require('../../lib/rolesEmpresa');
const {
    llaveDe: llaveDeArreglos,
    llaveSaludDe,
    construirDestinatario,
    cifrarRespuestas,
    descifrarEncuestaDeTenant,
} = require('../../lib/arregloSensible');

/**
 * Encuesta de la empresa de la sesión, o null. La tabla se indexa por surveyId.
 * Una eliminada conserva su registro, pero para la plataforma no existe.
 */
const encuestaDelTenant = async (surveyId, sesion) => {
    const res = await docClient.send(new GetCommand({
        TableName: TABLE_NAME,
        Key: { surveyId },
    }));
    const encuesta = res.Item;
    return encuesta && encuesta.tenantId === sesion.tenantId && !encuesta.eliminadaEn ? encuesta : null;
};

const TABLE_NAME = process.env.SURVEYS_TABLE || 'Surveys';

const QUESTION_TYPES = ['multiple', 'escala', 'abierta'];

/** Id del destinatario: `personaId` desde el modelo unificado, `workerId` antes. */
const idDestinatario = (r) => r?.personaId || r?.workerId || null;

/**
 * Anónima: quien la gestiona ve los resultados, no qué respondió cada persona.
 * Es lo que vale si la encuesta no lo dice: las creadas antes de esta opción se
 * respondieron sin avisar que se vería a cada quien.
 */
const esAnonima = (encuesta) => encuesta?.anonima !== false;

/**
 * Las respuestas por pregunta, sin de quién son. Van ordenadas por su valor: en
 * el orden de los destinatarios, la posición diría quién respondió qué.
 */
const respuestasSinNombre = (recipients) => {
    const porPregunta = {};
    for (const r of recipients) {
        for (const { questionId, value } of r.responses || []) {
            if (questionId) (porPregunta[questionId] ||= []).push(value);
        }
    }
    Object.values(porPregunta).forEach((valores) => valores.sort((a, b) => String(a).localeCompare(String(b), 'es', { numeric: true })));
    return porPregunta;
};

/** La Ficha Básica de Salud de la empresa: sus respuestas son datos de salud. */
const esFichaSalud = (encuesta) => encuesta?.surveyId === idEncuestaSalud(encuesta?.tenantId);

/**
 * Preguntas y destinatarios de cada encuesta, leídos de la TABLA.
 *
 * El listado sale de `tenantId-index`, que a propósito no proyecta ninguno de
 * los dos: `recipients` lleva el RUT y las respuestas (D-8). Cambiar la
 * proyección obligaría a recrear el índice, y además volvería a copiar esos
 * datos. Se leen por clave, en lotes de 100 (el máximo de BatchGet), y lo que
 * DynamoDB deja sin procesar se reintenta.
 *
 * De aquí sale también si está eliminada (el índice no lo sabe). La lectura es
 * consistente para que no reaparezca en la lista justo después de eliminarla.
 */
const leerContenido = async (surveyIds) => {
    const porId = new Map();
    for (let i = 0; i < surveyIds.length; i += 100) {
        let pendientes = { [TABLE_NAME]: {
            Keys: surveyIds.slice(i, i + 100).map((surveyId) => ({ surveyId })),
            ProjectionExpression: 'surveyId, preguntas, recipients, eliminadaEn',
            ConsistentRead: true,
        } };
        for (let intento = 0; pendientes && intento < 5; intento++) {
            const res = await docClient.send(new BatchGetCommand({ RequestItems: pendientes }));
            (res.Responses?.[TABLE_NAME] || []).forEach((item) => porId.set(item.surveyId, item));
            pendientes = res.UnprocessedKeys && Object.keys(res.UnprocessedKeys).length > 0
                ? res.UnprocessedKeys
                : null;
        }
    }
    return porId;
};

/**
 * Lo que el listado dice de una encuesta, para quien pregunta.
 *
 * Nunca incluye `recipients`: de ahí solo sale la asignación propia y, para
 * los ítems del kit y a quien puede ver fichas de personas, quiénes están
 * asignados y quiénes respondieron (identificadores y estado, nada más).
 */
const resumenParaListado = (encuesta, contenido, sesion) => {
    const destinatarios = contenido?.recipients || [];
    const mio = destinatarios.find((r) => idDestinatario(r) === sesion.personaId);
    const resumen = {
        ...encuesta,
        totalPreguntas: (contenido?.preguntas || []).length,
        esFichaSalud: esFichaSalud(encuesta),
        miAsignacion: mio ? { estado: mio.estado || 'pendiente', respondedAt: mio.respondedAt || null } : null,
    };
    if (encuesta.kitItemKey && sesionPuede(sesion, PERMISSIONS.PERSONAS_DETALLE)) {
        resumen.avanceKit = {
            asignados: destinatarios.map(idDestinatario).filter(Boolean),
            respondidos: destinatarios.filter((r) => r.estado === 'respondida').map(idDestinatario).filter(Boolean),
        };
    }
    return resumen;
};

/**
 * "Trabajadores alcanzados N de M" del resumen de quien gestiona encuestas.
 *
 * Personas DISTINTAS que recibieron al menos una encuesta, de las que hoy están
 * en la empresa. Antes la pantalla sumaba los destinatarios de cada encuesta (la
 * misma persona contaba una vez por encuesta) y el total lo pedía aparte a otra
 * lista: en la prueba en terreno decía "48 de 0 en la obra". Los dos números
 * salen ahora del mismo lugar y alcanzadas nunca pasa de total: quien dejó la
 * empresa no cuenta en ninguno. El listado es de la empresa, no de una obra.
 * Solo números: nadie recibe la lista de destinatarios desde aquí.
 */
const alcanceDeEncuestas = async (tenantId, contenido) => {
    const vigentes = new Set((await scanAllWorkers(tenantId)).map((w) => w.personaId).filter(Boolean));
    const alcanzadas = new Set();
    for (const c of contenido.values()) {
        for (const r of c?.recipients || []) {
            const id = idDestinatario(r);
            if (id && vigentes.has(id)) alcanzadas.add(id);
        }
    }
    return { personasAlcanzadas: alcanzadas.size, totalPersonas: vigentes.size };
};

const normalizeRut = (rut = '') => rut.replace(/[^0-9kK]/g, '').toUpperCase();

/**
 * Obtiene todos los trabajadores.
 * Usa PersonaService si está habilitado, sino usa el método legacy.
 */
const scanAllWorkers = async (tenantId) => {
    if (!tenantId) return [];
    const personaService = new PersonaService();
    // Toda la organización = todas las personas vinculadas (excluye solo las
    // desvinculadas, que listByTenant ya filtra). Antes pedía estado 'activo', pero
    // las personas recién creadas están 'pendiente' hasta enrolarse, así que una
    // encuesta "para todos" no encontraba a nadie.
    const personas = await personaService.listByTenant(tenantId);
    return personas.map(p => ({
        workerId: p.personaId,
        personaId: p.personaId,
        nombre: p.nombre,
        apellido: p.apellido || '',
        rut: p.rut,
        cargo: p.cargo,
        tenantId: p.tenantId,
        habilitado: p.habilitado,
        // Para resolver roles y cuadrillas. No pasan al destinatario: `construirDestinatario` elige los campos.
        rol: p.rol,
        asignaciones: p.asignaciones || [],
    }));
};

/**
 * Las personas de una cuadrilla: el supervisor y quienes lo tienen asignado en
 * esa obra. El vínculo es por obra (`asignaciones[].supervisorPersonaId`). Si el
 * supervisor ya no está en la obra no hay cuadrilla, igual que en Equipo.
 */
const personasDeCuadrilla = (workers, { obraId, supervisorPersonaId }) => {
    const enObra = (w) => (w.asignaciones || []).find((a) => a.obraId === obraId);
    const supervisor = workers.find((w) => w.personaId === supervisorPersonaId);
    if (!supervisor || !enObra(supervisor)) return [];
    return [supervisor, ...workers.filter((w) => enObra(w)?.supervisorPersonaId === supervisorPersonaId)];
};

/** A quiénes apunta la audiencia, antes de quitar a nadie. */
const personasDeAudiencia = (workers, audience) => {
    let targetWorkers = workers;

    if (audience.tipo === 'cargo') {
        const cargos = new Set(audience.cargos.map((c) => c.toLowerCase()));
        targetWorkers = targetWorkers.filter((w) => w.cargo && cargos.has(w.cargo.toLowerCase()));
    }

    // La ficha puede guardar el nombre del rol o su código: se comparan ya resueltos.
    if (audience.tipo === 'rol') {
        const roles = new Set(audience.roles.map((r) => r.id));
        targetWorkers = targetWorkers.filter((w) => roles.has(idDeRol(w.rol, audience.empresa)));
    }

    // Toda la obra, o los cargos o roles dentro de ella.
    if (audience.obraId) {
        targetWorkers = targetWorkers.filter((w) => w.asignaciones.some((a) => a.obraId === audience.obraId));
    }

    if (audience.tipo === 'cuadrilla') {
        targetWorkers = audience.cuadrillas.flatMap((c) => personasDeCuadrilla(workers, c));
    }

    if (audience.tipo === 'personalizado') {
        const rutSet = new Set((audience.ruts || []).map(normalizeRut));
        targetWorkers = workers.filter((w) => rutSet.has(normalizeRut(w.rut)));
    }

    const uniqueWorkers = new Map();
    targetWorkers.forEach((worker) => {
        if (worker && worker.workerId && !uniqueWorkers.has(worker.workerId)) {
            uniqueWorkers.set(worker.workerId, worker);
        }
    });

    return Array.from(uniqueWorkers.values());
};

/** Los cargos pedidos: `cargosDestino` (varios) o `cargoDestino` (uno, la forma anterior). */
const cargosPedidos = (body) => {
    const lista = Array.isArray(body.cargosDestino) ? body.cargosDestino : [body.cargoDestino];
    return [...new Set(lista.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim()))];
};

/** Los roles de sistema pedidos en `rolesDestino`, con el nombre que les da la empresa. */
const rolesPedidos = (body, empresa) => {
    const lista = (Array.isArray(body.rolesDestino) ? body.rolesDestino : []).filter((r) => typeof r === 'string' && r.trim());
    const codigos = [...new Set(lista.map((r) => idDeRol(r.trim(), empresa)))];
    return codigos.map((id) => ({ id, nombre: rolDeEmpresa(id, empresa)?.nombre || id }));
};

const cuadrillasPedidas = (body) => (Array.isArray(body.cuadrillas) ? body.cuadrillas : [])
    .filter((c) => c && typeof c.obraId === 'string' && c.obraId && typeof c.supervisorPersonaId === 'string' && c.supervisorPersonaId)
    .map(({ obraId, supervisorPersonaId }) => ({ obraId, supervisorPersonaId }));

const calculateStats = (recipients = []) => {
    const responded = recipients.filter((r) => r.estado === 'respondida').length;
    const total = recipients.length;
    const pending = total - responded;

    return {
        totalRecipients: total,
        responded,
        pending,
        completionRate: total > 0 ? Math.round((responded / total) * 100) : 0,
    };
};

const sanitizeQuestions = (questions = []) => {
    if (!Array.isArray(questions) || questions.length === 0) {
        throw new Error('Se requiere al menos una pregunta');
    }

    return questions.map((question, index) => {
        const validation = validateRequired(question, ['titulo', 'tipo']);
        if (!validation.valid) {
            throw new Error(`Pregunta ${index + 1}: faltan campos ${validation.missing.join(', ')}`);
        }

        if (!QUESTION_TYPES.includes(question.tipo)) {
            throw new Error(`Tipo de pregunta inválido. Tipos permitidos: ${QUESTION_TYPES.join(', ')}`);
        }

        if (question.tipo === 'multiple') {
            if (!Array.isArray(question.opciones) || question.opciones.length < 2) {
                throw new Error(`Pregunta ${index + 1}: se requieren al menos 2 opciones para selección múltiple`);
            }
        }

        if (question.tipo === 'escala') {
            if (!question.escalaMax || Number(question.escalaMax) < 1) {
                throw new Error(`Pregunta ${index + 1}: escala debe ser un número mayor o igual a 1`);
            }
        }

        return {
            questionId: question.questionId || uuidv4(),
            titulo: question.titulo,
            descripcion: question.descripcion || '',
            tipo: question.tipo,
            opciones: question.tipo === 'multiple' ? question.opciones : undefined,
            escalaMax: question.tipo === 'escala' ? Number(question.escalaMax) : undefined,
            required: question.required !== false,
        };
    });
};

/**
 * POST /surveys - Crear una nueva encuesta
 */
module.exports.create = async (event) => {
    try {
        const ses = conSesion(event);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        if (!sesionPuede(sesion, PERMISSIONS.ENCUESTAS_CREAR)) {
            return error('No tienes permiso para crear encuestas', 403);
        }

        const body = JSON.parse(event.body || '{}');
        const validation = validateRequired(body, ['titulo', 'preguntas']);
        if (!validation.valid) {
            return error(`Campos requeridos faltantes: ${validation.missing.join(', ')}`);
        }

        const audienceType = body.audienceType || 'todos';
        if (!['todos', 'obra', 'rol', 'cargo', 'cuadrilla', 'personalizado'].includes(audienceType)) {
            return error('Tipo de audiencia inválido');
        }

        // Con `rol` y `cargo` es opcional: sin obra (vista de empresa) son los de toda la empresa.
        const obraDestino = ['obra', 'rol', 'cargo'].includes(audienceType) && typeof body.obraDestino === 'string' ? body.obraDestino : null;
        if (audienceType === 'obra' && !obraDestino) {
            return error('Debe indicar la obra destino');
        }

        const cargos = audienceType === 'cargo' ? cargosPedidos(body) : [];
        if (audienceType === 'cargo' && cargos.length === 0) {
            return error('Debe indicar el cargo destino para la audiencia por cargo');
        }

        const cuadrillas = audienceType === 'cuadrilla' ? cuadrillasPedidas(body) : [];
        if (audienceType === 'cuadrilla' && cuadrillas.length === 0) {
            return error('Debe indicar al menos una cuadrilla');
        }

        if (audienceType === 'personalizado' && (!Array.isArray(body.ruts) || body.ruts.length === 0)) {
            return error('Debe indicar al menos un RUT para la audiencia personalizada');
        }

        // La empresa sale de la sesión: con `?tenantId=` o `tenantId` en el cuerpo
        // se creaba una encuesta dentro de otra empresa, dirigida a su personal
        // (y la audiencia se resuelve leyendo su nómina completa).
        const tenantId = sesion.tenantId;
        const [llaveArreglos, llaveSalud] = await Promise.all([
            llaveDeArreglos(tenantId), llaveSaludDe(tenantId),
        ]);
        const empresa = audienceType === 'rol' ? await new TenantService().getById(tenantId) : null;
        const roles = empresa ? rolesPedidos(body, empresa) : [];
        if (audienceType === 'rol' && roles.length === 0) {
            return error('Debe indicar al menos un rol');
        }

        const workers = await scanAllWorkers(tenantId);
        const apuntadas = personasDeAudiencia(workers, { tipo: audienceType, obraId: obraDestino, roles, empresa, cargos, cuadrillas, ruts: body.ruts });
        // Personas que quien crea la encuesta sacó de los grupos elegidos.
        const excluidas = new Set(Array.isArray(body.excluidos) ? body.excluidos : []);
        const incluidas = apuntadas.filter((w) => !excluidas.has(w.personaId));
        const recipients = incluidas.map((w) => construirDestinatario(w, {}, llaveArreglos, llaveSalud));

        if (recipients.length === 0) {
            return error('No se encontraron trabajadores para la audiencia seleccionada');
        }

        const preguntas = sanitizeQuestions(body.preguntas);
        const now = new Date().toISOString();
        const survey = {
            surveyId: uuidv4(),
            titulo: body.titulo,
            descripcion: body.descripcion || '',
            tenantId,
            obraId: body.obraId || null,
            estado: body.estado || 'activa',
            // Se decide al crearla y no cambia: quien responde lo hace sabiendo quién lo verá.
            anonima: body.anonima !== false,
            createdBy: sesion.personaId,
            audience: {
                tipo: audienceType,
                // A quién apunta, no de qué obra es la encuesta: `survey.obraId`
                // ata el vale de firma sin conexión y aquí no debe cambiar.
                obraId: obraDestino,
                roles,
                cargo: cargos.length === 1 ? cargos[0] : null,
                cargos,
                // Solo cuántas: quiénes las forman ya está en `recipients`, y
                // `audience` la recibe toda la empresa en el listado.
                totalCuadrillas: cuadrillas.length,
                totalExcluidos: apuntadas.length - incluidas.length,
                // Solo el número. Los RUT se usan para resolver la audiencia y
                // ahí terminan: quién quedó dentro ya está en `recipients`, y la
                // pantalla solo muestra "N trabajador(es)". Un dato cifrado que
                // nadie descifra nunca no se protege, solo se conserva — y además
                // `audience` va proyectado en `tenantId-index`.
                totalRuts: (body.ruts || []).length,
            },
            // Vínculo con el ítem del kit de onboarding (trazabilidad): al responder,
            // se cierra ese ítem para la persona.
            kitItemKey: body.kitItemKey || null,
            preguntas,
            recipients,
            stats: calculateStats(recipients),
            createdAt: now,
            updatedAt: now,
        };

        await docClient.send(new PutCommand({
            TableName: TABLE_NAME,
            Item: survey,
        }));

        // Aviso en la bandeja de cada destinatario. El remitente sale de la
        // sesión: con `creatorName` en el cuerpo, cualquiera con permiso de crear
        // encuestas firmaba el aviso a nombre de quien quisiera.
        try {
            const creador = workers.find((w) => w.personaId === sesion.personaId);
            const userIds = recipients.map(idDestinatario);
            await eventBus.emit('survey.assigned', {
                surveyId: survey.surveyId,
                userIds,
                assignedBy: sesion.personaId,
                creatorName: creador ? `${creador.nombre} ${creador.apellido}`.trim() : 'Gestor SST',
                surveyName: survey.titulo,
                dueDate: body.dueDate || null,
                recipientCount: userIds.length
            });
        } catch (eventError) {
            console.error('Error emitting survey.assigned event:', eventError);
            // Continue even if notification fails
        }

        return created(survey);
    } catch (err) {
        console.error('Error creating survey:', err);
        return error(err.message || 'Error interno al crear encuesta', 500);
    }
};

/**
 * GET /surveys - Listar encuestas
 */
module.exports.list = async (event) => {
    try {
        const ses = conSesion(event);
        if (!ses.ok) return ses.respuesta;
        const tenantId = ses.sesion.tenantId;

        // La ficha de salud de ESTA empresa, y solo si la empresa decidió
        // encenderla (Mi Empresa → Ficha de salud). Antes se creaba sola la
        // primera vez que alguien abría Encuestas: recolectar datos de salud de
        // todo el plantel como efecto secundario de abrir una pantalla. Apagada
        // no se borra nada; solo deja de crearse y de sincronizarse.
        if (await new TenantService().fichaSaludHabilitada(tenantId)) {
            await ensureDefaultHealthSurvey(tenantId);
        }

        const result = await docClient.send(new QueryCommand({
            TableName: TABLE_NAME,
            IndexName: 'tenantId-index',
            KeyConditionExpression: 'tenantId = :tenantId',
            ExpressionAttributeValues: { ':tenantId': tenantId }
        }));

        const items = (result.Items || []).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        // Si algún día la proyección vuelve a traer `recipients`, esto sigue sin
        // mandarlos: el listado nunca los expone, así que tampoco los descifra.
        let visibles = items.map(({ recipients, preguntas, ...resto }) => resto);
        const contenido = await leerContenido(visibles.map((e) => e.surveyId));
        visibles = visibles.filter((e) => {
            if (!contenido.get(e.surveyId)?.eliminadaEn) return true;
            contenido.delete(e.surveyId);
            return false;
        });

        // `?asignadoA=<personaId>`: las encuestas de UNA persona, para su ficha.
        // Solo a quien puede ver el detalle de personas (el mismo permiso que ya
        // ve quién respondió el kit), y solo el estado de su asignación: nunca
        // lo que respondió. Sin el permiso, el filtro no se aplica a medias: 403.
        const asignadoA = event.queryStringParameters?.asignadoA;
        if (asignadoA) {
            if (asignadoA !== ses.sesion.personaId && !sesionPuede(ses.sesion, PERMISSIONS.PERSONAS_DETALLE)) {
                return error('No tienes permiso para ver las encuestas de otra persona', 403);
            }
            const asignacionDe = new Map();
            for (const e of visibles) {
                const suya = (contenido.get(e.surveyId)?.recipients || []).find((r) => idDestinatario(r) === asignadoA);
                if (suya) asignacionDe.set(e.surveyId, { estado: suya.estado || 'pendiente', respondedAt: suya.respondedAt || null });
            }
            visibles = visibles.filter((e) => asignacionDe.has(e.surveyId));
            return success({
                total: visibles.length,
                surveys: visibles.map((e) => ({
                    ...resumenParaListado(e, contenido.get(e.surveyId), ses.sesion),
                    asignacionDe: asignacionDe.get(e.surveyId),
                })),
            });
        }

        const respuesta = {
            total: visibles.length,
            surveys: visibles.map((e) => resumenParaListado(e, contenido.get(e.surveyId), ses.sesion)),
        };
        if (sesionPuede(ses.sesion, PERMISSIONS.ENCUESTAS_CREAR)) {
            respuesta.alcance = await alcanceDeEncuestas(tenantId, contenido);
        }
        return success(respuesta);
    } catch (err) {
        console.error('Error listing surveys:', err);
        return error(err.message || 'Error interno al listar encuestas', 500);
    }
};

/**
 * GET /surveys/{id} - Obtener detalle de encuesta
 */
module.exports.get = conAuditoriaSalud(async (event) => {
    try {
        const ses = conSesion(event);
        if (!ses.ok) return ses.respuesta;

        const { id } = event.pathParameters || {};
        if (!id) {
            return error('ID de encuesta requerido');
        }

        // Las respuestas viajan dentro de la encuesta, y la encuesta de salud
        // pre-ocupacional las trae de todo el personal: sin comprobar empresa, un
        // surveyId era la ficha de salud declarada de una nómina ajena.
        const sesion = ses.sesion;
        const encuesta = await encuestaDelTenant(id, sesion);
        if (!encuesta) {
            return error('Encuesta no encontrada', 404);
        }

        // Tampoco basta con ser de la empresa: el detalle trae las respuestas de
        // cada destinatario. Quien la gestiona ve a todos; un destinatario, solo
        // lo suyo; cualquier otro, nada — 404, como si no existiera.
        const gestiona = encuesta.createdBy === sesion.personaId
            || sesionPuede(sesion, PERMISSIONS.ENCUESTAS_CREAR);
        const esDestinatario = (encuesta.recipients || []).some((r) => idDestinatario(r) === sesion.personaId);
        if (!gestiona && !esDestinatario) {
            return error('Encuesta no encontrada', 404);
        }

        const visible = await descifrarEncuestaDeTenant(encuesta, sesion.tenantId);
        const propio = (r) => idDestinatario(r) === sesion.personaId;
        let recipients = visible.recipients || [];
        let respuestas;
        if (gestiona && esAnonima(encuesta) && !esFichaSalud(encuesta)) {
            respuestas = respuestasSinNombre(recipients);
            recipients = recipients.map((r) => {
                if (propio(r)) return r;
                const { responses, ...sinRespuestas } = r;
                return sinRespuestas;
            });
        } else if (!gestiona) {
            recipients = recipients.filter(propio);
        } else if (esFichaSalud(encuesta) && !sesionPuede(sesion, PERMISSIONS.PERSONA_VIGILANCIA_SALUD)) {
            // Gestionar encuestas no es ver datos de salud: quién respondió sí,
            // qué declaró no. La propia persona siempre ve lo suyo (5.3).
            recipients = recipients.map((r) => {
                if (propio(r)) return r;
                const { responses, ...sinRespuestas } = r;
                return sinRespuestas;
            });
        }

        // La Ficha Básica de Salud se trata con el consentimiento de cada persona
        // (finalidad `ficha_basica_salud`): las respuestas de quien no lo otorgó,
        // o lo revocó, no se muestran a nadie más que a ella. Respuestas
        // anteriores al módulo de consentimiento quedan retenidas igual: no
        // hay constancia de que se consintieran.
        if (esFichaSalud(encuesta) && recipients.some((r) => !propio(r) && r.responses)) {
            const personas = await new PersonaService().listByTenant(sesion.tenantId, { incluirBloqueadas: true });
            const conConsentimiento = new Set(personas.filter((p) => consentimientoVigente(p, 'ficha_basica_salud')).map((p) => p.personaId));
            recipients = recipients.map((r) => {
                if (propio(r) || !r.responses || conConsentimiento.has(idDestinatario(r))) return r;
                const { responses, ...sinRespuestas } = r;
                return { ...sinRespuestas, respuestasRetenidas: 'sin_consentimiento' };
            });
        }

        anotarRespuestasSalud([{ surveyId: encuesta.surveyId, recipients }], sesion.tenantId);
        return success({
            ...visible,
            recipients,
            anonima: esAnonima(encuesta),
            ...(respuestas ? { respuestas } : {}),
            esFichaSalud: esFichaSalud(encuesta),
            stats: visible.stats || calculateStats(visible.recipients || []),
        });
    } catch (err) {
        console.error('Error getting survey:', err);
        return error(err.message || 'Error interno al obtener encuesta', 500);
    }
});

/**
 * POST /surveys/{id}/responses/{workerId} - Actualizar estado/respuestas de un trabajador
 * AHORA REQUIERE FIRMA DIGITAL (PIN) para cumplimiento según DS 44
 */
module.exports.updateResponseStatus = async (event) => {
    try {
        const ses = conSesion(event);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;

        const { id, workerId } = event.pathParameters || {};
        if (!id || !workerId) {
            return error('ID de encuesta y de trabajador son requeridos');
        }

        const body = JSON.parse(event.body || '{}');
        const status = body.estado || 'respondida';
        if (!['pendiente', 'respondida'].includes(status)) {
            return error('Estado inválido');
        }

        // La respuesta se firma: con PIN en línea, o con un vale de un solo uso
        // cuando la encuesta se respondió sin red (ver ValeFirmaService).
        const pin = body.pin;
        const vale = body.vale || null;
        const sobre = body.sobre || null;
        if (status === 'respondida' && !pin && !vale && !sobre) {
            return error('Se requiere PIN para firmar la respuesta de la encuesta');
        }

        // Cada quien responde por sí mismo. Responder por otro es el equivalente a
        // la firma asistida (el trabajador teclea su PIN en el dispositivo de quien
        // asiste) y exige ese permiso.
        // Con un vale y sin PIN, es una respuesta tomada sin red que se sincroniza:
        // la puede subir cualquier sesión de la empresa (el vale prueba el
        // consentimiento; FirmaService lo rechaza si es de otra persona o empresa).
        const firmaConVale = !pin && Boolean(vale || sobre);
        if (workerId !== sesion.personaId && !firmaConVale && !sesionPuede(sesion, PERMISSIONS.OBRA_FIRMA_ASISTIDA)) {
            return error('No tienes permiso para responder por otra persona', 403);
        }

        const survey = await encuestaDelTenant(id, sesion);
        if (!survey) {
            return error('Encuesta no encontrada', 404);
        }
        const recipients = survey.recipients || [];
        const index = recipients.findIndex((r) => r.workerId === workerId);

        if (index === -1) {
            return error('Trabajador no está asignado a esta encuesta', 404);
        }

        // La Ficha Básica de Salud se responde solo con señal: una respuesta tomada
        // sin red queda en el equipo, en claro, hasta sincronizar, y en un equipo
        // compartido la lee quien lo tome.
        if (esFichaSalud(survey) && vale && !pin) {
            return error('La Ficha Básica de Salud se responde con señal: no admite firma sin conexión.', 400);
        }

        // Responder la Ficha Básica de Salud exige el consentimiento vigente de
        // quien responde (lib/gobernanza/consentimiento.js). Sin él, o revocado,
        // no se recibe ni un dato: se rechaza antes de pedir el PIN.
        if (esFichaSalud(survey) && status === 'respondida') {
            const titular = await new PersonaService().getById(workerId);
            if (!consentimientoVigente(titular, 'ficha_basica_salud')) {
                return error('Para responder la Ficha Básica de Salud, primero otorga tu consentimiento en Mis datos y privacidad.', 403);
            }
        }

        const now = new Date().toISOString();
        const llaveSalud = await llaveSaludDe(survey.tenantId);
        let signatureData = null;

        // NUEVO: Validar PIN y crear firma digital
        if (status === 'respondida') {
            try {
                // Obtener contexto de la request
                const contexto = {
                    ipAddress: event.requestContext?.http?.sourceIp ||
                        event.requestContext?.identity?.sourceIp || 'unknown',
                    userAgent: event.headers?.['user-agent'] || 'unknown'
                };

                // Crear firma digital usando FirmaService
                signatureData = await FirmaService.crear({
                    personaId: workerId,
                    tenantId: survey.tenantId,
                    obraId: survey.obraId || null,
                    metodo: ValeFirmaService.metodoDelCuerpo(body),
                    credencial: ValeFirmaService.metodoDelCuerpo(body) === 'PIN' ? pin : ValeFirmaService.credencialDelCuerpo(body),
                    tipoFirma: 'encuesta',
                    referenciaId: id,
                    referenciaTipo: 'survey',
                    contexto,
                    metadata: {
                        surveyTitulo: survey.titulo,
                        totalPreguntas: survey.preguntas?.length || 0,
                        totalRespuestas: body.responses?.length || 0
                    }
                });

                console.log(`✅ Firma digital creada para encuesta ${id}, trabajador ${workerId}`);
            } catch (firmaError) {
                if (firmaError.codigo === 'PIN_BLOQUEADO') return error(firmaError.message, 423);
                if (firmaError.codigo === 'SOBRE_NO_DISPONIBLE' || firmaError.$metadata) return error('No se pudo registrar la firma en este momento.', 503);
                console.error('Error validando firma:', firmaError.message);
                // 400, como documentos y actividades. Era 401, y el cliente lee un
                // 401 como sesión vencida: un PIN mal tecleado al responder una
                // encuesta cerraba la sesión de la persona.
                return error(firmaError.message || 'Error al validar PIN', 400);
            }
        }

        // Las respuestas se guardan cifradas SIEMPRE, con la llave de salud de la
        // empresa. `recipients[index]` viene tal cual de la tabla (sin descifrar),
        // así que lo que se conserva al no responder ya es el sobre.
        const respuestasNuevas = Array.isArray(body.responses) ? body.responses : null;
        const recipient = {
            ...recipients[index],
            estado: status,
            respondedAt: status === 'respondida' ? now : null,
            responsesCifradas: respuestasNuevas !== null
                ? cifrarRespuestas(respuestasNuevas, llaveSalud)
                : recipients[index].responsesCifradas
                    ?? cifrarRespuestas(recipients[index].responses || [], llaveSalud),
            // NUEVO: Incluir datos de la firma digital
            firma: signatureData ? {
                signatureId: signatureData.signatureId,
                token: signatureData.token,
                fecha: signatureData.fecha,
                timestamp: signatureData.timestamp,
                metodo: 'PIN'
            } : null
        };

        // Una ficha vieja traía `responses` en claro: el spread lo habría dejado
        // al lado del sobre nuevo, que es la peor de las dos opciones.
        delete recipient.responses;
        recipients[index] = recipient;

        const stats = calculateStats(recipients);
        const updatedSurvey = {
            ...survey,
            recipients,
            stats,
            updatedAt: now,
            estado: stats.pending === 0 ? 'completada' : survey.estado,
        };

        await docClient.send(new UpdateCommand({
            TableName: TABLE_NAME,
            Key: { surveyId: id },
            UpdateExpression: 'SET recipients = :recipients, stats = :stats, updatedAt = :updatedAt, estado = :estado',
            ExpressionAttributeValues: {
                ':recipients': updatedSurvey.recipients,
                ':stats': updatedSurvey.stats,
                ':updatedAt': updatedSurvey.updatedAt,
                ':estado': updatedSurvey.estado,
            },
        }));

        // Quien responde recibe lo suyo, no la encuesta completa: devolvía
        // descifradas las respuestas de todos los destinatarios, incluida la
        // ficha de salud de cada compañero.
        const visible = await descifrarEncuestaDeTenant(updatedSurvey, survey.tenantId);
        return success({
            message: 'Encuesta respondida y firmada exitosamente',
            recipient: visible.recipients[index],
            survey: { ...visible, recipients: [visible.recipients[index]] },
            firma: signatureData ? {
                signatureId: signatureData.signatureId,
                token: signatureData.token,
                verificacionUrl: `/signatures/verify/${signatureData.token}`
            } : null
        });
    } catch (err) {
        console.error('Error updating survey response:', err);
        return error(err.message || 'Error interno al actualizar respuesta', 500);
    };
}

/**
 * POST /surveys/{id}/eliminar - Eliminar una encuesta de la plataforma.
 *
 * Es una baja lógica, como la de una obra: deja de listarse, de abrirse y de
 * responderse, pero el registro queda, porque cada respuesta está firmada con
 * PIN y es evidencia que la empresa conserva. POST y no DELETE: el cliente no
 * repite los POST por su cuenta.
 */
module.exports.eliminar = async (event) => {
    try {
        const ses = conSesion(event);
        if (!ses.ok) return ses.respuesta;
        const sesion = ses.sesion;
        if (!sesionPuede(sesion, PERMISSIONS.ENCUESTAS_ELIMINAR)) {
            return error('No tienes permiso para eliminar encuestas', 403);
        }

        const { id } = event.pathParameters || {};
        if (!id) return error('ID de encuesta requerido');
        const encuesta = await encuestaDelTenant(id, sesion);
        if (!encuesta) return error('Encuesta no encontrada', 404);
        // Se crea y se sincroniza sola: quitarla es apagarla en Mi Empresa.
        if (esFichaSalud(encuesta)) {
            return error('La Ficha Básica de Salud no se elimina: se deshabilita en Mi Empresa.', 409);
        }

        try {
            await docClient.send(new UpdateCommand({
                TableName: TABLE_NAME,
                Key: { surveyId: id },
                UpdateExpression: 'SET eliminadaEn = :ahora, eliminadaPor = :quien, updatedAt = :ahora',
                ConditionExpression: 'attribute_exists(surveyId) AND attribute_not_exists(eliminadaEn)',
                ExpressionAttributeValues: { ':ahora': new Date().toISOString(), ':quien': sesion.personaId },
            }));
        } catch (err) {
            // Otra persona la eliminó entre la lectura y esto.
            if (err.name === 'ConditionalCheckFailedException') return error('Encuesta no encontrada', 404);
            throw err;
        }

        const { totalRecipients, responded } = calculateStats(encuesta.recipients);
        await auditoria.registrar({
            tenantId: sesion.tenantId, operacion: 'admin.encuesta_eliminada',
            actor: { tipo: 'persona', id: sesion.personaId, rol: sesion.rol },
            recurso: { tipo: 'encuesta', id },
            origen: auditoria.origenDe(event),
            detalle: { destinatarios: totalRecipients, respondidas: responded },
        });
        return success({ surveyId: id });
    } catch (err) {
        console.error('Error deleting survey:', err);
        return error('Error interno al eliminar la encuesta', 500);
    }
};

/**
 * Una sola función para el módulo (8 de noviembre de 2026). Eran cuatro, y cada
 * función con ruta HTTP suma 4 recursos al stack contra el tope de 500 (D-16).
 * Las rutas siguen declaradas una por una en `serverless.yml`, con su
 * autorizador; aquí solo se elige qué atiende cada una por `event.routeKey`,
 * que pone API Gateway. Una ruta que no está en la tabla responde 404.
 */
const RUTAS_SURVEYS = {
    'POST /surveys': module.exports.create,
    'GET /surveys': module.exports.list,
    'GET /surveys/{id}': module.exports.get,
    'POST /surveys/{id}/responses/{workerId}': module.exports.updateResponseStatus,
    'POST /surveys/{id}/eliminar': module.exports.eliminar,
};
module.exports.enrutar = async (event, contexto) => {
    const atender = RUTAS_SURVEYS[event?.routeKey];
    if (!atender) return error('Ruta no encontrada', 404);
    return atender(event, contexto);
};
module.exports.RUTAS = RUTAS_SURVEYS;
