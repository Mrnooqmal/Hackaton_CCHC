const { conNeutro, registrarFallo } = require('../degradacion');
const { TenantService } = require('../services/TenantService');

async function tenantParaPermisos(tenantId, etiqueta = 'permisos.roles') {
    if (!tenantId) return null;
    const tenant = await conNeutro(etiqueta, () => new TenantService().getById(tenantId), null, { tenantId });
    return tenant ? tenant.toSafeFormat() : null;
}

async function tenantParaPermisosEstricto(tenantId) {
    let tenant;
    try {
        tenant = await new TenantService().getById(tenantId);
    } catch (err) {
        registrarFallo('permisos.roles.estricto', err, { tenantId });
        throw Object.assign(new Error('No pudimos comprobar los permisos de la empresa. Intenta de nuevo.'), { statusCode: 503 });
    }
    return tenant ? tenant.toSafeFormat() : null;
}

module.exports = { tenantParaPermisos, tenantParaPermisosEstricto };
