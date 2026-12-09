const { normalizeRol } = require('./utils/validation');
const { personaDeLaEmpresa } = require('./auth/pertenencia');
const { tenantParaPermisos } = require('./auth/permisos-empresa');

const TIPOS_DE_ROL = new Set(['admin', 'jefe_obra', 'prevencionista', 'supervisor', 'trabajador']);

const tipoDeRol = (item, tenant) => {
    const rol = normalizeRol(item.rol);
    if (rol === 'admin') return 'admin';
    const roles = Array.isArray(tenant?.roles) ? tenant.roles : [];
    const def = roles.find((r) => r.id === item.rol || r.id === rol || normalizeRol(r.nombre) === rol);
    if (def?.tipo) return def.tipo;
    return TIPOS_DE_ROL.has(rol) ? rol : null;
};

const obrasPermitidas = async (sesion) => {
    if (normalizeRol(sesion?.rol) === 'admin') return null;
    const persona = await personaDeLaEmpresa(sesion?.personaId, sesion);
    if (!persona) return new Set();
    const tenant = await tenantParaPermisos(sesion.tenantId, 'incidente.alcance.roles');
    if (tipoDeRol(persona, tenant) === 'admin') return null;
    return new Set(persona.obraIds || []);
};

const enAlcance = (obras, obraId) => obras === null || (Boolean(obraId) && obras.has(obraId));

module.exports = { tipoDeRol, obrasPermitidas, enAlcance };
