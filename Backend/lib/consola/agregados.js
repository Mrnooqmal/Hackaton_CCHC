// Cálculo de los agregados que mira la consola: docs/consola-agregados.md.
// Función pura: recibe proyecciones sin datos personales y devuelve números.

const { fechaHoraChile } = require('../utils/fechaChile');

const GLOBAL = '#GLOBAL';

const mesDe = (iso) => (typeof iso === 'string' && iso.length >= 7 ? iso.slice(0, 7) : null);

/** Entero o `null`. Nunca 0 por un dato ausente: `0` se lee como un hecho. */
function entero(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : null;
}

const redondear = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Cuenta por el valor que devuelve `clave`, salteando los nulos. */
function contarPor(lista, clave) {
    const acc = {};
    for (const it of lista || []) {
        const k = clave(it);
        if (k === null || k === undefined) continue;
        acc[k] = (acc[k] || 0) + 1;
    }
    return acc;
}

/* ─── Personas ───────────────────────────────────────────────────────────── */

function dePersonas(personas = []) {
    const activas = personas.filter((p) => p.estado !== 'inactivo');
    const conAcceso = personas.filter((p) => Boolean(p.ultimoAcceso)).length;
    return {
        total: personas.length,
        activas: activas.length,
        porRol: contarPor(personas, (p) => p.rol || 'sin_rol'),
        conAcceso,
        nuncaAccedieron: personas.length - conAcceso,
        altasPorMes: contarPor(personas, (p) => mesDe(p.createdAt)),
    };
}

/* ─── Accesos ────────────────────────────────────────────────────────────── */

/**
 * Quién todavía no entró, y qué se puede hacer al respecto.
 *
 * `personas.nuncaAccedieron` dice cuántas no han entrado nunca, que es un
 * número triste pero mudo: no distingue a quien se le puede mandar un enlace de
 * quien no tiene correo y hay que activar en terreno, y no dice cuánto queda de
 * la contraseña inicial. Sin eso, "268 personas nunca entraron" no se convierte
 * en ninguna acción.
 *
 * `pendientes` usa la misma regla que el servidor (`credenciales.pendienteDeActivacion`):
 * quien está marcado como pendiente, o tiene contraseña temporal sin fecha de
 * vencimiento. No se reimplementa acá: llega resuelta en la proyección.
 */
function deAccesos(personas = [], ahora = new Date()) {
    const pendientes = personas.filter((p) => p.activacionPendiente && p.estado !== 'inactivo'
        && p.estado !== 'desvinculado' && p.estado !== 'suspendido');
    const conCorreo = pendientes.filter((p) => p.tieneCorreo);
    const vences = pendientes
        .map((p) => p.claveInicialVence)
        .filter((v) => typeof v === 'string' && v)
        .sort();
    const vencidas = vences.filter((v) => new Date(v) < ahora).length;

    return {
        pendientes: pendientes.length,
        // A estas se les puede mandar el enlace de 72 horas desde la ficha.
        conCorreo: conCorreo.length,
        // A estas hay que activarlas en terreno: no hay a dónde escribirles.
        sinCorreo: pendientes.length - conCorreo.length,
        // Direcciones que rebotaron o se quejaron: `lib/correo.js` no les vuelve
        // a escribir nunca, así que el botón de reenviar les va a fallar siempre.
        suprimidas: pendientes.filter((p) => p.correoSuprimido).length,
        // La clave inicial vence (14 días desde el 15 de diciembre de 2026). La
        // más próxima es la que marca cuándo hay que correr la renovación.
        proximoVencimiento: vences[0] || null,
        vencidas,
    };
}

/* ─── Cargas masivas ─────────────────────────────────────────────────────── */

/**
 * Cómo le fue a la empresa cargando su nómina.
 *
 * Solo cabeceras de carga, nunca filas: las filas llevan RUT y datos del Excel,
 * y acá no entra nada de eso. `pidioCorreo` es el dato que explica por qué una
 * empresa cargó 142 personas y ninguna recibió nada: la casilla del asistente
 * nacía desmarcada.
 */
function deCargas(cargas = []) {
    const orden = [...cargas].sort((a, b) => String(b.creadaEn || '').localeCompare(String(a.creadaEn || '')));
    const ultima = orden[0] || null;
    const suma = (f) => orden.reduce((a, c) => a + (entero(f(c)) || 0), 0);

    return {
        total: orden.length,
        filas: suma((c) => c.total),
        creadas: suma((c) => c.creadas),
        fallidas: suma((c) => c.fallidas),
        // Una carga que lleva días «en proceso» es una cola atascada o filas que
        // se reintentan sin poder terminar nunca.
        enProceso: orden.filter((c) => c.estado === 'en_proceso').length,
        ultima: ultima ? {
            creadaEn: ultima.creadaEn || null,
            estado: ultima.estado || null,
            filas: entero(ultima.total),
            creadas: entero(ultima.creadas),
            fallidas: entero(ultima.fallidas),
            pidioCorreo: Boolean(ultima.enviarCorreo),
        } : null,
    };
}

/* ─── Correos ────────────────────────────────────────────────────────────── */

/**
 * Enlaces de activación que de verdad salieron.
 *
 * La pregunta «¿se enviaron los correos?» no se podía contestar: la fila de una
 * carga guarda el resultado del envío pero vence a los 30 días, y una carga sin
 * la casilla marcada no deja rastro ninguno de que no se mandó nada. El único
 * registro permanente de un envío es la auditoría, que anota
 * `credencial.enlace_activacion` dentro de la misma transacción que el token.
 *
 * Son envíos, no entregas: SES puede haber rebotado después. Para eso está
 * `accesos.suprimidas`.
 */
function deCorreos(eventos = []) {
    const enlaces = eventos.filter((e) => e.operacion === 'credencial.enlace_activacion');
    const fechas = enlaces.map((e) => e.en).filter(Boolean).sort();
    return {
        enlacesEnviados: enlaces.length,
        ultimoEnvio: fechas.length ? fechas[fechas.length - 1] : null,
        porMes: contarPor(enlaces, (e) => mesDe(e.en)),
    };
}

/* ─── Obras y masa laboral ───────────────────────────────────────────────── */

/**
 * La masa laboral sale de la dotación declarada de cada obra. Si alguna no la
 * declara, el total se marca aproximado en vez de suponer un número.
 */
function deObras(obras = []) {
    const activas = obras.filter((o) => o.estado !== 'cerrada' && o.estado !== 'inactiva');
    const dotaciones = obras.map((o) => entero(o.dotacionDeclarada));
    const sinDotacion = dotaciones.filter((d) => d === null).length;
    const declarada = dotaciones.filter((d) => d !== null).reduce((a, b) => a + b, 0);
    return {
        total: obras.length,
        activas: activas.length,
        conDotacion: obras.length - sinDotacion,
        sinDotacion,
        dotacionDeclarada: declarada,
    };
}

/**
 * Una sola masa laboral por empresa, con su origen, para que no haya dos cifras
 * distintas con el mismo nombre en el documento.
 *
 * Manda la suma de las dotaciones de las obras: la mantiene quien administra cada
 * obra. Si ninguna la declara se cae a `cantidadTrabajadores` de la ficha, y se
 * dice de dónde salió.
 */
function masaLaboralDe(obrasAgg, empresa = {}) {
    if (obrasAgg.dotacionDeclarada > 0) {
        return {
            valor: obrasAgg.dotacionDeclarada,
            origen: 'obras',
            aproximada: obrasAgg.sinDotacion > 0,
            obrasSinDeclarar: obrasAgg.sinDotacion,
        };
    }
    const deLaFicha = entero(empresa.cantidadTrabajadores);
    return {
        valor: deLaFicha,
        origen: deLaFicha === null ? 'ninguno' : 'ficha',
        // Siempre aproximada: la ficha es un número que se declaró al dar de alta
        // la empresa y nadie mantiene.
        aproximada: deLaFicha !== null,
        obrasSinDeclarar: obrasAgg.sinDotacion,
    };
}

/* ─── Cumplimiento ───────────────────────────────────────────────────────── */

/**
 * Consolida sumando ítems, no promediando porcentajes: promediar le daría a una
 * oficina de 12 personas el mismo peso que a una obra de 134.
 *
 * `cumplimiento` llega del motor del servidor tal cual; acá solo se suma.
 */
function deCumplimiento(cumplimiento = {}) {
    const ambitos = [
        ...(cumplimiento.empresa ? [cumplimiento.empresa] : []),
        ...Object.values(cumplimiento.obras || {}),
    ];
    let cumplidos = 0;
    let exigibles = 0;
    for (const a of ambitos) {
        cumplidos += entero(a?.cumplidos) || 0;
        exigibles += entero(a?.exigibles) || 0;
    }
    return {
        empresa: cumplimiento.empresa || null,
        obras: cumplimiento.obras || {},
        consolidado: {
            cumplidos,
            exigibles,
            // Sin exigibles no hay porcentaje que informar: `null`, no 0.
            progreso: exigibles > 0 ? redondear((cumplidos / exigibles) * 100, 1) : null,
        },
    };
}

/* ─── Volumen de registros ───────────────────────────────────────────────── */

/**
 * Conteos por tabla y por mes. `registros` es { TABLA: [{ createdAt }] }: cada
 * consulta proyectó solo la fecha, así que acá no hay nada que no sea un conteo.
 */
function deRegistros(registros = {}) {
    const porTabla = {};
    const porMes = {};
    let total = 0;

    for (const [tabla, items] of Object.entries(registros)) {
        const lista = items || [];
        porTabla[tabla] = lista.length;
        total += lista.length;
        for (const it of lista) {
            const m = mesDe(it.createdAt || it.fecha);
            if (!m) continue;
            porMes[m] = porMes[m] || {};
            porMes[m][tabla] = (porMes[m][tabla] || 0) + 1;
        }
    }
    return { total, porTabla, porMes };
}

/* ─── Siniestralidad ─────────────────────────────────────────────────────── */

/**
 * Las tres tasas de la Ley 16.744, sobre los totales del período y no como
 * promedio de las mensuales. Mismas fórmulas que incidents.repository.
 */
function deSiniestralidad(incidentes = [], masaLaboral = null) {
    const accidentes = incidentes.filter((i) => i.tipo === 'accidente');
    const diasPerdidos = accidentes.reduce((s, a) => s + (entero(a.diasPerdidos) || 0), 0);
    const masa = entero(masaLaboral);
    const horasTrabajadas = masa !== null ? masa * 8 * 22 : null;

    return {
        accidentes: accidentes.length,
        diasPerdidos,
        porTipo: contarPor(incidentes, (i) => i.tipo || 'sin_tipo'),
        porGravedad: contarPor(accidentes, (a) => a.gravedad || 'sin_gravedad'),
        masaLaboral: masa,
        // Sin masa laboral las tasas no existen; no se devuelven en 0, que se
        // leería como "no hay accidentes".
        tasaAccidentabilidad: masa > 0 ? redondear((accidentes.length / masa) * 100) : null,
        siniestralidad: masa > 0 ? redondear((diasPerdidos / masa) * 100) : null,
        tasaFrecuencia: horasTrabajadas > 0
            ? redondear((accidentes.length / horasTrabajadas) * 1000000)
            : null,
    };
}

/* ─── Actividad ──────────────────────────────────────────────────────────── */

const minimo = (lista) => (lista.length ? lista.reduce((a, b) => (a < b ? a : b)) : null);
const maximo = (lista) => (lista.length ? lista.reduce((a, b) => (a > b ? a : b)) : null);

/**
 * Período de uso y distribución horaria de las firmas, en hora de Chile.
 *
 * La hora importa: en la marcha blanca el 27% de las firmas cae entre 08:00 y
 * 09:00, porque se firma en la charla de cinco minutos antes de entrar a la obra.
 */
function deActividad({ registros = {}, personas = [], empresa = {} } = {}) {
    const fechas = Object.values(registros)
        .flat()
        .map((it) => it?.createdAt || it?.fecha)
        .filter((f) => typeof f === 'string' && f.length >= 10);

    const accesos = personas.map((p) => p.ultimoAcceso).filter(Boolean);
    const firmas = registros.SIGNATURES_TABLE || [];

    const porHora = {};
    for (const f of firmas) {
        const iso = f?.createdAt;
        if (typeof iso !== 'string' || Number.isNaN(new Date(iso).getTime())) continue;
        const hh = fechaHoraChile(iso).horario.slice(0, 2);
        porHora[hh] = (porHora[hh] || 0) + 1;
    }

    return {
        creadaEl: empresa.createdAt || null,
        primerRegistro: minimo(fechas),
        ultimoRegistro: maximo(fechas),
        ultimoAcceso: maximo(accesos),
        firmasPorHora: porHora,
    };
}

/* ─── El documento ───────────────────────────────────────────────────────── */

/**
 * Agregado de una empresa. Todo lo que entra son proyecciones sin datos
 * personales; todo lo que sale son conteos.
 */
function agregadoDeEmpresa({
    empresa = {},
    personas = [],
    obras = [],
    registros = {},
    incidentes = [],
    cumplimiento = {},
    cargas = [],
    eventos = [],
    calculadoEl = new Date().toISOString(),
} = {}) {
    const obrasAgg = deObras(obras);
    const masaLaboral = masaLaboralDe(obrasAgg, empresa);

    return {
        tenantId: empresa.tenantId,
        empresa: empresa.nombre || null,
        calculadoEl,
        personas: dePersonas(personas),
        accesos: deAccesos(personas, new Date(calculadoEl)),
        cargas: deCargas(cargas),
        correos: deCorreos(eventos),
        obras: obrasAgg,
        masaLaboral,
        cumplimiento: deCumplimiento(cumplimiento),
        registros: deRegistros(registros),
        siniestralidad: deSiniestralidad(incidentes, masaLaboral.valor),
        actividad: deActividad({ registros, personas, empresa }),
    };
}

/* ─── Licencias ──────────────────────────────────────────────────────────── */

/**
 * Las licencias de enrolamiento, que hoy no se ven en ninguna parte.
 *
 * Se emiten por script, una por empresa que va a entrar, y si el correo sale mal
 * hay que revocarlas y emitir otra. Sin esto, saber cuántas hay vivas, cuántas
 * se usaron y cuál está por vencer obliga a abrir la tabla.
 *
 * El estado se calcula igual que en `LicenciaService.estadoVisible`: «usada» y
 * «revocada» están guardados, y «vencida» sale de comparar la fecha, porque una
 * licencia que vence no se reescribe sola.
 */
function deLicencias(licencias = [], ahora = new Date()) {
    const estado = (l) => {
        if (l.estado === 'usada') return 'usada';
        if (l.estado === 'revocada') return 'revocada';
        return new Date(l.expiresAt) < ahora ? 'vencida' : 'vigente';
    };
    const porEstado = contarPor(licencias, estado);
    const vigentes = licencias.filter((l) => estado(l) === 'vigente');
    const proxima = vigentes
        .map((l) => l.expiresAt)
        .filter(Boolean)
        .sort()[0] || null;

    return {
        total: licencias.length,
        vigentes: porEstado.vigente || 0,
        usadas: porEstado.usada || 0,
        revocadas: porEstado.revocada || 0,
        // Una licencia vencida sin usar es una empresa que nunca entró: o se le
        // perdió el correo, o cambió de idea. Las dos cosas se preguntan.
        vencidas: porEstado.vencida || 0,
        proximoVencimiento: proxima,
    };
}

/**
 * Totales entre empresas. Suma ítems y conteos; las tasas se recalculan sobre
 * los totales, nunca promediando las de cada empresa.
 */
function agregadoGlobal(agregados = [], calculadoEl = new Date().toISOString(), licencias = null) {
    const suma = (f) => agregados.reduce((a, x) => a + (f(x) || 0), 0);

    const cumplidos = suma((a) => a.cumplimiento?.consolidado?.cumplidos);
    const exigibles = suma((a) => a.cumplimiento?.consolidado?.exigibles);
    const accidentes = suma((a) => a.siniestralidad?.accidentes);
    const diasPerdidos = suma((a) => a.siniestralidad?.diasPerdidos);
    const masa = suma((a) => a.masaLaboral?.valor);
    const aproximada = agregados.some((a) => a.masaLaboral?.aproximada);

    const porTabla = {};
    for (const a of agregados) {
        for (const [t, n] of Object.entries(a.registros?.porTabla || {})) {
            porTabla[t] = (porTabla[t] || 0) + n;
        }
    }

    return {
        tenantId: GLOBAL,
        calculadoEl,
        empresas: agregados.length,
        personas: suma((a) => a.personas?.total),
        personasConAcceso: suma((a) => a.personas?.conAcceso),
        // Pendientes de activación en todas las empresas, y a cuántas de ellas
        // se les puede escribir: es el tamaño del trabajo que falta.
        accesos: {
            pendientes: suma((a) => a.accesos?.pendientes),
            conCorreo: suma((a) => a.accesos?.conCorreo),
            sinCorreo: suma((a) => a.accesos?.sinCorreo),
            vencidas: suma((a) => a.accesos?.vencidas),
        },
        // `null` cuando no se pudo leer la tabla: cero diría que no hay ninguna.
        licencias: licencias ? deLicencias(licencias, new Date(calculadoEl)) : null,
        obras: suma((a) => a.obras?.total),
        masaLaboral: { valor: masa, aproximada },
        cumplimiento: {
            cumplidos,
            exigibles,
            progreso: exigibles > 0 ? redondear((cumplidos / exigibles) * 100, 1) : null,
        },
        siniestralidad: {
            accidentes,
            diasPerdidos,
            tasaAccidentabilidad: masa > 0 ? redondear((accidentes / masa) * 100) : null,
            siniestralidad: masa > 0 ? redondear((diasPerdidos / masa) * 100) : null,
        },
        registros: { total: suma((a) => a.registros?.total), porTabla },
    };
}

module.exports = {
    GLOBAL,
    agregadoDeEmpresa, agregadoGlobal,
    dePersonas, deAccesos, deCargas, deCorreos, deLicencias, deObras, masaLaboralDe, deCumplimiento, deRegistros, deSiniestralidad, deActividad,
    entero, mesDe,
};
