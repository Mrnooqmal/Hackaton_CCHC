/**
 * Tenants Module - Handler
 *
 * Router para endpoints de gestión de tenants (empresas).
 */
const { plural } = require('../../lib/utils/plural');
const { TenantService } = require('../../lib/services/TenantService');
const { PersonaService } = require('../../lib/services/PersonaService');
const { success, error, created, cors } = require('../../lib/utils/response');
const { buildDefaultCargoCatalog, sanitizeCargoCatalog, catalogoDeCargos, personasPorCargo, nombresDeEliminados } = require('../../lib/ds44');
const { sanitizeCatalogosActividad, resolveCatalogos, PERMISOS_TRABAJO_DEF } = require('../../lib/catalogos-actividad');
const { EppCatalogoService } = require('../../lib/services/EppCatalogoService');
const { PERMISSIONS } = require('../../lib/permissions');
const auditoria = require('../../lib/gobernanza/auditoria');
const { conSesion, sesionPuede } = require('../../lib/auth/sesion');

const { FirmaRepresentanteService } = require('../../lib/services/FirmaRepresentanteService');
const { subirLogoEmpresa, problemaLogo } = require('../../lib/services/LogoEmpresa');
const { problemaNombreEmpresa } = require('../../lib/utils/nombreEmpresa');

const { atenderPapelera } = require('./papelera');

const tenantService = new TenantService();
const personaService = new PersonaService();
const eppCatalogoService = new EppCatalogoService();

/** «Ana Soto, Luis Vera y 3 más». */
const algunosNombres = (personas, max = 3) => {
    const nombres = personas.slice(0, max).map((p) => p.nombre);
    const resto = personas.length - nombres.length;
    if (resto > 0) return `${nombres.join(', ')} y ${resto} más`;
    return nombres.length > 1 ? `${nombres.slice(0, -1).join(', ')} y ${nombres.at(-1)}` : nombres[0];
};

module.exports.tenantsHandler = async (event) => {
    const method = event.requestContext?.http?.method || event.httpMethod;
    const path = event.rawPath || event.path || '';

    // Extraer segmentos: /tenants, /tenants/{id}, /tenants/{id}/action
    const segments = path.replace(/^\/tenants\/?/, '').split('/').filter(Boolean);
    const tenantId = segments[0] || null;
    const action = segments[1] || null;

    const sesionRes = conSesion(event);
    const sesion = sesionRes.ok ? sesionRes.sesion : null;
    const puede = (permiso) => sesionPuede(sesion, permiso);

    /**
     * La empresa del path tiene que ser la de la sesión.
     *
     * Este módulo tomaba el `tenantId` del primer segmento de la ruta y no lo
     * comparaba con nada: con la sesión de una empresa cualquiera se leía y se
     * escribía la configuración de otra —roles y permisos incluidos, que es el
     * control de acceso de esa empresa—, su catálogo de cargos y su EPP. Es la
     * misma fuga lateral ya cerrada en personas, documentos y firmas, y por eso
     * responde igual: 404.
     */
    const empresaAjena = () => tenantId && sesion && tenantId !== sesion.tenantId;

    try {
        // CORS preflight
        if (method === 'OPTIONS') return cors();

        if (!sesion) return sesionRes.respuesta;
        if (tenantId === 'papelera') return atenderPapelera(event, segments.slice(1));
        if (empresaAjena()) return error('Empresa no encontrada', 404);

        // GET /tenants/validate?nombre=...&rutEmpresa=... — Verificar unicidad antes de registrar
        //
        // Servía al formulario público de alta. Ese formulario ya no existe y la
        // comprobación de unicidad la hace `scripts/crear-empresa.js` antes de
        // escribir, así que la consulta se conserva solo CON SESIÓN: sin ella era
        // un oráculo que confirmaba a cualquiera si una empresa está en el sistema.
        if (method === 'GET' && segments[0] === 'validate') {
            const ses = conSesion(event);
            if (!ses.ok) return ses.respuesta;

            const qs = event.queryStringParameters || {};
            const conflictos = {};
            if (qs.nombre) {
                const slug = tenantService._generarSlug(qs.nombre);
                const existente = await tenantService.getBySlug(slug);
                if (existente) conflictos.nombre = `Ya existe una empresa con el nombre "${qs.nombre}"`;
            }
            if (qs.rutEmpresa) {
                const existente = await tenantService.getByRutEmpresa(qs.rutEmpresa);
                if (existente) conflictos.rutEmpresa = `El RUT ${qs.rutEmpresa} ya está registrado`;
            }
            return success({ conflictos, valido: Object.keys(conflictos).length === 0 });
        }

        // POST /tenants/setup — RETIRADO.
        //
        // El alta de empresas dejó de ser un endpoint: la hace el operador con
        // `scripts/crear-empresa.js`, autorizado por IAM y auditado en CloudTrail
        // (ver el comentario en serverless.yml). La ruta pública ya no existe,
        // pero esta rama se elimina igual porque el catch-all `/tenants/{proxy+}`
        // la seguiría alcanzando con cualquier sesión válida: dejarla habría
        // convertido a cualquier usuario de cualquier empresa en creador de
        // empresas.

        // GET /tenants — La empresa de la sesión.
        //
        // Devolvía TODAS las empresas de la plataforma (nombre, RUT, dotación,
        // estado) a cualquier sesión: el listado de la cartera de clientes al
        // alcance de cualquier usuario de cualquier empresa. No existe un rol de
        // plataforma que necesite esa lista desde la API; el operador la consulta
        // con sus credenciales de AWS.
        if (method === 'GET' && !tenantId) {
            const propio = await tenantService.getById(sesion.tenantId);
            return success({
                total: propio ? 1 : 0,
                tenants: propio ? [propio.toSafeFormat()] : [],
            });
        }

        // GET /tenants/{id} — Obtener tenant
        if (method === 'GET' && tenantId && !action) {
            const tenant = await tenantService.getById(tenantId);
            if (!tenant) return error('Tenant no encontrado', 404);
            return success(tenant.toSafeFormat());
        }

        // PUT /tenants/{id} — Actualizar configuración
        if (method === 'PUT' && tenantId && !action) {
            const body = JSON.parse(event.body || '{}');

            // Permiso por campo: `roles` ES el control de acceso de la empresa
            // (quién puede ver la ficha de salud, desvincular gente o firmar), así
            // que no puede compartir puerta con cambiar el logo.
            if (body.roles !== undefined && !puede(PERMISSIONS.EMPRESA_ROLES)) {
                return error('No tienes permiso para modificar los roles de la empresa', 403);
            }
            if (body.preferencias !== undefined && !puede(PERMISSIONS.EMPRESA_IDENTIDAD)) {
                return error('No tienes permiso para modificar la identidad de la empresa', 403);
            }
            // `reglas` por esta ruta son el representante legal y las
            // organizaciones sindicales (Art. 8 inc. 1, Art. 57 inc. 2), que viven
            // en la pestaña Identidad. Cargos y catálogos tienen ruta propia.
            if (body.reglas !== undefined && !puede(PERMISSIONS.EMPRESA_IDENTIDAD)) {
                return error('No tienes permiso para modificar la configuración de la empresa', 403);
            }
            // `settings` gobierna límites y retención: queda solo para el
            // administrador, que los tiene todos.
            if (body.settings !== undefined && !puede(PERMISSIONS.EMPRESA_ROLES)) {
                return error('No tienes permiso para modificar los ajustes de la empresa', 403);
            }
            if (body.nombre !== undefined) {
                const problemaNombre = problemaNombreEmpresa(body.nombre);
                if (problemaNombre) return error(problemaNombre, 400);
            }

            // Las preferencias se mergean con las existentes para no perder campos no
            // enviados (updateConfig reemplaza el objeto completo). Si llega un logo
            // nuevo (data URL en preferencias.logoBase64), se sube a S3 y se persiste
            // como logoKey — igual que en el setup. El base64 nunca toca DynamoDB.
            if (body.preferencias && typeof body.preferencias === 'object') {
                const existing = await tenantService.getById(tenantId);
                if (!existing) return error('Tenant no encontrado', 404);

                const logoBase64 = body.preferencias.logoBase64;
                const logoOscuroBase64 = body.preferencias.logoOscuroBase64;
                for (const logo of [logoBase64, logoOscuroBase64]) {
                    const problema = logo ? problemaLogo(logo) : null;
                    if (problema) return error(problema, 400);
                }
                const incoming = { ...body.preferencias };
                delete incoming.logoBase64;
                delete incoming.logoOscuroBase64;
                for (const campo of ['logoKey', 'logoOscuroKey']) {
                    if (incoming[campo] !== null) delete incoming[campo];
                }

                const merged = { ...(existing.preferencias || {}), ...incoming };
                if (logoBase64) {
                    try {
                        merged.logoKey = await subirLogoEmpresa(logoBase64, tenantId);
                    } catch (logoErr) {
                        console.error('Logo upload failed on update:', logoErr);
                    }
                }
                if (logoOscuroBase64) {
                    try {
                        merged.logoOscuroKey = await subirLogoEmpresa(logoOscuroBase64, tenantId, 'oscuro');
                    } catch (logoErr) {
                        console.error('Logo oscuro upload failed on update:', logoErr);
                    }
                }
                body.preferencias = merged;
            }

            // `reglas` se mergea por el mismo motivo que `preferencias`: updateConfig
            // reemplaza el objeto entero, así que guardar solo el representante legal
            // borraría fasesObligatorias, limiteObras y requiereFirmaPin.
            // Si llega el representante legal, se valida que sea de la empresa ANTES
            // de guardarlo, y después se sincronizan sus firmas pendientes.
            const tocaRepresentante = Boolean(body.reglas && typeof body.reglas === 'object'
                && Object.prototype.hasOwnProperty.call(body.reglas, 'representanteLegal'));
            const firmasRep = new FirmaRepresentanteService();
            const nuevoRepId = tocaRepresentante ? (body.reglas.representanteLegal?.personaId || null) : null;
            const personaRep = nuevoRepId ? await firmasRep.personaDelTenant(tenantId, nuevoRepId) : null;
            if (nuevoRepId && !personaRep) {
                return error('El representante legal debe ser una persona de la empresa.', 400);
            }
            // Del representante se guarda quién es, no su RUT: nada lo usa y el
            // navegador lo mandaba en claro, contra el cifrado de campo (D-10). El
            // RUT sigue en la ficha de la persona, cifrado. El nombre sale de esa
            // ficha y no de lo que diga el cliente.
            if (tocaRepresentante) {
                body.reglas.representanteLegal = personaRep
                    ? { personaId: personaRep.personaId, nombre: `${personaRep.nombre} ${personaRep.apellido || ''}`.trim() }
                    : null;
            }

            if (body.reglas && typeof body.reglas === 'object') {
                const existing = await tenantService.getById(tenantId);
                if (!existing) return error('Tenant no encontrado', 404);
                // Los cargos tienen su propia ruta, que revisa que nadie tenga los que se quitan.
                const { cargos: _cargos, cargosEliminados: _eliminados, ...reglas } = body.reglas;
                body.reglas = { ...(existing.reglas || {}), ...reglas };
            }

            const tenant = await tenantService.updateConfig(tenantId, body);

            // Cambiar los roles es cambiar el control de acceso de la empresa:
            // queda en la auditoría y alimenta la detección de escalamiento de
            // privilegios. Qué roles se tocaron, no su contenido completo.
            if (body.roles !== undefined) {
                await auditoria.registrar({
                    tenantId, operacion: 'admin.roles_empresa',
                    actor: { id: sesion.personaId, tipo: 'persona', rol: sesion.rol },
                    recurso: { tipo: 'empresa', id: tenantId }, origen: auditoria.origenDe(event),
                    detalle: { roles: Array.isArray(body.roles) ? body.roles.map((r) => String(r?.id || r?.nombre || '').slice(0, 60)).filter(Boolean) : [] },
                });
            }

            // Designar (o volver a designar) al representante le asigna los
            // documentos que tiene que firmar y le quita la pendiente al anterior.
            // Antes no pasaba nada: el programa quedaba "Incompleto" y el
            // representante no lo veía en ninguna pantalla.
            let firmasRepresentante = null;
            if (tocaRepresentante) {
                try {
                    firmasRepresentante = await firmasRep.sincronizarTenant(tenantId, nuevoRepId);
                } catch (syncErr) {
                    console.error('[tenants] no se pudieron sincronizar las firmas del representante:', syncErr.message);
                }
            }
            return success({
                message: 'Tenant actualizado',
                tenant: tenant.toSafeFormat(),
                firmasRepresentante,
            });
        }

        // PUT /tenants/{id}/ficha-salud — Encender o apagar la Ficha Básica de Salud
        //
        // Ruta propia y no un campo del PUT genérico: quién tomó la decisión y
        // cuándo salen de la sesión, no del cuerpo. Si fueran parte del cuerpo,
        // cualquiera con el permiso podría escribir que la encendió otra persona.
        if (method === 'PUT' && tenantId && action === 'ficha-salud') {
            if (!puede(PERMISSIONS.EMPRESA_FICHA_SALUD)) {
                return error('No tienes permiso para cambiar la Ficha Básica de Salud', 403);
            }
            const body = JSON.parse(event.body || '{}');
            if (typeof body.habilitada !== 'boolean') {
                return error('habilitada debe ser true o false');
            }

            // El nombre se guarda tal como era en ese momento: el historial es
            // evidencia, y la persona puede cambiar de nombre o dejar la empresa.
            const persona = await personaService.getById(sesion.personaId).catch(() => null);
            const nombre = persona ? `${persona.nombre} ${persona.apellido || ''}`.trim() : null;

            const { tenant, cambio } = await tenantService.cambiarFichaSalud(tenantId, body.habilitada, {
                personaId: sesion.personaId,
                nombre,
            });
            if (!tenant) return error('Empresa no encontrada', 404);
            return success({ cambio, tenant: tenant.toSafeFormat() });
        }

        // ── Catálogo de EPP del tenant (DS44 Art. 13) ──────────────────────
        // El eppId viaja como tercer segmento: /tenants/{id}/epp/{eppId}
        if (tenantId && action === 'epp') {
            const eppId = segments[2] || null;
            // Leer el catálogo lo necesita cualquiera que registre una entrega;
            // mantenerlo es del perfil que responde por el EPP (Art. 13).
            if (method !== 'GET' && !puede(PERMISSIONS.EMPRESA_EPP)) {
                return error('No tienes permiso para modificar el catálogo de EPP', 403);
            }

            if (method === 'GET') {
                const epp = await eppCatalogoService.list(tenantId);
                return success({ epp });
            }

            if (method === 'POST') {
                const body = JSON.parse(event.body || '{}');
                try {
                    const item = await eppCatalogoService.create(tenantId, body);
                    return created({ message: 'Elemento de EPP creado', epp: item });
                } catch (validationErr) {
                    return error(validationErr.message, 400);
                }
            }

            if (method === 'PUT' && eppId) {
                const body = JSON.parse(event.body || '{}');
                try {
                    const item = await eppCatalogoService.update(tenantId, eppId, body);
                    return success({ message: 'Elemento de EPP actualizado', epp: item });
                } catch (validationErr) {
                    const noExiste = /no encontrado/i.test(validationErr.message);
                    return error(validationErr.message, noExiste ? 404 : 400);
                }
            }

            if (method === 'DELETE' && eppId) {
                try {
                    await eppCatalogoService.remove(tenantId, eppId);
                    return success({ message: 'Elemento de EPP eliminado', eppId });
                } catch (validationErr) {
                    return error(validationErr.message, 404);
                }
            }
        }

        // GET /tenants/{id}/cargos — Catálogo de cargos del tenant (constructor).
        // Si el tenant aún no lo tiene, devuelve la semilla EBCO (no persiste
        // hasta que el tenant guarde, para no escribir en cada lectura).
        // Con `?conPersonas=1` dice además quiénes tienen cada cargo, que es lo que
        // impide eliminarlo. Solo a quien administra los cargos.
        if (method === 'GET' && tenantId && action === 'cargos') {
            const tenant = await tenantService.getById(tenantId);
            if (!tenant) return error('Tenant no encontrado', 404);
            const cargos = Array.isArray(tenant.reglas?.cargos) && tenant.reglas.cargos.length
                ? tenant.reglas.cargos
                : buildDefaultCargoCatalog();
            const pideQuienes = event.queryStringParameters?.conPersonas === '1'
                && (puede(PERMISSIONS.EMPRESA_CARGOS) || puede(PERMISSIONS.CARGOS_GESTIONAR));
            return success({
                cargos,
                sembrado: !(tenant.reglas?.cargos?.length),
                eliminados: tenant.reglas?.cargosEliminados || {},
                ...(pideQuienes ? { personas: personasPorCargo(await personaService.listByTenant(tenantId, { incluirBloqueadas: true }), cargos) } : {}),
            });
        }

        // PUT /tenants/{id}/cargos — Guardar catálogo de cargos. Mergea en
        // reglas.cargos sin pisar el resto de reglas del tenant.
        if (method === 'PUT' && tenantId && action === 'cargos') {
            if (!puede(PERMISSIONS.EMPRESA_CARGOS) && !puede(PERMISSIONS.CARGOS_GESTIONAR)) {
                return error('No tienes permiso para modificar el catálogo de cargos', 403);
            }
            const body = JSON.parse(event.body || '{}');
            let cargos;
            try {
                cargos = sanitizeCargoCatalog(body.cargos);
            } catch (validationErr) {
                return error(validationErr.message, 400);
            }
            const tenant = await tenantService.getById(tenantId);
            if (!tenant) return error('Tenant no encontrado', 404);
            const oldCargos = Array.isArray(tenant.reglas?.cargos) ? tenant.reglas.cargos : [];

            // Un cargo se elimina, sea de fábrica o propio, solo si nadie lo tiene:
            // quien lo tuviera quedaría con un cargo que no existe y sin su kit.
            const codigos = new Set(cargos.map((c) => c.codigo));
            const vigentes = catalogoDeCargos(tenant.reglas?.cargos);
            const quitados = vigentes.filter((c) => !codigos.has(c.codigo));
            if (quitados.length) {
                const quienes = personasPorCargo(await personaService.listByTenant(tenantId, { incluirBloqueadas: true }), vigentes);
                const enUso = quitados.filter((c) => quienes[c.codigo]);
                if (enUso.length) {
                    const detalle = enUso.map((c) => `«${c.label}» (${algunosNombres(quienes[c.codigo])})`).join(', ');
                    return error(`No se guardó: hay personas con ${enUso.length === 1 ? 'el cargo' : 'los cargos'} ${detalle}. Cámbiales el cargo antes de ${enUso.length === 1 ? 'eliminarlo' : 'eliminarlos'}.`, 409);
                }
            }

            const reglas = {
                ...(tenant.reglas || {}), cargos,
                cargosEliminados: nombresDeEliminados(tenant.reglas?.cargosEliminados, vigentes, cargos),
            };
            const updated = await tenantService.updateConfig(tenantId, { reglas });

            // Broadcast retroactivo: si se subió/actualizó alguna plantilla (IRL, PTS,
            // Reglamento Interno, Política SST…), se sincroniza a los documentos de
            // onboarding ya existentes de los trabajadores que aplican y se les avisa.
            let sincronizados = 0;
            let removidos = 0;
            try {
                const { syncPlantillasToWorkers } = require('../personas-module/handler');
                const r = await syncPlantillasToWorkers({ tenantId, oldCargos, newCargos: cargos });
                sincronizados = (r?.actualizados || 0);
                removidos = (r?.removidos || 0);
            } catch (syncErr) {
                console.error('Broadcast de plantillas falló:', syncErr.message);
            }

            const partes = [];
            if (sincronizados > 0) partes.push(`${plural(sincronizados, 'documento sincronizado', 'documentos sincronizados')}`);
            if (removidos > 0) partes.push(`${plural(removidos, 'documento despegado', 'documentos despegados')} por plantilla eliminada`);
            return success({
                message: partes.length ? `Catálogo actualizado. ${partes.join(' y ')}.` : 'Catálogo de cargos actualizado',
                cargos: updated.reglas?.cargos || cargos,
                documentosSincronizados: sincronizados,
                documentosRemovidos: removidos
            });
        }

        // GET /tenants/{id}/catalogos-actividad — Catálogos de la planificación
        // diaria (temas/recursos/riesgos/medidas). Si el tenant no los ha
        // personalizado devuelve la semilla de fábrica sin persistirla.
        if (method === 'GET' && tenantId && action === 'catalogos-actividad') {
            const tenant = await tenantService.getById(tenantId);
            if (!tenant) return error('Tenant no encontrado', 404);
            return success({
                catalogos: resolveCatalogos(tenant),
                permisosTrabajoDef: PERMISOS_TRABAJO_DEF,
                sembrado: !(tenant.reglas?.catalogosActividad),
            });
        }

        // PUT /tenants/{id}/catalogos-actividad — Guarda los catálogos.
        // Mergea en reglas.catalogosActividad sin pisar el resto de reglas.
        if (method === 'PUT' && tenantId && action === 'catalogos-actividad') {
            if (!puede(PERMISSIONS.CARGOS_GESTIONAR) && !puede(PERMISSIONS.ACTIVIDADES_PLANIFICAR)) {
                return error('No tienes permiso para modificar los catálogos de actividad', 403);
            }
            const body = JSON.parse(event.body || '{}');
            let catalogos;
            try {
                catalogos = sanitizeCatalogosActividad(body.catalogos);
            } catch (validationErr) {
                return error(validationErr.message, 400);
            }
            const tenant = await tenantService.getById(tenantId);
            if (!tenant) return error('Tenant no encontrado', 404);
            const reglas = { ...(tenant.reglas || {}), catalogosActividad: catalogos };
            await tenantService.updateConfig(tenantId, { reglas });
            return success({ message: 'Catálogos guardados', catalogos });
        }

        return error('Ruta no encontrada', 404);
    } catch (err) {
        console.error('Error in tenants handler:', err);
        return error(err.message, 500);
    }
};
