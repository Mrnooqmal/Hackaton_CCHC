/**
 * Auth Handler (Refactored for Multi-Tenant)
 * 
 * Usa PersonasTable en vez de UsersTable.
 * Login por RUT busca via GSI tenantRut-index (con tenantId del body)
 * o via email-index (cross-tenant).
 * Sessions incluyen tenantId y personaId.
 */

const { v4: uuidv4 } = require('uuid');
const { problemaPassword } = require('../../lib/utils/politicaPassword');
const { PutCommand, GetCommand, ScanCommand, UpdateCommand, QueryCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { docClient } = require('../../lib/clients/dynamodb');
const { s3Client } = require('../../lib/clients/s3');
const { success, error } = require('../../lib/utils/response');
const { validateRut, validateRequired, hashPassword } = require('../../lib/utils/validation');
const credenciales = require('../../lib/credenciales');
const cifradoCampo = require('../../lib/cifradoCampo');
const { registrarFallo } = require('../../lib/degradacion');
const auditoria = require('../../lib/gobernanza/auditoria');
const { PersonaService } = require('../../lib/services/PersonaService');
const { TenantService } = require('../../lib/services/TenantService');
const { resolvePersonaPermisos } = require('../../lib/permissions');
const { hashToken, tokenDelEvento, sesionDesdeToken, conSesion, revocarSesionesDe } = require('../../lib/auth/sesion');
const crypto = require('crypto');

const SESSIONS_TABLE = process.env.SESSIONS_TABLE || 'Sessions';
const SESSION_DURATION_HOURS = 6;
const SELECTION_TOKEN_MINUTES = 5;
const almacenamiento = require('../../lib/almacenamiento');

const personaService = new PersonaService();
const tenantService = new TenantService();

/**
 * Construye el payload de usuario con permisos resueltos dinámicamente
 * desde la definición de rol del tenant (admin => todos).
 */
const sobreFirma = require('../../lib/sobreFirma');

const buildUserPayload = async (persona) => {
    let permisos = [];
    let branding = null;
    let empresaNombre = null;
    try {
        const tenant = await tenantService.getById(persona.tenantId);
        const tenantData = tenant ? tenant.toSafeFormat() : null;
        // Para nombrar la empresa en pantallas previas a elegir obra (enrolamiento).
        empresaNombre = tenantData?.nombre || null;
        permisos = resolvePersonaPermisos(persona, tenantData);
        if (tenantData?.preferencias) {
            const prefs = tenantData.preferencias;
            const firmar = async (key) => {
                if (!key || !String(key).startsWith(almacenamiento.prefijoDeEmpresa(persona.tenantId))) return null;
                try {
                    return await getSignedUrl(
                        s3Client,
                        new GetObjectCommand({ Bucket: almacenamiento.bucketDeClave(key), Key: key }),
                        { expiresIn: SESSION_DURATION_HOURS * 3600 }
                    );
                } catch (urlErr) {
                    console.error('Failed to generate logo presigned URL:', urlErr);
                    return null;
                }
            };
            const logoUrl = await firmar(prefs.logoKey);
            // Solo existe si la empresa subió un logo distinto para modo oscuro.
            const logoOscuroUrl = await firmar(prefs.logoOscuroKey);
            branding = {
                logoUrl,
                logoOscuroUrl,
                colorPrimario: prefs.colorPrimario || null,
            };
        }
    } catch (permErr) {
        console.error('Error resolviendo permisos:', permErr);
        permisos = resolvePersonaPermisos(persona, null);
    }
    // Es la ficha de quien inicia sesión: sobre sus propios datos de salud no hay
    // nada que ocultarle (ver Persona.toSafeFormat).
    // La llave pública de los sobres de firma sin conexión (D-37): no es secreta,
    // y el equipo la guarda para poder firmar cuando no haya señal.
    return { ...persona.toSafeFormat({ incluirSalud: true }), permisos, branding, empresaNombre, llaveSobreFirma: await sobreFirma.llavePublica() };
};

const generateSessionToken = () => {
    return crypto.randomBytes(32).toString('hex');
};

/**
 * Crea la sesión real para una ficha ya resuelta (persona × tenant) y arma la
 * respuesta de login exitoso. Compartido por login() (caso de una sola
 * empresa) y selectTenant() (tras elegir empresa cuando hay varias).
 * Re-valida acceso web y estado por si cambiaron entre el login y la
 * selección (o si la ficha llega directo desde login()).
 */
const crearSesionParaPersona = async (persona, event) => {
    if (!persona.tieneAccesoWeb) {
        return error('Este usuario no tiene acceso web. Use la app móvil.', 403);
    }
    if (['suspendido', 'inactivo', 'desvinculado'].includes(persona.estado)) {
        return error('Usuario suspendido o desvinculado. Contacta al administrador.', 403);
    }

    const { token, sessionId, expiresAt, now } = await emitirSesion(persona, event);
    await auditoria.registrar({
        tenantId: persona.tenantId, operacion: 'auth.ingreso', actor: { id: persona.personaId, tipo: 'persona', rol: persona.rol },
        titulares: [persona.personaId], origen: auditoria.origenDe(event),
    }).catch((err) => registrarFallo('auditoria.ingreso', err));

    // Actualizar último acceso
    await docClient.send(new UpdateCommand({
        TableName: process.env.PERSONAS_TABLE || 'Personas',
        Key: {
            PK: `TENANT#${persona.tenantId}`,
            SK: `PERSONA#${persona.personaId}`
        },
        UpdateExpression: 'SET ultimoAcceso = :ultimoAcceso',
        ExpressionAttributeValues: { ':ultimoAcceso': now.toISOString() }
    }));

    return success({
        message: 'Inicio de sesión exitoso',
        token,
        sessionId,
        expiresAt: expiresAt.toISOString(),
        user: await buildUserPayload(persona),
        tenantId: persona.tenantId,
        requiereCambioPassword: persona.passwordTemporal,
        requiereEnrolamiento: !persona.habilitado
    });
};

/**
 * Crea y guarda una sesión nueva para la persona. Devuelve el token en claro,
 * que solo viaja en esta respuesta: en la tabla queda su hash.
 *
 * La usan el ingreso y el cambio de contraseña, que emite una sesión nueva
 * porque el autorizador cachea su respuesta por token (D-26).
 */
const emitirSesion = async (persona, event) => {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_DURATION_HOURS * 60 * 60 * 1000);
    const sessionId = uuidv4();
    const token = generateSessionToken();

    const session = {
        sessionId,
        personaId: persona.personaId,
        tenantId: persona.tenantId,
        // Solo el hash. El token en claro existe únicamente en el cliente: es una
        // credencial portadora y guardarla legible convierte un volcado de la
        // tabla en suplantación de cualquier usuario.
        tokenHash: hashToken(token),
        ipAddress: event.requestContext?.http?.sourceIp
            || event.requestContext?.identity?.sourceIp || 'unknown',
        userAgent: event.headers?.['user-agent'] || 'unknown',
        createdAt: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
        lastActivity: now.toISOString(),
        activa: true,
        // TTL para auto-cleanup de DynamoDB
        ttl: Math.floor(expiresAt.getTime() / 1000)
    };

    await docClient.send(new PutCommand({
        TableName: SESSIONS_TABLE,
        Item: session
    }));

    return { token, sessionId, expiresAt, now };
};

/**
 * Reemplaza un hash de contraseña vigente pero anticuado, con la contraseña que
 * la persona acaba de escribir.
 *
 * No puede tumbar el ingreso: si la escritura falla, la persona entra igual y el
 * hash queda viejo hasta el próximo intento. Eso sí, queda constancia medible,
 * porque un rehasheo que falla siempre no se nota por ningún otro lado.
 */
const rehashearPassword = async (persona, passwordPlano) => {
    try {
        const nuevo = await hashPassword(passwordPlano, persona.personaId);
        await docClient.send(new UpdateCommand({
            TableName: process.env.PERSONAS_TABLE || 'Personas',
            Key: { PK: `TENANT#${persona.tenantId}`, SK: `PERSONA#${persona.personaId}` },
            UpdateExpression: 'SET passwordHash = :ph, updatedAt = :u',
            ExpressionAttributeValues: { ':ph': nuevo, ':u': new Date().toISOString() }
        }));
    } catch (err) {
        registrarFallo('credencial.rehasheo', err, { personaId: persona.personaId });
    }
};

/**
 * POST /auth/login - Iniciar sesión
 *
 * Body: { rut, password }
 * Una persona puede pertenecer a varias empresas (mismo RUT). La credencial se
 * valida contra cada ficha con acceso web, y solo se ofrecen las empresas cuya
 * ficha coincide; si es una sola con acceso activo, entra directo. Si son
 * varias, se devuelve un token corto para elegir empresa (ver selectTenant).
 */
const INGRESO_FALLIDO = 'RUT o contraseña incorrectos. Si es tu primer ingreso y tu contraseña inicial venció, pide que reactiven tu acceso.';

module.exports.login = async (event) => {
    try {
        const body = JSON.parse(event.body || '{}');

        const validation = validateRequired(body, ['rut', 'password']);
        if (!validation.valid) {
            return error(`Campos requeridos faltantes: ${validation.missing.join(', ')}`);
        }

        const { rut, password } = body;

        const rutValidation = validateRut(rut);
        if (!rutValidation.valid) {
            return error('RUT inválido');
        }

        const todas = await personaService.getAllByRutGlobal(rutValidation.formatted);

        // Identidad: la contraseña debe coincidir con AL MENOS una ficha con
        // acceso web (cualquier estado — incluso desvinculada, para poder
        // distinguir "contraseña incorrecta" de "sin empresas activas").
        const candidatas = todas.filter((p) => p.tieneAccesoWeb && p._passwordHash);

        // Secuencial: cada verificación es scrypt, que cuesta unos 100 ms y 32 MB
        // a propósito. Una persona pertenece a una o dos empresas. Hacerlas en
        // paralelo multiplicaría la memoria del proceso por la cantidad de fichas.
        const coinciden = [];
        let temporalesVencidas = 0;
        for (const p of candidatas) {
            const { valido, obsoleto } = await credenciales.verificar(password, p._passwordHash, p.personaId);
            if (valido && credenciales.temporalVencida(p)) {
                temporalesVencidas += 1;
            } else if (valido) {
                coinciden.push(p);
                // El ingreso es el único momento en que la contraseña en claro
                // está a mano. Si el hash venía del esquema viejo —o de un costo
                // que ya subimos—, se reemplaza acá y la migración termina sola,
                // sin pedirle nada a nadie.
                if (obsoleto) await rehashearPassword(p, password);
            }
        }
        if (!coinciden.length) {
            // Auditoría y detección (lib/gobernanza/deteccion.js): el actor es la
            // cuenta atacada, por el HMAC de su RUT (nunca el RUT en claro). Cinco
            // intentos en quince minutos contra la misma cuenta generan una alerta.
            // No puede tumbar el ingreso: sin `estricto`.
            // Queda en la auditoría de la empresa de la cuenta atacada (para que
            // su administración vea la alerta); si el RUT no existe, en la de la
            // plataforma (`sin-empresa`).
            const actorFallido = { id: `rut:${await cifradoCampo.hmacRut(rutValidation.formatted)}`, tipo: 'cuenta' };
            const empresas = [...new Set(candidatas.map((p) => p.tenantId))];
            for (const tenantId of (empresas.length ? empresas : [null])) {
                await auditoria.registrar({
                    tenantId, operacion: 'auth.ingreso_fallido', resultado: 'denegado', actor: actorFallido,
                    origen: auditoria.origenDe(event), detalle: { fichasConAcceso: candidatas.length, ...(temporalesVencidas ? { temporalVencida: true } : {}) },
                }).catch((err) => registrarFallo('auditoria.ingreso_fallido', err));
            }
            return error(INGRESO_FALLIDO, 401);
        }

        const seleccionables = coinciden.filter((p) => !['desvinculado', 'suspendido', 'inactivo'].includes(p.estado));
        if (seleccionables.length === 0) {
            return error('No tienes acceso web activo en ninguna empresa. Contacta a tu administrador.', 403);
        }

        if (seleccionables.length === 1) {
            return await crearSesionParaPersona(seleccionables[0], event);
        }

        // Pertenece a varias empresas: se pide elegir antes de crear sesión.
        const now = new Date();
        const expiresAt = new Date(now.getTime() + SELECTION_TOKEN_MINUTES * 60 * 1000);
        const selectionToken = crypto.randomBytes(32).toString('hex');

        await docClient.send(new PutCommand({
            TableName: SESSIONS_TABLE,
            Item: {
                sessionId: selectionToken,
                activa: false,
                pendienteSeleccion: true,
                rut: rutValidation.formatted,
                opciones: seleccionables.map((p) => ({ personaId: p.personaId, tenantId: p.tenantId })),
                createdAt: now.toISOString(),
                expiresAt: expiresAt.toISOString(),
                ttl: Math.floor(expiresAt.getTime() / 1000)
            }
        }));

        const opciones = await Promise.all(seleccionables.map(async (p) => {
            const tenant = await tenantService.getById(p.tenantId).catch(() => null);
            return { tenantId: p.tenantId, tenantNombre: tenant?.nombre || p.tenantId, rol: p.rol };
        }));

        return success({ requiereSeleccionTenant: true, selectionToken, opciones });
    } catch (err) {
        console.error('Error in login:', err);
        return error(err.message, 500);
    }
};

/**
 * POST /auth/select-tenant - Segundo paso del login cuando la persona
 * pertenece a varias empresas.
 * Body: { selectionToken, tenantId }
 */
module.exports.selectTenant = async (event) => {
    try {
        const body = JSON.parse(event.body || '{}');
        const validation = validateRequired(body, ['selectionToken', 'tenantId']);
        if (!validation.valid) {
            return error(`Campos requeridos faltantes: ${validation.missing.join(', ')}`);
        }

        const { selectionToken, tenantId } = body;
        const invalidMsg = 'La selección expiró o es inválida. Inicia sesión nuevamente.';

        const pendingResult = await docClient.send(new GetCommand({
            TableName: SESSIONS_TABLE,
            Key: { sessionId: selectionToken }
        }));
        const pending = pendingResult.Item;
        if (!pending || !pending.pendienteSeleccion) {
            return error(invalidMsg, 401);
        }
        if (new Date(pending.expiresAt) < new Date()) {
            return error(invalidMsg, 401);
        }
        const opcionValida = (pending.opciones || []).some((o) => o.tenantId === tenantId);
        if (!opcionValida) {
            return error('Empresa no válida para esta selección.', 401);
        }

        const persona = await personaService.getByRut(tenantId, pending.rut);
        if (!persona) return error('Persona no encontrada', 404);

        // Un solo uso.
        await docClient.send(new DeleteCommand({
            TableName: SESSIONS_TABLE,
            Key: { sessionId: selectionToken }
        })).catch(() => {});

        return await crearSesionParaPersona(persona, event);
    } catch (err) {
        console.error('Error in selectTenant:', err);
        return error(err.message, 500);
    }
};

/**
 * POST /auth/change-password - Cambiar Contraseña
 * Body: { personaId, tenantId, passwordActual, passwordNuevo, confirmarPassword }
 */
module.exports.changePassword = async (event) => {
    try {
        // La persona sale de la SESIÓN, no del cuerpo.
        //
        // Antes se tomaba `personaId` del body y la contraseña actual solo se
        // exigía si la persona ya no tenía contraseña temporal. Es decir: con el
        // `personaId` de alguien que aún no cambiaba su clave inicial —y todo
        // listado de personas los expone— se le podía fijar una contraseña nueva
        // sin token ni credencial previa. Era una toma de cuenta.
        const sesion = conSesion(event);
        if (!sesion.ok) return sesion.respuesta;
        const personaId = sesion.sesion.personaId;

        const body = JSON.parse(event.body || '{}');

        const validation = validateRequired(body, ['passwordNuevo', 'confirmarPassword']);
        if (!validation.valid) {
            return error(`Campos requeridos faltantes: ${validation.missing.join(', ')}`);
        }

        const { passwordActual, passwordNuevo, confirmarPassword } = body;

        if (passwordNuevo !== confirmarPassword) {
            return error('Las contraseñas no coinciden');
        }
        const problemaNueva = problemaPassword(passwordNuevo);
        if (problemaNueva) return error(problemaNueva);

        const persona = await personaService.getById(personaId);
        if (!persona) return error('Usuario no encontrado', 404);

        // En el primer ingreso (contraseña temporal) el usuario ya se validó al
        // iniciar sesión con la temporal, así que no se le vuelve a pedir la actual.
        // En cambios posteriores sí se exige y verifica la contraseña vigente.
        if (!persona.passwordTemporal) {
            if (!passwordActual) return error('Campos requeridos faltantes: passwordActual');
            const { valido: passValido } = await credenciales.verificar(passwordActual, persona._passwordHash, personaId);
            if (!passValido) return error('Contraseña actual incorrecta', 401);
        }

        const now = new Date().toISOString();
        const newPasswordHash = await hashPassword(passwordNuevo, personaId);

        await docClient.send(new UpdateCommand({
            TableName: process.env.PERSONAS_TABLE || 'Personas',
            Key: {
                PK: `TENANT#${persona.tenantId}`,
                SK: `PERSONA#${personaId}`
            },
            UpdateExpression: 'SET passwordHash = :passwordHash, passwordTemporal = :passwordTemporal, updatedAt = :updatedAt REMOVE passwordTemporalVence, activacionPendiente, credencialInicial',
            ExpressionAttributeValues: {
                ':passwordHash': newPasswordHash,
                ':passwordTemporal': false,
                ':updatedAt': now
            }
        }));
        let hermanas = [];
        if (!persona.passwordTemporal) {
            try {
                hermanas = await personaService.propagarPassword(persona, passwordNuevo, {
                    passwordTemporal: false,
                    cuales: async (h) => Boolean(h._passwordHash)
                        && (await credenciales.verificar(passwordActual, h._passwordHash, h.personaId)).valido,
                });
            } catch (propErr) {
                registrarFallo('auth.changePassword.propagar', propErr);
                await revocarSesionesDe([personaId]).catch((revErr) => registrarFallo('auth.revocarSesiones', revErr));
                return error('Tu contraseña cambió en esta empresa, pero no en las otras donde trabajas: ahí sigue la anterior. Vuelve a entrar con la nueva y cámbiala también en las otras.', 503);
            }
        }

        // Ninguna sesión abierta con la contraseña anterior sigue valiendo, la
        // propia incluida, y en todas las empresas de la persona (D-26). Antes de
        // emitir la nueva: al revés, se revocaría también esa.
        try {
            await revocarSesionesDe([personaId, ...hermanas]);
        } catch (revErr) {
            registrarFallo('auth.revocarSesiones', revErr);
            return error('Tu contraseña se cambió, pero no pudimos cerrar tus otras sesiones. Cierra sesión y vuelve a entrar con tu nueva contraseña.', 503);
        }

        // Sesión nueva, con otro token. El autorizador cachea su respuesta 60
        // segundos por token: con el mismo, seguía diciendo que la contraseña era
        // la inicial, y el enrolamiento que viene justo después caía en esa
        // ventana con "Debes cambiar tu contraseña inicial".
        const actualizada = await personaService.getById(personaId);
        const nueva = await emitirSesion(actualizada, event);

        return success({
            message: 'Contraseña actualizada exitosamente',
            passwordTemporal: false,
            token: nueva.token,
            sessionId: nueva.sessionId,
            expiresAt: nueva.expiresAt.toISOString(),
            user: await buildUserPayload(actualizada),
            tenantId: actualizada.tenantId,
        });
    } catch (err) {
        console.error('Error changing password:', err);
        return error(err.message, 500);
    }
};

// Hash de un token de reset (no se guarda el token en claro, solo su hash).
const hashResetToken = credenciales.hashTokenEnlace;

// Busca una persona por RUT sin conocer el tenant (mismo patrón que el login).
//
// El índice está proyectado con `KEYS_ONLY` —no guarda una copia de la ficha con
// los hashes dentro—, así que devuelve la clave y la ficha se lee de la tabla.
const findPersonaByRut = async (rutFormatted) => {
    const rutHmac = await cifradoCampo.hmacRut(rutFormatted);
    const scanResult = await docClient.send(new ScanCommand({
        TableName: process.env.PERSONAS_TABLE || 'Personas',
        IndexName: 'tenantRutHmac-index',
        FilterExpression: 'rutHmac = :h',
        ExpressionAttributeValues: { ':h': rutHmac }
    }));
    const clave = (scanResult.Items || [])[0];
    if (!clave) return null;
    // Se resuelve por la CLAVE DE TABLA que trae el índice (`PK`/`SK`), no por
    // `personaId`: `tenantRutHmac-index` proyecta sus propias claves —`tenantId`
    // y `rutHmac` (D-10)— y no ese campo.
    return personaService.fichaDesdeClave(clave);
};

const RESET_TOKEN_MINUTES = 30;

/**
 * POST /auth/forgot-password - Solicitar recuperación de contraseña
 * Body: { rut }
 * Respuesta genérica (anti-enumeración): nunca revela si el RUT existe.
 */
module.exports.forgotPassword = async (event) => {
    // Mensaje único para cualquier caso (exista o no el RUT, tenga o no email).
    const genericResponse = success({
        // Igual en todos los casos: no revela si el RUT existe ni si tiene correo.
        // Quien no tiene correo no puede recuperarla sola: se lo decimos a todos.
        message: 'Si el RUT está registrado y tiene un correo asociado, te enviamos instrucciones para restablecer tu contraseña. '
            + 'Si no tienes correo registrado, pide a un administrador de tu empresa que restablezca tu contraseña.'
    });

    try {
        const body = JSON.parse(event.body || '{}');
        const validation = validateRequired(body, ['rut']);
        if (!validation.valid) {
            return error(`Campos requeridos faltantes: ${validation.missing.join(', ')}`);
        }

        const rutValidation = validateRut(body.rut);
        if (!rutValidation.valid) {
            // No filtramos detalle: respuesta genérica igual.
            return genericResponse;
        }

        const persona = await findPersonaByRut(rutValidation.formatted);
        // Solo enviamos correo si la persona existe, tiene acceso web y email.
        if (!persona || !persona.tieneAccesoWeb || !persona.email) {
            return genericResponse;
        }

        const token = crypto.randomBytes(32).toString('hex');
        const tokenHash = hashResetToken(token);
        const expiry = new Date(Date.now() + RESET_TOKEN_MINUTES * 60 * 1000).toISOString();
        const now = new Date().toISOString();

        await docClient.send(new UpdateCommand({
            TableName: process.env.PERSONAS_TABLE || 'Personas',
            Key: {
                PK: `TENANT#${persona.tenantId}`,
                SK: `PERSONA#${persona.personaId}`
            },
            UpdateExpression: 'SET resetTokenHash = :th, resetTokenExpiry = :te, updatedAt = :u',
            ExpressionAttributeValues: { ':th': tokenHash, ':te': expiry, ':u': now }
        }));

        const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
        const resetUrl = `${frontendUrl}/restablecer-clave?pid=${persona.personaId}&token=${token}`;
        const { sendPasswordResetEmail } = require('../notifications/handler');
        const nombre = [persona.nombre, persona.apellido].filter(Boolean).join(' ') || persona.nombre || 'usuario';
        try {
            await sendPasswordResetEmail(persona.email, nombre, resetUrl, RESET_TOKEN_MINUTES);
        } catch (mailErr) {
            console.error('Error enviando email de recuperación:', mailErr.message);
        }

        return genericResponse;
    } catch (err) {
        console.error('Error in forgotPassword:', err);
        // Incluso ante error interno devolvemos genérico para no filtrar información.
        return genericResponse;
    }
};

/**
 * POST /auth/reset-password - Restablecer contraseña con token de un solo uso
 * Body: { personaId, token, passwordNuevo, confirmarPassword }
 */
module.exports.resetPassword = async (event) => {
    try {
        const body = JSON.parse(event.body || '{}');
        const validation = validateRequired(body, ['personaId', 'token', 'passwordNuevo', 'confirmarPassword']);
        if (!validation.valid) {
            return error(`Campos requeridos faltantes: ${validation.missing.join(', ')}`);
        }

        const { personaId, token, passwordNuevo, confirmarPassword } = body;

        if (passwordNuevo !== confirmarPassword) {
            return error('Las contraseñas no coinciden');
        }
        const problemaNueva = problemaPassword(passwordNuevo);
        if (problemaNueva) return error(problemaNueva);

        // Item crudo (no via modelo): el constructor de Persona no preserva
        // resetTokenHash/resetTokenExpiry. Con el índice en `KEYS_ONLY`, el ítem se
        // lee de la tabla y no del índice.
        const personaItem = await personaService.getItemById(personaId);

        // Mensaje único para token inválido/expirado/persona inexistente.
        const invalidMsg = 'El enlace de recuperación es inválido o expiró. Solicita uno nuevo.';
        if (!personaItem || !personaItem.resetTokenHash || !personaItem.resetTokenExpiry) {
            return error(invalidMsg, 400);
        }
        if (new Date(personaItem.resetTokenExpiry) < new Date()) {
            return error(invalidMsg, 400);
        }
        if (hashResetToken(token) !== personaItem.resetTokenHash) {
            return error(invalidMsg, 400);
        }

        const now = new Date().toISOString();
        const newPasswordHash = await hashPassword(passwordNuevo, personaId);

        await docClient.send(new UpdateCommand({
            TableName: process.env.PERSONAS_TABLE || 'Personas',
            Key: {
                PK: `TENANT#${personaItem.tenantId}`,
                SK: `PERSONA#${personaId}`
            },
            UpdateExpression: 'SET passwordHash = :ph, passwordTemporal = :pt, updatedAt = :u REMOVE resetTokenHash, resetTokenExpiry, passwordTemporalVence, activacionPendiente, credencialInicial',
            ExpressionAttributeValues: {
                ':ph': newPasswordHash,
                ':pt': false,
                ':u': now
            }
        }));
        const correo = String(personaItem.email || '').trim().toLowerCase();
        let hermanas = [];
        try {
            const origen = correo ? await personaService.getById(personaId) : null;
            hermanas = origen ? await personaService.propagarPassword(origen, passwordNuevo, {
                passwordTemporal: false,
                cuales: (h) => String(h.email || '').trim().toLowerCase() === correo,
            }) : [];
        } catch (propErr) {
            registrarFallo('auth.resetPassword.propagar', propErr);
            await revocarSesionesDe([personaId]).catch((revErr) => registrarFallo('auth.revocarSesiones', revErr));
            return error('Tu contraseña cambió en esta empresa, pero no en las otras donde tienes este correo: ahí sigue la anterior. Entra con la nueva y cámbiala también en las otras.', 503);
        }

        // Quien recupera su cuenta la recupera entera: una sesión abierta con la
        // contraseña anterior no sigue valiendo (D-26).
        try {
            await revocarSesionesDe([personaId, ...hermanas]);
        } catch (revErr) {
            registrarFallo('auth.revocarSesiones', revErr);
            return error('Tu contraseña se restableció, pero no pudimos cerrar las sesiones abiertas. Vuelve a intentarlo en unos minutos.', 503);
        }

        return success({ message: 'Contraseña restablecida exitosamente. Ya puedes iniciar sesión.' });
    } catch (err) {
        console.error('Error in resetPassword:', err);
        return error(err.message, 500);
    }
};

/**
 * POST /auth/logout - Cerrar sesión
 */
module.exports.logout = async (event) => {
    try {
        // La sesión a cerrar sale del token, no del cuerpo. Antes bastaba con
        // mandar un `sessionId` para cerrar la sesión de otra persona.
        const session = await sesionDesdeToken(tokenDelEvento(event));
        if (!session) return error('No autenticado', 401);

        await docClient.send(new UpdateCommand({
            TableName: SESSIONS_TABLE,
            Key: { sessionId: session.sessionId },
            UpdateExpression: 'SET activa = :activa',
            ExpressionAttributeValues: { ':activa': false }
        }));

        return success({ message: 'Sesión cerrada exitosamente' });
    } catch (err) {
        console.error('Error in logout:', err);
        return error(err.message, 500);
    }
};

/**
 * GET /auth/me - Obtener usuario actual desde token
 */
module.exports.me = async (event) => {
    try {
        const authHeader = event.headers?.authorization || event.headers?.Authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return error('Token no proporcionado', 401);
        }

        // Búsqueda por índice sobre el hash. Antes era un `Scan` de la tabla
        // completa en cada llamada; el comentario original ya lo daba por
        // temporal. `sesionDesdeToken` comprueba además vigencia y estado.
        const session = await sesionDesdeToken(authHeader.substring(7));
        if (!session) return error('Sesión inválida o expirada', 401);

        // Obtener persona
        const persona = await personaService.getById(session.personaId);
        if (!persona) return error('Usuario no encontrado', 404);

        // Actualizar última actividad
        await docClient.send(new UpdateCommand({
            TableName: SESSIONS_TABLE,
            Key: { sessionId: session.sessionId },
            UpdateExpression: 'SET lastActivity = :lastActivity',
            ExpressionAttributeValues: { ':lastActivity': new Date().toISOString() }
        }));

        return success({
            user: await buildUserPayload(persona),
            tenantId: persona.tenantId,
            session: {
                sessionId: session.sessionId,
                expiresAt: session.expiresAt,
                lastActivity: new Date().toISOString()
            }
        });
    } catch (err) {
        console.error('Error in me:', err);
        return error(err.message, 500);
    }
};

/**
 * POST /auth/validate-token - Validar si un token es válido
 */
module.exports.validateToken = async (event) => {
    try {
        const body = JSON.parse(event.body || '{}');
        if (!body.token) return error('Token es requerido');

        // Un solo motivo para token ausente, cerrado o vencido: distinguirlos le
        // diría a quien prueba tokens cuáles existieron alguna vez.
        const session = await sesionDesdeToken(body.token);
        if (!session) return success({ valid: false, reason: 'Token inválido o expirado' });

        return success({
            valid: true,
            personaId: session.personaId,
            tenantId: session.tenantId,
            expiresAt: session.expiresAt
        });
    } catch (err) {
        console.error('Error validating token:', err);
        return error(err.message, 500);
    }
};
