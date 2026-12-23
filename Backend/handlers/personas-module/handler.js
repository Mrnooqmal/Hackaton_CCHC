/**
 * Personas Module - Handler
 * 
 * Identidad unificada: reemplaza /users y /workers.
 * Todas las operaciones filtran por tenantId.
 */
const XLSX = require('xlsx');
const ExcelJS = require('exceljs');
const { v4: uuidv4 } = require('uuid');
const { PutCommand, QueryCommand, UpdateCommand, GetCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../../lib/clients/dynamodb');
const { PersonaService, salidaDeObra } = require('../../lib/services/PersonaService');
const { ObraService } = require('../../lib/services/ObraService');
const { EppService } = require('../../lib/services/EppService');
const { TenantService } = require('../../lib/services/TenantService');
const { success, error, created, cors, headers } = require('../../lib/utils/response');
const { normalizeRol, validateRut } = require('../../lib/utils/validation');
const { PERMISSIONS, resolvePersonaPermisos, personaPuede } = require('../../lib/permissions');
const { rolDeEmpresa } = require('../../lib/rolesEmpresa');
const { tenantParaPermisosEstricto } = require('../../lib/auth/permisos-empresa');
const { fechaHoraChile } = require('../../lib/utils/fechaChile');
const auditoria = require('../../lib/gobernanza/auditoria');
const credenciales = require('../../lib/credenciales');
const { consentimientoVigente } = require('../../lib/gobernanza/consentimiento');
const { seOpone } = require('../../lib/gobernanza/derechos');
const { eventBus } = require('../../lib/events/EventBus');
const cargas = require('../../lib/cargas');
const { normalizarFechaNacimiento } = require('../../lib/fechaNacimientoCarga');
const {
    normalizeCargoCodigo, resolverCargo, nombreDeCargo, avisoCargoDesconocido, cargosDeDocumento,
    resolveKitUnion, esEvidenciaReutilizable,
} = require('../../lib/ds44');
const { InboxRepository } = require('../inbox-module/inbox.repository');
const { tenantIdDeSesion, conSesion, sesionPuede } = require('../../lib/auth/sesion');
const { conNeutro, registrarFallo } = require('../../lib/degradacion');
const { llaveDe: llaveDeArreglos, construirAsignacion } = require('../../lib/arregloSensible');
const { camposDeArchivo } = require('../../lib/huellaArchivo');
const { archivoNoAdmitido } = require('../../lib/claves-propias');
const { superandoFirmas } = require('../../lib/services/superarFirmas');
const { conAuditoriaSalud, anotarAccesoSalud, tieneDatosDeSalud, TIPOS: TIPOS_ACCESO_SALUD } = require('../../lib/gobernanza/auditoriaSalud');

/** Estado HTTP de cada rechazo de `PersonaService.setPin` y `restablecerPin`.
 *  PIN_BLOQUEADO (límite de intentos, D-9) es 423 en todas las rutas que
 *  verifican un PIN. */
const ESTADO_POR_ERROR_DE_PIN = {
    PIN_INVALIDO: 400,
    PIN_ACTUAL_REQUERIDO: 400,
    PIN_IGUAL: 400,
    // No 401: el cliente lo leería como sesión vencida y cerraría la sesión.
    PIN_ACTUAL_INCORRECTO: 400,
    MOTIVO_REQUERIDO: 400,
    PIN_AJENO: 403,
    PIN_MISMA_PERSONA: 403,
    PERSONA_NO_ENCONTRADA: 404,
    PIN_CAMBIO_CONCURRENTE: 409,
    PIN_NO_CONFIGURADO: 409,
    PIN_BLOQUEADO: 423,
    TEMPORAL_CONFLICTO: 409,
    SIN_ACCESO_WEB: 409,
    SIN_CORREO: 409,
    TEMPORAL_VIGENTE: 409,
    SIN_INICIAL: 409,
};

const PLAZO_REACTIVACION_MS = 4000;
const RECIEN_REACTIVADA_MS = 10 * 60 * 1000;
const OMISION_POR_CODIGO = {
    TEMPORAL_VIGENTE: 'temporalVigente',
    SIN_INICIAL: 'sinInicial',
    TEMPORAL_CONFLICTO: 'conflicto',
    SIN_ACCESO_WEB: 'conflicto',
};

const personaService = new PersonaService();
const obraService = new ObraService();
const eppService = new EppService();
const tenantService = new TenantService();
const inboxRepository = new InboxRepository();

// Resuelve el tenant (toSafeFormat) para evaluar permisos por persona.
const tenantSafe = async (tenantId) => {
    if (!tenantId) return null;
    const tenant = await tenantService.getById(tenantId).catch(() => null);
    return tenant ? tenant.toSafeFormat() : null;
};

const FILTROS_POR_PERMISO = {
    [PERMISSIONS.INCIDENTES_HISTORIAL]: [PERMISSIONS.INCIDENTES_REPORTAR, PERMISSIONS.INCIDENTES_CALIFICAR_ACCIDENTE],
};

// Resuelve el rol de la empresa (def. del tenant) que corresponde a persona.rol,
// matcheando por id o por nombre. Devuelve { nombre, tipo } o null.
const resolverRol = (rol, tenant) => {
    const match = rolDeEmpresa(rol, tenant);
    return match ? { nombre: match.nombre, tipo: match.tipo || null } : null;
};

// Esencia de rol de una persona (admin|jefe_obra|prevencionista|supervisor|trabajador|null).
const tipoDeRol = (persona, tenant) => {
    if (normalizeRol(persona?.rol) === 'admin') return 'admin';
    const r = resolverRol(persona?.rol, tenant);
    if (r?.tipo) return r.tipo;
    return normalizeRol(persona?.rol) === 'trabajador' ? 'trabajador' : null;
};

const TEMPLATE_HEADERS = [
    'rut',
    'nombre',
    'apellidoPaterno',
    'apellidoMaterno',
    'fechaNacimiento',
    'email',
    'rol',
    'cargo',
    'obra',
    // Dice `supervisorRut` y no `supervisor` porque una columna que parece
    // auto-explicativa no se lee en las instrucciones: una empresa mando 133
    // filas con el NOMBRE del supervisor, teniendo la instruccion delante.
    // El alias `supervisor` sigue funcionando: las plantillas ya repartidas lo
    // tienen, y romperlas seria cambiarle el problema de lugar a la gente.
    'supervisorRut',
    'nivelEscolar',
    'contactoEmergenciaNombre',
    'contactoEmergenciaTelefono',
    'contactoEmergenciaRelacion',
    'cursos'
];

// Roles y cargos de ejemplo concordantes con los que trae por defecto la pagina
// de registro de empresa (Prevencionista, Jefe de Obra, Supervisor, Persona trabajadora)
// y la lista de cargos sugeridos. Los roles reales pueden variar segun los defina
// el administrador al registrar la empresa.
// El ROL es el perfil de permisos; el CARGO es el oficio de terreno (define el kit
// de onboarding). Un rol de gestión (Prevencionista, Jefe de Obra, Admin) NO lleva
// cargo de terreno: deja la columna cargo vacía.
const TEMPLATE_EXAMPLE_ROWS = [
    ['12.345.678-5', 'Juan', 'Perez', 'Soto', '1990-05-12', 'jperez@empresa.cl', 'Persona trabajadora', 'Carpintero', 'OBRA-001', '11.111.111-1', 'Media completa', 'Ana Perez', '56911112222', 'Conyuge', 'Manejo de extintores; Trabajo en altura'],
    ['11.111.111-1', 'Maria', 'Lopez', 'Diaz', '1985-09-30', 'mlopez@empresa.cl', 'Supervisor', '', 'OBRA-001', '', 'Universitaria', 'Pedro Lopez', '56933334444', 'Hermano', 'Uso de EPP']
];

const TEMPLATE_INSTRUCTIONS = [
    '1. Las columnas rut, nombre y rol son obligatorias.',
    '2. El rol debe coincidir con uno de los roles definidos para la empresa (ej. Prevencionista, Jefe de Obra, Supervisor, Persona trabajadora o Administrador).',
    '3. cargo: cargo del trabajador (ej. Carpintero, Jornal de aseo y acarreo, Maestro albañil, Prevencionista).',
    '4. obra: elige la obra del desplegable (muestra "Nombre (CODIGO)"). Tambien puedes escribir el codigo (ej. OBRA-001). Para asignar a varias obras, separalas por coma. Si se deja vacio, la persona se crea en la empresa sin obra y sin cuadrilla, aunque tenga supervisorRut (se vincula despues).',
    '5. supervisorRut: el RUT del supervisor de la cuadrilla, no su nombre. El supervisor puede venir en este mismo Excel, en cualquier fila, con rol "Supervisor". Si se deja vacio, la persona queda sin cuadrilla y se le asigna un supervisor despues.',
    '6. fechaNacimiento: opcional. Escribela como AAAA-MM-DD (ej. 1990-05-12) o como DD-MM-AAAA (ej. 12-05-1990), con guiones o con barras (12/05/1990). Una fecha que no exista o en otro formato se rechaza al revisar el archivo. La columna viene en formato texto para que Excel no la convierta en fecha.',
    `7. El email es opcional. La primera vez, cada persona entra con su RUT y los 4 primeros digitos de su RUT como contrasena, y se le pide cambiarla y crear su PIN. Esa contrasena inicial vence a los ${credenciales.DIAS_INICIAL} dias si no entra: despues se reactiva desde su ficha, o para toda la obra desde Activar accesos. Si tiene email y se marca la opcion al cargar, tambien se le envia un enlace para que elija su contrasena.`,
    '8. cursos: separar varios por punto y coma (;). Ej: Manejo de extintores; Trabajo en altura.',
    '9. nivelEscolar y contacto de emergencia son opcionales pero recomendados para la ficha.',
    '10. Reemplaza los datos de ejemplo por los de tus trabajadores antes de importar.',
    '11. Elimine las filas de ejemplo antes de cargar el archivo.'
];

const DOCUMENTS_TABLE = process.env.DOCUMENTS_TABLE || 'Documents';

// Roles de gestión/staff que NO pasan por el onboarding de terreno del trabajador.
// (El kit reducido para posiciones de gestión se definirá en una fase posterior.)
const ROLES_GESTION = new Set(['admin', 'jefe_obra', 'supervisor', 'prevencionista', 'relator']);

const ONBOARDING_DOCUMENTS = [
    {
        tipo: 'IRL',
        titulo: 'IRL — Información de Riesgos Laborales',
        descripcion: 'Art. 15 — Documento de información y recepción por trabajador',
        requiereFirmaRelator: false
    },
    {
        // Decision reunion 2026-06-10: CAPACITACION_SST es un documento cargable
        // con firma cruzada (relator + trabajador). El sistema se abstrae de la
        // modalidad (presencial, e-learning, mutualidad, streaming); el certificado
        // o registro de asistencia es la evidencia que cierra la brecha.
        tipo: 'CAPACITACION_SST',
        titulo: 'Capacitación SST 8 horas',
        descripcion: 'Art. 16 — Registro o certificado de asistencia con firma cruzada (relator y trabajador)',
        requiereFirmaRelator: true,
        notaModalidad: 'El sistema acepta cualquier modalidad: presencial, e-learning, mutualidad o streaming'
    },
    {
        tipo: 'REGLAMENTO_INTERNO',
        titulo: 'Reglamento Interno (RIHS/RIOHS)',
        descripcion: 'Art. 56 — Entrega y recepción firmada',
        requiereFirmaRelator: false
    },
    {
        tipo: 'PROCEDIMIENTO_TRABAJO',
        titulo: 'Procedimientos de Trabajo Seguro aplicables',
        descripcion: 'Art. 10 — Recepción y firma del trabajador',
        requiereFirmaRelator: false
    }
];

const ONBOARDING_SIGNATURE_REQUESTS = [
    {
        tipo: 'ENTREGA_EPP',
        titulo: 'Entrega y capacitación de EPP',
        descripcion: 'Art. 13 — Entrega, registro y firma de recepción. Requiere validación de instancia superior.',
        requiereValidadorSuperior: true,
        rolesValidadorPermitidos: ['admin', 'jefe_obra', 'supervisor', 'prevencionista'],
        requiereCapacitacionUso: true,
        duracionCapacitacionMinutos: 60
    },
    {
        tipo: 'INDUCCION',
        titulo: 'Inducción Plan de Emergencia',
        descripcion: 'Art. 19 — Inducción y firma de asistencia'
    }
];

const normalizeHeader = (value) =>
    String(value || '')
        .trim()
        .toLowerCase()
        .replace(/[\s._-]+/g, '');

const headerAliases = {
    rut: 'rut',
    nombre: 'nombre',
    apellidopaterno: 'apellidoPaterno',
    apellidomaterno: 'apellidoMaterno',
    apellido: 'apellido',
    fechanacimiento: 'fechaNacimiento',
    fechadenacimiento: 'fechaNacimiento',
    nacimiento: 'fechaNacimiento',
    fechanac: 'fechaNacimiento',
    email: 'email',
    correo: 'email',
    rol: 'rol',
    cargo: 'cargo',
    obra: 'obra',
    codigoobra: 'obra',
    obracodigo: 'obra',
    obraid: 'obra',
    iddeobra: 'obra',
    supervisor: 'supervisor',
    rutsupervisor: 'supervisor',
    supervisorrut: 'supervisor',
    nivelescolar: 'nivelEscolar',
    escolaridad: 'nivelEscolar',
    contactoemergencianombre: 'contactoEmergenciaNombre',
    contactoemergenciatelefono: 'contactoEmergenciaTelefono',
    contactoemergenciarelacion: 'contactoEmergenciaRelacion',
    cursos: 'cursos',
    capacitaciones: 'cursos'
};

// Resuelve apellido paterno/materno admitiendo tanto la plantilla nueva (columnas
// separadas) como una columna unica "apellido" (plantillas antiguas o externas).
const resolveApellidos = (paterno, materno, apellidoUnico) => {
    if (paterno || materno) return { apellidoPaterno: paterno, apellidoMaterno: materno };
    const parts = String(apellidoUnico || '').split(/\s+/).filter(Boolean);
    return { apellidoPaterno: parts[0] || '', apellidoMaterno: parts.slice(1).join(' ') };
};

/**
 * Una asignación de documento, con el RUT cifrado con la llave de la empresa.
 * Delega en el constructor compartido (`lib/arregloSensible.js`): este módulo
 * tenía su propia copia del objeto, con su propio `rut: persona.rut` en claro.
 */
const buildAssignment = async (persona, fechaLimite = null) => construirAsignacion(
    persona,
    { fechaLimite, notificado: true },
    await llaveDeArreglos(persona.tenantId)
);

const createOnboardingDocument = async ({ tenantId, obraId, persona, solicitante, docConfig }) => {
    const now = new Date().toISOString();
    const documentId = uuidv4();
    const asignacion = await buildAssignment(persona);

    // Evidencia persona-level reutilizada (examen altura/vigilancia vigente): el
    // ítem nace COMPLETO porque la evidencia ya es válida y vigente en la persona.
    const reuse = docConfig.evidenciaReuse || null;
    const descartada = Boolean(docConfig.plantilla) && await archivoNoAdmitido([docConfig.plantilla.fileKey], tenantId);
    if (descartada) {
        console.warn(`Plantilla descartada por clave de archivo no admitida (empresa ${tenantId}, documento ${documentId}, tipo ${docConfig.tipo}): el documento queda sin archivo.`);
    }
    const plantilla = descartada ? null : docConfig.plantilla || null;
    if (reuse) {
        asignacion.estado = 'firmado';
        asignacion.fechaFirma = now;
        asignacion.reutilizado = true;
    }

    const document = {
        documentId,
        tenantId,
        obraId,
        // Los documentos de empresa (RI/Política) son de nivel tenant (obraId null)
        // y se marcan 'empresa'; el resto del kit es 'diario' por obra.
        clasificacion: docConfig.clasificacion || 'diario',
        fase: 'hacer',
        tipo: docConfig.tipo,
        tipoDescripcion: docConfig.titulo,
        obligatorio: true,
        titulo: docConfig.titulo,
        contenido: '',
        descripcion: docConfig.descripcion || '',
        relatorId: null,
        // Plantilla pegada (si el kit la trae): el ítem nace con archivo →
        // queda listo para firma (pendiente_firma). Sin plantilla: pendiente_asignar.
        s3Key: plantilla?.fileKey || null,
        // H-7: la huella del archivo de la plantilla, leída de S3.
        ...(await camposDeArchivo(plantilla?.fileKey || null)),
        archivoUrl: null,
        archivoNombre: plantilla?.nombre || null,
        fechaCaducidad: null,
        createdBy: solicitante?.personaId || 'system',
        creatorName: solicitante ? `${solicitante.nombre} ${solicitante.apellido || ''}`.trim() : 'Sistema DS44',
        firmas: [],
        asignaciones: [asignacion],
        estado: 'activo',
        version: 1,
        // Firma cruzada (relator + trabajador). Solo aplica si el catalogo lo exige
        // (CAPACITACION_SST). El documento se considera firmado cuando la asignacion
        // del trabajador esta firmada Y firmaRelator.estado === 'firmado'.
        requiereFirmaRelator: docConfig.requiereFirmaRelator || false,
        firmaRelator: docConfig.requiereFirmaRelator ? {
            personaId: null,
            nombre: null,
            timestamp: null,
            estado: 'pendiente'
        } : null,
        notaModalidad: docConfig.notaModalidad || null,
        modalidad: null,
        // Trazabilidad del kit del cargo que generó este ítem de onboarding.
        kitItemKey: docConfig.kitItemKey || docConfig.tipo,
        accion: docConfig.accion || null,
        alcance: docConfig.alcance || null,
        bloqueante: docConfig.bloqueante || false,
        notaMinima: docConfig.notaMinima || null,
        articulo: docConfig.articulo || null,
        // Cargo(s) del kit que originaron este ítem (multi-cargo en la obra).
        cargo: (Array.isArray(docConfig.cargosOrigen) && docConfig.cargosOrigen.length)
            ? docConfig.cargosOrigen.join(', ')
            : (persona.cargo || null),
        cargosOrigen: docConfig.cargosOrigen || null,
        // Reutilización de evidencia persona-level (trazabilidad de auditoría).
        reutilizadoDe: reuse?.origenObraId || null,
        vigenciaHasta: reuse?.venceEn || null,
        createdAt: now,
        updatedAt: now
    };

    await docClient.send(new PutCommand({ TableName: DOCUMENTS_TABLE, Item: document }));

    // Solo se notifica "revisa y firma" para ítems que el trabajador efectivamente
    // FIRMA. Evidencias externas (examen de altura) o ingreso a vigilancia NO son
    // documentos a firmar (son evidencia que se carga / gestiona aparte): no se avisa
    // como firma ni se reutilizó ya (en cuyo caso nace completo).
    const esEvidencia = docConfig.accion === 'EVIDENCIA_EXTERNA' || docConfig.accion === 'INGRESO_VIGILANCIA';
    if (!esEvidencia && !reuse) {
        try {
            await eventBus.emit('document.assigned', {
                documentId,
                userIds: [persona.personaId],
                assignedBy: solicitante?.personaId || 'system',
                creatorName: document.creatorName,
                documentName: docConfig.titulo,
                dueDate: null
            });
        } catch (eventError) {
            console.error('Error emitting document.assigned event (onboarding):', eventError);
        }
    }

    return documentId;
};

/**
 * `createSignatureRequest` se eliminó el 24 de septiembre de 2026, al cifrar los
 * arreglos embebidos. No tenía un solo llamador y era una copia paralela de
 * `signature-requests/handler.js create()`, con su propio `solicitanteRut` y su
 * propio `trabajadores[].rut` en claro: exactamente el patrón de "varios
 * escritores del mismo campo" que este cambio viene a cerrar.
 */

// Aviso best-effort al solicitante: faltan plantillas para el cargo. No bloquea.
const avisarFaltaPlantilla = async ({ solicitante, persona, cargo, obraId, faltantes }) => {
    if (!solicitante?.personaId || faltantes.length === 0) return;
    try {
        await inboxRepository.sendMessage({
            senderId: 'system',
            senderName: 'Sistema DS44',
            senderRol: 'sistema',
            recipientIds: [solicitante.personaId],
            type: 'alerta',
            priority: 'alta',
            subject: `Faltan plantillas de onboarding (${cargo})`,
            content: `Ingresó ${persona.nombre} ${persona.apellido || ''} con cargo ${cargo}. Faltan plantillas para: ${faltantes.join(', ')}. Cárgalas en el catálogo de cargos (alcance empresa) o en la obra (IRL/MIPER).`,
            linkedEntity: { tipo: 'onboarding', id: obraId || null }
        });
    } catch (err) {
        console.error('Aviso de plantilla faltante falló:', err.message);
    }
};

// Documentos de onboarding (clasificacion 'diario') de una persona en una obra.
// Base para idempotencia (no duplicar al reasignar) y limpieza al desasignar.
const documentosDeEmpresa = async (tenantId) => {
    const documentos = [];
    let desde;
    do {
        const pagina = await docClient.send(new QueryCommand({
            TableName: DOCUMENTS_TABLE,
            IndexName: 'tenantId-index',
            KeyConditionExpression: 'tenantId = :t',
            ExpressionAttributeValues: { ':t': tenantId },
            ...(desde ? { ExclusiveStartKey: desde } : {}),
        }));
        documentos.push(...(pagina.Items || []));
        desde = pagina.LastEvaluatedKey;
    } while (desde);
    return documentos;
};

const onboardingDePersonaObra = (documentos, obraId, personaId) => documentos.filter((doc) =>
    doc.obraId === obraId &&
    doc.clasificacion === 'diario' &&
    (doc.asignaciones || []).some((a) => a.personaId === personaId)
);

const getOnboardingDocsForPersonaObra = async (tenantId, obraId, personaId) =>
    onboardingDePersonaObra(await documentosDeEmpresa(tenantId), obraId, personaId);

// Documentos de empresa que TODA persona (salvo admin) debe revisar/firmar,
// indistinto de rol o cargo: Reglamento Interno y Política SST. Se toman del
// catálogo del tenant (cualquier cargo los tiene en su kit transversal).
const EMPRESA_DOC_TIPOS = ['REGLAMENTO_INTERNO', 'POLITICA_SSO'];
const getCompanyWideKitItems = (tenant) => {
    const porTipo = {};
    for (const c of (tenant?.reglas?.cargos || [])) {
        for (const it of (c.kit || [])) {
            if (EMPRESA_DOC_TIPOS.includes(it.tipo) && !porTipo[it.tipo]) {
                porTipo[it.tipo] = it; // primera aparición (con plantilla si la hay)
            }
        }
    }
    return EMPRESA_DOC_TIPOS.map((t) => porTipo[t]).filter(Boolean);
};

// Reactiva un documento de onboarding archivado (al reasignar a la obra).
const setOnboardingDocEstado = async (documentId, estado) => {
    await docClient.send(new UpdateCommand({
        TableName: DOCUMENTS_TABLE,
        Key: { documentId },
        UpdateExpression: 'SET #e = :estado, updatedAt = :u',
        ExpressionAttributeNames: { '#e': 'estado' },
        ExpressionAttributeValues: { ':estado': estado, ':u': new Date().toISOString() },
    }));
};

// CAMBIO DE CARGO: archiva los documentos de onboarding (por-cargo, no firmados) que
// pertenecían SOLO a cargos que la persona ya no tiene en la obra. El IRL/PTS del
// cargo anterior se saca; los del cargo nuevo los crea runOnboardingForObra. Los
// transversales (sin cargosOrigen) y los firmados (historial) se preservan.
const reconcileCargoDocs = async (tenantId, obraId, personaId, { catalogo, cargosPrevios, nuevosCargosNorm }) => {
    const docs = await getOnboardingDocsForPersonaObra(tenantId, obraId, personaId).catch(() => []);
    for (const d of docs) {
        if (d.estado === 'archivado') continue;
        const dc = d.cargosOrigen?.length ? cargosDeDocumento(d, catalogo, cargosPrevios) : [];
        if (!dc.length) continue; // transversal / sin cargo → no se toca
        if (dc.some((c) => nuevosCargosNorm.includes(c))) continue; // aún aplica a un cargo actual
        const firmado = (d.asignaciones || []).some((a) => a.estado === 'firmado' || a.fechaFirma);
        if (firmado) continue; // preservar firmas / historial
        await setOnboardingDocEstado(d.documentId, 'archivado').catch(() => {});
    }
};

// Genera el onboarding DS44 según el KIT del cargo (catálogo del tenant).
// - Sin cargo → no hay kit (personal de oficina/gestión).
// - ENTREGA_EPP → EppService (Art. 13), matriz del cargo.
// - Ítems con plantilla (tenant del catálogo / obra del MIPER) → doc con archivo
//   pegado (pendiente_firma). Sin plantilla y se esperaba → doc vacío + aviso.
// - Nunca bloquea el registro/vinculación (cada ítem va en su propio try/catch).
// - IDEMPOTENTE: si el ítem ya existe para esta persona+obra (de una asignación
//   previa), no se duplica; si estaba archivado, se reactiva.
const runOnboardingForObra = async ({ tenantId, obraId, persona, solicitante, cargado = {} }) => {
    // El kit DE OBRA es solo para trabajadores de TERRENO (con cargo). Los documentos
    // de EMPRESA (Reglamento Interno + Política SST) ya NO viven en el kit por obra:
    // son de nivel tenant y se asignan a TODA persona no-admin en ensureCompanyDocsForPersona
    // (indistinto de rol, cargo u obra). Aquí solo se genera el kit técnico del cargo.
    const rolNorm = normalizeRol(persona.rol);
    if (rolNorm === 'admin') return;

    // El cargo vive en la ASIGNACIÓN a esta obra (multi-cargo). Fallback al cargo
    // legacy global por compatibilidad con personas aún no migradas.
    const cargosObra = typeof persona.cargosEnObra === 'function' ? persona.cargosEnObra(obraId) : [];
    const rawCargos = (cargosObra && cargosObra.length) ? cargosObra : (persona.cargo ? [persona.cargo] : []);

    // Sin cargo de terreno (gestión/oficina) → no hay kit de obra. Sus documentos de
    // empresa se asignan aparte (a nivel tenant).
    const esTerreno = !ROLES_GESTION.has(rolNorm) && rawCargos.some(Boolean);
    if (!esTerreno) return;

    // Sin el catálogo de la empresa no se sabe qué exige el cargo: se informa el
    // fallo en vez de generarle a la persona los documentos de otro.
    let tenant = cargado.tenant;
    if (!tenant) {
        try { tenant = await tenantService.getById(tenantId); } catch (e) {
            console.error(`Onboarding de ${persona.personaId}: no se pudo leer el catálogo de cargos:`, e.message);
            return { fallidos: 1 };
        }
    }
    const catalogo = tenant?.reglas?.cargos;
    // A código del catálogo de la empresa: "Carpintero" → CARPINTERO.
    const cargos = [...new Set(rawCargos.filter(Boolean).map((c) => normalizeCargoCodigo(c, catalogo)))];
    const kit = resolveKitUnion(catalogo, cargos);
    if (!Array.isArray(kit) || kit.length === 0) return;

    const obra = cargado.obra || (obraId ? await obraService.getById(obraId).catch(() => null) : null);
    const aplicabilidad = (obra && obra.aplicabilidadKit) || {};       // MIPER manual por obra+cargo
    const plantillasPorCargo = (obra && obra.plantillasOnboarding) || {};

    // Idempotencia: documentos de onboarding ya existentes de esta persona en la
    // obra (de una asignación previa), agrupados por la key del kit / tipo. Se guardan
    // TODOS (no solo el primero) para poder distinguir por cargo al reconciliar.
    const existentes = cargado.documentos
        ? onboardingDePersonaObra(cargado.documentos, obraId, persona.personaId)
        : await getOnboardingDocsForPersonaObra(tenantId, obraId, persona.personaId).catch(() => []);
    const existentePorKey = new Map(); // key -> doc[]
    for (const d of existentes) {
        const k = d.kitItemKey || d.tipo;
        if (!k) continue;
        if (!existentePorKey.has(k)) existentePorKey.set(k, []);
        existentePorKey.get(k).push(d);
    }

    const faltantes = [];
    let fallidos = 0;

    for (const item of kit) {
        try {
            // Los documentos de empresa (RI/Política) NO se crean por obra: son de
            // nivel tenant (ensureCompanyDocsForPersona). Se saltan aquí.
            if (EMPRESA_DOC_TIPOS.includes(item.tipo)) continue;

            const origenes = (item.cargosOrigen && item.cargosOrigen.length) ? item.cargosOrigen : cargos;

            // Aplicabilidad MIPER (manual): se excluye solo si TODOS los cargos de
            // origen lo marcan 'no_aplica' en esta obra (PR-PO excluidos según MIPER).
            const excluido = origenes.length > 0 && origenes.every((cg) => aplicabilidad?.[cg]?.[item.key] === 'no_aplica');
            if (excluido) continue;

            // IDEMPOTENCIA + CARGO: el ítem ya existe si hay un doc del mismo cargo
            // (o transversal/sin cargo). Al CAMBIAR de cargo, el IRL/PTS del cargo
            // anterior NO se reactiva: se crea el del cargo actual y el viejo queda
            // archivado por reconcileCargoDocs. Documentos firmados se preservan.
            const docsDeItem = existentePorKey.get(item.key) || existentePorKey.get(item.tipo) || [];
            const esTransversal = item.alcancePlantilla === 'tenant';
            const match = docsDeItem.find((d) => {
                if (!d.cargosOrigen?.length || (esTransversal && d.estado !== 'archivado')) return true;
                // De uno archivado no se sabe si era de este cargo o del anterior.
                const dc = cargosDeDocumento(d, catalogo, d.estado === 'archivado' ? [] : rawCargos);
                return origenes.some((c) => dc.includes(c));
            });
            if (match) {
                if (match.estado === 'archivado') {
                    await setOnboardingDocEstado(match.documentId, 'activo').catch(() => {});
                }
                continue;
            }

            // EPP (Art. 13): la entrega física es un acto real (bodega/prevención
            // hace entrega y el trabajador firma recepción). NO se auto-genera al
            // crear la persona: hacerlo simulaba una entrega inexistente y ensuciaba
            // el historial de EPP. El ítem queda PENDIENTE en el checklist DS44 y la
            // entrega se registra cuando efectivamente ocurre (modal "Nueva entrega
            // / Reposición de EPP" en la ficha del trabajador).
            if (item.accion === 'ENTREGA_EPP') {
                continue;
            }

            // Naturaleza NO documental: encuestas y el ingreso a vigilancia de salud
            // se gestionan en sus propios módulos (encuestas / ficha de salud), no se
            // crean como documentos de firma aquí.
            if (['ENCUESTA', 'INGRESO_VIGILANCIA'].includes(item.accion)) {
                continue;
            }

            // Evidencia persona-level reutilizable (examen altura, vigilancia): si la
            // persona tiene una vigente, se reutiliza y el ítem nace completo.
            let evidenciaReuse = null;
            if (esEvidenciaReutilizable(item) && typeof persona.evidenciaVigente === 'function') {
                evidenciaReuse = persona.evidenciaVigente(item.tipo);
            }

            // Plantilla por alcance: tenant (del catálogo) u obra (IRL/MIPER, por cargo).
            let plantilla = null;
            if (item.alcancePlantilla === 'tenant') plantilla = item.plantilla || null;
            else if (item.alcancePlantilla === 'obra') {
                for (const cg of origenes) {
                    const m = plantillasPorCargo[cg] || {};
                    plantilla = m[item.key] || m[item.tipo] || null;
                    if (plantilla) break;
                }
            }

            // SOLO se asignan los ítems CONFIGURADOS. Si el ítem espera una plantilla
            // (tenant/obra) y aún no se ha subido (ni hay evidencia reutilizable), NO se
            // crea un documento vacío: queda como FALTANTE (aviso al admin) y, cuando se
            // suba la plantilla en /onboarding o el detalle de obra, el broadcast lo
            // asigna retroactivamente a quien corresponda.
            const esperaPlantilla = item.alcancePlantilla === 'tenant' || item.alcancePlantilla === 'obra';
            if (esperaPlantilla && !plantilla && !evidenciaReuse) {
                faltantes.push(`${item.codigoEbco ? item.codigoEbco + ' · ' : ''}${item.titulo}`);
                continue;
            }

            await createOnboardingDocument({
                tenantId, obraId, persona, solicitante,
                docConfig: {
                    tipo: item.tipo,
                    titulo: item.titulo,
                    descripcion: item.articulo ? `${item.articulo} — ${item.titulo}` : item.titulo,
                    requiereFirmaRelator: Boolean(item.requiereFirmaRelator),
                    plantilla: evidenciaReuse
                        ? { fileKey: evidenciaReuse.fileKey || null, nombre: evidenciaReuse.nombre || item.titulo }
                        : plantilla,
                    kitItemKey: item.key,
                    accion: item.accion,
                    alcance: item.alcancePlantilla,
                    bloqueante: Boolean(item.bloqueante),
                    notaMinima: item.notaMinima || null,
                    articulo: item.articulo || null,
                    cargosOrigen: origenes,
                    evidenciaReuse: evidenciaReuse
                        ? { origenObraId: evidenciaReuse.origenObraId || null, venceEn: evidenciaReuse.venceEn || null }
                        : null
                }
            });
        } catch (itemErr) {
            console.error(`Onboarding: error en ítem ${item.key}:`, itemErr.message);
            fallidos++;
        }
    }

    await avisarFaltaPlantilla({
        solicitante, persona, obraId, faltantes,
        cargo: cargos.map((c) => nombreDeCargo(c, catalogo)).join(', '),
    });
    return { fallidos };
};

// Asigna los DOCUMENTOS DE EMPRESA (Reglamento Interno + Política SST) a una persona
// a NIVEL TENANT (obraId null), indistinto de rol, cargo u obra (salvo admin). Así
// "todo documento de empresa aplica a todos" y aparece en todas sus obras y en su
// ficha. Idempotente: no duplica si la persona ya los tiene.
const ensureCompanyDocsForPersona = async ({ tenantId, persona, solicitante, cargado = {} }) => {
    if (!persona) return;
    if (normalizeRol(persona.rol) === 'admin') return;

    const tenant = cargado.tenant || await tenantService.getById(tenantId).catch(() => null);
    const items = getCompanyWideKitItems(tenant);
    if (!Array.isArray(items) || items.length === 0) return;

    const documentos = cargado.documentos || await documentosDeEmpresa(tenantId);
    const existentes = documentos.filter((d) =>
        (d.asignaciones || []).some((a) => a.personaId === persona.personaId) &&
        d.estado !== 'archivado'
    );
    const tiposExistentes = new Set(existentes.map((d) => d.tipo));

    for (const item of items) {
        if (tiposExistentes.has(item.tipo)) continue; // ya lo tiene → no duplicar
        // Solo se asigna si el documento de empresa ya está CONFIGURADO (plantilla
        // subida en /onboarding). Si aún no, no se crea vacío: cuando se suba, el
        // broadcast lo asigna a todos retroactivamente.
        if (!item.plantilla || !item.plantilla.fileKey) continue;
        try {
            await createOnboardingDocument({
                tenantId, obraId: null, persona, solicitante,
                docConfig: {
                    tipo: item.tipo,
                    titulo: item.titulo,
                    descripcion: item.articulo ? `${item.articulo} — ${item.titulo}` : item.titulo,
                    requiereFirmaRelator: false,
                    plantilla: item.plantilla || null,
                    kitItemKey: item.key,
                    accion: item.accion || 'DIFUSION_FIRMA',
                    alcance: 'tenant',
                    clasificacion: 'empresa',
                    articulo: item.articulo || null,
                    cargosOrigen: null,
                },
            });
        } catch (e) {
            console.error(`No se pudo asignar documento de empresa ${item.tipo} a ${persona.personaId}:`, e.message);
        }
    }
};

const syncPlantillasObra = async ({ tenantId, obra }) => {
    const conPlantilla = Object.entries(obra.plantillasOnboarding || {})
        .filter(([, items]) => Object.values(items || {}).some((p) => p?.fileKey))
        .map(([cargo]) => cargo);
    const resultado = { asignadas: 0, pendientes: 0 };
    if (conPlantilla.length === 0) return resultado;

    const { obraId } = obra;
    const [personas, tenant, documentos] = await Promise.all([
        personaService.listByTenant(tenantId, { obraId }),
        tenantService.getById(tenantId),
        documentosDeEmpresa(tenantId),
    ]);
    const catalogo = tenant?.reglas?.cargos;
    const cargosConPlantilla = new Set(conPlantilla.map((c) => normalizeCargoCodigo(c, catalogo)));
    for (const persona of personas) {
        const enObra = persona.cargosEnObra?.(obraId) || [];
        const cargos = enObra.length ? enObra : [persona.cargo];
        if (!cargos.some((c) => c && cargosConPlantilla.has(normalizeCargoCodigo(c, catalogo)))) continue;
        try {
            const r = await runOnboardingForObra({
                tenantId, obraId, persona, solicitante: null, cargado: { tenant, obra, documentos },
            });
            if (r?.fallidos) resultado.pendientes++;
            else resultado.asignadas++;
        } catch (e) {
            console.error(`Plantillas de obra (persona ${persona.personaId}):`, e.message);
            resultado.pendientes++;
        }
    }
    return resultado;
};

// ─────────────────────────────────────────────────────────────────────────────
// BROADCAST retroactivo de plantillas del catálogo de cargos.
//
// Caso: se crea una persona con un cargo cuya plantilla (IRL, PTS…) o cuyo
// documento de empresa (Reglamento Interno, Política SST) AÚN no se había subido.
// Su documento de onboarding nace sin archivo (pendiente_asignar). Cuando luego
// se sube la plantilla en /cargos-onboarding, este broadcast la sincroniza a TODOS
// los documentos de onboarding ya existentes que apliquen y que aún no la tengan,
// y notifica a cada asignado que el documento quedó listo para firmar.
//
// Reglas:
//  - Solo toca documentos NO firmados (preserva firmas de versiones anteriores).
//  - Alcance 'tenant' (RI/Política/IRL de empresa) → aplica a todos los cargos.
//  - Alcance por cargo → solo a documentos de ese cargo.
//  - Idempotente: si el documento ya tiene esa misma plantilla, no hace nada.
const syncPlantillasToWorkers = async ({ tenantId, oldCargos, newCargos }) => {
    const fileKeyDe = (p) => (p && p.fileKey) ? p.fileKey : null;

    // 1) Detectar qué ítems del kit ganaron o cambiaron su plantilla.
    const oldMap = new Map(); // `${cargo}|${key}` -> fileKey anterior
    for (const c of (oldCargos || [])) {
        for (const it of (c.kit || [])) {
            oldMap.set(`${c.codigo}|${it.key}`, fileKeyDe(it.plantilla));
        }
    }
    const cambios = []; // { key, tipo, alcance, cargo, plantilla }  (alta/cambio)
    const removals = []; // { key, tipo, cargo }  (se quitó la plantilla)
    let itemsAgregados = false; // ¿se añadió algún ítem nuevo al kit de algún cargo?
    for (const c of (newCargos || [])) {
        const oldKit = (oldCargos || []).find((o) => o.codigo === c.codigo)?.kit || [];
        const oldKeys = new Set(oldKit.map((it) => it.key));
        for (const it of (c.kit || [])) {
            if (!oldKeys.has(it.key)) itemsAgregados = true;
            const fk = fileKeyDe(it.plantilla);
            const prevFk = oldMap.get(`${c.codigo}|${it.key}`);
            if (fk) {
                if (prevFk !== fk) {
                    cambios.push({ key: it.key, tipo: it.tipo, alcance: it.alcancePlantilla, cargo: c.codigo, plantilla: it.plantilla });
                }
            } else if (prevFk) {
                // Tenía plantilla y ahora no → se quitó: hay que despegar el archivo de
                // los documentos de los trabajadores (vuelven a "pendiente de asignar").
                removals.push({ key: it.key, tipo: it.tipo, cargo: c.codigo });
            }
        }
    }
    // ¿Cambió algún documento de empresa (RI/Política)? Si sí, hay que asegurarse de
    // que TODA persona no-admin lo tenga asignado (a nivel tenant) y reciba el archivo.
    const companyWideChanged = cambios.some((c) => EMPRESA_DOC_TIPOS.includes(c.tipo));
    if (cambios.length === 0 && removals.length === 0 && !itemsAgregados) return { actualizados: 0, creados: 0, removidos: 0 };

    // Documentos verdaderamente de empresa (un mismo archivo para TODOS los cargos):
    // Reglamento Interno y Política SST. El IRL, en cambio, es alcance 'tenant' pero
    // su contenido es POR CARGO (cada cargo tiene su propio IRL), así que NO se
    // difunde entre cargos distintos.
    const EMPRESA_WIDE_TIPOS = new Set(['POLITICA_SSO', 'REGLAMENTO_INTERNO']);

    // 2) Documentos de onboarding del tenant (una sola query) si hay altas o bajas.
    const docsRes = { Items: (cambios.length > 0 || removals.length > 0) ? await documentosDeEmpresa(tenantId) : [] };
    // Incluye docs de obra ('diario') y de empresa a nivel tenant ('empresa'): el
    // broadcast de RI/Política debe alcanzar ambos.
    const docs = (docsRes.Items || []).filter((d) => ['diario', 'empresa'].includes(d.clasificacion) && d.estado !== 'archivado');

    // Un documento anotado con el cargo equivocado se reconoce por su dueño (ver cargosDeDocumento).
    const personasPorId = new Map();
    if (docs.length > 0) {
        const personas = await personaService.listByTenant(tenantId, { incluirBloqueadas: true }).catch((e) => {
            console.error('Broadcast plantilla: no se pudo leer a las personas:', e.message);
            return [];
        });
        for (const p of personas) personasPorId.set(p.personaId, p);
    }
    const cargosEnObraDe = (doc) => {
        const p = personasPorId.get(doc.asignaciones?.[0]?.personaId);
        if (!p) return [];
        const enObra = p.cargosEnObra?.(doc.obraId) || [];
        return enObra.length ? enObra : [p.cargo].filter(Boolean);
    };

    let actualizados = 0;
    let removidos = 0;
    const now = new Date().toISOString();
    for (const doc of docs) {
        const docKey = doc.kitItemKey || doc.tipo;
        const cargosDoc = cargosDeDocumento(doc, newCargos, cargosEnObraDe(doc));

        // BAJA: se quitó la plantilla del catálogo → despegar el archivo del documento
        // del trabajador (vuelve a pendiente_asignar) y superar firmas de esa versión.
        const rm = removals.find((r) =>
            (r.key === docKey || r.tipo === doc.tipo) &&
            (EMPRESA_DOC_TIPOS.includes(r.tipo) || cargosDoc.includes(r.cargo))
        );
        if (rm && doc.s3Key) {
            const firmantes = (doc.asignaciones || [])
                .filter((a) => a.estado === 'firmado' || a.fechaFirma)
                .map((a) => a.personaId || a.workerId)
                .filter(Boolean);
            const asigReset = (doc.asignaciones || []).map((a) => ({ ...a, estado: 'pendiente', fechaFirma: null }));
            try {
                await superandoFirmas(doc.documentId, firmantes, () => docClient.send(new UpdateCommand({
                    TableName: DOCUMENTS_TABLE,
                    Key: { documentId: doc.documentId },
                    UpdateExpression: 'SET s3Key = :s, archivoNombre = :n, archivoHuella = :h, asignaciones = :asig, firmas = :f, updatedAt = :u',
                    ExpressionAttributeValues: { ':s': null, ':n': null, ':h': null, ':asig': asigReset, ':f': [], ':u': now },
                })));
                removidos++;
            } catch (e) {
                console.error(`No se pudo quitar la plantilla del documento ${doc.documentId}:`, e.message);
            }
            continue;
        }

        // Cambio que aplica a este documento: los docs de empresa (RI/Política) se
        // difunden a todos los cargos; el resto (IRL, PTS…) solo al cargo que coincide.
        const ch = cambios.find((c) =>
            (c.key === docKey || c.tipo === doc.tipo) &&
            (EMPRESA_WIDE_TIPOS.has(c.tipo) || cargosDoc.includes(c.cargo))
        );
        if (!ch) continue;

        // Si ya tiene exactamente esa plantilla, no hay nada que hacer.
        if (doc.s3Key === ch.plantilla.fileKey) continue;
        try {
            if (await archivoNoAdmitido([ch.plantilla.fileKey], tenantId)) {
                console.warn(`Plantilla descartada por clave de archivo no admitida (empresa ${tenantId}, documento ${doc.documentId}, tipo ${doc.tipo}): el documento no cambia.`);
                continue;
            }
        } catch (e) {
            console.error(`No se pudo comprobar la plantilla del documento ${doc.documentId}:`, e.name);
            continue;
        }

        // RENOVACIÓN: el documento ya tenía un archivo (versión previa) que cambió.
        // Hay que reabrir la firma para TODOS (incluidos los que ya firmaron la
        // versión anterior) y superar sus firmas previas. PRIMERA CARGA: el archivo
        // estaba ausente; solo se adjunta y se mantiene el estado pendiente.
        const esRenovacion = Boolean(doc.s3Key);
        const huboFirmados = (doc.asignaciones || []).some((a) => a.estado === 'firmado' || a.fechaFirma);

        let nuevasAsignaciones = doc.asignaciones || [];
        let porSuperar = [];
        if (esRenovacion && huboFirmados) {
            porSuperar = (doc.asignaciones || [])
                .filter((a) => a.estado === 'firmado' || a.fechaFirma)
                .map((a) => a.personaId)
                .filter(Boolean);
            nuevasAsignaciones = (doc.asignaciones || []).map((a) => ({
                ...a, estado: 'pendiente', fechaFirma: null,
            }));
        }

        // H-7: la plantilla nueva trae su huella, leída de S3.
        const { archivoHuella } = await camposDeArchivo(ch.plantilla.fileKey);
        const updateExpr = esRenovacion && huboFirmados
            ? 'SET s3Key = :s, archivoNombre = :n, archivoHuella = :h, asignaciones = :asig, version = :ver, firmas = :firmas, updatedAt = :u'
            : 'SET s3Key = :s, archivoNombre = :n, archivoHuella = :h, updatedAt = :u';
        const exprValues = esRenovacion && huboFirmados
            ? {
                ':s': ch.plantilla.fileKey,
                ':n': ch.plantilla.nombre || doc.archivoNombre || null,
                ':h': archivoHuella,
                ':asig': nuevasAsignaciones,
                ':ver': (doc.version || 1) + 1,
                ':firmas': [],
                ':u': now,
            }
            : {
                ':s': ch.plantilla.fileKey,
                ':n': ch.plantilla.nombre || doc.archivoNombre || null,
                ':h': archivoHuella,
                ':u': now,
            };

        try {
            await superandoFirmas(doc.documentId, porSuperar, () => docClient.send(new UpdateCommand({
                TableName: DOCUMENTS_TABLE,
                Key: { documentId: doc.documentId },
                UpdateExpression: updateExpr,
                ExpressionAttributeValues: exprValues,
            })));
        } catch (e) {
            console.error(`No se pudo renovar la plantilla del documento ${doc.documentId}:`, e.message);
            continue;
        }
        actualizados++;

        // Avisar a TODOS los asignados (en renovación reabren firma; en primera
        // carga, los que estaban pendientes) que el documento está listo para revisar.
        const asignados = nuevasAsignaciones
            .filter((a) => a.estado !== 'firmado')
            .map((a) => a.personaId || a.workerId)
            .filter(Boolean);
        if (asignados.length > 0) {
            try {
                await eventBus.emit('document.assigned', {
                    documentId: doc.documentId,
                    userIds: asignados,
                    assignedBy: 'system',
                    creatorName: 'Sistema DS44',
                    documentName: esRenovacion ? `${doc.titulo} (versión actualizada)` : doc.titulo,
                    dueDate: null,
                });
            } catch (e) {
                console.error('Broadcast plantilla: fallo al notificar', e.message);
            }
        }
    }

    // 3) Asignación retroactiva a personas YA existentes (infalible):
    //    - Documento de empresa cambiado (RI/Política) → asegurar que TODA persona
    //      no-admin lo tenga (a nivel tenant). El doc nace con el archivo y notifica.
    //    - Cualquier plantilla cargada/cambiada o ítem nuevo → re-correr onboarding
    //      por obra (idempotente: crea SOLO lo que falta) para que un trabajador que
    //      ya tenía el cargo reciba el ítem (ej. IRL) aunque su doc aún no existiera.
    const recrearOnboarding = cambios.length > 0 || itemsAgregados;
    let creados = 0;
    if (companyWideChanged || recrearOnboarding) {
        const personas = await personaService.listByTenant(tenantId).catch(() => []);
        for (const p of personas) {
            if (normalizeRol(p.rol) === 'admin') continue;
            if (companyWideChanged) {
                try {
                    await ensureCompanyDocsForPersona({ tenantId, persona: p, solicitante: null });
                } catch (e) {
                    console.error(`Resync docs empresa (persona ${p.personaId}) falló:`, e.message);
                }
            }
            if (recrearOnboarding) {
                const obras = Array.isArray(p.obraIds) ? p.obraIds : [];
                for (const oId of obras) {
                    try {
                        await runOnboardingForObra({ tenantId, obraId: oId, persona: p, solicitante: null });
                        creados++;
                    } catch (e) {
                        console.error(`Resync onboarding (persona ${p.personaId}, obra ${oId}) falló:`, e.message);
                    }
                }
            }
        }
    }

    return { actualizados, creados, removidos };
};

// Valores estandarizados para los desplegables de la plantilla.
const NIVEL_ESCOLAR_OPCIONES = [
    'Básica incompleta', 'Básica completa', 'Media incompleta', 'Media completa',
    'Técnica', 'Universitaria', 'Postgrado'
];
const RELACION_EMERGENCIA_OPCIONES = [
    'Cónyuge', 'Conviviente', 'Padre', 'Madre', 'Hijo/a', 'Hermano/a', 'Otro familiar', 'Amigo/a'
];

// Columnas (1-based) de la hoja Personas que llevan desplegable.
const COL = { fechaNacimiento: 5, rol: 7, cargo: 8, obra: 9, nivelEscolar: 11, telefonoEmergencia: 13, relacion: 14 };
const TEMPLATE_FILAS_VALIDADAS = 500; // filas de datos con desplegable activo

// Etiqueta de obra para el desplegable de la plantilla y su resolución: "Nombre
// (CÓDIGO)" si tiene código, si no solo "Nombre". Ambos lados usan esta misma
// función para que lo que el usuario elige en el Excel resuelva sin ambigüedad.
const obraDisplayLabel = (o) => (o?.codigo ? `${o.nombre} (${o.codigo})` : String(o?.nombre || '')).trim();

/**
 * Genera la plantilla Excel de carga masiva con LISTAS DESPLEGABLES por columna
 * para los campos estandarizados (rol, cargo, nivel escolar, relación de
 * contacto). Los valores de rol/cargo se toman del tenant cuando está
 * disponible; si no, se usan ejemplos. Usa exceljs porque SheetJS (community)
 * no escribe validaciones de datos.
 *
 * @param {{ roles?: string[], cargos?: string[] }} listas
 * @returns {Promise<Buffer>}
 */
const createTemplateBuffer = async ({ roles, cargos, obras } = {}) => {
    const rolesList = (Array.isArray(roles) && roles.length) ? roles
        : ['Administrador', 'Prevencionista', 'Jefe de Obra', 'Supervisor', 'Persona trabajadora'];
    const cargosList = (Array.isArray(cargos) && cargos.length) ? cargos
        : ['Carpintero', 'Maestro albañil', 'Jornal de aseo y acarreo', 'Prevencionista'];
    // Obras: etiquetas "Nombre (CODIGO)" del tenant. Si no hay, no se pone
    // desplegable de obra (el usuario escribe el código a mano; ver instrucciones).
    const obrasList = (Array.isArray(obras) && obras.length) ? obras : [];

    const wb = new ExcelJS.Workbook();

    // IMPORTANTE: la hoja de datos (Personas) se crea PRIMERO para que sea la
    // pestaña activa. Si la hoja oculta fuera la activa, los visores la revelan
    // (la pestaña activa no puede estar oculta). 'Listas' se agrega al final.
    const ws = wb.addWorksheet('Personas', { views: [{ tabSelected: true }] });
    ws.addRow(TEMPLATE_HEADERS);
    TEMPLATE_EXAMPLE_ROWS.forEach((row) => ws.addRow(row));

    // Encabezado en negrita.
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((col) => { col.width = 20; });
    for (const c of [COL.fechaNacimiento, COL.telefonoEmergencia]) ws.getColumn(c).numFmt = '@';

    // Rangos de cada lista en la hoja oculta.
    const rango = (letra, n) => `Listas!$${letra}$1:$${letra}$${Math.max(n, 1)}`;
    const validaciones = [
        { col: COL.rol, formula: rango('A', rolesList.length), msg: 'Selecciona un rol definido por la empresa.' },
        { col: COL.cargo, formula: rango('B', cargosList.length), msg: 'Selecciona un cargo del catálogo.' },
        { col: COL.nivelEscolar, formula: rango('C', NIVEL_ESCOLAR_OPCIONES.length), msg: 'Selecciona el nivel escolar.' },
        { col: COL.relacion, formula: rango('D', RELACION_EMERGENCIA_OPCIONES.length), msg: 'Selecciona la relación del contacto.' },
    ];
    // Desplegable de obra (columna E de Listas) solo si el tenant tiene obras.
    if (obrasList.length) {
        validaciones.push({ col: COL.obra, formula: rango('E', obrasList.length), msg: 'Selecciona una obra de la empresa (o escribe su código).' });
    }

    // Aplica el desplegable a las filas de datos (desde la fila 2).
    for (let fila = 2; fila <= TEMPLATE_FILAS_VALIDADAS + 1; fila++) {
        for (const v of validaciones) {
            ws.getCell(fila, v.col).dataValidation = {
                type: 'list',
                allowBlank: true,
                formulae: [v.formula],
                showErrorMessage: true,
                errorStyle: 'warning',
                errorTitle: 'Valor sugerido',
                error: v.msg,
            };
        }
    }

    const instrucciones = wb.addWorksheet('Instrucciones');
    instrucciones.getColumn(1).width = 120;
    instrucciones.addRow(['Instrucciones']).font = { bold: true };
    TEMPLATE_INSTRUCTIONS.forEach((line) => instrucciones.addRow([line]));

    // Hoja oculta (al final) con los valores permitidos de cada desplegable. No es
    // editable por el usuario: se regenera en cada descarga con los datos reales de
    // la empresa. 'veryHidden' la oculta sin opción de mostrarla desde la UI de Excel.
    const listas = wb.addWorksheet('Listas');
    listas.state = 'veryHidden';
    const columnasLista = [rolesList, cargosList, NIVEL_ESCOLAR_OPCIONES, RELACION_EMERGENCIA_OPCIONES];
    const letras = ['A', 'B', 'C', 'D'];
    if (obrasList.length) { columnasLista.push(obrasList); letras.push('E'); }
    columnasLista.forEach((valores, c) => {
        valores.forEach((v, r) => { listas.getCell(`${letras[c]}${r + 1}`).value = v; });
    });

    const buffer = await wb.xlsx.writeBuffer();
    return Buffer.from(buffer);
};

// ════════════════════════════════════════════════════════════════════════════
// CARGA MASIVA — Wizard: parseo + validación (dry-run) + confirmación (2 pasadas)
// ════════════════════════════════════════════════════════════════════════════

const bulkRutKey = (r) => String(r || '').replace(/[.\-]/g, '').toLowerCase();

// Lo único de una fila que se guarda en la carga (D-24): los campos de la
// plantilla. Cualquier otra propiedad del cuerpo se ignora.
const CAMPOS_FILA_CARGA = [
    'rut', 'nombre', 'apellidoPaterno', 'apellidoMaterno', 'fechaNacimiento', 'email',
    'rol', 'cargo', 'obra', 'supervisor', 'nivelEscolar',
    'contactoEmergenciaNombre', 'contactoEmergenciaTelefono', 'contactoEmergenciaRelacion', 'cursos',
];

/**
 * La fecha de nacimiento como texto AAAA-MM-DD.
 *
 * Excel guarda las fechas reales como un numero de serie, asi que una planilla
 * donde esa columna quedo con formato de fecha llega como `34453` y no como
 * «1994-04-29». Nuestra plantilla fuerza la columna a texto justamente para
 * evitarlo, pero una empresa que usa su propio archivo —o que reescribe la
 * columna y deja que Excel la convierta— cae aca.
 *
 * Lo peor del caso era en que se notaba: la validacion del lote no mira la
 * fecha, asi que el archivo pasaba, y recien al importar fallaba fila por fila
 * con «La fecha de nacimiento no es valida».
 *
 * Se convierte con el formateador de la propia libreria, que ya sabe del bug
 * del anio 1900 de Excel; hacerlo a mano lo repetiria.
 */
const aFechaTexto = (v) => {
    if (v === null || v === undefined || v === '') return '';
    if (typeof v === 'number' && Number.isFinite(v)) return XLSX.SSF.format('yyyy-mm-dd', v);
    // Por si alguna vez se lee con `cellDates`: las partes en UTC, porque la
    // libreria arma la fecha a medianoche y la zona horaria correria el dia.
    if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
    return String(v).trim();
};

// Lee el workbook y devuelve filas planas normalizadas (sin validar todavía).
const parseBulkWorkbook = (buffer) => {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    if (!workbook.SheetNames || !workbook.SheetNames.length) {
        return { headerError: 'El archivo Excel no contiene hojas de trabajo.', filas: [] };
    }
    const sheetName = workbook.SheetNames.includes('Personas') ? 'Personas' : workbook.SheetNames[0];
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: '' });
    if (!rows.length) return { headerError: 'La plantilla no tiene filas.', filas: [] };

    const headerMap = {};
    rows[0].map(normalizeHeader).forEach((h, i) => { const c = headerAliases[h]; if (c && headerMap[c] === undefined) headerMap[c] = i; });
    const faltan = ['rut', 'nombre', 'rol'].filter((h) => headerMap[h] === undefined);
    if (faltan.length) return { headerError: `Faltan columnas obligatorias: ${faltan.join(', ')}`, filas: [] };

    const filas = [];
    for (let i = 1; i < rows.length; i += 1) {
        const row = rows[i];
        if (!row.some((c) => String(c || '').trim() !== '')) continue;
        const get = (k) => { const idx = headerMap[k]; if (idx === undefined) return ''; const v = row[idx]; return v == null ? '' : String(v).trim(); };
        const crudo = (k) => { const idx = headerMap[k]; return idx === undefined ? '' : row[idx]; };
        const { apellidoPaterno, apellidoMaterno } = resolveApellidos(get('apellidoPaterno'), get('apellidoMaterno'), get('apellido'));
        filas.push({
            filaExcel: i + 1,
            rut: get('rut'), nombre: get('nombre'), apellidoPaterno, apellidoMaterno,
            fechaNacimiento: aFechaTexto(crudo('fechaNacimiento')), email: get('email'),
            rol: get('rol'), cargo: get('cargo'), obra: get('obra'), supervisor: get('supervisor'),
            nivelEscolar: get('nivelEscolar'),
            contactoEmergenciaNombre: get('contactoEmergenciaNombre'),
            contactoEmergenciaTelefono: get('contactoEmergenciaTelefono'),
            contactoEmergenciaRelacion: get('contactoEmergenciaRelacion'),
            cursos: get('cursos'),
        });
    }
    return { headerError: null, filas };
};

// Contexto del tenant (obras, roles, RUTs existentes, supervisores) — se arma 1 vez.
//
// Nada de esto se degrada. De `personasTenant` sale la detección de RUT ya
// registrados: con una lista vacía por un fallo de lectura, la carga masiva
// crearía duplicados de gente que ya existe, en silencio y en lote. De
// `obrasTenant` sale la resolución de la columna "obra", y de `tenant`, los roles
// válidos: con ellos vacíos, las filas se rechazarían por errores inventados.
// Si el contexto no se puede armar, la carga no corre.
const buildBulkContext = async (tenantId) => {
    const [tenant, obrasTenant, personasTenant] = await Promise.all([
        tenantService.getById(tenantId),
        obraService.listByTenant(tenantId),
        // Incluye bloqueadas: detectar duplicados no es tratar sus datos.
        personaService.listByTenant(tenantId, { incluirBloqueadas: true }),
    ]);

    const obraPorCodigo = {}, obraPorUUID = {}, obraPorLabel = {};
    (obrasTenant || []).forEach((o) => {
        if (o.codigo) obraPorCodigo[String(o.codigo).trim().toLowerCase()] = o.obraId;
        if (o.obraId) obraPorUUID[String(o.obraId).trim().toLowerCase()] = o.obraId;
        const label = obraDisplayLabel(o); if (label) obraPorLabel[label.toLowerCase()] = o.obraId;
    });

    const existentesPorRut = new Map();      // rutKey -> persona (para duplicados)
    const supervisoresPorRut = new Map();    // rutKey -> personaId (supervisores existentes)
    (personasTenant || []).forEach((p) => {
        existentesPorRut.set(bulkRutKey(p.rut), p);
        if (tipoDeRol(p, tenant) === 'supervisor') supervisoresPorRut.set(bulkRutKey(p.rut), p.personaId);
    });

    const rolesValidos = Array.isArray(tenant?.roles) ? tenant.roles.map((r) => r.nombre).filter(Boolean) : [];
    return { tenant, obrasTenant, obraPorCodigo, obraPorUUID, obraPorLabel, existentesPorRut, supervisoresPorRut, rolesValidos };
};

// Resuelve la celda "obra" (código/UUID/label, coma-separadas) a obraIds.
const resolverObrasBulk = (cellRaw, ctx) => {
    const obraIds = [], noResueltas = [], seen = new Set();
    if (!cellRaw) return { obraIds, noResueltas };
    for (const tok of String(cellRaw).split(',')) {
        const v = tok.trim().toLowerCase();
        if (!v) continue;
        const id = ctx.obraPorCodigo[v] || ctx.obraPorUUID[v] || ctx.obraPorLabel[v] || null;
        if (id) { if (!seen.has(id)) { seen.add(id); obraIds.push(id); } }
        else noResueltas.push(tok.trim());
    }
    return { obraIds, noResueltas };
};

// ¿El rol de esta fila es de tipo supervisor? (para la resolución en el archivo)
const filaEsSupervisor = (fila, ctx) => {
    const r = resolverRol(fila.rol, ctx.tenant);
    return (r?.tipo || normalizeRol(fila.rol)) === 'supervisor';
};

const rolesDeSupervisor = (ctx) => ctx.rolesValidos.filter((nombre) => filaEsSupervisor({ rol: nombre }, ctx));

const AVISO_SUPERVISOR_SIN_OBRA = 'Sin obra no se puede armar la cuadrilla: quedará sin supervisor';
const OMISION_YA_EXISTE = 'Ya existe en la empresa: se omite';
const omisionRepetida = (filaExcel) => `RUT repetido en la planilla (fila ${filaExcel}): se omite`;

// Valida y resuelve una fila. Devuelve errores (bloquean), advertencias (no
// bloquean) y lo resuelto (obraIds, supervisorRutKey). `seenRut` acumula RUTs
// del lote; `supRutsLote` = RUTs con rol supervisor presentes en el archivo.
const validarFilaBulk = (fila, ctx, supRutsLote, seenRut) => {
    const errores = [], advertencias = [];
    const rk = bulkRutKey(fila.rut);

    if (!fila.rut) errores.push('Falta el RUT');
    else if (!validateRut(fila.rut).valid) errores.push('RUT inválido');
    if (!fila.nombre) errores.push('Falta el nombre');
    const nacimiento = normalizarFechaNacimiento(fila.fechaNacimiento);
    if (nacimiento.error) errores.push(nacimiento.error);
    if (!fila.rol) errores.push('Falta el rol');
    else if (ctx.rolesValidos.length && !rolDeEmpresa(fila.rol, ctx.tenant)) {
        errores.push(`El rol "${fila.rol}" no existe en la empresa`);
    }
    const yaExisteEnEmpresa = Boolean(rk && ctx.existentesPorRut.has(rk));
    let omision = null;
    if (yaExisteEnEmpresa) omision = OMISION_YA_EXISTE;
    else if (rk && seenRut.has(rk)) omision = omisionRepetida(seenRut.get(rk));

    const { obraIds, noResueltas } = resolverObrasBulk(fila.obra, ctx);
    if (noResueltas.length) advertencias.push(`Obra no encontrada: ${noResueltas.join(', ')}`);

    let supervisorRutKey = null;
    if (fila.supervisor) {
        const sk = bulkRutKey(fila.supervisor);
        if (ctx.supervisoresPorRut.has(sk) || supRutsLote.has(sk)) supervisorRutKey = sk;
        // Dos problemas distintos, dos mensajes distintos. El de antes decia
        // «Supervisor no encontrado (RUT Exequiel Venegas)»: le llamaba RUT a un
        // nombre, asi que quien lo leia buscaba un RUT que nunca habia escrito.
        else if (!validateRut(fila.supervisor).valid) {
            advertencias.push(`«${fila.supervisor}» no es un RUT: esta columna pide el RUT del supervisor, no su nombre`);
        } else {
            advertencias.push(`El supervisor con RUT ${fila.supervisor} no está en este archivo ni en la empresa`);
        }
    }
    if (supervisorRutKey && !obraIds.length) advertencias.push(AVISO_SUPERVISOR_SIN_OBRA);
    const avisoCargo = avisoCargoDesconocido(fila.cargo, ctx.tenant?.reglas?.cargos);
    if (avisoCargo) advertencias.push(avisoCargo);

    if (omision) {
        return { errores: [], advertencias: [], estado: 'omitida', omision, yaExisteEnEmpresa, obraIds, supervisorRutKey, fechaNacimiento: nacimiento.fecha };
    }
    const estado = errores.length ? 'error' : (advertencias.length ? 'advertencia' : 'ok');
    return { errores, advertencias, estado, omision, yaExisteEnEmpresa, obraIds, supervisorRutKey, fechaNacimiento: nacimiento.fecha };
};

const recordarRut = (seenRut, fila) => {
    const rk = bulkRutKey(fila.rut);
    if (rk && !seenRut.has(rk)) seenRut.set(rk, fila.filaExcel);
};

const supervisoresDelLote = (filas, ctx) => new Set(filas
    .filter((f) => filaEsSupervisor(f, ctx) && !ctx.existentesPorRut.has(bulkRutKey(f.rut)))
    .map((f) => bulkRutKey(f.rut)));

// Broadcast retroactivo de plantillas (lo invoca el guardado de cargos del tenant).

const CORREO_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/**
 * Lo que la carga masiva en cola (lib/cargas.js, D-24) necesita de este
 * módulo: las mismas operaciones que la carga hacía dentro de la petición.
 */
const lecturasDeLaTanda = () => {
    const leidas = new Map();
    const unaVez = (clave, leer) => {
        if (!leidas.has(clave)) {
            const promesa = leer();
            promesa.catch(() => leidas.delete(clave));
            leidas.set(clave, promesa);
        }
        return leidas.get(clave);
    };
    return {
        tenant: (tenantId) => unaVez(`tenant:${tenantId}`, () => tenantService.getById(tenantId)),
        documentos: (tenantId) => unaVez(`documentos:${tenantId}`, () => documentosDeEmpresa(tenantId)),
        obra: (obraId) => unaVez(`obra:${obraId}`, () => obraService.getById(obraId).catch(() => null)),
    };
};

const dependenciasCarga = () => {
    const tanda = lecturasDeLaTanda();
    return {
        tenantsTable: process.env.TENANTS_TABLE,
        // Lectura consistente por clave: saber si un intento anterior ya creó la ficha.
        fichaPorId: async (tenantId, id) => {
            const r = await docClient.send(new GetCommand({
                TableName: process.env.PERSONAS_TABLE,
                Key: { PK: `TENANT#${tenantId}`, SK: `PERSONA#${id}` }, ConsistentRead: true,
            }));
            return r.Item ? personaService.fichaDesdeClave(r.Item) : null;
        },
        crearFicha: async (tenantId, f, { personaId: id, obraIds }) => personaService.crear(tenantId, {
            rut: f.rut, nombre: f.nombre, apellidoPaterno: f.apellidoPaterno, apellidoMaterno: f.apellidoMaterno,
            fechaNacimiento: f.fechaNacimiento, email: f.email,
            rol: f.rol, cargo: f.cargo ? (resolverCargo(f.cargo, (await tanda.tenant(tenantId))?.reglas?.cargos) || '') : '',
            obraIds, nivelEscolar: f.nivelEscolar,
            contactoEmergencia: { nombre: f.contactoEmergenciaNombre, telefono: f.contactoEmergenciaTelefono, relacion: f.contactoEmergenciaRelacion },
            cursos: String(f.cursos || '').split(';').map((c) => c.trim()).filter(Boolean).map((nombre) => ({ nombre })),
            tieneAccesoWeb: true,
        }, { personaId: id }),
        // Idempotentes: revisan lo que la persona ya tiene antes de crear.
        despuesDeCrear: async ({ tenantId, persona }) => {
            if (normalizeRol(persona.rol) === 'admin') return;
            const [tenant, documentos] = await Promise.all([tanda.tenant(tenantId), tanda.documentos(tenantId)]);
            await ensureCompanyDocsForPersona({ tenantId, persona, solicitante: null, cargado: { tenant, documentos } });
            for (const oId of persona.obraIds || []) {
                const obra = await tanda.obra(oId);
                await runOnboardingForObra({ tenantId, obraId: oId, persona, solicitante: null, cargado: { tenant, documentos, ...(obra ? { obra } : {}) } });
            }
        },
        enviarActivacion: (persona, meta) => personaService.enviarEnlaceActivacion(persona.tenantId, persona.personaId, {
            actor: { id: meta.iniciadaPor?.personaId || 'carga-masiva', tipo: 'persona', nombre: meta.iniciadaPor?.nombre || 'Tu empresa' },
            origen: { canal: 'carga_masiva' },
        }),
        supervisoresExistentes: async (tenantId) => (await buildBulkContext(tenantId)).supervisoresPorRut,
        // Preserva los cargos ya asignados en la obra; solo fija el supervisor.
        asignarSupervisor: async ({ tenantId, personaId: id, obraId, supervisorId }) => {
            const persona = await dependenciasCarga().fichaPorId(tenantId, id);
            const asig = persona?.asignaciones?.find((a) => a.obraId === obraId);
            await personaService.setAsignacionObra(tenantId, id, obraId, asig?.cargos || [], supervisorId);
        },
    };
};

module.exports.dependenciasCarga = dependenciasCarga;
module.exports.createTemplateBuffer = createTemplateBuffer;
module.exports.syncPlantillasToWorkers = syncPlantillasToWorkers;
module.exports.syncPlantillasObra = syncPlantillasObra;

/**
 * Retira a todo el equipo de una obra que se va a eliminar: cada asignación pasa
 * al historial con su egreso y su onboarding de esa obra se archiva, igual que
 * al quitar a una sola persona. Repetible: si se corta a medias, la siguiente
 * pasada toma solo a quienes faltan.
 * @returns {Promise<number>} cuántas personas se retiraron
 */
module.exports.retirarEquipoDeObra = async ({ tenantId, obraId, finalizadaPor }) => {
    const equipo = await personaService.listByTenant(tenantId, { obraId, incluirBloqueadas: true });
    if (equipo.length === 0) return 0;
    const docs = await documentosDeEmpresa(tenantId);
    const DE_A = 10;
    for (let i = 0; i < equipo.length; i += DE_A) {
        await Promise.all(equipo.slice(i, i + DE_A).map(async ({ personaId }) => {
            for (const d of onboardingDePersonaObra(docs, obraId, personaId)) {
                if (d.estado !== 'archivado') await setOnboardingDocEstado(d.documentId, 'archivado');
            }
            await personaService.quitarDeObra(tenantId, personaId, obraId, { finalizadaPor, motivo: 'obra_eliminada' });
        }));
    }
    return equipo.length;
};
module.exports.ensureCompanyDocsForPersona = ensureCompanyDocsForPersona;

/**
 * Lo que ve de cada persona quien no tiene `personas.ver` (H-16): lo necesario
 * para elegirla en una lista, nada que la identifique fuera de la empresa.
 */
const listadoMinimo = (p) => ({
    personaId: p.personaId,
    nombre: p.nombre,
    apellidoPaterno: p.apellidoPaterno,
    apellidoMaterno: p.apellidoMaterno,
    apellido: p.apellido,
    cargo: p.cargo,
});

module.exports._bulk = { aFechaTexto, parseBulkWorkbook };

module.exports.personasHandler = conAuditoriaSalud(async (event) => {
    const method = event.requestContext?.http?.method || event.httpMethod;
    const path = event.rawPath || event.path || '';

    const segments = path.replace(/^\/personas\/?/, '').split('/').filter(Boolean);
    const personaId = segments[0] || null;
    const action = segments[1] || null;

    // El tenantId sale de la SESIÓN, nunca del cliente.
    //
    // Antes era `query.tenantId || authorizer.claims`, en ese orden: el valor
    // del llamante ganaba sobre el del autorizador. Con un autorizador puesto
    // y esta línea intacta, el sistema parecía seguro y seguía permitiendo
    // leer otra empresa con `?tenantId=`.
    //
    // Queda `null` en las rutas públicas de este módulo, que ya contemplan ese
    // caso.
    const tenantId = tenantIdDeSesion(event);

    // Quién pregunta. Toda ruta del módulo la exige antes de tocar un dato.
    const sesionRes = conSesion(event);
    const sesion = sesionRes.ok ? sesionRes.sesion : null;
    const puede = (permiso) => sesionPuede(sesion, permiso);
    const sesionEsAdmin = () => normalizeRol(sesion?.rol) === 'admin';
    const verSalud = () => puede(PERMISSIONS.PERSONA_VIGILANCIA_SALUD);

    // Persona de ESTA empresa, o null.
    //
    // `personaService.getById` resuelve por el índice global `personaId-index`: con
    // el id a mano devolvía la persona de cualquier empresa, y las escrituras usan
    // `PK: TENANT#{tenantId}` de la sesión, así que además de leer ajeno se podía
    // crear un registro fantasma en la empresa propia. Se responde 404 y no 403:
    // que ese id exista en otra empresa tampoco corresponde contarlo.
    const personaDelTenant = async (id) => {
        if (!id || !tenantId) return null;
        // Un fallo de lectura acá se ve, desde afuera, igual que "esa persona es
        // de otra empresa": las dos cosas responden 404. La respuesta no cambia
        // —no queremos revelar la diferencia— pero el fallo queda medible.
        const p = await conNeutro('persona.pertenencia', () => personaService.getById(id), null);
        return p && p.tenantId === tenantId ? p : null;
    };

    // Nombre de quien actúa, para el historial del PIN y el aviso a la persona.
    // La sesión solo trae el `personaId`, así que se lee su ficha.
    const nombreDeSesion = async () => {
        const yo = await conNeutro('persona.nombre_actor', () => personaService.getById(sesion.personaId), null);
        if (!yo) return null;
        return [yo.nombre, yo.apellidoPaterno || yo.apellido].filter(Boolean).join(' ').trim() || null;
    };

    // Ficha de una persona tal como puede verla quien pide: los datos de salud solo
    // para quien tiene el permiso o para ella misma.
    const fichaVisible = (persona) => {
        const incluirSalud = verSalud() || persona.personaId === sesion?.personaId;
        // Datos de salud reales (no el "sin vigilancia" por defecto) que se
        // entregan a un tercero: quedan en la auditoría (lib/gobernanza/auditoriaSalud.js).
        if (incluirSalud && tieneDatosDeSalud(persona)) {
            anotarAccesoSalud({ tipo: TIPOS_ACCESO_SALUD.FICHA, titulares: [persona.personaId] });
        }
        return persona.toSafeFormat({ incluirSalud });
    };

    // ¿Puede ver la ficha completa de esta persona? La propia, siempre; la de
    // otra, con `personas.detalle` (la pantalla de la ficha) o `personas.ver`.
    // Sin eso, lo mismo que el listado (H-16). Hasta el 8 de noviembre de 2026
    // solo el listado estaba recortado: GET /personas/{id} y /by-rut/{rut}
    // entregaban RUT, fecha de nacimiento y contacto de emergencia a
    // cualquier sesión de la empresa (revisión de minimización, fila 7.5).
    const puedeVerFicha = (persona) => persona.personaId === sesion?.personaId
        || puede(PERMISSIONS.PERSONAS_DETALLE) || puede(PERMISSIONS.PERSONAS_VER);

    /**
     * Qué puede cambiar quien pide, campo por campo (PUT /personas/{id}).
     *
     * Antes la ruta no miraba ni la empresa ni el permiso: con el id de alguien se
     * le podía cambiar el rol a `admin`, el estado a desvinculado o la ficha de
     * vigilancia de salud. Se resuelve por campo y no por ruta porque la misma
     * ruta atiende dos cosas distintas: cada quien editando su perfil (foto,
     * correo) y la gestión de la ficha de un tercero.
     *
     * Devuelve el mensaje del rechazo, o null si todo lo enviado está permitido.
     */
    const campoNoPermitido = (body, objetivo) => {
        // Lo que cualquiera puede cambiar de SU PROPIA ficha. El correo entra
        // porque es un dato de contacto: el ingreso es por RUT, así que cambiarlo
        // no cambia con qué se entra, solo adónde llegan avisos y recuperaciones.
        const CAMPOS_PROPIOS = new Set([
            'fotoPerfil', 'email', 'preferencias', 'contactoEmergencia',
        ]);
        // Campos con dueño distinto de PERSONAS_CREAR (el resto exige ese permiso).
        const PERMISOS_POR_CAMPO = {
            rol: [PERMISSIONS.EMPRESA_ROLES, PERMISSIONS.PERSONAS_CREAR],
            estado: [PERMISSIONS.PERSONAS_CREAR, PERMISSIONS.PERSONA_DESVINCULAR],
            vigilanciaSalud: [PERMISSIONS.PERSONA_VIGILANCIA_SALUD],
            restriccionLaboral: [PERMISSIONS.PERSONA_VIGILANCIA_SALUD],
            evidencias: [PERMISSIONS.PERSONAS_CREAR, PERMISSIONS.PERSONA_ONBOARDING],
            onboardingDS44: [PERMISSIONS.PERSONAS_CREAR, PERMISSIONS.PERSONA_ONBOARDING],
        };
        const esPropia = objetivo.personaId === sesion.personaId;

        // `solicitanteId` es metadato del llamante, no un campo de la persona:
        // `PersonaService.actualizar` lo ignora y acá tampoco se evalúa.
        const campos = Object.keys(body).filter((c) => c !== 'solicitanteId');

        for (const campo of campos) {
            if (esPropia && CAMPOS_PROPIOS.has(campo)) continue;
            const permisos = PERMISOS_POR_CAMPO[campo] || [PERMISSIONS.PERSONAS_CREAR];
            if (!permisos.some(puede)) {
                return campo === 'vigilanciaSalud' || campo === 'restriccionLaboral'
                    ? 'No tienes permiso para modificar la información de salud de una persona'
                    : `No tienes permiso para modificar "${campo}"`;
            }
        }

        // Escalada de privilegios: nombrar administradores es cosa de administradores.
        if (campos.includes('rol') && normalizeRol(body.rol) === 'admin' && !sesionEsAdmin()) {
            return 'Solo un administrador puede otorgar el rol de administrador';
        }
        return null;
    };

    // Mover gente entre obras: el permiso de la pantalla de equipo de obra, o el
    // de gestión de personas (la ficha del trabajador hace lo mismo).
    const puedeAsignarObras = () =>
        puede(PERMISSIONS.OBRA_ASIGNAR_TRABAJADORES) || puede(PERMISSIONS.PERSONAS_CREAR);

    try {
        // CORS preflight
        if (method === 'OPTIONS') return cors();

        // GET /personas/plantilla — Descargar plantilla Excel
        if (method === 'GET' && personaId === 'plantilla') {
            if (!sesion) return sesionRes.respuesta;
            // Plantilla tenant-aware: pobla los desplegables de rol, cargo y obra con
            // los valores reales de la empresa cuando hay tenantId disponible.
            let roles, cargos, obras;
            if (tenantId) {
                const tenant = await tenantService.getById(tenantId).catch(() => null);
                if (tenant) {
                    roles = Array.isArray(tenant.roles) ? tenant.roles.map(r => r.nombre).filter(Boolean) : undefined;
                    cargos = Array.isArray(tenant.reglas?.cargos) ? tenant.reglas.cargos.map(c => c.label || c.codigo).filter(Boolean) : undefined;
                }
                const obrasTenant = await obraService.listByTenant(tenantId).catch(() => []);
                obras = (obrasTenant || []).map(obraDisplayLabel).filter(Boolean);
            }
            const buffer = await createTemplateBuffer({ roles, cargos, obras });
            return {
                statusCode: 200,
                headers: {
                    ...headers,
                    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    'Content-Disposition': 'attachment; filename=plantilla_personas.xlsx'
                },
                body: buffer.toString('base64'),
                isBase64Encoded: true
            };
        }

        // POST /personas/parse-excel — Parsear Excel sin crear personas (para onboarding)
        if (method === 'POST' && personaId === 'parse-excel') {
            if (!sesion) return sesionRes.respuesta;
            const body = JSON.parse(event.body || '{}');
            const fileBase64 = body.fileBase64 || body.archivoBase64 || '';
            const fileName = body.fileName || 'personas.xlsx';

            if (!fileBase64) return error('No se proporcionó ningún archivo');
            if (!fileName.toLowerCase().endsWith('.xlsx')) return error('El archivo debe ser un Excel (.xlsx)');

            const base64 = fileBase64.includes('base64,') ? fileBase64.split('base64,')[1] : fileBase64;
            const buffer = Buffer.from(base64, 'base64');
            let workbook;
            try {
                workbook = XLSX.read(buffer, { type: 'buffer' });
            } catch (xlsxErr) {
                return error('No se pudo leer el archivo Excel. Verifica que sea un archivo .xlsx válido.');
            }
            if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
                return error('El archivo Excel no contiene hojas de trabajo.');
            }
            const sheetName = workbook.SheetNames.includes('Personas') ? 'Personas' : workbook.SheetNames[0];
            const worksheet = workbook.Sheets[sheetName];
            const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
            if (!rows.length) return error('La plantilla no tiene filas de datos');

            const rawHeaders = rows[0].map(normalizeHeader);
            const headerMap = {};
            rawHeaders.forEach((header, index) => {
                const canonical = headerAliases[header];
                if (canonical) headerMap[canonical] = index;
            });

            const missingHeaders = ['rut', 'nombre', 'rol'].filter(h => headerMap[h] === undefined);
            if (missingHeaders.length > 0) {
                return error(`Faltan columnas obligatorias: ${missingHeaders.join(', ')}`);
            }

            const trabajadores = [];
            const errores = [];
            const seenRut = new Set();

            for (let rowIndex = 1; rowIndex < rows.length; rowIndex++) {
                const row = rows[rowIndex];
                if (!row.some(cell => String(cell || '').trim() !== '')) continue;

                const getCell = (key) => {
                    const idx = headerMap[key];
                    if (idx === undefined) return '';
                    const value = row[idx];
                    return value === undefined || value === null ? '' : String(value).trim();
                };

                const rut = getCell('rut');
                const nombre = getCell('nombre');
                const fechaNacimiento = getCell('fechaNacimiento');
                const email = getCell('email');
                const rol = getCell('rol') || 'Persona trabajadora';
                const cargo = getCell('cargo');

                if (!rut || !nombre) {
                    errores.push({ fila: rowIndex + 1, error: 'Faltan rut o nombre' });
                    continue;
                }

                const rutKey = rut.replace(/[.\-]/g, '').toLowerCase();
                if (seenRut.has(rutKey)) {
                    errores.push({ fila: rowIndex + 1, error: `RUT ${rut} duplicado en el archivo` });
                    continue;
                }
                seenRut.add(rutKey);

                const { apellidoPaterno, apellidoMaterno } = resolveApellidos(
                    getCell('apellidoPaterno'), getCell('apellidoMaterno'), getCell('apellido')
                );

                // El acceso web es siempre habilitado; no se expone en la plantilla.
                trabajadores.push({ rut, nombre, apellidoPaterno, apellidoMaterno, email, rol, cargo, tieneAccesoWeb: true, fechaNacimiento });
            }

            return success({ trabajadores, errores, total: trabajadores.length });
        }

        // POST /personas/carga-masiva/validar — Wizard paso 1: parsea + valida SIN crear.
        if (method === 'POST' && personaId === 'carga-masiva' && action === 'validar') {
            if (!sesion) return sesionRes.respuesta;
            if (!puede(PERMISSIONS.PERSONAS_CREAR)) {
                return error('No tienes permiso para cargar personas', 403);
            }
            const body = JSON.parse(event.body || '{}');
            const fileBase64 = body.fileBase64 || body.archivoBase64 || '';
            if (!fileBase64) return error('No se proporcionó ningún archivo');
            let buffer;
            try {
                const b64 = fileBase64.includes('base64,') ? fileBase64.split('base64,')[1] : fileBase64;
                buffer = Buffer.from(b64, 'base64');
            } catch { return error('No se pudo decodificar el archivo.'); }

            let parsed;
            try { parsed = parseBulkWorkbook(buffer); }
            catch (e) { return error('No se pudo leer el Excel. Verifica que sea un .xlsx válido: ' + e.message); }
            if (parsed.headerError) return error(parsed.headerError);

            const ctx = await buildBulkContext(tenantId);
            const supRutsLote = supervisoresDelLote(parsed.filas, ctx);

            const seenRut = new Map();
            const filas = parsed.filas.map((f) => {
                const v = validarFilaBulk(f, ctx, supRutsLote, seenRut);
                recordarRut(seenRut, f);
                const rolActual = rolDeEmpresa(f.rol, ctx.tenant)?.nombre;
                return { ...f, ...(rolActual ? { rol: rolActual } : {}), ...v };
            });

            const catalogos = {
                roles: ctx.rolesValidos,
                rolesSupervisor: rolesDeSupervisor(ctx),
                cargos: Array.isArray(ctx.tenant?.reglas?.cargos) ? ctx.tenant.reglas.cargos.map((c) => c.label || c.codigo).filter(Boolean) : [],
                // Con su código, para que la revisión avise en el navegador de un cargo que no existe.
                catalogoCargos: (ctx.tenant?.reglas?.cargos || []).map(({ codigo, label }) => ({ codigo, label })),
                obras: (ctx.obrasTenant || []).map((o) => ({ label: obraDisplayLabel(o), codigo: o.codigo || null, obraId: o.obraId })),
                // Supervisores ofrecibles: existentes + los que vienen en el archivo con rol supervisor.
                supervisores: [
                    ...(Array.from(ctx.supervisoresPorRut.keys())).map((rk) => {
                        const p = ctx.existentesPorRut.get(rk);
                        return p ? { rut: p.rut, nombre: [p.nombre, p.apellido].filter(Boolean).join(' ').trim(), enSistema: true } : null;
                    }).filter(Boolean),
                    ...parsed.filas.filter((f) => filaEsSupervisor(f, ctx)).map((f) => ({ rut: f.rut, nombre: `${f.nombre} ${f.apellidoPaterno || ''}`.trim(), enSistema: false })),
                ],
            };
            const resumen = {
                total: filas.length,
                ok: filas.filter((x) => x.estado === 'ok').length,
                advertencias: filas.filter((x) => x.estado === 'advertencia').length,
                errores: filas.filter((x) => x.estado === 'error').length,
                omitidas: filas.filter((x) => x.estado === 'omitida').length,
            };
            return success({ filas, catalogos, resumen });
        }

        // POST /personas/carga-masiva/confirmar — Wizard paso 2: crea una CARGA y la
        // encola (D-24). Responde 202 con su id: el progreso vive en el servidor
        // (GET /personas/cargas/{id}), no en la pestaña.
        if (method === 'POST' && personaId === 'carga-masiva' && action === 'confirmar') {
            if (!sesion) return sesionRes.respuesta;
            if (!puede(PERMISSIONS.PERSONAS_CREAR)) {
                return error('No tienes permiso para cargar personas', 403);
            }
            const body = JSON.parse(event.body || '{}');
            const filasInput = Array.isArray(body.filas) ? body.filas : [];
            if (!filasInput.length) return error('No hay filas para cargar');
            if (filasInput.length > cargas.MAX_FILAS) return error(`Una carga admite hasta ${cargas.MAX_FILAS} filas; divide la planilla.`);

            // Se valida de nuevo acá: lo que llega del navegador no se cree. Y se
            // guarda solo lo que la plantilla define, nada más del cuerpo.
            const ctx = await buildBulkContext(tenantId);
            const supRutsLote = supervisoresDelLote(filasInput, ctx);
            const seenRut = new Map();
            const filas = filasInput.map((f, i) => {
                const fila = { filaExcel: Number(f.filaExcel) || i + 2 };
                for (const c of CAMPOS_FILA_CARGA) fila[c] = f[c] == null ? '' : String(f[c]).slice(0, 500);
                const v = validarFilaBulk(fila, ctx, supRutsLote, seenRut);
                recordarRut(seenRut, fila);
                fila.fechaNacimiento = v.fechaNacimiento;
                return {
                    fila, valida: !v.errores.length && !v.omision, omision: v.omision || undefined,
                    motivo: v.errores.join('; ') || undefined, tipoFallo: 'error',
                    rutKey: bulkRutKey(fila.rut), obraIds: v.obraIds, supervisorRutKey: v.supervisorRutKey,
                };
            });
            const quien = await personaService.getById(sesion.personaId).catch(() => null);
            const r = await cargas.crearCarga({
                tenantId, filas, enviarCorreo: Boolean(body.sendWelcomeEmail),
                iniciadaPor: { personaId: sesion.personaId, nombre: quien ? [quien.nombre, quien.apellido].filter(Boolean).join(' ') : null },
            });
            return success({ cargaId: r.cargaId, encoladoIncompleto: r.encoladoIncompleto }, 202);
        }

        // GET /personas/cargas — las cargas recientes de la empresa.
        // GET /personas/cargas/{id} — en qué va una carga y qué filas fallaron.
        // POST /personas/cargas/{id}/reintentar — re-encola las fallidas por algo transitorio.
        if (personaId === 'cargas') {
            if (!sesion) return sesionRes.respuesta;
            if (!puede(PERMISSIONS.PERSONAS_CREAR)) return error('No tienes permiso para cargar personas', 403);
            const cargaId = action;
            if (method === 'GET' && !cargaId) return success({ cargas: await cargas.listarDeEmpresa(tenantId) });
            if (method === 'GET' && cargaId && !segments[2]) {
                const estado = await cargas.estadoDe(cargaId, tenantId);
                return estado ? success(estado) : error('Carga no encontrada', 404);
            }
            if (method === 'POST' && cargaId && segments[2] === 'reintentar') {
                const r = await cargas.reintentar(cargaId, tenantId);
                return r ? success(r) : error('Carga no encontrada', 404);
            }
            return error('Ruta no encontrada', 404);
        }

        // POST /personas/carga-masiva (flujo directo, sin asistente): retirado el
        // 30 de septiembre de 2026 (D-24). Nadie lo llamaba, no validaba antes de
        // crear y corría entero en la petición.
        if (method === 'POST' && personaId === 'carga-masiva' && !action) {
            return error('La carga masiva se hace con el asistente: valida la planilla y confírmala.', 410);
        }

        // POST /personas — Crear persona
        if (method === 'POST' && !personaId) {
            if (!sesion) return sesionRes.respuesta;
            const body = JSON.parse(event.body || '{}');

            // El permiso se exige SIEMPRE, no solo cuando el cuerpo trae creador:
            // antes bastaba con omitir `creadorId` para saltarse la comprobación.
            // (El primer administrador lo crea /tenants/setup, no esta ruta.)
            if (!puede(PERMISSIONS.PERSONAS_CREAR)) {
                return error('No tienes permiso para crear personas', 403);
            }
            // Escalada de privilegios: solo un administrador nombra administradores.
            if (normalizeRol(body.rol) === 'admin' && !sesionEsAdmin()) {
                return error('Solo un administrador puede crear otro administrador', 403);
            }

            // Quién crea sale de la sesión, no del cuerpo.
            const creadorId = sesion.personaId;

            const { persona } = await personaService.crear(tenantId, {
                ...body,
                creadoPor: creadorId,
            });

            // Cada persona registrada aumenta automáticamente el conteo del tenant.
            await tenantService.ajustarCantidadTrabajadores(tenantId, 1).catch((countErr) => {
                console.error('No se pudo actualizar la cantidad de trabajadores del tenant:', countErr.message);
            });

            // Documentos de empresa (RI/Política) a nivel tenant: a TODA persona
            // no-admin, tenga o no obra.
            const solicitanteCreate = await personaService.getById(creadorId).catch(() => null);
            if (normalizeRol(persona.rol) !== 'admin') {
                await ensureCompanyDocsForPersona({ tenantId, persona, solicitante: solicitanteCreate }).catch((e) =>
                    console.error('Docs empresa al crear persona:', e.message));
            }
            // Kit técnico del cargo por obra (solo terreno).
            if (normalizeRol(persona.rol) !== 'admin' && Array.isArray(persona.obraIds) && persona.obraIds.length > 0) {
                const solicitante = solicitanteCreate;
                for (const oId of persona.obraIds) {
                    try {
                        await runOnboardingForObra({ tenantId, obraId: oId, persona, solicitante });
                    } catch (onboardingErr) {
                        console.error(`Onboarding fallido al crear persona (obra ${oId}):`, onboardingErr.message);
                    }
                }
            }

            let enlaceActivacion = 'sin-correo';
            if (persona.email && persona.tieneAccesoWeb) {
                const nombre = await nombreDeSesion();
                try {
                    enlaceActivacion = (await personaService.enviarEnlaceActivacion(tenantId, persona.personaId, {
                        actor: { id: creadorId, tipo: 'persona', nombre: nombre || 'Tu empresa', rol: sesion.rol },
                        origen: auditoria.origenDe(event),
                    })).correo;
                } catch (enlaceErr) {
                    registrarFallo('persona.alta.enlace_activacion', enlaceErr, { personaId: persona.personaId });
                    enlaceActivacion = 'fallido';
                }
            }

            return created({
                message: 'Persona creada exitosamente',
                persona: fichaVisible(persona),
                enlaceActivacion,
            });
        }

        /**
         * Deja en la auditoría una lectura de datos personales.
         *
         * NO es estricto: a diferencia de los datos de salud (D-18, "si no se
         * puede registrar, no se entrega"), una falla de la auditoría no puede
         * dejar la aplicación inutilizable. Listar el personal es la operación
         * más frecuente del sistema y la usan pantallas de terreno: negarla
         * convertiría un problema de registro en una caída. `registrar` sin
         * `estricto` devuelve null y no lanza, así que la lectura sigue; la falla
         * queda en la métrica de `registrarFallo`, que es donde se vigila.
         *
         * Pero SÍ se espera. No alcanza con lanzar la escritura y seguir: cuando
         * el handler responde, Lambda puede congelar la ejecución antes de que la
         * escritura llegue, y el registro se pierde sin que nadie se entere. Una
         * auditoría que pierde registros al azar es peor que no tenerla, porque
         * se confía en ella.
         */
        const anotarLectura = async (operacion, { titulares = [], recurso = null, detalle = {} } = {}) => {
            await auditoria.registrar({
                tenantId,
                operacion,
                actor: { id: sesion.personaId, tipo: 'persona', rol: sesion.rol },
                origen: auditoria.origenDe(event),
                titulares,
                recurso,
                detalle,
            });
        };

        // GET /personas — Listar personas del tenant
        if (method === 'GET' && !personaId) {
            if (!sesion) return sesionRes.respuesta;
            const { rol, estado, obraId, incluirBloqueadas, conPermiso, sinSalud, minimo, exDeObra } = event.queryStringParameters || {};

            // `?exDeObra=<obraId>`: quienes trabajaron en la obra y ya no están
            // (quitadas de la obra o desvinculadas de la empresa). Su ficha se
            // conserva y sigue abriéndose para ver sus historiales. Es el mismo
            // dato que el listado completo, así que pide el mismo permiso.
            if (exDeObra) {
                if (!puede(PERMISSIONS.PERSONAS_VER)) return error('No tienes permiso para ver el personal', 403);
                const todas = await personaService.listByTenant(tenantId, { incluirDesvinculadas: true, incluirBloqueadas: true });
                const estaBloqueada = (p) => Array.isArray(p.solicitudesBloqueo) && p.solicitudesBloqueo.length > 0;
                const ex = todas
                    .filter((p) => !estaBloqueada(p))
                    .map((p) => ({ p, salida: salidaDeObra(p, exDeObra) }))
                    .filter((x) => x.salida)
                    .sort((a, b) => String(b.salida.fecha || '').localeCompare(String(a.salida.fecha || '')));
                await anotarLectura('datos.lectura_directorio', {
                    detalle: { personas: ex.length, alcance: 'ex_obra', filtros: { exDeObra } },
                });
                return success({
                    total: ex.length,
                    personas: ex.map(({ p, salida }) => ({ ...p.toSafeFormat({ incluirSalud: false }), salida })),
                });
            }
            if (conPermiso !== undefined && !(Object.prototype.hasOwnProperty.call(FILTROS_POR_PERMISO, conPermiso) && FILTROS_POR_PERMISO[conPermiso].some(puede))) {
                return error('Filtro por permiso no disponible', 400);
            }
            // Quien gestiona los derechos de los titulares o las supresiones
            // necesita ver también a las personas con el tratamiento bloqueado
            // (para registrar, responder o aprobar lo que les concierne). Para el resto siguen fuera: es tratamiento nuevo.
            const verBloqueadas = incluirBloqueadas === '1'
                && (puede(PERMISSIONS.EMPRESA_DERECHOS_TITULARES) || puede(PERMISSIONS.EMPRESA_SUPRESION_DATOS));
            // Se leen todas y se separan acá para poder decir CUÁNTAS quedaron
            // fuera por un bloqueo, sin decir quiénes: antes la persona
            // desaparecía del equipo sin aviso y la pantalla decía que "todos ya
            // están" (H-13). El número no identifica a nadie.
            let todas = await personaService.listByTenant(tenantId, { rol, estado, obraId, incluirBloqueadas: true });
            if (conPermiso) {
                let def;
                try {
                    def = await tenantParaPermisosEstricto(tenantId);
                } catch (err) {
                    return error(err.message, err.statusCode || 500);
                }
                todas = todas.filter((p) => personaPuede(p, def, conPermiso));
            }
            const estaBloqueada = (p) => Array.isArray(p.solicitudesBloqueo) && p.solicitudesBloqueo.length > 0;
            const personas = verBloqueadas ? todas : todas.filter((p) => !estaBloqueada(p));
            const bloqueadas = verBloqueadas ? 0 : todas.length - personas.length;

            // Sin `personas.ver`, el listado se recorta a lo necesario para elegir
            // a alguien (reportar un hallazgo, ver quién está citado a una
            // charla): identificador, nombre y cargo. Antes cualquier sesión
            // recibía la ficha de todo el personal, con RUT, correo y fecha de
            // nacimiento (H-16). Se revisaron las pantallas que lo usan: ninguna
            // de las que alcanza un rol de terreno lee otro campo.
            if (!puede(PERMISSIONS.PERSONAS_VER) || conPermiso !== undefined || minimo === '1') {
                // Quien se opuso al directorio de compañeros (oposición acogida,
                // lib/gobernanza/derechos.js) no aparece en esta lista. Cada uno
                // se sigue viendo a sí mismo.
                const directorio = puede(PERMISSIONS.PERSONAS_VER)
                    ? personas
                    : personas.filter((p) => p.personaId === sesion.personaId || !seOpone(p, 'directorio_companeros'));
                // Los titulares NO van uno por uno: el alcance es "el personal de
                // esta empresa", que el informe de brecha resuelve desde el
                // `tenantId` y la fecha. Guardar cientos de identificadores por
                // cada listado abultaría el registro sin decir nada nuevo.
                await anotarLectura('datos.lectura_directorio', {
                    detalle: { personas: directorio.length, alcance: 'recortado', filtros: { rol, estado, obraId } },
                });
                return success({ total: directorio.length, bloqueadas, personas: directorio.map(listadoMinimo) });
            }

            // Resuelve nombre/tipo del rol desde la def. del tenant para que el
            // frontend muestre el rol y arme las cuadrillas (quién es supervisor).
            const tenantDef = await tenantSafe(tenantId);
            // Con `personas.ver` el listado lleva RUT, correo y fecha de
            // nacimiento de todo el personal: es la lectura más sensible del
            // sistema después de la salud, y la que una cuenta robada usaría.
            await anotarLectura('datos.lectura_directorio', {
                detalle: { personas: personas.length, alcance: 'completo', filtros: { rol, estado, obraId } },
            });
            return success({
                total: personas.length,
                bloqueadas,
                personas: personas.map(p => {
                    // `sinSalud=1`: la pantalla solo necesita nombres y RUT (p. ej.
                    // el panel de derechos de los titulares). Sin esto, cada carga
                    // entregaba —y auditaba— la salud de todo el personal (H-08).
                    const safe = sinSalud === '1' ? p.toSafeFormat({ incluirSalud: false }) : fichaVisible(p);
                    const r = resolverRol(p.rol, tenantDef);
                    return {
                        ...safe,
                        rolNombre: r?.nombre || safe.rol,
                        rolTipo: tipoDeRol(p, tenantDef),
                    };
                })
            });
        }

        // GET /personas/validate?rut=...&tenantId=... — Verificar si un RUT ya
        // está registrado EN ESTE TENANT (una persona puede pertenecer a varias
        // empresas a la vez, así que no se chequea cross-tenant). Sin tenantId
        // (ej. paso "admin" del onboarding de un tenant nuevo, que todavía no
        // existe) se mantiene el chequeo global informativo de siempre.
        if (method === 'GET' && personaId === 'validate') {
            // Se decía pública (registro de empresa), pero la ruta tiene
            // autorizador: sin sesión nunca llegaba acá. Lo que sí pasaba era que
            // una sesión con la contraseña inicial consultaba si un RUT existe. El
            // alta de empresa usa hoy la licencia, sin esta ruta.
            if (!sesion) return sesionRes.respuesta;
            // Decir si un RUT está registrado es un dato de la persona: solo
            // para quien da de alta o ve el personal.
            if (!puede(PERMISSIONS.PERSONAS_CREAR) && !puede(PERMISSIONS.PERSONAS_VER)) {
                return error('No tienes permiso para consultar RUT', 403);
            }
            const rut = event.queryStringParameters?.rut;
            if (!rut) return error('El parámetro rut es requerido', 400);

            // `valido` es el dígito verificador y `existe` si ya está en la
            // empresa: son dos avisos distintos (antes `valido` era `!existe`,
            // y un RUT duplicado se mostraba como "RUT inválido", H-03).
            if (!validateRut(rut).valid) {
                return success({ existe: false, valido: false, mensaje: 'El RUT no es válido: revisa el dígito verificador.' });
            }
            const existente = await personaService.getByRut(tenantId, rut);
            return success({ existe: !!existente, valido: true,
                mensaje: existente ? `El RUT ${rut} ya está registrado en esta empresa.` : null });
        }

        // GET /personas/by-rut/{rut} — Buscar por RUT
        if (method === 'GET' && personaId === 'by-rut' && action) {
            if (!sesion) return sesionRes.respuesta;
            const persona = await personaService.getByRut(tenantId, action);
            // Sin permiso, un RUT ajeno responde igual que uno que no existe:
            // buscar por RUT no puede servir para averiguar a quién pertenece.
            if (!persona || !puedeVerFicha(persona)) return error('Persona no encontrada', 404);
            // Buscar por RUT y encontrar la ficha es un acceso a la persona
            // buscada, igual que abrirla por su identificador.
            if (persona.personaId !== sesion.personaId) {
                await anotarLectura('datos.lectura_ficha', {
                    titulares: [persona.personaId],
                    recurso: { tipo: 'persona', id: persona.personaId },
                    detalle: { via: 'rut' },
                });
            }
            return success(fichaVisible(persona));
        }

        // GET /personas/{id} — Obtener persona (solo de la empresa de la sesión)
        if (method === 'GET' && personaId && !action) {
            if (!sesion) return sesionRes.respuesta;
            const persona = await personaDelTenant(personaId);
            if (!persona) return error('Persona no encontrada', 404);
            if (!puedeVerFicha(persona)) return success(listadoMinimo(persona));
            // Leer la propia ficha no se registra: no es un acceso de un tercero
            // y llenaría la auditoría con cada vez que alguien abre su perfil.
            if (persona.personaId !== sesion.personaId) {
                await anotarLectura('datos.lectura_ficha', {
                    titulares: [persona.personaId],
                    recurso: { tipo: 'persona', id: persona.personaId },
                });
            }
            return success(fichaVisible(persona));
        }

        // PUT /personas/{id} — Actualizar persona
        if (method === 'PUT' && personaId && !action) {
            if (!sesion) return sesionRes.respuesta;
            const body = JSON.parse(event.body || '{}');

            const previousPersona = await personaDelTenant(personaId);
            if (!previousPersona) return error('Persona no encontrada', 404);

            const negado = campoNoPermitido(body, previousPersona);
            if (negado) return error(negado, 403);

            // Vacío borra el correo; con algo escrito, tiene que parecer un correo.
            if (typeof body.email === 'string' && body.email.trim() && !CORREO_RE.test(body.email.trim())) {
                return error('El correo no tiene un formato válido', 400);
            }

            // La foto de perfil depende del consentimiento de su titular (Ley
            // 21.719): sin él no se guarda una nueva. Quitarla siempre se puede.
            if (body.fotoPerfil && !consentimientoVigente(previousPersona, 'foto_perfil')) {
                return error('Para subir una foto de perfil, primero otórgale tu consentimiento en Mis datos y privacidad.', 409);
            }

            const previousObraIds = new Set(previousPersona.obraIds || []);
            // Quién hizo el cambio queda en el historial de cargo/rol. El nombre
            // se copia: el registro tiene que seguir legible si esa persona se va.
            const cambiaCargoORol = body.cargo !== undefined || body.rol !== undefined;
            const yoActor = cambiaCargoORol
                ? await personaService.getById(sesion.personaId).catch(() => null)
                : null;
            const persona = await personaService.actualizar(tenantId, personaId, body, {
                actor: cambiaCargoORol ? {
                    personaId: sesion.personaId,
                    nombre: yoActor ? [yoActor.nombre, yoActor.apellido].filter(Boolean).join(' ').trim() || null : null,
                } : null,
            });

            // Auditoría: qué campos cambió quién sobre qué persona; nunca los
            // valores. Un cambio de rol se registra aparte (alimenta la detección
            // de escalamiento de privilegios).
            const camposCambiados = Object.keys(body).filter((c) => c !== 'solicitanteId').sort();
            const actorAud = { id: sesion.personaId, tipo: 'persona', rol: sesion.rol };
            await auditoria.registrar({
                tenantId, operacion: 'datos.modificacion', actor: actorAud, recurso: { tipo: 'persona', id: personaId },
                titulares: [personaId], origen: auditoria.origenDe(event),
                detalle: { campos: camposCambiados, propia: personaId === sesion.personaId },
            });
            if (body.rol !== undefined && normalizeRol(body.rol) !== normalizeRol(previousPersona.rol)) {
                await auditoria.registrar({
                    tenantId, operacion: 'admin.cambio_rol', actor: actorAud, recurso: { tipo: 'persona', id: personaId },
                    titulares: [personaId], origen: auditoria.origenDe(event),
                    detalle: { rolAnterior: normalizeRol(previousPersona.rol), rolNuevo: normalizeRol(body.rol) },
                });
            }

            try {
                const nextObraIds = Array.isArray(persona.obraIds) ? persona.obraIds : [];
                const addedObras = nextObraIds.filter((id) => !previousObraIds.has(id));
                const noEsAdmin = normalizeRol(persona.rol) !== 'admin';

                if (noEsAdmin && addedObras.length > 0) {
                    const solicitante = await personaService.getById(sesion.personaId).catch(() => null);

                    for (const obraId of addedObras) {
                        await runOnboardingForObra({
                            tenantId,
                            obraId,
                            persona,
                            solicitante
                        });
                    }
                }
            } catch (onboardingError) {
                console.error('Error creating onboarding tasks:', onboardingError);
            }

            return success({
                message: 'Persona actualizada',
                persona: fichaVisible(persona)
            });
        }

        // DELETE /personas/{id} — Desvincular (eliminar) persona de la empresa.
        // Requiere el permiso PERSONA_DESVINCULAR del solicitante. No se permite
        // desvincular al administrador. Decrementa el conteo del tenant.
        if (method === 'DELETE' && personaId && !action) {
            if (!sesion) return sesionRes.respuesta;
            // El permiso se exige SIEMPRE (antes bastaba con no mandar solicitante)
            // y quien desvincula es quien tiene la sesión.
            if (!puede(PERMISSIONS.PERSONA_DESVINCULAR)) {
                return error('No tienes permiso para desvincular personas de la empresa', 403);
            }
            const solicitanteId = sesion.personaId;

            const persona = await personaDelTenant(personaId);
            if (!persona) return error('Persona no encontrada', 404);
            if (normalizeRol(persona.rol) === 'admin') {
                return error('No se puede desvincular al administrador de la empresa', 400);
            }

            await personaService.eliminar(tenantId, personaId, solicitanteId);
            await tenantService.ajustarCantidadTrabajadores(tenantId, -1).catch((countErr) => {
                console.error('No se pudo actualizar la cantidad de trabajadores del tenant (desvinculación):', countErr.message);
            });

            return success({ message: 'Persona desvinculada de la empresa', personaId });
        }

        // POST /personas/{id}/asignaciones — Asigna/actualiza cargos del trabajador
        // en una obra (multi-cargo). Dispara onboarding por obra si la asignación es
        // nueva. Body: { obraId, cargos: string[], solicitanteId? }
        if (method === 'POST' && personaId && action === 'asignaciones' && !segments[2]) {
            if (!sesion) return sesionRes.respuesta;
            const body = JSON.parse(event.body || '{}');
            if (!body.obraId) return error('obraId es requerido');
            const cargos = Array.isArray(body.cargos) ? body.cargos : (body.cargo ? [body.cargo] : []);

            if (!puedeAsignarObras()) {
                return error('No tienes permiso para asignar personas a obras', 403);
            }

            // Cuadrilla: una persona trabajadora debe tener supervisor en la obra.
            // Se exige al crear o actualizar la asignación de un trabajador.
            const personaActual = await personaDelTenant(personaId);
            if (!personaActual) return error('Persona no encontrada', 404);
            const tenantDef = await tenantSafe(tenantId);
            const esTrabajador = tipoDeRol(personaActual, tenantDef) === 'trabajador';
            const supervisorEnviado = body.supervisorPersonaId !== undefined;
            const asignacionPrevia = personaActual.asignaciones.find((a) => a.obraId === body.obraId);
            const supervisorEfectivo = supervisorEnviado
                ? body.supervisorPersonaId
                : asignacionPrevia?.supervisorPersonaId;
            if (esTrabajador && !supervisorEfectivo) {
                // Se exige supervisor SOLO si la obra ya tiene alguno. Si todavía no
                // hay supervisores, el trabajador queda temporalmente sin cuadrilla.
                const enObra = await personaService.listByTenant(tenantId, { obraId: body.obraId });
                const haySupervisores = enObra.some(
                    (p) => p.personaId !== personaId && tipoDeRol(p, tenantDef) === 'supervisor'
                );
                if (haySupervisores) {
                    return error('Una persona trabajadora debe tener un supervisor (cuadrilla) en la obra.', 400);
                }
            }

            const solicitanteId = sesion.personaId;
            // Cargos previos vs nuevos (normalizados) para detectar cambio de cargo.
            const catalogo = tenantDef?.reglas?.cargos;
            const cargosPrevios = asignacionPrevia?.cargos || [];
            const cargosPrevNorm = cargosPrevios.map((c) => normalizeCargoCodigo(String(c), catalogo)).sort();
            const cargosNewNorm = cargos.map((c) => normalizeCargoCodigo(String(c), catalogo));
            const cargoCambio = Boolean(asignacionPrevia) && cargosPrevNorm.join(',') !== [...cargosNewNorm].sort().join(',');

            const prevencionistaEnviado = body.prevencionistaPersonaId !== undefined;
            const { persona, esNueva } = await personaService.setAsignacionObra(
                tenantId, personaId, body.obraId, cargos,
                supervisorEnviado ? body.supervisorPersonaId : undefined,
                solicitanteId,
                prevencionistaEnviado ? body.prevencionistaPersonaId : undefined
            );

            try {
                if ((esNueva || cargoCambio) && normalizeRol(persona.rol) !== 'admin') {
                    const solicitante = solicitanteId ? await personaService.getById(solicitanteId) : null;
                    // Si cambió el cargo, primero se sacan los documentos del cargo anterior
                    // que ya no aplican; luego se generan los del cargo nuevo (idempotente).
                    if (cargoCambio) {
                        await reconcileCargoDocs(tenantId, body.obraId, personaId, { catalogo, cargosPrevios, nuevosCargosNorm: cargosNewNorm });
                    }
                    await runOnboardingForObra({ tenantId, obraId: body.obraId, persona, solicitante });
                }
            } catch (onboardingError) {
                console.error('Error creating onboarding tasks (asignación):', onboardingError);
            }

            return success({ message: 'Asignación guardada', persona: fichaVisible(persona) });
        }

        // DELETE /personas/{id}/asignaciones/{obraId} — Quita al trabajador de una obra
        // (mueve la asignación al historial con egreso + auditoría; no la borra).
        if (method === 'DELETE' && personaId && action === 'asignaciones' && segments[2]) {
            if (!sesion) return sesionRes.respuesta;
            const obraIdQuitar = segments[2];
            const delBody = (() => { try { return JSON.parse(event.body || '{}'); } catch { return {}; } })();
            if (!puedeAsignarObras()) {
                return error('No tienes permiso para quitar personas de una obra', 403);
            }
            if (!await personaDelTenant(personaId)) return error('Persona no encontrada', 404);
            const finalizadaPor = sesion.personaId;
            const persona = await personaService.quitarDeObra(tenantId, personaId, obraIdQuitar, {
                finalizadaPor,
                motivo: delBody.motivo || 'egreso',
            });

            // Consistencia por obra: al sacar a la persona de la obra, sus documentos
            // de onboarding de ESA obra se archivan (no se borran: preservan firmas y
            // auditoría). Si se la reasigna luego, runOnboardingForObra los reactiva.
            try {
                const docs = await getOnboardingDocsForPersonaObra(tenantId, obraIdQuitar, personaId);
                for (const d of docs) {
                    if (d.estado !== 'archivado') {
                        await setOnboardingDocEstado(d.documentId, 'archivado').catch(() => {});
                    }
                }
            } catch (archErr) {
                console.error('No se pudieron archivar documentos de onboarding al desasignar:', archErr.message);
            }

            return success({ message: 'Asignación eliminada', persona: fichaVisible(persona) });
        }

        // POST /personas/{id}/transferir — Mueve a la persona de una obra a otra:
        // finaliza el tramo en origen (→ historial + archiva docs) y crea la asignación
        // en destino (+ onboarding). El currículum (cursos/evidencias) se conserva.
        // Body: { obraOrigen, obraDestino, cargos?, supervisorPersonaId?, solicitanteId?, motivo? }
        if (method === 'POST' && personaId && action === 'transferir') {
            if (!sesion) return sesionRes.respuesta;
            const body = JSON.parse(event.body || '{}');
            const { obraOrigen, obraDestino } = body;
            if (!obraOrigen || !obraDestino) return error('obraOrigen y obraDestino son requeridos');
            if (obraOrigen === obraDestino) return error('La obra de origen y destino no pueden ser la misma');

            if (!puedeAsignarObras()) {
                return error('No tienes permiso para transferir personas entre obras', 403);
            }

            const personaActual = await personaDelTenant(personaId);
            if (!personaActual) return error('Persona no encontrada', 404);
            if (!personaActual.asignaciones.some((a) => a.obraId === obraOrigen)) {
                return error('La persona no está asignada a la obra de origen', 400);
            }

            const tenantDef = await tenantSafe(tenantId);
            const solicitanteId = sesion.personaId;
            const cargos = Array.isArray(body.cargos) ? body.cargos
                : (body.cargo ? [body.cargo] : personaActual.cargosEnObra(obraOrigen));

            // Cuadrilla: si es trabajador y la obra destino ya tiene supervisores, exige uno.
            const esTrabajador = tipoDeRol(personaActual, tenantDef) === 'trabajador';
            const supervisorEnviado = body.supervisorPersonaId !== undefined;
            if (esTrabajador && !(supervisorEnviado ? body.supervisorPersonaId : null)) {
                const enDestino = await personaService.listByTenant(tenantId, { obraId: obraDestino });
                const haySupervisores = enDestino.some((p) => p.personaId !== personaId && tipoDeRol(p, tenantDef) === 'supervisor');
                if (haySupervisores) return error('Una persona trabajadora debe tener un supervisor (cuadrilla) en la obra destino.', 400);
            }

            // 1) Finaliza el tramo en origen (mueve al historial) + archiva sus documentos.
            await personaService.quitarDeObra(tenantId, personaId, obraOrigen, {
                finalizadaPor: solicitanteId, motivo: body.motivo || 'transferencia',
            });
            try {
                const docs = await getOnboardingDocsForPersonaObra(tenantId, obraOrigen, personaId);
                for (const d of docs) {
                    if (d.estado !== 'archivado') await setOnboardingDocEstado(d.documentId, 'archivado').catch(() => {});
                }
            } catch (e) { console.error('Archivar docs origen (transferencia):', e.message); }

            // 2) Crea la asignación en destino + onboarding de esa obra.
            const { persona } = await personaService.setAsignacionObra(
                tenantId, personaId, obraDestino, cargos,
                supervisorEnviado ? body.supervisorPersonaId : undefined,
                solicitanteId
            );
            try {
                if (normalizeRol(persona.rol) !== 'admin') {
                    const solicitante = solicitanteId ? await personaService.getById(solicitanteId) : null;
                    await runOnboardingForObra({ tenantId, obraId: obraDestino, persona, solicitante });
                }
            } catch (e) { console.error('Onboarding destino (transferencia):', e.message); }

            return success({ message: 'Transferencia realizada', persona: fichaVisible(persona) });
        }

        // POST /personas/{id}/evidencias — Registra evidencia persona-level con
        // vigencia (examen altura, SPDC…), reutilizable entre obras.
        // Body: { tipo, fileKey?, nombre?, emitidoEn?, venceEn?, origenObraId? }
        if (method === 'POST' && personaId && action === 'evidencias') {
            if (!sesion) return sesionRes.respuesta;
            const body = JSON.parse(event.body || '{}');
            if (!body.tipo) return error('tipo es requerido');
            if (!puede(PERMISSIONS.PERSONA_ONBOARDING) && !puede(PERMISSIONS.PERSONAS_CREAR)) {
                return error('No tienes permiso para registrar evidencias de una persona', 403);
            }
            if (!await personaDelTenant(personaId)) return error('Persona no encontrada', 404);
            const persona = await personaService.addEvidencia(tenantId, personaId, body);
            return success({ message: 'Evidencia registrada', persona: fichaVisible(persona) });
        }

        // GET /personas/{id}/historial-epp — Historial dinamico de entregas EPP (Art. 13)
        if (method === 'GET' && personaId && action === 'historial-epp') {
            if (!sesion) return sesionRes.respuesta;
            const objetivoEpp = await personaDelTenant(personaId);
            if (!objetivoEpp) return error('Persona no encontrada', 404);
            if (objetivoEpp.personaId !== sesion.personaId
                && !puede(PERMISSIONS.PERSONA_EPP) && !puede(PERMISSIONS.PERSONAS_DETALLE)) {
                return error('No tienes permiso para ver el historial de EPP de otra persona', 403);
            }
            const historial = await eppService.getHistorial({ tenantId, personaId });
            return success(historial);
        }

        // GET /personas/{id}/capacitaciones — Historial de actividades/capacitaciones
        // donde la persona asistió (cross-obra). Fuente: tabla Activities. Sirve para
        // que el supervisor evalúe recapacitación al recibir a la persona en su obra.
        if (method === 'GET' && personaId && action === 'capacitaciones') {
            if (!sesion) return sesionRes.respuesta;
            const objetivoCap = await personaDelTenant(personaId);
            if (!objetivoCap) return error('Persona no encontrada', 404);
            if (objetivoCap.personaId !== sesion.personaId && !puede(PERMISSIONS.PERSONAS_DETALLE)) {
                return error('No tienes permiso para ver el historial de otra persona', 403);
            }
            const ACTIVITIES_TABLE = process.env.ACTIVITIES_TABLE || 'Activities';
            let items = [];
            try {
                const res = await docClient.send(new QueryCommand({
                    TableName: ACTIVITIES_TABLE,
                    IndexName: 'tenantId-index',
                    KeyConditionExpression: 'tenantId = :t',
                    ExpressionAttributeValues: { ':t': tenantId },
                }));
                items = res.Items || [];
            } catch (e) {
                console.error('No se pudieron leer actividades (capacitaciones):', e.message);
            }
            const capacitaciones = items
                .filter((a) => Array.isArray(a.asistentes) && a.asistentes.some((x) => x.personaId === personaId))
                .map((a) => {
                    const asis = a.asistentes.find((x) => x.personaId === personaId);
                    return {
                        activityId: a.activityId,
                        tipo: a.tipo,
                        tipoDescripcion: a.tipoDescripcion || null,
                        subtipo: a.subtipo || null,
                        subtipoDescripcion: a.subtipoDescripcion || null,
                        titulo: a.titulo,
                        fecha: a.fecha || null,
                        obraId: a.obraId || null,
                        estado: a.estado || null,
                        firmaToken: asis?.firma?.token || null,
                        firmadaEn: asis?.firma?.fecha || null,
                    };
                })
                .sort((x, y) => String(y.fecha || '').localeCompare(String(x.fecha || '')));
            return success({ capacitaciones });
        }

        // POST /personas/{id}/epp — Crear entrega/reposicion de EPP (solo instancia superior)
        if (method === 'POST' && personaId && action === 'epp' && !segments[2]) {
            if (!sesion) return sesionRes.respuesta;
            const body = JSON.parse(event.body || '{}');

            // Quién entrega sale de la sesión: `creadorId` del cuerpo permitía
            // firmar la entrega a nombre de cualquiera.
            if (!puede(PERMISSIONS.PERSONA_EPP)) {
                return error('No tienes permiso para registrar entregas de EPP', 403);
            }
            const creador = await personaService.getById(sesion.personaId);
            if (!creador) return error('Creador no encontrado', 404);
            const persona = await personaDelTenant(personaId);
            if (!persona) return error('Trabajador no encontrado', 404);

            const entrega = await eppService.crearEntrega({
                tenantId,
                obraId: body.obraId || null,
                persona,
                creador,
                itemsEntregados: body.itemsEntregados,
                esReposicion: body.esReposicion,
                motivoReposicion: body.motivoReposicion,
                capacitacion: body.capacitacion
            });
            return created({ message: 'Entrega de EPP registrada (pendiente de validacion)', entrega });
        }

        // POST /personas/{id}/epp/validar — Validar entrega (instancia superior)
        if (method === 'POST' && personaId && action === 'epp' && segments[2] === 'validar') {
            if (!sesion) return sesionRes.respuesta;
            const body = JSON.parse(event.body || '{}');
            if (!body.entregaDocumentId) return error('entregaDocumentId es requerido');

            // La validación es el acto de la instancia superior: quien valida es
            // quien tiene la sesión, no un `validadorId` que venga en el cuerpo.
            const validador = await personaService.getById(sesion.personaId);
            if (!validador) return error('Validador no encontrado', 404);

            const entrega = await eppService.validarEntrega({
                entregaDocumentId: body.entregaDocumentId,
                validador,
                observacion: body.observacion || null,
                tenant: await tenantSafe(tenantId),
                tenantId,
            });
            return success({ message: 'Entrega de EPP validada', entrega });
        }

        // POST /personas/{id}/set-pin — Configurar o cambiar el PIN.
        //
        // La regla completa —quién puede, y que cambiar un PIN existente exige el
        // actual y pasa por el límite de intentos— vive en `PersonaService.setPin`,
        // que es el único punto por donde pasa todo cambio de PIN. Acá solo se
        // dice quién actúa, desde la sesión, y se traduce el resultado a HTTP.
        if (method === 'POST' && personaId && action === 'set-pin') {
            if (!sesion) return sesionRes.respuesta;
            const body = JSON.parse(event.body || '{}');
            if (!await personaDelTenant(personaId)) return error('Persona no encontrada', 404);

            try {
                const result = await personaService.setPin(tenantId, personaId, body.pin, body.pinActual, {
                    personaId: sesion.personaId,
                    // Complemento del historial: el `personaId` ya identifica a quien actuó.
                    nombre: await nombreDeSesion(),
                    puedeEnrolar: puede(PERMISSIONS.PERSONAS_CREAR),
                });
                return success(result);
            } catch (err) {
                const estado = ESTADO_POR_ERROR_DE_PIN[err.codigo];
                if (estado) return error(err.message, estado);
                throw err;
            }
        }

        if (method === 'POST' && personaId && action === 'verificar-pin') {
            if (!sesion) return sesionRes.respuesta;
            const body = JSON.parse(event.body || '{}');
            if (!await personaDelTenant(personaId)) return error('Persona no encontrada', 404);

            try {
                const result = await personaService.verificarPinActual(personaId, body.pinActual, {
                    personaId: sesion.personaId,
                });
                return success(result);
            } catch (err) {
                const estado = ESTADO_POR_ERROR_DE_PIN[err.codigo];
                if (estado) return error(err.message, estado);
                throw err;
            }
        }

        // POST /personas/{id}/restablecer-pin — Borrar el PIN de alguien que lo
        // olvidó, para que configure uno nuevo.
        //
        // Las reglas —motivo, aviso en la misma transacción, vales anulados, y que
        // quien restablece no pueda asistir en el PIN nuevo— viven en
        // `PersonaService.restablecerPin`. Acá: permiso, pertenencia y quién actúa.
        if (method === 'POST' && personaId && action === 'restablecer-pin') {
            if (!sesion) return sesionRes.respuesta;
            if (!puede(PERMISSIONS.PERSONA_RESTABLECER_PIN)) {
                return error('No tienes permiso para restablecer el PIN de firma', 403);
            }
            const body = JSON.parse(event.body || '{}');
            if (!await personaDelTenant(personaId)) return error('Persona no encontrada', 404);

            // El nombre NO es opcional acá: es lo que lee la persona afectada en el
            // aviso, y la única forma que tiene de reconocer quién lo hizo. Sin él
            // no se restablece.
            const nombre = await nombreDeSesion();
            if (!nombre) return error('No se pudo identificar a quien restablece. Intenta de nuevo.', 503);

            try {
                const result = await personaService.restablecerPin(tenantId, personaId, body.motivo, {
                    personaId: sesion.personaId,
                    nombre,
                });
                return success(result);
            } catch (err) {
                const estado = ESTADO_POR_ERROR_DE_PIN[err.codigo];
                if (estado) return error(err.message, estado);
                throw err;
            }
        }

        // POST /personas/{id}/enrolamiento — Completar enrolamiento.
        // La persona lo completa tecleando su PIN (se verifica adentro), sea en su
        // dispositivo o en el de quien la registra.
        if (method === 'POST' && personaId && action === 'enrolamiento') {
            if (!sesion) return sesionRes.respuesta;
            const body = JSON.parse(event.body || '{}');
            const objetivoEnrol = await personaDelTenant(personaId);
            if (!objetivoEnrol) return error('Persona no encontrada', 404);
            if (objetivoEnrol.personaId !== sesion.personaId && !puede(PERMISSIONS.PERSONAS_CREAR)) {
                return error('No tienes permiso para completar el enrolamiento de otra persona', 403);
            }
            try {
                const result = await personaService.completarEnrolamiento(
                    tenantId, personaId, body.pin, event
                );
                return success(result);
            } catch (err) {
                if (err.codigo === 'PIN_BLOQUEADO') return error(err.message, 423);
                throw err;
            }
        }

        const reactivarObra = personaId === 'reactivar-inicial' && !action;
        if (method === 'POST' && (reactivarObra || (personaId && action === 'reactivar-inicial'))) {
            if (!sesion) return sesionRes.respuesta;
            if (!puede(PERMISSIONS.PERSONA_ACTIVAR_ACCESO)) {
                return error('No tienes permiso para reactivar el acceso de otras personas', 403);
            }
            const nombre = await nombreDeSesion();
            if (!nombre) return error('No se pudo identificar a quien reactiva. Intenta de nuevo.', 503);
            const actor = { id: sesion.personaId, tipo: 'persona', nombre, rol: sesion.rol };
            const origen = auditoria.origenDe(event);
            const tenant = await tenantService.getById(tenantId);
            const puedeConSusPermisos = (p) => resolvePersonaPermisos(p, tenant).every((x) => puede(x));

            if (!reactivarObra) {
                const objetivo = await personaDelTenant(personaId);
                if (!objetivo) return error('Persona no encontrada', 404);
                if (objetivo.personaId === sesion.personaId) return error('No puedes reactivar tu propio acceso', 403);
                if (!puedeConSusPermisos(objetivo)) {
                    return error('No puedes reactivar el acceso de alguien que tiene permisos que tú no tienes', 403);
                }
                try {
                    return success(await personaService.reactivarInicial(tenantId, personaId, { actor, origen }));
                } catch (err) {
                    const estado = ESTADO_POR_ERROR_DE_PIN[err.codigo];
                    if (estado) return error(err.message, estado);
                    throw err;
                }
            }

            const body = JSON.parse(event.body || '{}');
            const obraId = typeof body.obraId === 'string' ? body.obraId.trim() : '';
            if (!obraId) return error('Falta la obra', 400);
            const hasta = Date.now() + PLAZO_REACTIVACION_MS;
            const ahora = new Date();
            const recien = Date.parse(credenciales.venceInicial(ahora)) - RECIEN_REACTIVADA_MS;
            const resumen = {
                reactivadas: 0,
                yaReactivadas: 0,
                omitidas: { temporalVigente: 0, sinPermiso: 0, sinInicial: 0, conflicto: 0 },
                restantes: 0,
            };
            const pendientes = await personaService.pendientesDeActivacionEnObra(tenantId, obraId);
            for (let i = 0; i < pendientes.length; i += 1) {
                if (Date.now() > hasta) {
                    resumen.restantes = pendientes.length - i;
                    break;
                }
                const p = pendientes[i];
                if (p.personaId === sesion.personaId || !puedeConSusPermisos(p)) {
                    resumen.omitidas.sinPermiso += 1;
                    continue;
                }
                if (p.credencialInicial && p.passwordTemporalVence && Date.parse(p.passwordTemporalVence) >= recien) {
                    resumen.yaReactivadas += 1;
                    continue;
                }
                try {
                    await personaService.reactivarInicial(tenantId, p.personaId, { actor, origen, ahora });
                    resumen.reactivadas += 1;
                } catch (err) {
                    const omision = OMISION_POR_CODIGO[err.codigo];
                    if (!omision) throw err;
                    resumen.omitidas[omision] += 1;
                }
            }
            return success({ ...resumen, vence: credenciales.venceInicial(ahora) });
        }

        if (method === 'POST' && personaId && (action === 'activar-acceso' || action === 'enviar-activacion')) {
            if (!sesion) return sesionRes.respuesta;
            if (!puede(PERMISSIONS.PERSONA_ACTIVAR_ACCESO)) {
                return error('No tienes permiso para activar el acceso de otras personas', 403);
            }
            const objetivo = await personaDelTenant(personaId);
            if (!objetivo) return error('Persona no encontrada', 404);
            if (objetivo.personaId === sesion.personaId) return error('No puedes activar tu propio acceso', 403);
            const tenant = await tenantService.getById(tenantId);
            if (!resolvePersonaPermisos(objetivo, tenant).every((p) => puede(p))) {
                return error('No puedes activar el acceso de alguien que tiene permisos que tú no tienes', 403);
            }
            const nombre = await nombreDeSesion();
            if (!nombre) return error('No se pudo identificar a quien activa. Intenta de nuevo.', 503);
            const actor = { id: sesion.personaId, tipo: 'persona', nombre, rol: sesion.rol };
            const origen = auditoria.origenDe(event);

            try {
                if (action === 'enviar-activacion') {
                    return success(await personaService.enviarEnlaceActivacion(tenantId, personaId, { actor, origen }));
                }
                const { fecha, horario } = fechaHoraChile(new Date());
                const r = await personaService.emitirTemporal(tenantId, personaId, {
                    horas: 2,
                    actor,
                    operacion: 'credencial.acceso_activado',
                    exigir: 'pendiente',
                    origen,
                    aviso: {
                        asunto: 'Tu acceso a Build & Serve fue activado',
                        contenido: `${nombre} activó tu acceso el ${fecha} a las ${horario}. `
                            + 'Si no estabas presente cuando ocurrió, avisa a tu empresa o al prevencionista de tu obra.',
                    },
                });
                return success({ password: r.password, vence: r.vence, sesionesCerradas: r.sesionesCerradas });
            } catch (err) {
                const estado = ESTADO_POR_ERROR_DE_PIN[err.codigo];
                if (estado) return error(err.message, estado);
                throw err;
            }
        }

        return error('Ruta no encontrada', 404);
    } catch (err) {
        console.error('Error in personas handler:', err);
        // Un rechazo de las reglas (400, por ejemplo la edad mínima) no es un
        // error del servidor.
        const codigo = Number(err.statusCode) >= 400 && Number(err.statusCode) < 500 ? Number(err.statusCode) : 500;
        return error(err.message, codigo);
    }
});
