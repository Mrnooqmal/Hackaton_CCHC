const { PERMISSIONS } = require('../../lib/permissions');
const { sesionPuede } = require('../../lib/auth/sesion');
const { reconfirmarContrasena } = require('../../lib/auth/reconfirmarContrasena');
const { PersonaService } = require('../../lib/services/PersonaService');
const { vigente } = require('../../lib/incidentes-lectura');
const { normalizeRol } = require('../../lib/utils/validation');
const auditoria = require('../../lib/gobernanza/auditoria');
const { MIN_MOTIVO_RECLASIFICACION, MAX_MOTIVO_RECLASIFICACION, reservadoAlAdministrador } = require('../../lib/casos');

const SIN_PERMISO = 'La papelera requiere el permiso de eliminar incidentes y el de ver el historial.';
const RESERVADO = 'Un accidente grave o fatal, o un caso con DIAT, solo lo puede eliminar o restaurar el administrador de la empresa.';

const puedeUsarPapelera = (sesion) => sesionPuede(sesion, PERMISSIONS.INCIDENTES_ELIMINAR)
    && sesionPuede(sesion, PERMISSIONS.INCIDENTES_HISTORIAL);

const reservado = (incidente, sesion) => Boolean(reservadoAlAdministrador(incidente)) && normalizeRol(sesion.rol) !== 'admin';

const restriccionParaRestaurar = (incidente, sesion) => {
    if (incidente.anonimizadoEl) return 'anonimizado';
    return reservado(incidente, sesion) ? 'reservado' : null;
};

const enPapelera = (incidente, sesion) => {
    const { incidentId, fecha, tipo, clasificacion, gravedad, obraId, descripcion, estado, eliminado, motivoEliminacion } = incidente;
    return {
        incidentId, fecha, tipo, clasificacion, gravedad, obraId, descripcion, estado, eliminado, motivoEliminacion,
        restriccion: restriccionParaRestaurar(incidente, sesion),
    };
};

function crearPapelera({
    repo, sesionDe, parseBody, incidenteDelTenant, rechazoParaGestionar, rechazoSiAnonimizado,
    respuesta, sinPermiso, solicitudInvalida, noEncontrado, errorResponse,
}) {
    const personaService = new PersonaService();

    const registrar = (operacion, incidente, request, sesion, detalle) => auditoria.registrar({
        tenantId: sesion.tenantId,
        operacion,
        actor: { id: sesion.personaId, tipo: 'persona', rol: sesion.rol },
        origen: auditoria.origenDe(request.event),
        recurso: { tipo: 'incidente', id: incidente.incidentId },
        detalle,
    });

    const conSesionDe = (atender) => async (request) => {
        try {
            const ses = sesionDe(request);
            if (!ses.ok) return ses.respuesta;
            return await atender(request, ses.sesion);
        } catch (err) {
            return errorResponse(err);
        }
    };

    const getPapelera = conSesionDe(async (request, sesion) => {
        if (!puedeUsarPapelera(sesion)) return sinPermiso(SIN_PERMISO);
        const items = await repo.papelera(sesion.tenantId);
        return respuesta({ success: true, data: { incidents: items.map((i) => enPapelera(i, sesion)) } });
    });

    const eliminar = conSesionDe(async (request, sesion) => {
        const incidente = await incidenteDelTenant(request.params.id, sesion);
        const rechazo = rechazoParaGestionar(incidente, sesion, PERMISSIONS.INCIDENTES_ELIMINAR, 'No tienes permiso para eliminar incidentes.');
        if (rechazo) return rechazo;
        if (!puedeUsarPapelera(sesion)) return sinPermiso(SIN_PERMISO);

        const body = parseBody(request.event);
        const motivo = typeof body.motivo === 'string' ? body.motivo.trim() : '';
        if (motivo.length < MIN_MOTIVO_RECLASIFICACION) {
            return solicitudInvalida(`El motivo de la eliminación es obligatorio (al menos ${MIN_MOTIVO_RECLASIFICACION} caracteres).`);
        }
        if (motivo.length > MAX_MOTIVO_RECLASIFICACION) {
            return solicitudInvalida(`El motivo admite hasta ${MAX_MOTIVO_RECLASIFICACION} caracteres.`);
        }
        if (reservado(incidente, sesion)) return sinPermiso(RESERVADO);
        if (!body.password || typeof body.password !== 'string') {
            return solicitudInvalida('Escribe tu contraseña para confirmar la eliminación.');
        }
        const persona = await personaService.getById(sesion.personaId);
        const valida = await reconfirmarContrasena({ event: request.event, sesion, persona, password: body.password, motivo: 'eliminar_incidente' });
        if (!valida) return sinPermiso('La contraseña no es correcta.');

        await repo.eliminar(incidente, motivo, sesion.personaId);
        await registrar('caso.eliminacion', incidente, request, sesion, {
            tipo: incidente.tipo || null, gravedad: incidente.gravedad || null, reservado: reservadoAlAdministrador(incidente),
        });
        return respuesta({ success: true, message: 'Caso enviado a la papelera.' });
    });

    const restaurar = conSesionDe(async (request, sesion) => {
        if (!puedeUsarPapelera(sesion)) return sinPermiso(SIN_PERMISO);
        const incidente = await repo.getItem(request.params.id);
        if (!incidente || incidente.tenantId !== sesion.tenantId || vigente(incidente)) return noEncontrado();
        const anonimizado = rechazoSiAnonimizado(incidente);
        if (anonimizado) return anonimizado;
        if (reservado(incidente, sesion)) return sinPermiso(RESERVADO);

        await repo.restaurar(incidente);
        await registrar('caso.restauracion', incidente, request, sesion, { tipo: incidente.tipo || null });
        return respuesta({ success: true, message: 'Caso restaurado.' });
    });

    return { getPapelera, eliminar, restaurar };
}

module.exports = { crearPapelera, puedeUsarPapelera };
