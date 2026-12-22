const path = require('path');
const crypto = require('crypto');
const { pdfDeUnaPagina } = require('../e2e/pdf-minimo');

const PASSWORD = 'Capturas.2026';
const PIN = '4827';
const RAIZ = path.join(__dirname, '..', '..');

const dv = (n) => {
    let s = 0; let f = 2;
    for (const d of String(n).split('').reverse()) { s += Number(d) * f; f = f === 7 ? 2 : f + 1; }
    const r = 11 - (s % 11);
    return r === 11 ? '0' : r === 10 ? 'K' : String(r);
};
const rut = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${dv(n)}`;

const fechaChile = (dias) => new Date(Date.now() + dias * 86400e3).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

const EMPRESA = { nombre: 'Constructora Ejemplo', rutEmpresa: rut(76111111) };
const SEGUNDA = { nombre: 'Montajes de Prueba', rutEmpresa: rut(77222222) };

const PERSONAS = [
    { clave: 'admin', rut: rut(11111111), nombre: 'Carla', apellidoPaterno: 'Ejemplo', apellidoMaterno: 'Rojas', rol: 'admin', cargos: [], email: 'carla.ejemplo@example.com' },
    { clave: 'jefe', rut: rut(12121212), nombre: 'Jorge', apellidoPaterno: 'Muestra', apellidoMaterno: 'Díaz', rol: 'jefe_obra', cargos: ['JEFE_OBRA'] },
    { clave: 'prevencion', rut: rut(13131313), nombre: 'Paula', apellidoPaterno: 'Ficticia', apellidoMaterno: 'Soto', rol: 'prevencionista', cargos: ['PREVENCIONISTA'] },
    { clave: 'supervisor', rut: rut(14141414), nombre: 'Pedro', apellidoPaterno: 'Modelo', apellidoMaterno: 'Vera', rol: 'supervisor', cargos: ['SUPERVISOR'] },
    { clave: 'ana', rut: rut(15151515), nombre: 'Ana', apellidoPaterno: 'Prueba', apellidoMaterno: 'Lagos', rol: 'trabajador', cargos: ['CARPINTERO'], email: 'ana.prueba@example.com' },
    { clave: 'luis', rut: rut(16161616), nombre: 'Luis', apellidoPaterno: 'Demo', apellidoMaterno: 'Fuentes', rol: 'trabajador', cargos: ['ALBANIL'] },
    { clave: 'marta', rut: rut(17171717), nombre: 'Marta', apellidoPaterno: 'Simulada', apellidoMaterno: 'Paz', rol: 'trabajador', cargos: ['ALBANIL'] },
    { clave: 'diego', rut: rut(18181818), nombre: 'Diego', apellidoPaterno: 'Inventado', apellidoMaterno: 'Ríos', rol: 'trabajador', cargos: ['CARPINTERO'] },
    { clave: 'nueva', rut: rut(19191919), nombre: 'Rosa', apellidoPaterno: 'Ensayo', apellidoMaterno: 'Mora', rol: 'trabajador', cargos: ['CARPINTERO'], sinEnrolar: true },
];

const TEXTOS = {
    empresa: EMPRESA.nombre,
    charla: 'Charla diaria: orden y aseo en la faena',
    mensaje: 'Revisión de andamios',
    encuesta: 'Percepción de riesgos',
    motivoPin: 'Lo olvidó y lo pidió en persona en la obra',
};

const OBRAS = [
    { clave: 'lilas', nombre: 'Edificio Las Lilas', codigo: 'LL-001', fechaInicio: '2026-03-02', comuna: 'Valdivia', region: 'Los Ríos', mandante: 'Inmobiliaria Ficticia SpA', dotacionDeclarada: 42, tieneMaquinaria: true, faenaCompartida: false },
    { clave: 'roble', nombre: 'Condominio El Roble', codigo: 'ER-002', fechaInicio: '2026-08-17', comuna: 'La Serena', region: 'Coquimbo', mandante: 'Mandante de Ejemplo Ltda.', dotacionDeclarada: 18, tieneMaquinaria: false, faenaCompartida: true },
];

async function sembrar(api) {
    if (!globalThis.DEMO_CAPTURAS_EN_MEMORIA) throw new Error('La siembra solo corre sobre el backend en memoria de servidor.js.');
    const { TenantService } = require(path.join(RAIZ, 'lib', 'services', 'TenantService'));
    const { PersonaService } = require(path.join(RAIZ, 'lib', 'services', 'PersonaService'));
    const avisos = [];

    const pedir = async (metodo, ruta, { token, cuerpo } = {}) => {
        const r = await fetch(`${api}${ruta}`, {
            method: metodo,
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        });
        const texto = await r.text();
        let json = null;
        try { json = JSON.parse(texto); } catch { json = null; }
        if (r.status >= 400) avisos.push(`${r.status} ${metodo} ${ruta} ${texto.slice(0, 200)}`);
        return { status: r.status, data: json?.data ?? json };
    };

    const empresa = await new TenantService().setup(EMPRESA);
    const segunda = await new TenantService().setup(SEGUNDA);
    const personas = {};
    const servicio = new PersonaService();

    for (const p of PERSONAS) {
        const { clave, cargos, sinEnrolar, ...datos } = p;
        const { persona } = await servicio.crear(empresa.tenantId, { ...datos, cargo: datos.rol === 'trabajador' ? cargos[0] : undefined, tieneAccesoWeb: true, password: PASSWORD });
        personas[clave] = { ...p, personaId: persona.personaId };
    }
    await servicio.crear(segunda.tenantId, { rut: PERSONAS[0].rut, nombre: 'Carla', apellidoPaterno: 'Ejemplo', rol: 'admin', tieneAccesoWeb: true, password: PASSWORD });

    const ingresar = async (clave, tenantId = empresa.tenantId) => {
        const r = await pedir('POST', '/auth/login', { cuerpo: { rut: personas[clave].rut, password: PASSWORD } });
        if (r.data?.token) return r.data.token;
        const s = await pedir('POST', '/auth/select-tenant', { cuerpo: { selectionToken: r.data?.selectionToken, tenantId } });
        return s.data?.token;
    };

    for (const clave of Object.keys(personas)) {
        const p = personas[clave];
        p.token = await ingresar(clave);
        if (p.sinEnrolar) continue;
        await pedir('POST', `/personas/${p.personaId}/set-pin`, { token: p.token, cuerpo: { pin: PIN } });
        await pedir('POST', `/personas/${p.personaId}/enrolamiento`, { token: p.token, cuerpo: { pin: PIN } });
    }
    const admin = personas.admin.token;

    const obras = {};
    for (const { clave, ...o } of OBRAS) {
        const r = await pedir('POST', '/obras', { token: admin, cuerpo: o });
        obras[clave] = r.data?.obra?.obraId || r.data?.obraId;
    }

    for (const p of Object.values(personas)) {
        if (p.clave === 'admin') continue;
        await pedir('POST', `/personas/${p.personaId}/asignaciones`, {
            token: admin,
            cuerpo: {
                obraId: obras.lilas,
                cargos: p.rol === 'trabajador' ? p.cargos : [],
                ...(p.rol === 'trabajador' ? { supervisorPersonaId: personas.supervisor.personaId, prevencionistaPersonaId: personas.prevencion.personaId } : {}),
            },
        });
    }

    const subir = async (titulo, nombreArchivo, categoria = 'documentos') => {
        const archivo = pdfDeUnaPagina(titulo, ['Documento de ejemplo para el manual. No es un documento real.']);
        const checksumSha256 = crypto.createHash('sha256').update(archivo).digest('base64');
        const pre = await pedir('POST', '/uploads/presigned-url', { token: admin, cuerpo: { fileName: nombreArchivo, fileType: 'application/pdf', fileSize: archivo.length, categoria, tenantId: empresa.tenantId, checksumSha256 } });
        await fetch(pre.data.uploadUrl, { method: 'PUT', body: archivo, headers: { 'Content-Type': 'application/pdf' } });
        await pedir('POST', '/uploads/confirm', { token: admin, cuerpo: { fileKey: pre.data.fileKey, fileName: nombreArchivo, fileType: 'application/pdf', fileSize: archivo.length } });
        return { s3Key: pre.data.fileKey, archivoNombre: nombreArchivo };
    };

    const documentos = [];
    for (const [tipo, titulo] of [
        ['POLITICA_SSO', 'Política de Seguridad y Salud Ocupacional'],
        ['MIPER', 'Matriz de identificación de peligros'],
        ['MAPA_RIESGOS', 'Mapa de riesgos de la faena'],
        ['PROCEDIMIENTO_TRABAJO', 'Procedimiento de trabajo seguro en altura'],
        ['REGLAMENTO_INTERNO', 'Reglamento interno de orden, higiene y seguridad'],
    ]) {
        const adjunto = await subir(titulo, `${tipo.toLowerCase()}.pdf`);
        const r = await pedir('POST', '/documents', { token: admin, cuerpo: { tipo, titulo, obraId: obras.lilas, descripcion: 'Documento de ejemplo.', clasificacion: 'obra', ...adjunto } });
        documentos.push(r.data?.document?.documentId || r.data?.documentId);
    }

    for (const items of [
        [{ descripcion: 'Casco de seguridad clase B', cantidad: 1 }, { descripcion: 'Zapatos de seguridad', cantidad: 1, talla: '42' }],
        [{ descripcion: 'Guantes anticorte nivel 5', cantidad: 2 }],
    ]) await pedir('POST', `/personas/${personas.ana.personaId}/epp`, { token: admin, cuerpo: { obraId: obras.lilas, itemsEntregados: items, esReposicion: false } });

    const hoy = fechaChile(0);
    const actividades = [];
    for (const a of [
        { tipo: 'CHARLA_5MIN', titulo: TEXTOS.charla, planificacion: { tema: { otro: 'Orden y aseo del puesto de trabajo' }, tipoTrabajo: 'interior', condicionClimatica: 'despejado' } },
        { tipo: 'ART', titulo: 'Análisis de riesgos: trabajo en altura', planificacion: { tema: { otro: 'Trabajo en altura sobre andamio' }, tipoTrabajo: 'exterior', condicionClimatica: 'parcial', protectorSolar: true } },
        { tipo: 'INSPECCION', titulo: 'Inspección de andamios y plataformas' },
    ]) {
        const r = await pedir('POST', '/activities', { token: admin, cuerpo: { ...a, relatorId: personas.prevencion.personaId, obraId: obras.lilas, fecha: hoy, duracion: 15, horaInicio: new Date().toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false }), ubicacion: 'Frente de obra', asistentesRequeridos: ['prevencion', 'supervisor', 'luis', 'marta', 'ana', 'diego'].map((k) => personas[k].personaId) } });
        const id = r.data?.activity?.activityId || r.data?.activityId;
        actividades.push(id);
    }
    for (const clave of ['prevencion', 'supervisor', 'luis', 'marta']) {
        await pedir('POST', `/activities/${actividades[0]}/attendance`, { token: personas[clave].token, cuerpo: { personaId: personas[clave].personaId, pin: PIN } });
    }

    for (const acc of [
        { gravedad: 'leve', diasPerdidos: 3, descripcion: 'Corte en la mano al manipular un perfil metálico sin guantes.', quien: 'luis' },
        { gravedad: 'grave', diasPerdidos: 21, descripcion: 'Caída desde andamio en la fachada norte.', quien: 'diego' },
    ]) {
        const q = personas[acc.quien];
        await pedir('POST', '/incidents', {
            token: admin,
            cuerpo: { tipo: 'accidente', obraId: obras.lilas, centroTrabajo: 'Edificio Las Lilas', trabajador: { nombre: `${q.nombre} ${q.apellidoPaterno}`, rut: q.rut, genero: 'masculino', cargo: 'Carpintero' }, fecha: hoy, hora: '10:30', descripcion: acc.descripcion, gravedad: acc.gravedad, diasPerdidos: acc.diasPerdidos },
        });
    }

    for (const [dias, origen, descripcion] of [
        [-8, 'OrganismoFiscalizador', 'Instalar barandas en el perímetro del segundo nivel.'],
        [25, 'DepartamentoPrevencion', 'Actualizar el procedimiento de trabajo en altura.'],
        [60, 'OrganismoAdministrador', 'Reponer los extintores de la bodega de materiales.'],
    ]) {
        await pedir('POST', `/estructura/prescripciones?tenantId=${empresa.tenantId}`, { token: admin, cuerpo: { obraId: obras.lilas, origen, fechaPrescripcion: fechaChile(Math.min(dias - 30, -5)), descripcion, plazoImplementacion: fechaChile(dias) } });
    }

    const { LicenciaService } = require(path.join(RAIZ, 'lib', 'services', 'LicenciaService'));
    const licencia = await LicenciaService.emitir({ email: 'correo@example.com', prellenado: {}, emitidaPor: 'capturas' });

    const temporal = await servicio.crear(empresa.tenantId, { rut: rut(10101010), nombre: 'Tomás', apellidoPaterno: 'Boceto', rol: 'trabajador', tieneAccesoWeb: true, email: 'tomas.boceto@example.com' });
    const activado = await pedir('POST', `/personas/${temporal.persona.personaId}/activar-acceso`, { token: admin, cuerpo: {} });
    const sesionTemporal = await pedir('POST', '/auth/login', { cuerpo: { rut: rut(10101010), password: activado.data?.password } });

    await pedir('POST', `/documents/${documentos[3]}/assign`, { token: admin, cuerpo: { personaIds: ['admin', 'ana', 'luis'].map((k) => personas[k].personaId), notificar: true } });
    await pedir('POST', `/documents/${documentos[4]}/assign`, { token: admin, cuerpo: { personaIds: ['admin', 'ana'].map((k) => personas[k].personaId), notificar: true } });
    for (const clave of ['admin', 'ana']) {
        const r = await pedir('POST', `/documents/${documentos[4]}/sign`, { token: personas[clave].token, cuerpo: { personaId: personas[clave].personaId, workerId: personas[clave].personaId, tipoFirma: 'documento', pin: PIN } });
        if (r.status >= 400) break;
    }

    const encuesta = async (titulo, descripcion, ruts) => {
        const r = await pedir('POST', '/surveys', { token: admin, cuerpo: { titulo, descripcion, obraId: obras.lilas, audienceType: 'personalizado', ruts, preguntas: [{ titulo: '¿Recibiste la charla de hoy?', tipo: 'multiple', opciones: ['Sí', 'No'] }] } });
        return r.data?.survey?.surveyId || r.data?.surveyId;
    };
    const encuestas = [
        await encuesta(TEXTOS.encuesta, 'Cómo se vive la seguridad en la obra.', [personas.admin.rut, personas.ana.rut]),
        await encuesta('Evaluación de la inducción', 'Tu opinión sobre la inducción.', [personas.admin.rut, personas.luis.rut]),
    ];
    const detalle = await pedir('GET', `/surveys/${encuestas[1]}`, { token: admin });
    const preguntas = (detalle.data?.survey || detalle.data)?.preguntas || [];
    await pedir('POST', `/surveys/${encuestas[1]}/responses/${personas.admin.personaId}`, { token: admin, cuerpo: { estado: 'respondida', pin: PIN, responses: preguntas.map((q) => ({ questionId: q.questionId, value: 'Sí' })) } });

    const mes = hoy.slice(0, 7);
    await pedir('POST', '/activities/plan', { token: admin, cuerpo: { obraId: obras.lilas, rangoDesde: `${mes}-01`, rangoHasta: fechaChile(18), items: [{ tipo: 'CHARLA_5MIN', periodicidad: 'diaria', horaInicio: '09:00', responsables: [personas.prevencion.personaId] }] } });

    await pedir('POST', '/inbox/send', { token: personas.prevencion.token, cuerpo: { senderId: personas.prevencion.personaId, senderName: 'Paula Ficticia', senderRol: 'prevencionista', recipientIds: [personas.admin.personaId], subject: TEXTOS.mensaje, content: 'Mañana a las 8:00 revisamos los andamios de la fachada norte.', type: 'message', priority: 'normal', obraId: obras.lilas } });

    for (const e of [['Casco de seguridad clase B', 'Casco con barbiquejo'], ['Arnés de cuerpo completo', 'Con doble cabo de vida']]) {
        await pedir('POST', `/tenants/${empresa.tenantId}/epp`, { token: admin, cuerpo: { nombre: e[0], descripcion: e[1] } });
    }
    await pedir('POST', `/personas/${personas.diego.personaId}/restablecer-pin`, { token: admin, cuerpo: { motivo: TEXTOS.motivoPin } });
    personas.diego.token = await ingresar('diego');

    if (avisos.length) throw new Error(`La siembra tuvo errores: ${avisos.join(' | ')}`);
    return {
        password: PASSWORD,
        pin: PIN,
        tenantId: empresa.tenantId,
        obras,
        documentos,
        actividades,
        personas: Object.fromEntries(Object.entries(personas).map(([k, p]) => [k, { personaId: p.personaId, rut: p.rut, nombre: `${p.nombre} ${p.apellidoPaterno}` }])),
        encuestas,
        licencia: licencia.token,
        temporal: sesionTemporal.data?.token,
    };
}

TEXTOS.obraSegunda = OBRAS[1].nombre;
TEXTOS.personaAsistida = `${PERSONAS.find((p) => p.clave === 'ana').nombre} ${PERSONAS.find((p) => p.clave === 'ana').apellidoPaterno}`;

module.exports = { sembrar, PASSWORD, PIN, TEXTOS };
