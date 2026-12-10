const { normalizeRol } = require('./utils/validation');

const rolesDe = (tenant) => (Array.isArray(tenant?.roles) ? tenant.roles : []);

const rolDeEmpresa = (rol, tenant) => {
    if (!rol || typeof rol !== 'string') return null;
    const roles = rolesDe(tenant);
    const exacto = roles.find((r) => r.id === rol);
    if (exacto) return exacto;
    const norm = normalizeRol(rol);
    return roles.find((r) => normalizeRol(r.nombre) === norm) || roles.find((r) => r.id === norm) || null;
};

const idDeRol = (rol, tenant) => {
    if (typeof rol !== 'string') return rol;
    if (normalizeRol(rol) === 'admin') return 'admin';
    return rolDeEmpresa(rol, tenant)?.id || rol;
};

module.exports = { rolDeEmpresa, idDeRol };
