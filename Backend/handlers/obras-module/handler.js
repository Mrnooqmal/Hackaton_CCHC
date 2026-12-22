/**
 * Obras Module - Handler
 * 
 * Router para endpoints de gestión de obras/proyectos.
 */
const { ObraService } = require('../../lib/services/ObraService');
const { RegistroService } = require('../../lib/services/RegistroService');
const { vigente: estaDisponible } = require('../../lib/incidentes-lectura');
const { IncidentsRepository } = require('../incidents-module/incidents.repository');
const { TenantService } = require('../../lib/services/TenantService');
const { PERMISSIONS } = require('../../lib/permissions');
const { success, error, created, cors } = require('../../lib/utils/response');
const auditoria = require('../../lib/gobernanza/auditoria');
const { tenantIdDeSesion, conSesion, sesionPuede } = require('../../lib/auth/sesion');
const { conNeutro } = require('../../lib/degradacion');
const { evaluarCierre } = require('../../lib/casos-servidor');
const { nombradorDeCargos } = require('../../lib/ds44');
const { PERMISO_CLASIFICAR, esHallazgo } = require('../../lib/casos');
const { conAuditoriaSalud, anotarAccesoSalud, TIPOS: TIPOS_ACCESO_SALUD } = require('../../lib/gobernanza/auditoriaSalud');

const ESTADO_POR_ERROR_DE_PIN = {
    PIN_ACTUAL_REQUERIDO: 400,
    // No 401: el cliente lo leería como sesión vencida.
    PIN_ACTUAL_INCORRECTO: 400,
    PIN_NO_CONFIGURADO: 409,
    PIN_BLOQUEADO: 423,
};

/** La frase que hay que escribir para eliminar. Espejo de EliminarObraModal.tsx. */
const fraseParaEliminar = (nombre) => `Confirmo que deseo eliminar la obra ${nombre}`;
const mismaFrase = (a, b) => {
    const limpia = (t) => String(t ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
    return limpia(a) === limpia(b);
};

const respuestaErrorDeFirma = (firmaErr) => {
    if (firmaErr.codigo === 'PIN_BLOQUEADO') return error(firmaErr.message, 423);
    if (firmaErr.message === 'Validación de PIN fallida') return error('PIN incorrecto', 400);
    if (firmaErr.codigo === 'PERSONA_DESVINCULADA') return error(firmaErr.message, 403);
    if (firmaErr.codigo === 'TRATAMIENTO_BLOQUEADO' || firmaErr.message.startsWith('Persona no está habilitada')) return error(firmaErr.message, 409);
    throw firmaErr;
};

const MAX_INTENTOS_CIERRE = 3;

const respuestaDeCierreRechazado = (estado, mensaje, pendientes) => ({
    ...error(mensaje, estado),
    body: JSON.stringify({ success: false, error: mensaje, ...(pendientes ? { pendientes } : {}) }),
});

const cerrarYEnlazarInforme = async ({ incident, comentarioCierre, comentario, personaId, camposInforme }) => {
    const sinVincular = 'El informe firmado quedó en el repositorio de documentos, sin vincular al caso.';
    let actual = incident;
    let vigente = comentario;
    for (let intento = 1; intento <= MAX_INTENTOS_CIERRE; intento++) {
        try {
            await incidentsRepo.cerrar(actual, vigente, personaId, {}, camposInforme);
            return null;
        } catch (err) {
            if (err.statusCode !== 409) throw err;
        }
        if (intento === MAX_INTENTOS_CIERRE) break;
        actual = await incidentsRepo.getItem(incident.incidentId);
        // Eliminado mientras se firmaba: el informe recién escrito se oculta con el caso.
        if (actual && !estaDisponible(actual)) {
            await incidentsRepo.marcarInforme(camposInforme.informeDocumentId, incident.tenantId, true);
        }
        if (!actual || !estaDisponible(actual) || actual.tenantId !== incident.tenantId || actual.obraId !== incident.obraId) {
            return respuestaDeCierreRechazado(409, `El caso cambió mientras se firmaba el informe y no se cerró. ${sinVincular}`);
        }
        const veredicto = evaluarCierre(actual, comentarioCierre, { conInforme: true });
        if (veredicto.error) {
            return respuestaDeCierreRechazado(
                veredicto.estado,
                `El caso cambió mientras se firmaba el informe y no se cerró. ${veredicto.error} ${sinVincular}`,
                veredicto.pendientes,
            );
        }
        vigente = veredicto.comentario;
    }
    return respuestaDeCierreRechazado(409, `El caso se está editando y no se pudo cerrar. ${sinVincular}`);
};

const obraService = new ObraService();
const registroService = new RegistroService();
const incidentsRepo = new IncidentsRepository();
const tenantService = new TenantService();

// Envuelto en conAuditoriaSalud: el expediente y el Registro AT/EP entregan
// protocolos y aptitud laboral de terceros, así que su acceso tiene que quedar
// registrado (D-18). Si la auditoría no se puede escribir, no se entrega.
module.exports.obrasHandler = conAuditoriaSalud(async (event) => {
    const method = event.requestContext?.http?.method || event.httpMethod;
    const path = (event.rawPath || event.path || event.requestContext?.http?.path || '').split('?')[0];
    const pathParts = path.split('/').filter(Boolean);
    const obrasIndex = pathParts.indexOf('obras');
    const obraId = obrasIndex !== -1 ? pathParts[obrasIndex + 1] || null : null;
    const action = obrasIndex !== -1 ? pathParts[obrasIndex + 2] || null : null;
    const subAction = obrasIndex !== -1 ? pathParts[obrasIndex + 3] || null : null;
    const subSubAction = obrasIndex !== -1 ? pathParts[obrasIndex + 4] || null : null;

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

    // Quién pregunta, y qué puede hacer.
    const sesionRes = conSesion(event);
    const sesion = sesionRes.ok ? sesionRes.sesion : null;
    const puede = (permiso) => sesionPuede(sesion, permiso);
    // Crear, editar y avanzar de fase son la misma potestad sobre la obra.
    const puedeGestionarObras = () => puede(PERMISSIONS.OBRAS_CREAR);
    // El expediente, el consolidado CHECK y las medidas correctivas traen
    // incidentes con sus afectados, investigaciones y entregas por persona: son
    // de la pantalla de detalle de la obra (`obras.detalle`). Solo exigían
    // sesión (fila 7.5, 8 de noviembre de 2026).
    const puedeVerDetalleObra = () => puede(PERMISSIONS.OBRAS_DETALLE);

    // Obra de ESTA empresa, o null.
    //
    // `ObraService.getById` resuelve por el índice global `obraId-index`: con el
    // id a mano devolvía la obra de cualquier empresa, y las escrituras usan el
    // `tenantId` de la sesión como clave, así que sin esta comprobación una
    // actualización sobre una obra ajena creaba un registro fantasma en la
    // empresa propia. 404, no 403: la existencia tampoco se informa.
    const obraDelTenant = async (id) => {
        if (!id || !tenantId) return null;
        const obra = await conNeutro('obra.pertenencia', () => obraService.getById(id), null);
        return obra && obra.tenantId === tenantId ? obra : null;
    };

    try {
        // CORS preflight
        if (method === 'OPTIONS') return cors();

        // POST /obras — Crear obra
        if (method === 'POST' && !obraId) {
            if (!sesion) return sesionRes.respuesta;
            const body = JSON.parse(event.body || '{}');

            // El permiso se exige SIEMPRE: antes solo se comprobaba si el cuerpo
            // traía `creadorId`, así que omitirlo era saltárselo.
            if (!puedeGestionarObras()) {
                return error('No tienes permiso para crear obras', 403);
            }

            if (body.fechaInicio === undefined || body.fechaInicio === null || String(body.fechaInicio).trim() === '') {
                return error('La fecha de inicio de la obra es obligatoria.', 400);
            }

            const obra = await obraService.crear(tenantId, body);
            return created({
                message: 'Obra creada exitosamente',
                obra: obra.toSafeFormat()
            });
        }

        // GET /obras — Listar obras del tenant
        if (method === 'GET' && !obraId) {
            if (!sesion) return sesionRes.respuesta;
            const obras = await obraService.listByTenant(tenantId);
            return success({
                total: obras.length,
                obras: obras.map(o => o.toSafeFormat())
            });
        }

        // GET /obras/{id} — Detalle de obra
        if (method === 'GET' && obraId && !action) {
            if (!sesion) return sesionRes.respuesta;
            const obra = await obraDelTenant(obraId);
            if (!obra) return error('Obra no encontrada', 404);
            return success(obra.toSafeFormat());
        }

        // PUT /obras/{id} — Actualizar obra
        if (method === 'PUT' && obraId && !action) {
            if (!sesion) return sesionRes.respuesta;
            if (!puedeGestionarObras()) return error('No tienes permiso para editar obras', 403);
            if (!await obraDelTenant(obraId)) return error('Obra no encontrada', 404);
            const body = JSON.parse(event.body || '{}');
            const obra = await obraService.actualizar(tenantId, obraId, body);
            let asignacion;
            if (body.plantillasOnboarding !== undefined) {
                try {
                    const { syncPlantillasObra } = require('../personas-module/handler');
                    asignacion = await syncPlantillasObra({ tenantId, obra });
                } catch (e) {
                    console.error(`Asignación por plantillas de obra ${obraId}:`, e.message);
                    asignacion = { error: true };
                }
            }
            return success({
                message: 'Obra actualizada',
                obra: obra.toSafeFormat(),
                ...(asignacion ? { asignacion } : {}),
            });
        }

        // POST /obras/{id}/eliminar — Eliminar la obra de la plataforma.
        //
        // Body: { confirmacion, pin }. La frase y el PIN se comprueban acá y no
        // solo en la pantalla. POST y no DELETE: lleva el PIN en el cuerpo y el
        // cliente no repite los POST por su cuenta.
        if (method === 'POST' && obraId && action === 'eliminar') {
            if (!sesion) return sesionRes.respuesta;
            if (!puede(PERMISSIONS.OBRAS_ELIMINAR)) return error('No tienes permiso para eliminar obras', 403);
            const obra = await obraDelTenant(obraId);
            if (!obra) return error('Obra no encontrada', 404);
            const body = JSON.parse(event.body || '{}');
            if (!mismaFrase(body.confirmacion, fraseParaEliminar(obra.nombre))) {
                return error('La frase de confirmación no coincide con el nombre de la obra.', 400);
            }
            try {
                await obraService.personaService.verificarPinActual(sesion.personaId, body.pin, { personaId: sesion.personaId });
            } catch (err) {
                const estado = ESTADO_POR_ERROR_DE_PIN[err.codigo];
                if (!estado) throw err;
                return error(err.codigo === 'PIN_ACTUAL_INCORRECTO' ? 'PIN incorrecto' : err.message, estado);
            }

            // Primero el equipo y al final la obra: si algo falla a medias, la obra
            // sigue a la vista y basta con repetir. Al revés quedaría gente
            // asignada a una obra que ya no se puede abrir.
            const { retirarEquipoDeObra } = require('../personas-module/handler');
            const personas = await retirarEquipoDeObra({ tenantId, obraId, finalizadaPor: sesion.personaId });
            await obraService.eliminar(tenantId, obraId, sesion.personaId);
            await auditoria.registrar({
                tenantId, operacion: 'admin.obra_eliminada',
                actor: { tipo: 'persona', id: sesion.personaId, rol: sesion.rol },
                recurso: { tipo: 'obra', id: obraId },
                origen: auditoria.origenDe(event),
                detalle: { personas },
            });
            return success({ message: 'Obra eliminada', obraId, personasRetiradas: personas });
        }

        // POST /obras/{id}/avanzar-fase — Avanzar fase constructiva
        if (method === 'POST' && obraId && action === 'avanzar-fase') {
            if (!sesion) return sesionRes.respuesta;
            if (!puedeGestionarObras()) return error('No tienes permiso para avanzar la fase de la obra', 403);
            if (!await obraDelTenant(obraId)) return error('Obra no encontrada', 404);
            const obra = await obraService.avanzarFase(tenantId, obraId);
            return success({
                message: `Fase avanzada a: ${obra.etapaActual}`,
                obra: obra.toSafeFormat()
            });
        }

        // POST /obras/{id}/avanzar-fase-deming — Avanzar fase ciclo Deming (PLAN→HACER→VERIFICAR→ACTUAR)
        if (method === 'POST' && obraId && action === 'avanzar-fase-deming') {
            if (!sesion) return sesionRes.respuesta;
            if (!puedeGestionarObras()) return error('No tienes permiso para avanzar la fase de la obra', 403);
            if (!await obraDelTenant(obraId)) return error('Obra no encontrada', 404);
            const obra = await obraService.avanzarFaseDeming(tenantId, obraId);
            return success({
                message: `Fase Deming avanzada a: ${obra.faseDeming}`,
                obra: obra.toSafeFormat()
            });
        }

        // POST /obras/{id}/registros/at-ep — Generar y firmar Registro AT/EP (Arts. 71-72)
        if (method === 'POST' && obraId && action === 'registros' && subAction === 'at-ep') {
            if (!sesion) return sesionRes.respuesta;
            if (!await obraDelTenant(obraId)) return error('Obra no encontrada', 404);
            const body = JSON.parse(event.body || '{}');

            // Quien firma es quien tiene la sesión, y firma con su PIN.
            //
            // El registro AT/EP es evidencia con validez legal (Arts. 71-72). El
            // cuerpo traía a quién atribuir la firma y admitía `metodo:
            // 'PRESENCIAL'`, que en FirmaService valida siempre: cualquiera podía
            // emitir un registro firmado a nombre de otro.
            if (!body.firmante?.pin) {
                return error('Debes ingresar tu PIN para firmar el registro', 400);
            }
            const firmante = { personaId: sesion.personaId, pin: body.firmante.pin };
            const contexto = {
                ipAddress: event.requestContext?.http?.sourceIp || 'unknown',
                userAgent: event.headers?.['user-agent'] || event.headers?.['User-Agent'] || 'unknown'
            };
            let resultado;
            try {
                resultado = await registroService.generarRegistroATEP({
                    tenantId,
                    obraId,
                    periodo: body.periodo || {},
                    firmante,
                    metodo: 'PIN',
                    masaLaboral: body.masaLaboral,
                    contexto
                });
            } catch (firmaErr) {
                return respuestaErrorDeFirma(firmaErr);
            }
            return created({
                message: 'Registro AT/EP generado y firmado',
                ...resultado
            });
        }

        // GET /obras/{id}/expediente — Expediente consolidado para puesta a
        // disposición de fiscalizadores y del Organismo Administrador (Art. 72 inc. 1).
        // Devuelve el documento HTML imprimible con TODA la información de gestión
        // del riesgo (indicadores, actividades, EPP, MIPER, docs, incidentes, salud).
        if (method === 'GET' && obraId && action === 'expediente') {
            if (!sesion) return sesionRes.respuesta;
            if (!puedeVerDetalleObra()) return error('No tienes permiso para ver el expediente de la obra', 403);
            const q = event.queryStringParameters || {};
            const obra = await obraDelTenant(obraId);
            if (!obra) return error('Obra no encontrada', 404);
            const tenant = await tenantService.getById(tenantId).catch(() => null);
            // El detalle de salud por persona solo va con el permiso de vigilancia
            // (H-15). Sin él se entrega el expediente completo salvo ese detalle,
            // y el documento declara la omisión en vez de simularla.
            const puedeSalud = puede(PERMISSIONS.PERSONA_VIGILANCIA_SALUD);
            const { generadoEn, html, titularesSalud, detalleSaludIncluido } = await registroService.generarExpediente({
                tenantId,
                obraId,
                periodo: { desde: q.desde || null, hasta: q.hasta || null },
                empresaNombre: tenant?.nombre || tenant?.razonSocial || null,
                obraNombre: obra?.nombre || null,
                incluirDetalleSalud: puedeSalud,
            });
            // Entregar salud de terceros deja rastro (D-18). Si no se puede
            // registrar, conAuditoriaSalud corta la respuesta y no se entrega.
            if (detalleSaludIncluido && titularesSalud.length) {
                anotarAccesoSalud({ tipo: TIPOS_ACCESO_SALUD.DOCUMENTO, titulares: titularesSalud });
            }
            if (q.formato === 'json') {
                return success({ generadoEn });
            }
            return {
                statusCode: 200,
                headers: {
                    'Content-Type': 'text/html; charset=utf-8',
                    'Cache-Control': 'no-store',
                    'Access-Control-Allow-Origin': '*',
                    'Content-Disposition': `inline; filename="expediente-prevencion-${obraId}.html"`,
                },
                body: html,
            };
        }

        // GET /obras/{id}/check/consolidado — Read-model consolidado de la Fase CHECK
        if (method === 'GET' && obraId && action === 'check' && subAction === 'consolidado') {
            if (!sesion) return sesionRes.respuesta;
            if (!puedeVerDetalleObra()) return error('No tienes permiso para ver el consolidado de la obra', 403);
            if (!await obraDelTenant(obraId)) return error('Obra no encontrada', 404);
            const { desde, hasta } = event.queryStringParameters || {};
            const consolidado = await registroService.consolidarCheck({
                tenantId,
                obraId,
                periodo: { desde, hasta }
            });
            return success(consolidado);
        }

        // GET /obras/{id}/medidas-correctivas — Read-model de medidas (Art. 71) para ACT
        if (method === 'GET' && obraId && action === 'medidas-correctivas') {
            if (!sesion) return sesionRes.respuesta;
            if (!puedeVerDetalleObra()) return error('No tienes permiso para ver las medidas de la obra', 403);
            if (!await obraDelTenant(obraId)) return error('Obra no encontrada', 404);
            const { estado } = event.queryStringParameters || {};
            const resultado = await incidentsRepo.getMedidasByObra(tenantId, obraId, estado);
            return success(resultado);
        }

        // POST /obras/{id}/investigaciones/{incidentId}/cerrar — Genera y firma el
        // Informe Art. 71 (arbol de causas) y cierra la investigacion del incidente.
        if (method === 'POST' && obraId && action === 'investigaciones' && subAction && subSubAction === 'cerrar') {
            if (!sesion) return sesionRes.respuesta;
            if (!puede(PERMISO_CLASIFICAR)) return error('Solo quien clasifica incidentes puede cerrar el caso', 403);
            if (!await obraDelTenant(obraId)) return error('Obra no encontrada', 404);
            const body = JSON.parse(event.body || '{}');

            // Mismo criterio que el registro AT/EP: el informe del Art. 71 lo firma
            // quien tiene la sesión, con su PIN.
            if (!body.firmante?.pin) {
                return error('Debes ingresar tu PIN para firmar el informe', 400);
            }
            const firmante = { personaId: sesion.personaId, pin: body.firmante.pin };

            const incident = await incidentsRepo.get(subAction);
            // El incidente se comprueba contra la obra Y contra la empresa: con solo
            // lo primero, un incidente de otra empresa con el mismo obraId pasaba.
            if (!incident || !estaDisponible(incident) || (incident.tenantId && incident.tenantId !== tenantId)) {
                return error('Incidente no encontrado', 404);
            }
            if ((incident.obraId || null) !== obraId) return error('El incidente no pertenece a esta obra', 400);
            if (esHallazgo(incident)) {
                return error('Un hallazgo no lleva informe de investigación de accidente. Ciérralo desde el detalle del caso.', 400);
            }

            const comentarioCierre = typeof body.comentarioCierre === 'string' && body.comentarioCierre.trim()
                ? body.comentarioCierre
                : 'Cierre de la investigación con el informe del Art. 71 firmado.';
            const cierre = evaluarCierre(incident, comentarioCierre, { conInforme: true });
            if (cierre.error) return respuestaDeCierreRechazado(cierre.estado, cierre.error, cierre.pendientes);

            const contexto = {
                ipAddress: event.requestContext?.http?.sourceIp || 'unknown',
                userAgent: event.headers?.['user-agent'] || event.headers?.['User-Agent'] || 'unknown'
            };
            // Si el catálogo no se puede leer, no se firma: el cargo quedaría mal escrito para siempre.
            const empresa = await tenantService.getById(tenantId);
            let resultado;
            try {
                resultado = await registroService.generarInformeInvestigacion({
                    tenantId,
                    obraId,
                    incident,
                    firmante,
                    metodo: 'PIN',
                    contexto,
                    nombreCargo: nombradorDeCargos(empresa?.reglas)
                });
            } catch (firmaErr) {
                return respuestaErrorDeFirma(firmaErr);
            }
            if (!resultado.s3Key) {
                return error('No se pudo guardar el archivo del informe, así que el caso no se cerró. Vuelve a firmarlo en unos minutos.', 502);
            }

            const rechazo = await cerrarYEnlazarInforme({
                incident,
                comentarioCierre,
                comentario: cierre.comentario,
                personaId: sesion.personaId,
                camposInforme: { fechaCierre: new Date().toISOString(), informeDocumentId: resultado.documentId },
            });
            if (rechazo) return rechazo;

            return created({
                message: 'Investigación cerrada y informe Art. 71 firmado',
                ...resultado
            });
        }

        return error('Ruta no encontrada', 404);
    } catch (err) {
        console.error('Error in obras handler:', err);
        return error(err.message, err.statusCode === 400 ? 400 : 500);
    }
});
