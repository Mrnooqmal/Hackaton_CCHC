/**
 * Catálogo único de permisos (espejo de Frontend/src/permissions.ts).
 *
 * Gobierna la autorización por permiso en los handlers. El rol "admin" siempre
 * tiene todos los permisos. La resolución es dinámica: se calcula desde la
 * definición de rol del tenant en cada login/me.
 */

const { normalizeRol } = require('./utils/validation');
const { rolDeEmpresa } = require('./rolesEmpresa');

const PERMISSIONS = {
    // Obras
    OBRAS_VER: 'obras.ver',
    OBRAS_CREAR: 'obras.crear',
    OBRAS_DETALLE: 'obras.detalle',
    // Eliminar una obra de la plataforma. Aparte de crear y editar porque no se
    // deshace desde la interfaz: por defecto solo el administrador (ningún
    // preset lo trae) y, además del permiso, pide una frase y el PIN de firma.
    OBRAS_ELIMINAR: 'obras.eliminar',
    // Detalle de obra
    OBRA_ASIGNAR_TRABAJADORES: 'obra.asignar_trabajadores',
    OBRA_SUBIR_DOCUMENTOS: 'obra.subir_documentos',
    OBRA_FIRMA_ASISTIDA: 'obra.firma_asistida',
    // Personas
    PERSONAS_VER: 'personas.ver',
    PERSONAS_CREAR: 'personas.crear',
    PERSONAS_DETALLE: 'personas.detalle',
    // Detalle de persona
    PERSONA_EXPORTAR: 'persona.exportar',
    PERSONA_ONBOARDING: 'persona.onboarding',
    PERSONA_EPP: 'persona.epp',
    PERSONA_VIGILANCIA_SALUD: 'persona.vigilancia_salud',
    PERSONA_DESVINCULAR: 'persona.desvincular',
    // Restablecer el PIN de firma de otra persona (lo borra para que configure
    // uno nuevo). Permiso propio porque quien lo tiene puede dejar a cualquiera
    // sin poder firmar, y es la mitad de poner un PIN que la persona no eligió
    // sola. Por defecto solo el administrador; ninguno de los presets lo trae.
    PERSONA_RESTABLECER_PIN: 'persona.restablecer_pin',
    PERSONA_ACTIVAR_ACCESO: 'persona.activar_acceso',
    // Repositorio
    REPOSITORIO_VER: 'repositorio.ver',
    REPOSITORIO_SUBIR: 'repositorio.subir',
    // Firma electrónica
    FIRMAS_CREAR: 'firmas.crear',
    // Incidentes
    INCIDENTES_ESTADISTICAS: 'incidentes.estadisticas',
    INCIDENTES_HISTORIAL: 'incidentes.historial',
    INCIDENTES_REPORTAR: 'incidentes.reportar',
    INCIDENTES_CALIFICAR_ACCIDENTE: 'incidentes.calificar_accidente',
    INCIDENTES_ELIMINAR: 'incidentes.eliminar',
    // Encuestas
    ENCUESTAS_CREAR: 'encuestas.crear',
    // Aparte de crear porque no se deshace desde la interfaz y afecta a quienes
    // ya respondieron: por defecto solo el administrador; se puede delegar.
    ENCUESTAS_ELIMINAR: 'encuestas.eliminar',
    // Actividades
    ACTIVIDADES_VER: 'actividades.ver',
    ACTIVIDADES_CREAR: 'actividades.crear',
    // Armar el esqueleto de planificación mensual (genera borradores por rango).
    // Delegable por tenant a otros roles (ej. Comité Paritario) desde Mi Empresa.
    ACTIVIDADES_PLANIFICAR: 'actividades.planificar',
    // Cargos de onboarding (catálogo de cargos + kits DS44, nivel empresa)
    CARGOS_GESTIONAR: 'cargos.gestionar',
    // Mi Empresa (configuración de la empresa: roles, cargos e identidad)
    EMPRESA_VER: 'empresa.ver',
    EMPRESA_ROLES: 'empresa.roles',
    EMPRESA_CARGOS: 'empresa.cargos',
    EMPRESA_EPP: 'empresa.epp',
    EMPRESA_IDENTIDAD: 'empresa.identidad',
    // Encender o apagar la Ficha Básica de Salud. Permiso propio, y no uno de
    // los que ya existían: decidir recolectar datos de salud de todo el
    // plantel no es lo mismo que cambiar el logo ni que editar roles. Por
    // defecto solo lo tiene el administrador; se puede delegar.
    EMPRESA_FICHA_SALUD: 'empresa.ficha_salud',
    // Derechos de los titulares (Ley 21.719): registrar solicitudes, bloquear,
    // prorrogar y responder. Quien lo tiene ve qué pidió cada persona y decide
    // sobre sus datos: por defecto solo el administrador; se puede delegar (por
    // ejemplo, a Recursos Humanos).
    EMPRESA_DERECHOS_TITULARES: 'empresa.derechos_titulares',
    // Aprobar y ejecutar lotes de supresión de datos personales (lib/gobernanza/lotes.js).
    // Aparte del anterior: registrar solicitudes no es lo mismo que borrar sin
    // vuelta atrás. Aprobar y ejecutar un mismo lote exige dos personas distintas.
    EMPRESA_SUPRESION_DATOS: 'empresa.supresion_datos',
    // Consultar el registro de auditoría de la empresa (lib/gobernanza/auditoria.js):
    // quién hizo qué sobre los datos personales, ingresos fallidos y alertas.
    // Leerlo es ver la actividad de todo el personal: por defecto solo el
    // administrador; se puede delegar (por ejemplo, a quien responde por la
    // seguridad de la información). Cada consulta queda, a su vez, registrada.
    EMPRESA_AUDITORIA: 'empresa.auditoria',
};

const ALL_PERMISSION_KEYS = Object.values(PERMISSIONS);

const DEFAULT_ROLE_PRESETS = {
    admin: ALL_PERMISSION_KEYS,
    jefe_obra: [
        PERMISSIONS.OBRAS_VER, PERMISSIONS.OBRAS_CREAR, PERMISSIONS.OBRAS_DETALLE,
        PERMISSIONS.OBRA_ASIGNAR_TRABAJADORES, PERMISSIONS.OBRA_SUBIR_DOCUMENTOS, PERMISSIONS.OBRA_FIRMA_ASISTIDA,
        PERMISSIONS.PERSONAS_VER, PERMISSIONS.PERSONAS_CREAR, PERMISSIONS.PERSONAS_DETALLE,
        PERMISSIONS.PERSONA_EXPORTAR, PERMISSIONS.PERSONA_ONBOARDING, PERMISSIONS.PERSONA_EPP, PERMISSIONS.PERSONA_VIGILANCIA_SALUD,
        PERMISSIONS.PERSONA_DESVINCULAR,
        PERMISSIONS.REPOSITORIO_VER, PERMISSIONS.REPOSITORIO_SUBIR,
        PERMISSIONS.FIRMAS_CREAR,
        PERMISSIONS.INCIDENTES_ESTADISTICAS, PERMISSIONS.INCIDENTES_HISTORIAL, PERMISSIONS.INCIDENTES_REPORTAR,
        PERMISSIONS.INCIDENTES_CALIFICAR_ACCIDENTE,
        PERMISSIONS.ENCUESTAS_CREAR,
        PERMISSIONS.ACTIVIDADES_VER, PERMISSIONS.ACTIVIDADES_CREAR, PERMISSIONS.ACTIVIDADES_PLANIFICAR,
        PERMISSIONS.CARGOS_GESTIONAR, PERMISSIONS.EMPRESA_EPP,
    ],
    prevencionista: [
        PERMISSIONS.OBRAS_VER, PERMISSIONS.OBRAS_DETALLE,
        PERMISSIONS.OBRA_SUBIR_DOCUMENTOS, PERMISSIONS.OBRA_FIRMA_ASISTIDA,
        PERMISSIONS.PERSONAS_VER, PERMISSIONS.PERSONAS_DETALLE,
        PERMISSIONS.PERSONA_ONBOARDING, PERMISSIONS.PERSONA_EPP, PERMISSIONS.PERSONA_VIGILANCIA_SALUD,
        PERMISSIONS.PERSONA_ACTIVAR_ACCESO,
        PERMISSIONS.REPOSITORIO_VER, PERMISSIONS.REPOSITORIO_SUBIR,
        PERMISSIONS.FIRMAS_CREAR,
        PERMISSIONS.INCIDENTES_ESTADISTICAS, PERMISSIONS.INCIDENTES_HISTORIAL, PERMISSIONS.INCIDENTES_REPORTAR,
        PERMISSIONS.INCIDENTES_CALIFICAR_ACCIDENTE, PERMISSIONS.INCIDENTES_ELIMINAR,
        PERMISSIONS.ENCUESTAS_CREAR,
        PERMISSIONS.ACTIVIDADES_VER, PERMISSIONS.ACTIVIDADES_CREAR, PERMISSIONS.ACTIVIDADES_PLANIFICAR,
        // El prevencionista es quien responde por los respaldos DS44 del EPP.
        PERMISSIONS.EMPRESA_EPP,
    ],
    supervisor: [
        PERMISSIONS.OBRAS_VER, PERMISSIONS.OBRAS_DETALLE,
        PERMISSIONS.OBRA_ASIGNAR_TRABAJADORES, PERMISSIONS.OBRA_FIRMA_ASISTIDA,
        PERMISSIONS.PERSONAS_VER, PERMISSIONS.PERSONAS_DETALLE,
        PERMISSIONS.REPOSITORIO_VER,
        PERMISSIONS.FIRMAS_CREAR,
        PERMISSIONS.INCIDENTES_ESTADISTICAS, PERMISSIONS.INCIDENTES_HISTORIAL, PERMISSIONS.INCIDENTES_REPORTAR,
        // El supervisor puede crear sus propias actividades (trabaja solo o tiene
        // tareas adicionales no asignadas por la planificación).
        PERMISSIONS.ACTIVIDADES_VER, PERMISSIONS.ACTIVIDADES_CREAR,
    ],
    // Colaborador/trabajador: acceso mínimo para VER y firmar lo que se les asigna.
    // Documentos, encuestas y "mis firmas" no requieren permiso.
    // Las páginas filtran a solo sus ítems asignados; firmar lo asignado no requiere
    // un permiso aparte.
    colaborador: [
        PERMISSIONS.ACTIVIDADES_VER,
    ],
    trabajador: [
        PERMISSIONS.ACTIVIDADES_VER,
    ],
};

/**
 * Resuelve los permisos efectivos de una persona según la definición de rol
 * del tenant. Admin → todos. Fallback a presets por defecto.
 * @param {{rol?: string}} persona
 * @param {{roles?: Array<{id?: string, nombre?: string, permisos?: string[]}>}} tenant
 * @returns {string[]}
 */
const resolvePersonaPermisos = (persona, tenant) => {
    if (!persona) return [];
    const normRol = normalizeRol(persona.rol);
    if (normRol === 'admin') return [...ALL_PERMISSION_KEYS];

    const preset = DEFAULT_ROLE_PRESETS[normRol] || [];
    const role = rolDeEmpresa(persona.rol, tenant);
    if (role && Array.isArray(role.permisos)) {
        // Para colaborador/trabajador se garantiza el MÍNIMO de acceso (ver/firmar lo
        // asignado) uniéndolo con el preset, aunque el rol guardado venga con permisos
        // vacíos de tenants creados antes (no requiere migración de datos).
        if (normRol === 'colaborador' || normRol === 'trabajador') {
            return [...new Set([...role.permisos, ...preset])];
        }
        return role.permisos;
    }

    return preset;
};

/**
 * Verifica si una persona tiene un permiso dado dentro de su tenant.
 * @returns {boolean}
 */
const personaPuede = (persona, tenant, permKey) => {
    if (!persona) return false;
    if (normalizeRol(persona.rol) === 'admin') return true;
    return resolvePersonaPermisos(persona, tenant).includes(permKey);
};

module.exports = {
    PERMISSIONS,
    ALL_PERMISSION_KEYS,
    DEFAULT_ROLE_PRESETS,
    resolvePersonaPermisos,
    personaPuede,
};
