// Una entrada por imagen del manual (public/manual-img). Ver docs/capturas-manual.md.
//
//   quien    clave de la persona en la siembra; null = sin sesión.
//   ambito   'obra' (por omisión) o 'empresa'.
//   ruta     texto o función(estado).
//   pasos    llegar a lo que se muestra.
//   marcar   (page) => locator de lo que se encierra en rojo.

const boton = (nombre) => (p) => p.getByRole('button', { name: nombre }).first();
const texto = (t) => (p) => p.getByText(t).first();
const clic = (loc) => async (p) => { await loc(p).click(); };
const seguidos = (...pasos) => async (p, e) => { for (const f of pasos) await f(p, e); };
const pestana = (nombre) => (p) => p.getByRole('tab', { name: nombre }).or(p.getByRole('button', { name: nombre })).first();
const PIN = '4827';
const escribirPin = async (p) => { await p.locator('.pin-casillas-input').first().fill(PIN); };

const menuSesion = clic((p) => p.getByRole('button', { name: 'Más opciones' }));
const completarBorrador = clic(boton('Completar'));
const abrirAsistida = async (p) => {
    for (let i = 0; i < 5; i++) {
        await p.getByText('Ana Prueba').first().click();
        const b = p.getByRole('button', { name: /Firmar asistido|Firma asistida/ }).first();
        if (await b.count()) { await b.dispatchEvent('click'); break; }
    }
    await p.locator('.fa-doc-row').first().waitFor();
};
// El menú se cierra si la página se desplaza: primero se centra la tarjeta y se reintenta.
const abrirMenuPersona = async (p) => {
    const tarjeta = p.getByText('Ana Prueba').first();
    for (let i = 0; i < 6; i++) {
        await tarjeta.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await p.waitForTimeout(500);
        await tarjeta.click();
        await p.waitForTimeout(300);
        if (await p.getByText(/Firmar asistido/).first().isVisible()) return;
    }
};
const ficha = (clave) => (e) => `/personas/${encodeURIComponent(e.personas[clave].rut)}`;
const obra = (e) => `/obras/${e.obras.lilas}`;
const cumplimiento = clic(pestana(/Cumplimiento DS ?44/));
const miEmpresa = (nombre) => ({ quien: 'admin', ambito: 'empresa', ruta: '/mi-empresa', pasos: clic(pestana(nombre)) });

export const CAPTURAS = [
    // Ingreso
    { archivo: 'guia-inicio/login', quien: null, ruta: '/login', ver: 'Iniciar sesión', marcar: boton('Ingresar') },
    {
        archivo: 'guia-inicio/elige-empresa', quien: null, ruta: '/login', ver: 'Elige tu empresa',
        pasos: async (p, e) => {
            await p.locator('input').first().fill(e.personas.admin.rut);
            await p.locator('input[type="password"]').fill(e.password);
            await p.getByRole('button', { name: 'Ingresar' }).click();
        },
        marcar: (p) => p.getByRole('button', { name: /Constructora Ejemplo/ }),
    },
    { archivo: 'guia-inicio/recuperar-clave', quien: null, ruta: '/recuperar-clave', ver: 'Recuperar contraseña', pasos: async (p, e) => { await p.locator('input').first().fill(e.personas.ana.rut); }, marcar: boton('Enviar enlace') },
    { archivo: 'guia-inicio/recuperar-enviado', quien: null, ruta: '/recuperar-clave', ver: 'Revisa tu correo', pasos: async (p, e) => { await p.locator('input').first().fill(e.personas.ana.rut); await p.getByRole('button', { name: 'Enviar enlace' }).click(); }, marcar: texto('Revisa tu correo') },
    { archivo: 'guia-inicio/activar-empresa', quien: null, ruta: (e) => `/onboarding?token=${e.licencia}`, ver: 'Activa tu empresa', marcar: boton('Continuar') },
    { archivo: 'guia-inicio/cambio-contrasena', quien: 'temporal', ruta: '/change-password', ver: 'Crea tu contraseña', marcar: boton('Guardar contraseña') },
    { archivo: 'guia-inicio/enrolamiento-bienvenida', quien: 'nueva', ruta: '/enroll-me', ver: 'Crea tu firma digital', marcar: boton('Comenzar') },
    { archivo: 'guia-inicio/enrolamiento-pin', quien: 'nueva', ruta: '/enroll-me', pasos: clic(boton('Comenzar')), ver: 'Elige tu PIN', marcar: (p) => p.locator('.pin-casillas') },
    { archivo: 'guia-inicio/enrolamiento-confirmar', quien: 'nueva', ruta: '/enroll-me', pasos: seguidos(clic(boton('Comenzar')), escribirPin, clic(boton('Continuar'))), ver: 'Repite tu PIN', marcar: (p) => p.locator('.pin-casillas') },
    { archivo: 'guia-inicio/enrolamiento-perfil', quien: 'nueva', ultima: true, ruta: '/enroll-me', pasos: seguidos(clic(boton('Comenzar')), escribirPin, clic(boton('Continuar')), escribirPin, async (p) => { const b = p.getByRole('button', { name: /Continuar|Confirmar|Crear/ }).first(); if (await b.isVisible().catch(() => false)) await b.click().catch(() => {}); }), ver: 'Completa tu perfil', marcar: boton(/Guardar y terminar/) },
    { archivo: 'guia-inicio/crear-pin-nuevo', quien: 'diego', ruta: '/configuracion', ver: 'Crear PIN de firma nuevo', marcar: boton('Crear PIN de firma nuevo') },
    { archivo: 'guia-inicio/restablecer-pin', quien: 'admin', ruta: ficha('ana'), ver: 'Restablecer PIN', pasos: async (p) => { await p.getByRole('button', { name: 'Restablecer PIN' }).scrollIntoViewIfNeeded(); }, marcar: boton('Restablecer PIN') },
    { archivo: 'guia-inicio/restablecer-pin-motivo', quien: 'admin', ruta: ficha('ana'), pasos: seguidos(clic(boton('Restablecer PIN')), async (p) => { await p.locator('textarea').last().fill('Lo olvidó y lo pidió en persona en la obra'); }), ver: 'Restablecer PIN de firma', marcar: (p) => p.locator('textarea').last() },
    { archivo: 'guia-inicio/seleccion-obra', quien: 'admin', ambito: null, ruta: '/seleccionar-obra', ver: 'Gestionar la empresa', marcar: (p) => p.getByRole('button', { name: /Gestionar la empresa/ }) },
    { archivo: 'guia-inicio/cambiar-obra', quien: 'admin', ruta: '/', pasos: menuSesion, ver: 'Cambiar de obra', marcar: texto('Cambiar de obra') },
    { archivo: 'guia-inicio/cerrar-sesion', quien: 'admin', ruta: '/', pasos: menuSesion, ver: 'Cerrar sesión', marcar: texto('Cerrar sesión') },

    // Inicio, cuenta, ayuda
    { archivo: 'dashboard/inicio', quien: 'admin', ruta: '/', ver: 'Tus pendientes', marcar: (p) => p.getByRole('button', { name: /Mis firmas/ }).or(p.getByRole('link', { name: /Mis firmas.*por firmar/ })).first() },
    { archivo: 'configuracion/inicio', quien: 'admin', ambito: 'empresa', ruta: '/configuracion', ver: 'Cambiar PIN de firma', marcar: boton('Cambiar PIN de firma') },
    { archivo: 'configuracion/editar', quien: 'admin', ambito: 'empresa', ruta: '/configuracion', pasos: clic(boton('Editar')), ver: 'Guardar cambios', marcar: (p) => p.locator('input[type="email"]').first() },
    { archivo: 'ayuda/menu-ayuda', quien: 'admin', ruta: '/', pasos: clic(boton('Ayuda de esta pantalla')), ver: 'Novedades' },
    { archivo: 'ayuda/recorrido-paso', quien: 'admin', ruta: '/', pasos: seguidos(clic(boton('Ayuda de esta pantalla')), clic((p) => p.getByRole('button', { name: /Cambiar de obra/ }))), ver: /Finalizar|Siguiente/ },
    { archivo: 'mis-datos/consentimientos', quien: 'ana', ruta: '/mis-datos', pasos: clic(pestana(/Consentimientos/)), ver: 'Consentimientos' },

    // Firmas
    { archivo: 'firmas/mis-firmas', quien: 'admin', ruta: '/my-signatures', ver: 'Procedimiento de trabajo seguro en altura', marcar: boton('Firmar') },
    { archivo: 'firmas/firmar', quien: 'admin', ruta: '/my-signatures', pasos: clic(boton('Firmar')), ver: 'Confirmar firma', marcar: boton(/Confirmar firma/) },
    { archivo: 'firmas/historial', quien: 'admin', ruta: '/my-signatures', ver: 'Descargar comprobante', pasos: seguidos(clic(pestana(/Historial/)), clic(texto(/Reglamento interno/i))), marcar: boton('Descargar comprobante') },
    { archivo: 'firmas/firma-asistida', quien: 'supervisor', ruta: '/personas', pasos: abrirAsistida, ver: 'Documentos pendientes', marcar: (p) => p.locator('.fa-doc-row').first() },
    { archivo: 'firmas/firma-asistida-pin', quien: 'supervisor', ruta: '/personas', pasos: seguidos(abrirAsistida, clic((p) => p.locator('.fa-doc-row').first())), ver: 'Confirmar firma', marcar: (p) => p.locator('.pin-input-container') },

    // Avisos
    { archivo: 'bandeja-entrada/inicio', quien: 'admin', ruta: '/inbox', ver: 'Recibidos' },
    { archivo: 'bandeja-entrada/mensaje', quien: 'admin', ruta: '/inbox', pasos: clic(texto('Revisión de andamios')), ver: 'Mañana a las 8:00', marcar: (p) => p.getByRole('button', { name: /Archivar/ }).first() },
    { archivo: 'bandeja-entrada/nuevo-mensaje', quien: 'admin', ruta: '/inbox', pasos: clic(boton(/Nuevo mensaje/)), ver: 'Destinatarios', marcar: boton('Enviar') },

    // Encuestas
    { archivo: 'encuestas/creadas', quien: 'admin', ruta: '/surveys', ver: 'Ver detalles', marcar: texto('Ver detalles') },
    { archivo: 'encuestas/mis-encuestas', quien: 'admin', ruta: '/surveys', pasos: clic(pestana(/Mis encuestas/)), ver: 'Pendientes', marcar: texto('Percepción de riesgos') },
    { archivo: 'encuestas/nueva-encuesta', quien: 'admin', ruta: '/surveys/nueva', ver: 'Nueva encuesta', marcar: boton('Crear encuesta') },
    { archivo: 'encuestas/responder', quien: 'admin', ruta: (e) => `/surveys/${e.encuestas[0]}/responder`, ver: 'Firmar y enviar', marcar: boton('Firmar y enviar') },
    { archivo: 'encuestas/resultados', quien: 'admin', ruta: (e) => `/surveys/${e.encuestas[1]}`, ver: 'Tasa de respuesta', marcar: texto('Tasa de respuesta') },

    // Actividades
    { archivo: 'actividades/inicio', quien: 'admin', ruta: '/activities', ver: 'Actividades y capacitación', marcar: boton('Nueva actividad') },
    { archivo: 'actividades/calendario', quien: 'admin', ruta: '/activities', pasos: clic(pestana(/Calendario/)), ver: 'Hoy', marcar: pestana(/Calendario/) },
    { archivo: 'actividades/nueva-actividad', quien: 'admin', ruta: '/activities/nueva', ver: 'Nueva actividad', marcar: boton('Crear actividad') },
    { archivo: 'actividades/planificacion-dia', quien: 'admin', ruta: '/activities/nueva', ver: 'Tema tratado', pasos: async (p) => { await p.getByText('Planificación del día').first().evaluate((el) => el.scrollIntoView({ block: 'center' })); }, marcar: texto(/Tema tratado/) },
    { archivo: 'actividades/permiso-trabajo', quien: 'admin', ruta: '/activities/nueva', ver: 'Lista de verificación', pasos: async (p) => { await p.getByText(/Trabajo en altura/).last().click(); await p.getByText(/Lista de verificación/).first().evaluate((el) => el.scrollIntoView({ block: 'center' })); }, marcar: texto(/Lista de verificación/) },
    { archivo: 'actividades/planificar-mes', quien: 'admin', ruta: '/activities/planificar', ver: 'Planificar el mes', marcar: boton('Generar planificación') },
    { archivo: 'actividades/completar-borrador', quien: 'admin', ruta: '/activities', ver: 'Del plan, por completar', marcar: boton('Completar') },
    { archivo: 'actividades/completar-formulario', quien: 'admin', ruta: '/activities', pasos: completarBorrador, ver: 'Completar actividad planificada', marcar: texto(/^Relator/) },
    { archivo: 'actividades/eliminar-borrador', quien: 'admin', ruta: '/activities', pasos: completarBorrador, ver: 'Eliminar borrador', marcar: boton('Eliminar borrador') },
    { archivo: 'actividades/eliminar-confirmar', quien: 'admin', ruta: '/activities', pasos: seguidos(completarBorrador, clic(boton('Eliminar borrador'))), ver: 'Nadie fue avisado', marcar: boton('Eliminar') },
    { archivo: 'actividades/registrar-asistencia', quien: 'admin', ruta: '/activities', pasos: clic(boton('Registrar asistencia')), ver: 'Citados', marcar: boton(/con PIN/) },
    { archivo: 'actividades/detalle', quien: 'admin', ruta: '/activities', pasos: clic(texto('Charla diaria: orden y aseo en la faena')), ver: 'Asistencia', marcar: boton('Cerrar actividad') },
    { archivo: 'actividades/pendientes', quien: 'admin', ruta: '/activities', pasos: clic(boton('Ver pendientes')), ver: 'Quién falta por firmar', marcar: texto(/Toca a una persona/) },
    { archivo: 'actividades/reporte', quien: 'admin', ruta: '/activities', pasos: seguidos(clic(texto('Charla diaria: orden y aseo en la faena')), clic(boton('Ver reporte')), async (p) => { await p.waitForTimeout(3000); }), ver: 'Descargar', marcar: (p) => p.getByRole('button', { name: 'Descargar', exact: true }) },

    // Documentos
    { archivo: 'documentos/repositorio', quien: 'admin', ruta: '/documents-repository', ver: 'DS44 · Cumplimiento', marcar: pestana(/General/) },
    { archivo: 'documentos/subir', quien: 'admin', ruta: '/documents-repository', pasos: clic(boton('Subir documento')), ver: /tipo de documento/i, marcar: texto(/tipo de documento/i) },
    { archivo: 'documentos/ds44', quien: 'admin', ruta: '/documents-repository', pasos: seguidos(clic(texto('DS44 · Cumplimiento')), clic((p) => p.getByRole('button', { name: /Identificación de peligros/ }))), ver: 'Exportar FUF', marcar: (p) => p.getByPlaceholder(/Buscar documento o ítem/) },
    { archivo: 'documentos/detalle', quien: 'admin', ruta: '/documents-repository', pasos: seguidos(clic(texto('DS44 · Cumplimiento')), clic((p) => p.getByRole('button', { name: /Identificación de peligros/ })), clic((p) => p.getByRole('button', { name: /detalle/i }).or(p.getByTitle(/detalle/i)).first())), ver: 'Acredita' },
    { archivo: 'documentos/nueva-version', quien: 'admin', ruta: obra, pasos: seguidos(cumplimiento, clic(texto('Publicar nueva versión'))), ver: 'Archivo de la nueva versión', marcar: texto(/^Motivo/) },

    // Obra
    { archivo: 'obras/listado', quien: 'admin', ambito: 'empresa', ruta: '/obras', ver: 'Condominio El Roble', marcar: boton('Nueva obra') },
    { archivo: 'obras/nueva-obra', quien: 'admin', ambito: 'empresa', ruta: '/obras/nueva', ver: 'Características DS44', pasos: async (p) => { await p.getByText('Características DS44').first().evaluate((el) => el.scrollIntoView({ block: 'center' })); }, marcar: texto(/faena compartida/) },
    { archivo: 'obras/resumen', quien: 'admin', ruta: obra, pasos: clic(pestana('Resumen')), ver: /dotación/i, marcar: texto(/^dotación$/i) },
    { archivo: 'obras/editar', quien: 'admin', ruta: obra, pasos: clic(boton('Editar obra')), ver: 'Guardar cambios', marcar: texto(/Faena compartida con/) },
    { archivo: 'obras/cumplimiento', quien: 'admin', ruta: obra, pasos: cumplimiento, ver: 'Requisitos de Planificar', marcar: boton('Registrar') },
    { archivo: 'obras/cargar', quien: 'admin', ruta: obra, pasos: seguidos(cumplimiento, clic(boton('Cargar'))), ver: 'Cargar documento', marcar: texto('Fecha del hecho') },
    { archivo: 'obras/registrar-envio', quien: 'admin', ruta: obra, pasos: seguidos(cumplimiento, clic(boton('Registrar'))), ver: 'Destinatarios', marcar: texto(/^Destinatarios$/i) },
    { archivo: 'obras/modulo-fase', quien: 'admin', ruta: obra, pasos: seguidos(cumplimiento, clic((p) => p.getByText('Hacer', { exact: true }).first()), clic(texto('Registro de actividad preventiva'))), ver: 'Descargar expediente' },
    { archivo: 'estructura/acceso', quien: 'admin', ruta: obra, pasos: cumplimiento, ver: 'Estructura preventiva', marcar: texto('Estructura preventiva') },
    { archivo: 'estructura/constituir', quien: 'admin', ruta: obra, pasos: seguidos(cumplimiento, clic(texto('Estructura preventiva'))), ver: /Constituir/, marcar: boton(/Constituir/) },
    { archivo: 'estructura/formulario', quien: 'admin', ruta: obra, pasos: seguidos(cumplimiento, clic(texto('Estructura preventiva')), clic(boton(/Constituir/))), ver: 'Fecha de constitución', marcar: texto(/Fecha de constitución/) },

    // Incidentes y prescripciones
    { archivo: 'incidentes/inicio', quien: 'admin', ruta: '/incidents', ver: 'Incidentes y hallazgos', marcar: boton('Reportar hallazgo') },
    { archivo: 'incidentes/reportar', quien: 'admin', ruta: '/incidents/reportar', ver: 'Tipo de hallazgo' },
    { archivo: 'incidentes/estadisticas', quien: 'admin', ruta: '/incidents', pasos: clic(pestana(/Estadísticas/)), ver: 'Consolidado', marcar: texto(/Tasa de accidentabilidad/) },
    { archivo: 'prescripciones/listado', quien: 'admin', ruta: '/prescripciones', ver: 'barandas', marcar: boton(/Registrar prescripción/) },
    { archivo: 'prescripciones/registrar', quien: 'admin', ruta: '/prescripciones', pasos: clic(boton(/Registrar prescripción/)), ver: 'Medida prescrita', marcar: texto('Medida prescrita') },

    // Personas
    { archivo: 'personas/listado', quien: 'admin', ambito: 'empresa', ruta: '/personas', ver: 'Directorio de personas', marcar: boton('Nueva persona') },
    { archivo: 'personas/nueva-persona', quien: 'admin', ambito: 'empresa', ruta: '/personas/nueva', ver: 'Datos personales', marcar: boton('Crear persona') },
    { archivo: 'personas/carga-masiva', quien: 'admin', ambito: 'empresa', ruta: '/personas/carga-masiva', ver: 'Carga masiva de personas', marcar: boton(/Descargar plantilla/) },
    { archivo: 'personas/ficha', quien: 'admin', ruta: ficha('ana'), ver: 'Exportar ficha', marcar: boton('Exportar ficha') },
    { archivo: 'personas/entrega-epp', quien: 'admin', ruta: ficha('ana'), pasos: clic(boton(/Nueva entrega/)), ver: 'Nueva entrega de EPP', marcar: texto('Capacitación de uso realizada') },
    { archivo: 'personas/equipo-obra', quien: 'admin', ruta: '/personas', ver: 'Equipo de obra', marcar: texto('Personas de la empresa') },
    { archivo: 'personas/menu-persona', quien: 'supervisor', ruta: '/personas', ver: /Firmar asistido|Firma asistida/, pasos: abrirMenuPersona, marcar: texto(/Firmar asistido|Firma asistida/) },

    // Empresa
    { archivo: 'tenants/mi-empresa', ...miEmpresa(/Identidad/), ver: 'Representante legal', marcar: texto('Representante legal') },
    { archivo: 'tenants/sindicatos-sgsst', ...miEmpresa(/DS ?44/), ver: 'Sistema de Gestión de Seguridad y Salud en el Trabajo', marcar: texto('Sistema de Gestión de Seguridad y Salud en el Trabajo') },
    { archivo: 'tenants/auditoria', ...miEmpresa(/Auditoría/), ver: /auditor/i },
    { archivo: 'tenants/roles', ...miEmpresa(/Roles y permisos/), ver: 'Guardar cambios', marcar: pestana(/Roles y permisos/) },
    { archivo: 'tenants/cargos', ...miEmpresa(/^Cargos/), ver: 'Carpintero', marcar: texto('Onboarding por cargo') },
    { archivo: 'tenants/epp', ...miEmpresa(/^EPP/), ver: 'Casco de seguridad', marcar: boton('Nuevo elemento') },
    { archivo: 'tenants/epp-nuevo', quien: 'admin', ambito: 'empresa', ruta: '/mi-empresa', pasos: seguidos(clic(pestana(/^EPP/)), clic(boton('Nuevo elemento'))), ver: 'Nuevo elemento de EPP', marcar: texto(/Certificado de calidad/) },
    { archivo: 'tenants/ficha-salud', ...miEmpresa(/Ficha de salud/), ver: 'Ficha Básica de Salud', marcar: boton('Habilitar') },
    { archivo: 'tenants/datos-personales', ...miEmpresa(/Datos personales/), ver: 'Solicitudes de los titulares', marcar: boton('Registrar solicitud') },
    { archivo: 'tenants/datos-registrar', quien: 'admin', ambito: 'empresa', ruta: '/mi-empresa', pasos: seguidos(clic(pestana(/Datos personales/)), clic(boton('Registrar solicitud'))), ver: 'Cuándo llegó', marcar: texto('Cuándo llegó') },
    { archivo: 'tenants/supresiones', ...miEmpresa(/Supresiones/), ver: 'Supresiones', marcar: boton(/Proponer lote/) },
    { archivo: 'onboarding/cargos', quien: 'admin', ambito: 'empresa', ruta: '/cargos-onboarding', ver: 'Documentos de empresa', marcar: texto('Documentos de empresa') },
    { archivo: 'onboarding/item', quien: 'admin', ambito: 'empresa', ruta: '/cargos-onboarding', pasos: clic((p) => p.getByRole('button', { name: /Editar/ }).first()), ver: 'Acción de onboarding', marcar: texto('Acción de onboarding') },
    { archivo: 'catalogos/inicio', quien: 'admin', ambito: 'empresa', ruta: '/catalogos-actividad', ver: 'Temas tratados', marcar: (p) => p.getByPlaceholder(/Agregar recurso/) },
];
