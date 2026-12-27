const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { particionDe } = require('../../lib/papelera/documentos');
const { consultarPorTenant } = require('../../lib/utils/consultarPorTenant');
const { DynamoDBDocumentClient, PutCommand, GetCommand, ScanCommand, QueryCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { HUELLA_SHA256, urlDeSubida, s3Client } = require('../../lib/clients/s3');
const almacenamiento = require('../../lib/almacenamiento');
const {
    EXTENSION_POR_MIME, EXTENSION_POR_MIME_FOTO, MIME_PAPELES, MAX_BYTES_PAPEL, MAX_MEDIDAS_INMEDIATAS,
    tipoPapelConSalud, PAPEL_INFORME_FIRMADO, esTipoPapel, esHallazgo, clasificacionDelTipo, papelesDelCaso, ESTADOS_MEDIDA, CAUSA_CIERRE_RECLASIFICACION, esRechazado,
    MIME_FOTOS, MAX_BYTES_FOTO,
} = require('../../lib/casos');
const { leido, vigente, casosDeLaEmpresa } = require('../../lib/incidentes-lectura');
const { rolDeEmpresa } = require('../../lib/rolesEmpresa');
const { SNSClient, PublishCommand } = require('@aws-sdk/client-sns');
const { v4: uuidv4 } = require('uuid');
const { guardarTraza, leerTraza, conTraza, esTraza } = require('../../lib/traza-sensible');
const { hmacRut, descifrarSobre } = require('../../lib/cifradoCampo');
const { validateRut, normalizeRol } = require('../../lib/utils/validation');
const { construirMensaje } = require('../../lib/bandeja');
const { conNeutro, registrarFallo } = require('../../lib/degradacion');
const { obraDeLaEmpresa } = require('../../lib/auth/pertenencia');
const { fechaHoraChile } = require('../../lib/utils/fechaChile');
const { cortar } = require('../../lib/utils/texto');
const { personaPuede, PERMISSIONS } = require('../../lib/permissions');
const { tenantParaPermisos } = require('../../lib/auth/permisos-empresa');

const codificarRfc5987 = (texto) => encodeURIComponent(texto).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const contentDispositionAdjunto = (nombre) => {
    const ascii = nombre.replace(/[^A-Za-z0-9._-]/g, '_');
    return `attachment; filename="${ascii}"; filename*=UTF-8''${codificarRfc5987(nombre)}`;
};

const nombreDeDescarga = (papel) => {
    const tipo = esTipoPapel(papel.tipo) ? papel.tipo : 'documento';
    const fecha = [papel.fechaDocumento, papel.subidoEn].map((f) => String(f || '').slice(0, 10)).find((f) => /^\d{4}-\d{2}-\d{2}$/.test(f)) || 'sin-fecha';
    const extension = (/\.([A-Za-z0-9]{1,5})$/.exec(String(papel.s3Key || '')) || [])[1] || 'pdf';
    return `${tipo}-${fecha}.${extension.toLowerCase()}`;
};

const condicionDeLectura = (incidente, valores) => {
    if (!incidente.updatedAt) return 'attribute_not_exists(anonimizadoEl) AND attribute_not_exists(updatedAt)';
    valores[':leido'] = incidente.updatedAt;
    return 'attribute_not_exists(anonimizadoEl) AND updatedAt = :leido';
};

const AVISOS_EN_PARALELO = 5;

async function enParalelo(lista, limite, tarea) {
    const resultados = new Array(lista.length);
    let siguiente = 0;
    const trabajador = async () => {
        while (siguiente < lista.length) {
            const i = siguiente++;
            resultados[i] = await tarea(lista[i]);
        }
    };
    await Promise.all(Array.from({ length: Math.min(limite, lista.length) }, trabajador));
    return resultados;
}

const PERMISO_AVISO_REPORTE = PERMISSIONS.INCIDENTES_CALIFICAR_ACCIDENTE;

const ROL_AVISO_SIEMPRE = 'prevencionista';
const TIPOS_DE_ROL = new Set(['admin', 'jefe_obra', 'prevencionista', 'supervisor', 'trabajador']);

const tipoDeRol = (item, tenant) => {
    const rol = normalizeRol(item.rol);
    if (rol === 'admin') return 'admin';
    const def = rolDeEmpresa(item.rol, tenant);
    if (def?.tipo) return def.tipo;
    return TIPOS_DE_ROL.has(rol) ? rol : null;
};

const estaEnLaObra = (item, obraId) => {
    if (!obraId || !item.obraIds) return false;
    return [...item.obraIds].includes(obraId);
};

const TIPO_EN_AVISO = {
    condicion_subestandar: 'hallazgo (condición subestándar)',
    accion_subestandar: 'hallazgo (acción subestándar)',
    incidente: 'incidente',
    accidente: 'accidente',
};

const textoMedidasInmediatas = (valor) => (typeof valor === 'string' ? cortar(valor.trim(), MAX_MEDIDAS_INMEDIATAS) : '');

class IncidentsRepository {
    constructor() {
        // Inicialización simple como en incidents.js
        const dynamoClient = new DynamoDBClient({});
        this.dynamo = DynamoDBDocumentClient.from(dynamoClient);
        // Las subidas desde el navegador se prefirman con `urlDeSubida`: la huella
        // la calcula quien tiene el archivo (ver lib/clients/s3.js).
        this.s3 = new S3Client({});
        this.sns = new SNSClient({});

        this.incidentsTable = process.env.INCIDENTS_TABLE;
        // La evidencia de un incidente acredita cumplimiento (Arts. 71-72): vive en
        // el bucket con bloqueo de objetos, igual que los documentos firmados.
        this.incidentEvidenceBucket = process.env.EVIDENCIA_BUCKET;
        this.personasTable = process.env.PERSONAS_TABLE;
        this.inboxTable = process.env.INBOX_TABLE;

        console.log('IncidentsRepository initialized with table:', this.incidentsTable);
    }

    // Helper functions converted to methods
    getAccountIdFromContext(context) {
        if (process.env.AWS_ACCOUNT_ID) {
            return process.env.AWS_ACCOUNT_ID;
        }
        const arn = context?.invokedFunctionArn || process.env.AWS_LAMBDA_FUNCTION_ARN;
        if (arn) {
            const parts = arn.split(':');
            if (parts.length > 4) {
                return parts[4];
            }
        }
        return null;
    }

    buildNotificationTopicArn(context) {
        if (process.env.INCIDENT_NOTIFICATION_TOPIC_ARN) {
            return process.env.INCIDENT_NOTIFICATION_TOPIC_ARN;
        }
        const topicName = process.env.INCIDENT_NOTIFICATION_TOPIC;
        if (!topicName) {
            return null;
        }
        const region = process.env.AWS_REGION || 'us-east-1';
        const accountId = this.getAccountIdFromContext(context);
        if (!accountId) {
            return null;
        }
        return `arn:aws:sns:${region}:${accountId}:${topicName}`;
    }

    async buildEvidencePreviews(keys = []) {
        if (!Array.isArray(keys) || keys.length === 0) return [];

        const previews = await Promise.all(
            keys.map(async (key) => {
                if (!key) return null;
                try {
                    const command = new GetObjectCommand({
                        Bucket: this.incidentEvidenceBucket,
                        Key: key
                    });
                    const url = await getSignedUrl(this.s3, command, { expiresIn: 900 });
                    return { key, url };
                } catch (error) {
                    console.error('Error generando URL de evidencia:', key, error);
                    return { key };
                }
            })
        );
        return previews.filter(Boolean);
    }

    async destinatariosDelAviso(tenantId, { obraId = null, clasificacion = null } = {}) {
        if (!tenantId) return [];
        const tenantSafe = await tenantParaPermisos(tenantId, 'incidente.aviso.roles');
        const items = [];
        let desde;
        do {
            const result = await this.dynamo.send(new QueryCommand({
                TableName: this.personasTable,
                KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
                FilterExpression: 'estado = :estado AND attribute_not_exists(solicitudesBloqueo)',
                ExpressionAttributeValues: {
                    ':pk': `TENANT#${tenantId}`,
                    ':prefix': 'PERSONA#',
                    ':estado': 'activo'
                },
                ...(desde ? { ExclusiveStartKey: desde } : {})
            }));
            items.push(...(result.Items || []));
            desde = result.LastEvaluatedKey;
        } while (desde);
        const activos = items.filter((item) => item.personaId);
        const tipo = (item) => tipoDeRol(item, tenantSafe);
        const enObra = (item) => estaEnLaObra(item, obraId);
        const prevencion = activos.filter((item) => tipo(item) === ROL_AVISO_SIEMPRE
            || normalizeRol(item.rol) === ROL_AVISO_SIEMPRE
            || (tipo(item) === null && personaPuede(item, tenantSafe, PERMISO_AVISO_REPORTE)));
        const prevencionDeLaObra = prevencion.filter(enObra);
        const tiposEnObra = clasificacion === 'hallazgo' ? ['supervisor'] : ['supervisor', 'jefe_obra'];
        const elegidos = [
            ...(prevencionDeLaObra.length ? prevencionDeLaObra : prevencion),
            ...activos.filter((item) => enObra(item) && tiposEnObra.includes(tipo(item))),
        ];
        const ids = [...new Set(elegidos.map((item) => item.personaId))];
        return ids.map((personaId) => ({ userId: personaId, personaId }));
    }

    async avisarPrevencion(incident, context) {
        try {
            const resumen = await this.resumenDelAviso(incident);

            const topicArn = this.buildNotificationTopicArn(context);
            if (topicArn) {
                await conNeutro('incidente.aviso.sns', () => this.sns.send(new PublishCommand({
                    TopicArn: topicArn,
                    Subject: `Nuevo reporte: ${incident.tipo}`,
                    Message: JSON.stringify(resumen.sns, null, 2)
                })), null, { incidentId: incident.incidentId });
            }

            const destinatarios = (await conNeutro(
                'incidente.aviso.destinatarios',
                () => this.destinatariosDelAviso(incident.tenantId, { obraId: incident.obraId, clasificacion: incident.clasificacion }),
                [],
                { incidentId: incident.incidentId }
            )).filter((p) => p.personaId !== incident.reportadoPor);
            if (destinatarios.length === 0) {
                console.log('[AVISO] incidente', incident.incidentId, '| sin destinatarios a quienes avisar');
                return;
            }

            const now = new Date().toISOString();
            const baseMessageId = uuidv4();
            const resultados = await enParalelo(destinatarios, AVISOS_EN_PARALELO, ({ personaId }) => conNeutro('incidente.aviso.bandeja', async () => {
                await this.dynamo.send(new PutCommand({
                    TableName: this.inboxTable,
                    Item: construirMensaje({
                        recipientId: personaId,
                        baseMessageId,
                        now,
                        senderId: 'sistema',
                        senderName: 'Sistema de Incidentes',
                        senderRol: 'system',
                        type: 'alert',
                        priority: resumen.prioridad,
                        subject: resumen.asunto,
                        content: resumen.contenido,
                        linkedEntity: { type: 'incident', id: incident.incidentId },
                    }),
                }));
                return true;
            }, false, { incidentId: incident.incidentId, destinatario: personaId }));
            const enviados = resultados.filter(Boolean).length;
            console.log('[AVISO] incidente', incident.incidentId, '| avisos', enviados, 'de', destinatarios.length);
        } catch (err) {
            registrarFallo('incidente.aviso', err, { incidentId: incident?.incidentId });
        }
    }

    async resumenDelAviso(incident) {
        const tipoTexto = TIPO_EN_AVISO[incident.tipo] || 'reporte';
        const esIncidente = incident.clasificacion !== 'hallazgo';
        const obra = incident.obraId
            ? await obraDeLaEmpresa(incident.obraId, { tenantId: incident.tenantId })
            : null;
        const lugar = obra?.nombre || incident.centroTrabajo || 'obra sin especificar';
        const [a, m, d] = String(incident.fecha || '').split('-');
        const fecha = a && m && d ? `${d}-${m}-${a}` : String(incident.fecha || '');
        const hora = incident.hora ? String(incident.hora).slice(0, 5) : '';
        const gravedad = esIncidente ? (incident.gravedad || 'leve') : null;

        const asunto = `Nuevo ${tipoTexto} reportado${gravedad ? ` (${gravedad})` : ''}`;
        const contenido = `Se reportó un ${tipoTexto} en ${lugar} el ${fecha}${hora ? ` a las ${hora}` : ''}.`
            + (gravedad ? ` Gravedad: ${gravedad}.` : '')
            + ' Abre el caso desde este aviso para revisarlo.';
        let prioridad = 'normal';
        if (gravedad === 'fatal') prioridad = 'urgent';
        else if (gravedad === 'grave') prioridad = 'high';

        return {
            asunto,
            contenido,
            prioridad,
            sns: {
                incidentId: incident.incidentId,
                clasificacion: incident.clasificacion || null,
                tipo: incident.tipo,
                tenantId: incident.tenantId,
                obraId: incident.obraId || null,
                obra: lugar,
                fecha: incident.fecha,
                hora: incident.hora || null,
                ...(gravedad ? { gravedad } : {}),
                enlace: `/incidents/${incident.incidentId}`,
            },
        };
    }

    // CREATE
    async create(data, context, sesion = {}) {
        const incidentId = uuidv4();
        // Solo identificadores. Esto registraba el incidente completo con
        // `JSON.stringify(data)`: el RUT, el nombre y el género del trabajador, y
        // el relato del accidente, en claro en CloudWatch — por fuera del cifrado
        // que protege esos mismos datos en la tabla.
        console.log('[CREATE] incidente', incidentId, '| empresa', data?.tenantId || data?.empresaId || '-', '| tipo', data?.tipo || '-');
        const now = new Date().toISOString();

        // Validation: tipo siempre requerido; descripcion requerida; resto opcional.
        if (!data.tipo) {
            console.error('[CREATE] Validation failed - missing tipo');
            throw new Error('El tipo de reporte es requerido');
        }

        if (!data.descripcion || data.descripcion.trim() === '') {
            console.error('[CREATE] Validation failed - empty description');
            throw new Error('La descripción es requerida');
        }

        const clasificacionNueva = clasificacionDelTipo(data.tipo);
        const esHallazgoNuevo = clasificacionNueva === 'hallazgo';

        const incident = {
            incidentId,
            tipo: data.tipo,
            // Taxonomia reunion 2026-06-10: 'hallazgo' (abierto a todos, con
            // gobernanza) | 'incidente' (creacion restringida a supervisor+).
            clasificacion: clasificacionNueva,
            gobernanza: esHallazgoNuevo ? (data.gobernanza || null) : null,
            // `reporteFlash` lleva `afectados[]` con nombre y RUT: va aparte.
            centroTrabajo: data.centroTrabajo || '',
            // El nombre queda en el elemento listado porque la tabla en pantalla
            // lo muestra; el RUT, el género y el cargo se guardan aparte (ver
            // `lib/traza-sensible.js`) para que ningún índice los contenga.
            trabajadorNombre: data.trabajador?.nombre || '',
            // Con qué persona se vincula el incidente, sin guardar su RUT: el mismo
            // HMAC que busca a la persona en su ficha (`rutHmac`, D-10). Sin esto, la
            // retención y la supresión a solicitud (lib/gobernanza) no podían
            // encontrar los incidentes de alguien sin descifrarlos todos.
            afectadoRutHmac: validateRut(data.trabajador?.rut || '').valid ? await hmacRut(data.trabajador.rut) : null,
            fecha: data.fecha || fechaHoraChile(now).fecha,
            hora: data.hora || fechaHoraChile(now).horario,
            descripcion: data.descripcion,
            medidasInmediatas: textoMedidasInmediatas(data.medidasInmediatas),
            gravedad: data.gravedad || 'leve',
            diasPerdidos: data.diasPerdidos || 0,
            evidencias: [],
            documentos: {},
            papeles: [],
            investigaciones: {
                prevencionista: null,
                jefeDirecto: null,
                comiteParitario: null
            },
            estado: 'reportado', // reportado | en_investigacion | cerrado

            // Etapa constructiva (filtro/estadística "Por etapa constructiva")
            etapaConstructiva: data.etapaConstructiva || '',
            // Ubicación GPS capturada al reportar
            ubicacion: data.ubicacion || null,

            // Cabecera del informe — quién genera el reporte (lo muestra el frontend)
            // Solo quién es, nunca su RUT: el navegador lo mandaba y quedaba en
            // claro en la tabla, por fuera del cifrado de campo (D-10).
            realizadoPor: {
                personaId: sesion.personaIdDeSesion || data.realizadoPor?.personaId || null,
                nombre: data.realizadoPor?.nombre || '',
                cargo: data.realizadoPor?.cargo || '',
            },

            reportadoPor: data.reportadoPor || 'sistema',
            // El frontend envía tenantId; empresaId se acepta como alias legacy.
            tenantId: data.tenantId || data.empresaId || 'default',
            obraId: data.obraId || null,
            viewedBy: [],
            createdAt: now,
            updatedAt: now
        };

        await guardarTraza(this.incidentsTable, 'incidentId', incident.incidentId, {
            trabajador: {
                nombre: data.trabajador?.nombre || '',
                rut: data.trabajador?.rut || '',
                genero: data.trabajador?.genero || '',
                cargo: data.trabajador?.cargo || '',
            },
            reporteFlash: data.reporteFlash || null,
        });

        await this.dynamo.send(new PutCommand({
            TableName: this.incidentsTable,
            Item: incident
        }));

        await this.avisarPrevencion(incident, context);

        return {
            incident,
            message: 'Incidente creado exitosamente'
        };
    }

    async itemsDeLaEmpresa(tenantId) {
        if (tenantId) return casosDeLaEmpresa(this.dynamo, this.incidentsTable, tenantId);
        const items = [];
        let desde;
        do {
            const result = await this.dynamo.send(new ScanCommand({
                TableName: this.incidentsTable,
                ...(desde ? { ExclusiveStartKey: desde } : {})
            }));
            // Un `Scan` recorre la tabla entera y ve también los elementos con la
            // parte sensible, que no son incidentes.
            items.push(...(result.Items || []).filter((i) => !esTraza(i, 'incidentId') && vigente(i)).map(leido));
            desde = result.LastEvaluatedKey;
        } while (desde);
        return items;
    }

    // LIST
    async list({ tenantId, obraId, tipo, estado, fechaInicio, fechaFin }) {
        console.log('Repo.list called');
        let items = await this.itemsDeLaEmpresa(tenantId);

        if (obraId) items = items.filter(item => item.obraId === obraId);
        if (tipo) items = items.filter(item => item.tipo === tipo);
        if (estado) items = items.filter(item => item.estado === estado);
        if (fechaInicio) items = items.filter(item => item.fecha >= fechaInicio);
        if (fechaFin) items = items.filter(item => item.fecha <= fechaFin);

        items.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

        return { items, total: items.length };
    }

    // ─── DS44 Art. 71 — Read-model de medidas correctivas por obra ──────────────
    // Aplana las medidas de TODAS las investigaciones de incidentes de la obra,
    // cada una con su origen (incidentId), causa raiz, responsable, plazo y estado.
    // Insumo directo de la Fase ACT (seguimiento) y de CHECK (consolidado).
    async getMedidasByObra(tenantId, obraId, estadoFilter) {
        const { items } = await this.list({ tenantId });
        const incidentes = items.filter((i) => !obraId || i.obraId === obraId);
        const hoy = fechaHoraChile(Date.now()).fecha;

        const medidas = [];
        for (const inc of incidentes) {
            for (const m of (inc.medidasCorrectivas || [])) {
                const estado = m.estado || 'pendiente';
                const cerrada = estado === 'completada' || estado === 'verificada';
                const fechaMax = m.fechaMaxEjecucion ? String(m.fechaMaxEjecucion).slice(0, 10) : null;
                const vencida = !cerrada && !!fechaMax && fechaMax < hoy;
                medidas.push({
                    incidentId: inc.incidentId,
                    incidenteDescripcion: inc.descripcion || '',
                    gravedad: inc.gravedad || 'leve',
                    numero: m.numero,
                    causaRaiz: m.causaRaiz || '',
                    medida: m.medida || '',
                    responsableId: m.responsableId || null,
                    responsableNombre: m.responsableNombre || '',
                    fechaMaxEjecucion: m.fechaMaxEjecucion || null,
                    estado,
                    vencida
                });
            }
        }

        const filtered = estadoFilter
            ? medidas.filter((m) => estadoFilter === 'vencida' ? m.vencida : m.estado === estadoFilter)
            : medidas;

        const resumen = {
            total: medidas.length,
            pendientes: medidas.filter((m) => m.estado === 'pendiente').length,
            enProceso: medidas.filter((m) => m.estado === 'en_proceso').length,
            completadas: medidas.filter((m) => m.estado === 'completada').length,
            verificadas: medidas.filter((m) => m.estado === 'verificada').length,
            vencidas: medidas.filter((m) => m.vencida).length
        };

        return { medidas: filtered, resumen };
    }

    // ─── Gobernanza de hallazgos (reunion 2026-06-10) ────────────────────────────
    // Actualiza responsable, plazo y estado de cierre SIN tocar el resto del registro.
    async updateGobernanza(incidente, cambios) {
        if (!esHallazgo(incidente)) {
            throw Object.assign(new Error('La gobernanza solo aplica a hallazgos'), { statusCode: 400 });
        }
        const camposPermitidos = ['responsableId', 'responsableNombre', 'plazoRespuestaISO', 'estadoCierre', 'comentarioCierre'];
        const gobernanza = { ...(incidente.gobernanza || {}) };
        camposPermitidos.forEach((campo) => {
            if (cambios[campo] !== undefined) gobernanza[campo] = cambios[campo];
        });
        const actualizado = await this.actualizarCaso(incidente, { gobernanza });
        return { incident: actualizado, gobernanza };
    }

    // ─── Completar reporte flash (reunion 2026-06-10) ───────────────────────────
    // Permite corregir/completar los datos una vez disponible la informacion real.
    // esFlash y segunInformacionDisponible son INMUTABLES (trazabilidad legal).
    async completarFlash(incidente, data) {
        const completo = await conTraza(this.incidentsTable, 'incidentId', incidente);
        const flashActual = completo?.reporteFlash;
        if (!flashActual?.esFlash) {
            throw Object.assign(new Error('El incidente no fue creado como reporte flash'), { statusCode: 400 });
        }
        console.log('[FLASH] incidente', incidente.incidentId, '| campos:', Object.keys(data || {}).join(',') || '-');

        const now = new Date().toISOString();
        const reporteFlash = {
            ...flashActual,
            afectados: data.afectados !== undefined ? data.afectados : flashActual.afectados,
            descripcionBreve: data.descripcionBreve !== undefined ? cortar(data.descripcionBreve, 500) : flashActual.descripcionBreve,
            severidad: data.gravedad || flashActual.severidad,
            ubicacionReferencia: data.ubicacionReferencia !== undefined ? data.ubicacionReferencia : flashActual.ubicacionReferencia,
            esFlash: true,
            segunInformacionDisponible: true,
            editadoEn: now
        };

        // Campos del incidente que se completan con la investigacion.
        const campos = {};
        if (data.descripcion) campos.descripcion = data.descripcion;
        if (data.gravedad) campos.gravedad = data.gravedad;
        if (data.gravedad && ['grave', 'fatal'].includes(incidente.gravedad)) campos.fueGrave = true;
        if (data.diasPerdidos !== undefined) campos.diasPerdidos = data.diasPerdidos;
        const trabajador = data.trabajador || completo.trabajador || null;
        if (data.trabajador) {
            campos.trabajadorNombre = data.trabajador.nombre;
            campos.afectadoRutHmac = validateRut(data.trabajador.rut || '').valid ? await hmacRut(data.trabajador.rut) : null;
        }

        const actualizado = await this.actualizarCaso(incidente, campos);
        await guardarTraza(this.incidentsTable, 'incidentId', incidente.incidentId, { trabajador, reporteFlash });
        const { reporteFlash: _flash, trabajador: _trabajador, ...visible } = actualizado;
        return { incident: visible };
    }

    // ─── DS44 Art. 71 — Seguimiento del estado de una medida correctiva ─────────
    async updateMedidaEstado(incidente, numero, estado) {
        if (!ESTADOS_MEDIDA.includes(estado)) {
            throw Object.assign(new Error(`Estado inválido. Válidos: ${ESTADOS_MEDIDA.join(', ')}`), { statusCode: 400 });
        }
        const previas = Array.isArray(incidente.medidasCorrectivas) ? incidente.medidasCorrectivas : [];
        if (!previas.some((m) => String(m.numero) === String(numero))) {
            throw Object.assign(new Error('Medida no encontrada'), { statusCode: 404 });
        }

        const now = new Date().toISOString();
        const medidas = previas.map((m) =>
            String(m.numero) === String(numero)
                ? { ...m, estado, fechaActualizacionEstado: now }
                : m
        );
        const todasVerificadas = medidas.length > 0 && medidas.every((m) => m.estado === 'verificada');

        const incident = await this.actualizarCaso(incidente, { medidasCorrectivas: medidas, medidasVerificadas: todasVerificadas });
        return { incident, medidas };
    }

    // GET
    /**
     * Devuelve el incidente CRUDO, sin previsualizaciones de evidencia.
     *
     * Existe para comprobar a qué empresa pertenece antes de responder cualquier
     * cosa sobre él: `get()` además arma URLs firmadas de la evidencia, y hacer
     * ese trabajo (y pagar esas llamadas a S3) para un incidente que no es de
     * quien pregunta sería exactamente al revés.
     */
    async getItem(incidentId) {
        const result = await this.dynamo.send(new GetCommand({
            TableName: this.incidentsTable,
            Key: { incidentId }
        }));
        return result.Item ? leido(result.Item) : null;
    }

    async get(id, itemLeido) {
        console.log('[GET] Repo.get called for ID:', id);
        let item = itemLeido;
        if (!item) {
            const result = await this.dynamo.send(new GetCommand({
                TableName: this.incidentsTable,
                Key: { incidentId: id }
            }));
            item = result.Item ? leido(result.Item) : result.Item;
        }

        if (!item) {
            console.error('[GET] Incident not found:', id);
            throw new Error('Incidente no encontrado');
        }

        const incident = await conTraza(this.incidentsTable, 'incidentId', item);
        console.log('[GET] Building evidence previews for', (incident.evidencias || []).length, 'items');
        const evidencePreviews = await this.buildEvidencePreviews(incident.evidencias || []);
        console.log('[GET] Evidence previews built:', evidencePreviews.length);

        return {
            ...incident,
            evidencePreviews
        };
    }

    // UPDATE
    async casoParaEscribir(ref) {
        const incidente = typeof ref === 'string' ? await this.getItem(ref) : ref;
        if (!incidente) throw Object.assign(new Error('Incidente no encontrado'), { statusCode: 404 });
        return incidente;
    }

    async update(ref, data) {
        const incidente = await this.casoParaEscribir(ref);
        // Qué campos cambian, nunca sus valores (ver la nota de `create`).
        console.log('[UPDATE] incidente', incidente.incidentId, '| campos:', Object.keys(data || {}).join(',') || '-');
        const now = new Date().toISOString();
        const campos = {};

        if (data.tipo) campos.tipo = data.tipo;
        if (data.clasificacion) campos.clasificacion = data.clasificacion;
        const investigaciones = { ...(incidente.investigaciones || {}) };
        let conInvestigacion = false;
        for (const [campoData, campo] of [
            ['investigacionPrevencionista', 'prevencionista'],
            ['investigacionJefeDirecto', 'jefeDirecto'],
            ['investigacionComiteParitario', 'comiteParitario'],
        ]) {
            if (!data[campoData]) continue;
            investigaciones[campo] = { ...data[campoData], fecha: now };
            conInvestigacion = true;
        }
        if (conInvestigacion) campos.investigaciones = investigaciones;
        if (data.diasPerdidos !== undefined) campos.diasPerdidos = data.diasPerdidos;
        if (data.medidasInmediatas !== undefined) campos.medidasInmediatas = textoMedidasInmediatas(data.medidasInmediatas);

        const incident = await this.actualizarCaso(incidente, campos);
        return {
            incident,
            message: 'Incidente actualizado exitosamente'
        };
    }

    async agregarEvidencias(incidente, nuevas) {
        const { incidentId } = incidente;
        console.log('[EVIDENCIAS] incidente', incidentId, '| agregadas', nuevas.length);
        const previas = Array.isArray(incidente.evidencias) ? incidente.evidencias : [];
        if (nuevas.length === 0) return { evidencias: previas };
        const evidencias = [...previas, ...nuevas.filter((k) => !previas.includes(k))];
        const valores = { ':e': evidencias, ':u': new Date().toISOString() };
        try {
            const result = await this.dynamo.send(new UpdateCommand({
                TableName: this.incidentsTable,
                Key: { incidentId },
                UpdateExpression: 'SET evidencias = :e, updatedAt = :u',
                ConditionExpression: condicionDeLectura(incidente, valores),
                ExpressionAttributeValues: valores,
                ReturnValues: 'ALL_NEW'
            }));
            return { evidencias: result.Attributes?.evidencias || evidencias };
        } catch (err) {
            if (err?.name === 'ConditionalCheckFailedException') {
                const conflicto = new Error('El reporte cambió mientras se adjuntaban las fotos. Intenta de nuevo.');
                conflicto.statusCode = 409;
                throw conflicto;
            }
            throw err;
        }
    }

    async objetoSubido(s3Key) {
        try {
            return await s3Client.send(new HeadObjectCommand({
                Bucket: almacenamiento.bucketDeClave(s3Key),
                Key: s3Key,
                ChecksumMode: 'ENABLED',
            }));
        } catch (err) {
            const estado = err?.$metadata?.httpStatusCode;
            if (err?.name === 'NotFound' || estado === 404 || estado === 403) return null;
            throw err;
        }
    }

    async revisarFotos(claves) {
        const cabeceras = await Promise.all(claves.map((clave) => this.objetoSubido(clave)));
        if (cabeceras.some((c) => !c)) return { estado: 400, error: 'No encontramos una de las fotos subidas. Vuelve a subirla.' };
        if (cabeceras.some((c) => !MIME_FOTOS.includes(String(c.ContentType || '').split(';')[0].trim()))) {
            return { estado: 400, error: 'Uno de los archivos subidos no es una foto válida (JPG, PNG, WebP o HEIC).' };
        }
        if (cabeceras.some((c) => Number(c.ContentLength) > MAX_BYTES_FOTO)) {
            return { estado: 413, error: `Cada foto puede pesar hasta ${Math.round(MAX_BYTES_FOTO / (1024 * 1024))} MB.` };
        }
        return null;
    }

    // UPLOAD EVIDENCE
    async uploadEvidence({ fileName, fileType, incidentId, tenantId, checksumSha256 }) {
        // Sin el nombre del archivo: suele traer el de la persona.
        console.log('[UPLOAD_EVIDENCE] incidente', incidentId, '| tipo', fileType);
        if (!fileName || !fileType) {
            throw new Error('fileName y fileType son requeridos');
        }
        if (!incidentId) throw Object.assign(new Error('incidentId es requerido'), { statusCode: 400 });
        if (!EXTENSION_POR_MIME_FOTO[fileType]) {
            throw Object.assign(new Error('Solo se aceptan fotos (JPG, PNG, WebP o HEIC).'), { statusCode: 400 });
        }
        // El bucket de evidencia tiene Object Lock: sin huella, S3 rechaza la subida.
        if (!HUELLA_SHA256.test(String(checksumSha256 || ''))) {
            throw new Error('Falta la huella SHA-256 del archivo. Recarga la página e intenta de nuevo.');
        }
        if (!tenantId) throw new Error('tenantId es requerido');

        // La clave cuelga de la empresa, como todo lo demás: `tenants/{empresa}/
        // incidentes/…`. Antes empezaba por el incidentId, así que quedaba fuera
        // del modelo de pertenencia —que se apoya en ese prefijo— y ningún
        // control podía decir de quién era el archivo.
        const s3Key = `tenants/${tenantId}/incidentes/${incidentId}/${uuidv4()}.${EXTENSION_POR_MIME_FOTO[fileType]}`;

        const command = new PutObjectCommand({
            Bucket: this.incidentEvidenceBucket,
            Key: s3Key,
            ContentType: fileType,
            ChecksumSHA256: checksumSha256,
        });
        const uploadUrl = await urlDeSubida(command, 3600);

        return {
            uploadUrl,
            s3Key,
            fileUrl: `https://${this.incidentEvidenceBucket}.s3.amazonaws.com/${s3Key}`
        };
    }

    // GET STATS
    async getStats({ tenantId, obraId, mes, masaLaboral }) {
        mes = mes || new Date().toISOString().slice(0, 7);
        masaLaboral = parseInt(masaLaboral) || 100;

        let items = await this.itemsDeLaEmpresa(tenantId);
        if (obraId) items = items.filter(item => item.obraId === obraId);
        items = items.filter(item => item.fecha && item.fecha.startsWith(mes) && !esRechazado(item));

        const accidentes = items.filter(i => i.tipo === 'accidente');
        const numAccidentes = accidentes.length;
        const diasPerdidos = accidentes.reduce((sum, acc) => sum + (acc.diasPerdidos || 0), 0);
        const tasaAccidentabilidad = masaLaboral > 0 ? (numAccidentes / masaLaboral) * 100 : 0;
        const siniestralidad = masaLaboral > 0 ? (diasPerdidos / masaLaboral) * 100 : 0;
        const horasTrabajadas = masaLaboral * 8 * 22;
        const tasaFrecuencia = horasTrabajadas > 0 ? (numAccidentes / horasTrabajadas) * 1000000 : 0;

        const porTipo = {
            accidentes: items.filter(i => i.tipo === 'accidente').length,
            incidentes: items.filter(i => i.tipo === 'incidente').length,
            condicionesSubestandar: items.filter(i => i.tipo === 'condicion_subestandar').length
        };
        const porGravedad = {
            leve: accidentes.filter(a => a.gravedad === 'leve').length,
            grave: accidentes.filter(a => a.gravedad === 'grave').length,
            fatal: accidentes.filter(a => a.gravedad === 'fatal').length
        };

        return {
            mes,
            masaLaboral,
            numeroAccidentes: numAccidentes,
            diasPerdidos,
            tasaAccidentabilidad: parseFloat(tasaAccidentabilidad.toFixed(2)),
            siniestralidad: parseFloat(siniestralidad.toFixed(2)),
            tasaFrecuencia: parseFloat(tasaFrecuencia.toFixed(2)),
            porTipo,
            porGravedad,
            totalIncidentes: items.length
        };
    }

    // ADD INVESTIGATION
    async addInvestigation(ref, data) {
        if (!ref) throw new Error('ID de incidente requerido');
        const now = new Date().toISOString();

        if (!data.tipo || !data.hallazgos || !data.recomendaciones || !data.medidas) {
            throw new Error('Campos requeridos: tipo, hallazgos, recomendaciones, medidas');
        }
        const tiposValidos = ['prevencionista', 'jefe_directo', 'comite_paritario'];
        if (!tiposValidos.includes(data.tipo)) {
            throw new Error(`Tipo de investigación inválido. Valores válidos: ${tiposValidos.join(', ')}`);
        }
        const campoInvestigacion = {
            'prevencionista': 'prevencionista',
            'jefe_directo': 'jefeDirecto',
            'comite_paritario': 'comiteParitario'
        }[data.tipo];

        const investigation = {
            investigador: data.investigador || 'sistema',
            rolInvestigador: data.tipo,
            fecha: now,
            hallazgos: data.hallazgos,
            recomendaciones: data.recomendaciones,
            medidas: data.medidas,
            estado: 'completada'
        };

        const incidente = await this.casoParaEscribir(ref);
        const incident = await this.actualizarCaso(incidente, {
            investigaciones: { ...(incidente.investigaciones || {}), [campoInvestigacion]: investigation },
            estado: 'en_investigacion',
        });

        return {
            incident,
            message: 'Investigación agregada exitosamente',
            investigation
        };
    }

    async actualizarCaso(incidente, campos, quitar = []) {
        const nombres = {};
        const valores = { ':u': new Date().toISOString() };
        const sets = ['updatedAt = :u'];
        Object.entries(campos).forEach(([campo, valor], i) => {
            nombres[`#c${i}`] = campo;
            valores[`:v${i}`] = valor;
            sets.push(`#c${i} = :v${i}`);
        });
        const quitados = quitar.map((campo, i) => {
            nombres[`#q${i}`] = campo;
            return `#q${i}`;
        });
        try {
            const result = await this.dynamo.send(new UpdateCommand({
                TableName: this.incidentsTable,
                Key: { incidentId: incidente.incidentId },
                UpdateExpression: `SET ${sets.join(', ')}${quitados.length ? ` REMOVE ${quitados.join(', ')}` : ''}`,
                ConditionExpression: condicionDeLectura(incidente, valores),
                ExpressionAttributeNames: nombres,
                ExpressionAttributeValues: valores,
                ReturnValues: 'ALL_NEW'
            }));
            return result.Attributes;
        } catch (err) {
            if (err?.name === 'ConditionalCheckFailedException') {
                throw Object.assign(new Error('El caso cambió mientras lo editabas. Recarga e intenta de nuevo.'), { statusCode: 409 });
            }
            throw err;
        }
    }

    async clasificar(incidente, datos, personaId, afectado = null) {
        const ahora = new Date().toISOString();
        const clasificacion = clasificacionDelTipo(datos.tipo);
        const esHallazgoNuevo = clasificacion === 'hallazgo';
        const esIncidentePeligroso = datos.tipo === 'incidente';

        const { anteriores: _historial, ...triajePrevio } = incidente.triaje || {};
        const anterior = incidente.triaje
            ? triajePrevio
            : {
                tipo: incidente.tipo,
                clasificacion: incidente.clasificacion || null,
                gravedad: esHallazgo(incidente) ? null : (incidente.gravedad || null),
                danoMayor: null,
                granSusto: null,
                clasificadoPor: incidente.reportadoPor || null,
                clasificadoEn: incidente.createdAt || null,
                origen: 'reporte',
            };
        const triaje = {
            tipo: datos.tipo,
            clasificacion,
            gravedad: esHallazgoNuevo ? null : datos.gravedad,
            danoMayor: esIncidentePeligroso ? datos.danoMayor : null,
            granSusto: esIncidentePeligroso ? datos.granSusto : null,
            clasificadoPor: personaId,
            clasificadoEn: ahora,
            anteriores: [...(incidente.triaje?.anteriores || []), anterior].slice(-20),
        };

        const campos = {
            tipo: datos.tipo,
            clasificacion,
            altoPotencial: esIncidentePeligroso && (datos.danoMayor === true || datos.granSusto === true),
            triaje,
        };
        if (!esHallazgoNuevo) campos.gravedad = datos.gravedad;
        if (!esHallazgoNuevo || !esHallazgo(incidente)) campos.fueIncidente = true;
        const quitar = esHallazgoNuevo && !esHallazgo(incidente) && incidente.gravedad !== undefined ? ['gravedad'] : [];
        if (!esHallazgoNuevo && incidente.estado === 'reportado') campos.estado = 'en_investigacion';
        if (esHallazgoNuevo) {
            const gobernanza = { ...(incidente.gobernanza || {
                responsableId: null, responsableNombre: null, plazoRespuestaISO: null,
                estadoCierre: 'abierto', verificadoPor: null, fechaVerificacion: null, comentarioCierre: null,
            }) };
            if (gobernanza.estadoCierre === 'abierto') gobernanza.estadoCierre = 'en_proceso';
            if (datos.responsableId) {
                gobernanza.responsableId = datos.responsableId;
                gobernanza.responsableNombre = datos.responsableNombre || null;
            }
            if (datos.plazoRespuestaISO) gobernanza.plazoRespuestaISO = datos.plazoRespuestaISO;
            campos.gobernanza = gobernanza;
        }

        console.log('[TRIAJE] incidente', incidente.incidentId, '| tipo', datos.tipo, '| altoPotencial', campos.altoPotencial);
        if (!afectado) return this.actualizarCaso(incidente, campos, quitar);

        const trabajador = {
            nombre: `${afectado.nombre || ''} ${afectado.apellido || ''}`.trim(),
            rut: afectado.rut || '',
            genero: afectado.genero || '',
            cargo: afectado.cargo || '',
        };
        campos.trabajadorNombre = trabajador.nombre;
        campos.afectadoRutHmac = validateRut(trabajador.rut).valid ? await hmacRut(trabajador.rut) : null;
        const previa = await leerTraza(this.incidentsTable, 'incidentId', incidente.incidentId);
        const actualizado = await this.actualizarCaso(incidente, campos, quitar);
        await guardarTraza(this.incidentsTable, 'incidentId', incidente.incidentId, {
            trabajador,
            reporteFlash: previa?.reporteFlash ?? incidente.reporteFlash ?? null,
        });
        return actualizado;
    }

    async reclasificarComoHallazgo(incidente, { tipo, motivo }, personaId) {
        const ahora = new Date().toISOString();
        const { anteriores: _historial, ...triajePrevio } = incidente.triaje || {};
        const anterior = incidente.triaje
            ? triajePrevio
            : {
                tipo: incidente.tipo,
                clasificacion: incidente.clasificacion || null,
                gravedad: incidente.gravedad || null,
                danoMayor: null,
                granSusto: null,
                clasificadoPor: incidente.reportadoPor || null,
                clasificadoEn: incidente.createdAt || null,
                origen: 'reporte',
            };
        const campos = {
            tipo,
            clasificacion: 'hallazgo',
            altoPotencial: false,
            estado: 'cerrado',
            triaje: {
                tipo,
                clasificacion: 'hallazgo',
                gravedad: null,
                danoMayor: null,
                granSusto: null,
                clasificadoPor: personaId,
                clasificadoEn: ahora,
                origen: CAUSA_CIERRE_RECLASIFICACION,
                motivo,
                anteriores: [...(incidente.triaje?.anteriores || []), anterior].slice(-20),
            },
            reclasificacion: {
                tipoOriginal: incidente.tipo,
                clasificacionOriginal: incidente.clasificacion || 'incidente',
                gravedadOriginal: incidente.gravedad || null,
                estadoOriginal: incidente.estado || null,
                motivo,
                por: personaId,
                en: ahora,
            },
            gobernanza: {
                responsableId: null, responsableNombre: null, plazoRespuestaISO: null,
                ...(incidente.gobernanza || {}),
                estadoCierre: 'cerrado',
                comentarioCierre: motivo,
                verificadoPor: personaId,
                fechaVerificacion: ahora,
            },
            cierre: { comentario: motivo, cerradoPor: personaId, cerradoEn: ahora, causa: CAUSA_CIERRE_RECLASIFICACION },
        };
        console.log('[RECLASIFICACION] incidente', incidente.incidentId, '| de', incidente.tipo, 'a', tipo, '| por', personaId);
        return this.actualizarCaso(incidente, campos, incidente.gravedad !== undefined ? ['gravedad'] : []);
    }

    async papelera(tenantId) {
        const items = await casosDeLaEmpresa(this.dynamo, this.incidentsTable, tenantId, { eliminados: true });
        return items.sort((a, b) => String(b.eliminado.en).localeCompare(String(a.eliminado.en)));
    }

    async ocultarInformes(incidente, ocultar) {
        const TableName = process.env.DOCUMENTS_TABLE || 'Documents';
        const particiones = [incidente.tenantId, particionDe(incidente.tenantId)];
        const encontrados = new Map(incidente.informeDocumentId ? [[incidente.informeDocumentId, incidente.tenantId]] : []);
        for (const particion of particiones) {
            for (const doc of await consultarPorTenant(this.dynamo, TableName, particion)) {
                if (doc.tipo !== 'INVESTIGACION_ACCIDENTE') continue;
                if (await this.casoDelInforme(doc) === incidente.incidentId) encontrados.set(doc.documentId, particion);
            }
        }
        for (const [documentId, particion] of encontrados) await this.marcarInforme(documentId, particion, ocultar);
    }

    async casoDelInforme(doc) {
        if (doc.incidentId) return doc.incidentId;
        if (!doc.snapshotCifrado) return doc.snapshot?.incidentId || null;
        try {
            return (await descifrarSobre(doc.snapshotCifrado))?.incidentId || null;
        } catch (err) {
            registrarFallo('incidente.informe_ilegible', err, { documentId: doc.documentId });
            throw Object.assign(new Error('No se pudieron revisar los informes del caso. Intenta de nuevo en unos minutos.'), { statusCode: 503 });
        }
    }

    async marcarInforme(documentId, tenantId, ocultar) {
        await this.dynamo.send(new UpdateCommand({
            TableName: process.env.DOCUMENTS_TABLE || 'Documents',
            Key: { documentId },
            ConditionExpression: 'tenantId = :t',
            UpdateExpression: ocultar ? 'SET casoEliminado = :si' : 'REMOVE casoEliminado',
            ExpressionAttributeValues: { ':t': tenantId, ...(ocultar ? { ':si': true } : {}) },
        })).catch((err) => { if (err.name !== 'ConditionalCheckFailedException') throw err; });
    }

    async eliminar(incidente, motivo, personaId) {
        console.log('[PAPELERA] eliminado | incidente', incidente.incidentId, '| por', personaId);
        return this.actualizarCaso(incidente, { eliminado: { en: new Date().toISOString(), por: personaId }, motivoEliminacion: motivo });
    }

    async restaurar(incidente, personaId) {
        console.log('[PAPELERA] restaurado | incidente', incidente.incidentId, '| por', personaId);
        const paso = { ...incidente.eliminado, motivo: incidente.motivoEliminacion, restauradoEn: new Date().toISOString(), restauradoPor: personaId };
        const historialPapelera = [...(incidente.historialPapelera || []), paso].slice(-20);
        return this.actualizarCaso(incidente, { historialPapelera }, ['eliminado', 'motivoEliminacion']);
    }

    async cerrar(incidente, comentarioCierre, personaId, gobernanzaExtra = {}, camposExtra = {}) {
        const ahora = new Date().toISOString();
        const campos = { ...camposExtra, cierre: { comentario: comentarioCierre, cerradoPor: personaId, cerradoEn: ahora, ...(camposExtra.rechazado ? { causa: 'rechazo' } : {}) } };
        if (esHallazgo(incidente)) {
            campos.gobernanza = {
                ...(incidente.gobernanza || {}),
                ...gobernanzaExtra,
                estadoCierre: 'cerrado',
                comentarioCierre,
                verificadoPor: personaId,
                fechaVerificacion: ahora,
            };
        } else {
            campos.estado = 'cerrado';
        }
        console.log('[CIERRE] incidente', incidente.incidentId, '| cerrado por', personaId);
        return this.actualizarCaso(incidente, campos);
    }

    async avisarRechazo(incidente, motivo, personaId) {
        const destinatario = incidente.reportadoPor;
        if (!destinatario || destinatario === personaId) return;
        await conNeutro('incidente.aviso.rechazo', () => this.dynamo.send(new PutCommand({
            TableName: this.inboxTable,
            Item: construirMensaje({
                recipientId: destinatario,
                baseMessageId: uuidv4(),
                now: new Date().toISOString(),
                senderId: 'sistema',
                senderName: 'Sistema de Incidentes',
                senderRol: 'system',
                type: 'alert',
                priority: 'normal',
                subject: 'Tu reporte fue rechazado',
                content: `El hallazgo que reportaste no corresponde y quedó cerrado.\n\nMotivo: ${motivo}`,
                linkedEntity: { type: 'incident', id: incidente.incidentId },
            }),
        })), null, { incidentId: incidente.incidentId, destinatario });
    }

    async reabrir(incidente, motivo, personaId) {
        const ahora = new Date().toISOString();
        const reapertura = { motivo, reabiertoPor: personaId, reabiertoEn: ahora, cierreAnterior: incidente.cierre || null };
        const campos = { reaperturas: [...(incidente.reaperturas || []), reapertura].slice(-20), cierre: null };
        if (esRechazado(incidente)) campos.rechazado = false;
        if (esHallazgo(incidente)) {
            campos.gobernanza = {
                ...(incidente.gobernanza || {}),
                estadoCierre: 'en_proceso',
                verificadoPor: null,
                fechaVerificacion: null,
                comentarioCierre: null,
            };
            if (incidente.estado === 'cerrado') campos.estado = 'en_investigacion';
        } else {
            campos.estado = 'en_investigacion';
        }
        console.log('[REAPERTURA] incidente', incidente.incidentId, '| por', personaId);
        return this.actualizarCaso(incidente, campos);
    }

    prefijoPapeles(tenantId, incidentId) {
        return `tenants/${tenantId}/incidentes/${incidentId}/papeles/`;
    }

    async pedirSubidaPapel({ incidentId, tenantId, tipo, fileType, checksumSha256 }) {
        console.log('[PAPELES] subida solicitada | incidente', incidentId, '| tipo', tipo);
        if (!HUELLA_SHA256.test(String(checksumSha256 || ''))) {
            throw Object.assign(new Error('Falta la huella SHA-256 del archivo. Recarga la página e intenta de nuevo.'), { statusCode: 400 });
        }
        const papelId = uuidv4();
        const s3Key = `${this.prefijoPapeles(tenantId, incidentId)}${tipo}-${papelId}.${EXTENSION_POR_MIME[fileType]}`;
        const command = new PutObjectCommand({
            Bucket: this.incidentEvidenceBucket,
            Key: s3Key,
            ContentType: fileType,
            ChecksumSHA256: checksumSha256,
        });
        const uploadUrl = await urlDeSubida(command, 3600);
        return { uploadUrl, s3Key, papelId };
    }

    async registrarPapel(incidente, { s3Key, tipo, papelId, nombreArchivo, fechaDocumento, personaId }) {
        const previos = Array.isArray(incidente.papeles) ? incidente.papeles : [];
        const yaEsta = previos.find((p) => p.s3Key === s3Key);
        if (yaEsta) return { papel: yaEsta, yaRegistrado: true };

        const cabecera = await this.objetoSubido(s3Key);
        if (!cabecera) {
            throw Object.assign(new Error('No encontramos el archivo subido. Vuelve a subirlo.'), { statusCode: 400 });
        }
        const tipoMime = String(cabecera.ContentType || '').split(';')[0].trim();
        if (!MIME_PAPELES.includes(tipoMime)) {
            throw Object.assign(new Error('El archivo subido no es un PDF ni una imagen válida.'), { statusCode: 400 });
        }
        const tamano = Number(cabecera.ContentLength) || 0;
        if (tamano > MAX_BYTES_PAPEL) {
            throw Object.assign(new Error(`El archivo supera el máximo de ${Math.round(MAX_BYTES_PAPEL / (1024 * 1024))} MB.`), { statusCode: 413 });
        }

        const papel = {
            papelId,
            tipo,
            nombreArchivo,
            tipoMime,
            s3Key,
            subidoPor: personaId,
            subidoEn: new Date().toISOString(),
            fechaDocumento: fechaDocumento || null,
            tamano,
            huella: cabecera.ChecksumSHA256
                ? { alg: 'sha256', valor: cabecera.ChecksumSHA256, versionId: cabecera.VersionId || null }
                : null,
        };
        try {
            const valores = { ':vacia': [], ':nuevo': [papel], ':u': new Date().toISOString() };
            await this.dynamo.send(new UpdateCommand({
                TableName: this.incidentsTable,
                Key: { incidentId: incidente.incidentId },
                UpdateExpression: 'SET papeles = list_append(if_not_exists(papeles, :vacia), :nuevo), updatedAt = :u',
                ConditionExpression: condicionDeLectura(incidente, valores),
                ExpressionAttributeValues: valores,
            }));
        } catch (err) {
            if (err?.name === 'ConditionalCheckFailedException') {
                throw Object.assign(new Error('El reporte cambió mientras se registraba el papel. Intenta de nuevo.'), { statusCode: 409 });
            }
            throw err;
        }
        console.log('[PAPELES] registrado | incidente', incidente.incidentId, '| tipo', tipo, '| papel', papelId);
        return { papel, yaRegistrado: false };
    }

    bucketDelPapel(s3Key) {
        return almacenamiento.bucketDeClave(s3Key);
    }

    async informeFirmado(incidente) {
        const documentId = incidente?.informeDocumentId;
        if (!documentId || incidente.anonimizadoEl) return null;
        const { Item: documento } = await this.dynamo.send(new GetCommand({
            TableName: process.env.DOCUMENTS_TABLE || 'Documents',
            Key: { documentId },
        }));
        const s3Key = documento?.s3Key;
        if (!documento || documento.tenantId !== incidente.tenantId || documento.tipo !== 'INVESTIGACION_ACCIDENTE') return null;
        if (s3Key !== `tenants/${incidente.tenantId}/registros/${incidente.obraId}/investigaciones/${documentId}.html`) return null;
        return {
            papelId: PAPEL_INFORME_FIRMADO,
            tipo: 'informe_investigacion',
            nombreArchivo: 'Informe firmado desde la obra',
            tipoMime: 'text/html',
            s3Key,
            subidoPor: null,
            subidoEn: documento.createdAt || null,
            fechaDocumento: null,
            tamano: null,
            firmado: true,
            documento,
        };
    }

    async anularPapel(incidente, papelId, motivo, personaId) {
        const anulado = { anuladoEn: new Date().toISOString(), anuladoPor: personaId, motivo };
        const papeles = incidente.papeles.map((p) => (p.papelId === papelId ? { ...p, anulado } : p));
        await this.actualizarCaso(incidente, { papeles });
        console.log('[PAPELES] anulado | incidente', incidente.incidentId, '| papel', papelId);
        const { s3Key, huella, ...visible } = papeles.find((p) => p.papelId === papelId);
        return visible;
    }

    async getDocuments(incidente) {
        let firmado = null;
        let informeNoDisponible = false;
        try {
            firmado = await this.informeFirmado(incidente);
        } catch (err) {
            informeNoDisponible = true;
            registrarFallo('incidente.informe_firmado', err, { incidentId: incidente.incidentId });
        }
        const archivos = [...papelesDelCaso(incidente), ...(firmado ? [firmado] : [])].map((p) => {
            const { s3Key, huella, documento, ...visible } = p;
            return { ...visible, contieneSalud: Boolean(p.firmado) || tipoPapelConSalud(p.tipo) };
        });
        const vistas = incidente.anonimizadoEl ? [] : await this.buildEvidencePreviews(incidente.evidencias || []);
        const fotos = vistas.map(({ url }) => ({ url: url || null }));
        return { archivos, fotos, informeNoDisponible };
    }

    async enlaceDePapel(papelDelCaso) {
        const url = await getSignedUrl(s3Client, new GetObjectCommand({
            Bucket: this.bucketDelPapel(papelDelCaso.s3Key),
            Key: papelDelCaso.s3Key,
            ResponseContentDisposition: contentDispositionAdjunto(nombreDeDescarga(papelDelCaso)),
        }), { expiresIn: 900 });
        return { url };
    }

    async personaDelAfectado(tenantId, afectadoRutHmac) {
        if (!tenantId || !afectadoRutHmac) return null;
        const r = await this.dynamo.send(new QueryCommand({
            TableName: this.personasTable,
            IndexName: 'tenantRutHmac-index',
            KeyConditionExpression: 'tenantId = :t AND rutHmac = :h',
            ExpressionAttributeValues: { ':t': tenantId, ':h': afectadoRutHmac },
        }));
        const ficha = (r.Items || []).find((it) => String(it.SK || '').startsWith('PERSONA#'));
        return ficha ? String(ficha.SK).slice('PERSONA#'.length) : null;
    }

    // GET ANALYTICS
    async getAnalytics({ tenantId, obraId, fechaInicio, fechaFin }) {
        fechaFin = fechaFin || new Date().toISOString().split('T')[0];
        let items = (await this.itemsDeLaEmpresa(tenantId)).filter(item => !esRechazado(item));

        if (obraId) items = items.filter(item => item.obraId === obraId);
        if (fechaInicio) items = items.filter(item => item.fecha >= fechaInicio);
        if (fechaFin) items = items.filter(item => item.fecha <= fechaFin);

        const distribucionPorTipo = {
            accidentes: items.filter(i => i.tipo === 'accidente').length,
            incidentes: items.filter(i => i.tipo === 'incidente').length,
            condicionesSubestandar: items.filter(i => i.tipo === 'condicion_subestandar').length
        };
        const accidentes = items.filter(i => i.tipo === 'accidente');
        const distribucionPorGravedad = {
            leve: accidentes.filter(a => a.gravedad === 'leve').length,
            grave: accidentes.filter(a => a.gravedad === 'grave').length,
            fatal: accidentes.filter(a => a.gravedad === 'fatal').length
        };

        const tendencias = [];
        const ahora = new Date();
        for (let i = 5; i >= 0; i--) {
            const mes = new Date(ahora.getFullYear(), ahora.getMonth() - i, 1);
            const mesStr = mes.toISOString().slice(0, 7);
            const itemsMes = items.filter(item => item.fecha && item.fecha.startsWith(mesStr));
            tendencias.push({
                mes: mesStr,
                total: itemsMes.length,
                accidentes: itemsMes.filter(j => j.tipo === 'accidente').length,
                incidentes: itemsMes.filter(j => j.tipo === 'incidente').length
            });
        }

        const centrosMap = {};
        items.forEach(item => {
            const centro = item.centroTrabajo || 'Sin especificar';
            if (!centrosMap[centro]) centrosMap[centro] = { total: 0 };
            centrosMap[centro].total++;
        });

        const porCentroTrabajo = Object.entries(centrosMap).map(([centro, data]) => ({
            centro,
            total: data.total,
            tasa: items.length > 0 ? ((data.total / items.length) * 100).toFixed(2) : 0
        }));

        return {
            periodo: `${fechaInicio || 'inicio'} - ${fechaFin}`,
            distribucionPorTipo,
            distribucionPorGravedad,
            tendencias,
            porCentroTrabajo,
            totalIncidentes: items.length
        };
    }

    // MARK AS VIEWED
    async markAsViewed(id, userId) {
        if (!id || !userId) return;

        console.log(`[MARK_AS_VIEWED] Incident ${id} by user ${userId}`);

        const base = {
            TableName: this.incidentsTable,
            Key: { incidentId: id },
        };
        try {
            try {
                await this.dynamo.send(new UpdateCommand({
                    ...base,
                    UpdateExpression: 'SET viewedBy = list_append(if_not_exists(viewedBy, :vacia), :uno)',
                    ConditionExpression: 'attribute_exists(incidentId) AND (attribute_not_exists(viewedBy) OR NOT contains(viewedBy, :userId))',
                    ExpressionAttributeValues: { ':vacia': [], ':uno': [userId], ':userId': userId }
                }));
            } catch (error) {
                if (error.name === 'ConditionalCheckFailedException') return;
                if (error.name !== 'ValidationException') throw error;
                const { Item } = await this.dynamo.send(new GetCommand({ ...base }));
                if (!Item) return;
                const previos = Item.viewedBy instanceof Set ? [...Item.viewedBy] : (Array.isArray(Item.viewedBy) ? Item.viewedBy : []);
                if (previos.includes(userId)) return;
                await this.dynamo.send(new UpdateCommand({
                    ...base,
                    UpdateExpression: 'SET viewedBy = :lista',
                    ConditionExpression: 'attribute_exists(incidentId)',
                    ExpressionAttributeValues: { ':lista': [...previos, userId] }
                }));
            }
        } catch (error) {
            if (error.name === 'ConditionalCheckFailedException') return;
            console.error('[ERROR] markAsViewed failed:', error);
        }
    }
}

module.exports = { IncidentsRepository, _interno: { codificarRfc5987, contentDispositionAdjunto, nombreDeDescarga } };
