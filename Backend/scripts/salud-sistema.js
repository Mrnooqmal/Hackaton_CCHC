#!/usr/bin/env node
/**
 * Panel de estado de salud del sistema. Ver docs/salud-sistema.md.
 *
 *   node scripts/salud-sistema.js [--stage dev|prod|ambos] [--salida archivo.html]
 *   node scripts/salud-sistema.js --json
 *
 * Necesita credenciales de AWS. No despliega nada y no escribe en ninguna tabla:
 * solo lee.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const args = process.argv.slice(2);
const opcion = (n, pd) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : pd; };
const soloJson = args.includes('--json');
const stageArg = opcion('--stage', 'ambos');
const STAGES = stageArg === 'ambos' ? ['prod', 'dev'] : [stageArg];
const SALIDA = opcion('--salida', path.join(require('os').tmpdir(), 'salud-sistema.html'));

const SERVICIO = 'BuildAndServe';
const REGION = process.env.AWS_REGION || 'us-east-1';

/** Estados, de mejor a peor. El peor de un grupo manda sobre el grupo. */
const BIEN = 'bien';
const AVISO = 'aviso';
const MAL = 'mal';
const NOSE = 'nose';
const PEOR = [BIEN, NOSE, AVISO, MAL];
const peorDe = (lista) => lista.reduce((a, b) => (PEOR.indexOf(b) > PEOR.indexOf(a) ? b : a), BIEN);

function aws(...cmd) {
    const salida = execFileSync('aws', [...cmd, '--output', 'json', '--region', REGION],
        { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    return salida.trim() ? JSON.parse(salida) : null;
}
/** Una consulta que falla no puede tumbar el panel: se informa como "no se sabe". */
function intentar(fn, queEs) {
    try { return { ok: true, valor: fn() }; }
    catch (err) { return { ok: false, error: `${queEs}: ${String(err.stderr || err.message).split('\n')[0].slice(0, 160)}` }; }
}

const horas = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / 3600000 : null);
const redondear = (n, d = 1) => (n === null ? null : Math.round(n * 10 ** d) / 10 ** d);

/* ─── 1. ¿Alguien se enteraría si se cae? ────────────────────────────────── */
//
// Esta es la PRIMERA comprobación y no la última, por una razón concreta: desde
// ~21 de septiembre y hasta el 20 de noviembre de 2026 las alarmas de este
// sistema no le avisaban a nadie, porque la suscripción nunca se confirmó y SNS
// la borró a los tres días. Dos meses sin vigilancia, con todas las alarmas en
// OK. Un panel que solo mire las alarmas habría dicho que todo estaba bien.

function vigilancia(stage) {
    const r = intentar(() => {
        const topicArn = aws('cloudformation', 'describe-stack-resource',
            '--stack-name', `${SERVICIO}-${stage}`,
            '--logical-resource-id', 'AlertasOperacionTopic',
            '--query', 'StackResourceDetail.PhysicalResourceId');
        const at = aws('sns', 'get-topic-attributes', '--topic-arn', topicArn, '--query', 'Attributes');
        const subs = aws('sns', 'list-subscriptions-by-topic', '--topic-arn', topicArn, '--query', 'Subscriptions');
        return {
            confirmadas: Number(at.SubscriptionsConfirmed || 0),
            pendientes: Number(at.SubscriptionsPending || 0),
            destinos: (subs || []).map((s) => ({ protocolo: s.Protocol, destino: s.Endpoint, arn: s.SubscriptionArn })),
        };
    }, 'tópico de alarmas');
    if (!r.ok) return { estado: NOSE, detalle: r.error };

    const v = r.valor;
    // Una suscripción "PendingConfirmation" no recibe nada, y SNS la borra a los
    // 3 días: cuenta como que nadie se enteraría.
    const sinConfirmar = v.destinos.filter((d) => String(d.arn).includes('PendingConfirmation'));
    return {
        estado: v.confirmadas < 1 ? MAL : sinConfirmar.length ? AVISO : BIEN,
        confirmadas: v.confirmadas,
        pendientes: v.pendientes,
        destinos: v.destinos.map((d) => `${d.protocolo}: ${d.destino}`),
        detalle: v.confirmadas < 1
            ? 'NADIE recibe las alarmas de este ambiente.'
            : sinConfirmar.length ? `${sinConfirmar.length} suscripción(es) sin confirmar; SNS las borra a los 3 días.`
                : `${v.confirmadas} destino(s) confirmado(s).`,
    };
}

/* ─── 2. Las alarmas ─────────────────────────────────────────────────────── */

function alarmas(stage) {
    const r = intentar(() => aws('cloudwatch', 'describe-alarms',
        '--alarm-name-prefix', SERVICIO,
        '--query', `MetricAlarms[?ends_with(AlarmName, \`-${stage}\`)].{nombre:AlarmName,estado:StateValue,metrica:MetricName,desde:StateUpdatedTimestamp,umbral:Threshold}`), 'alarmas');
    if (!r.ok) return { estado: NOSE, detalle: r.error, items: [] };

    const items = (r.valor || []).map((a) => ({
        ...a,
        nombre: a.nombre.replace(`${SERVICIO}-`, '').replace(`-${stage}`, ''),
        // INSUFFICIENT_DATA en estas alarmas es lo NORMAL: vigilan cosas que casi
        // nunca pasan (un vale inválido, un evento sospechoso), así que la mayor
        // parte del tiempo no hay datos. No es un problema; no tener la alarma sí.
        salud: a.estado === 'ALARM' ? MAL : a.estado === 'OK' ? BIEN : NOSE,
    })).sort((x, y) => x.nombre.localeCompare(y.nombre));

    const enAlarma = items.filter((a) => a.salud === MAL);
    return {
        estado: enAlarma.length ? MAL : items.length < 6 ? AVISO : BIEN,
        items,
        detalle: enAlarma.length ? `${enAlarma.length} en ALARMA: ${enAlarma.map((a) => a.nombre).join(', ')}`
            : items.length < 6 ? `Solo ${items.length} alarmas; se esperaban 6.`
                : `${items.length} alarmas, ninguna disparada.`,
    };
}

/* ─── 3. Lo que falló sin que se vea desde afuera ────────────────────────── */

function metricasPropias(stage, horasAtras = 24) {
    const desde = new Date(Date.now() - horasAtras * 3600000).toISOString();
    const hasta = new Date().toISOString();
    const METRICAS = ['FallosDependencia', 'EventoSospechoso', 'ValesInvalidos', 'PinBloqueado', 'PinBloqueosPersona'];
    const r = intentar(() => METRICAS.map((m) => {
        const d = aws('cloudwatch', 'get-metric-statistics',
            '--namespace', SERVICIO, '--metric-name', m,
            '--dimensions', `Name=stage,Value=${stage}`,
            '--start-time', desde, '--end-time', hasta,
            '--period', String(horasAtras * 3600), '--statistics', 'Sum',
            '--query', 'Datapoints[0].Sum');
        return { metrica: m, total: d === null ? 0 : Number(d) };
    }), 'métricas propias');
    if (!r.ok) return { estado: NOSE, detalle: r.error, items: [] };

    const conDatos = r.valor.filter((x) => x.total > 0);
    return {
        estado: conDatos.length ? AVISO : BIEN,
        items: r.valor,
        horas: horasAtras,
        detalle: conDatos.length
            ? conDatos.map((x) => `${x.metrica}: ${x.total}`).join(' · ')
            : `Sin incidencias en ${horasAtras} h.`,
    };
}

/* ─── 4. Errores de las funciones ────────────────────────────────────────── */

function erroresLambda(stage, horasAtras = 24) {
    const desde = new Date(Date.now() - horasAtras * 3600000).toISOString();
    const r = intentar(() => {
        const fns = aws('lambda', 'list-functions',
            '--query', `Functions[?starts_with(FunctionName, \`${SERVICIO}-${stage}-\`)].FunctionName`) || [];
        const consultas = fns.map((f, i) => ({
            Id: `e${i}`, Label: f,
            MetricStat: {
                Metric: { Namespace: 'AWS/Lambda', MetricName: 'Errors', Dimensions: [{ Name: 'FunctionName', Value: f }] },
                Period: horasAtras * 3600, Stat: 'Sum',
            },
        }));
        const conErrores = [];
        for (let i = 0; i < consultas.length; i += 100) {
            const d = aws('cloudwatch', 'get-metric-data',
                '--metric-data-queries', JSON.stringify(consultas.slice(i, i + 100)),
                '--start-time', desde, '--end-time', new Date().toISOString(),
                '--query', 'MetricDataResults[].{etiqueta:Label,valores:Values}');
            for (const x of d || []) {
                const total = (x.valores || []).reduce((a, b) => a + b, 0);
                if (total > 0) conErrores.push({ funcion: x.etiqueta.replace(`${SERVICIO}-${stage}-`, ''), errores: total });
            }
        }
        return { funciones: fns.length, conErrores: conErrores.sort((a, b) => b.errores - a.errores) };
    }, 'errores de Lambda');
    if (!r.ok) return { estado: NOSE, detalle: r.error, items: [] };

    const v = r.valor;
    return {
        estado: v.conErrores.length ? AVISO : BIEN,
        items: v.conErrores.slice(0, 12),
        funciones: v.funciones,
        horas: horasAtras,
        detalle: v.conErrores.length
            ? `${v.conErrores.length} de ${v.funciones} funciones con errores en ${horasAtras} h.`
            : `${v.funciones} funciones, ninguna con errores en ${horasAtras} h.`,
    };
}

/* ─── 5. Los procesos nocturnos ──────────────────────────────────────────── */
//
// Un proceso nocturno que deja de correr no dispara ninguna alarma: simplemente
// no pasa nada, y eso es invisible. El de retención es el que no puede faltar,
// porque de él dependen los bloqueos de S3 de la evidencia.

const NOCTURNOS = [
    { fn: 'retencionDiaria', queHace: 'Plan de retención y bloqueos de S3', cada: 24, critico: true },
    { fn: 'checkEstructuraAlerts', queHace: 'Avisos de estructura preventiva', cada: 24, critico: false },
    { fn: 'checkDocumentReviewAlerts', queHace: 'Avisos de documentos por revisar', cada: 24, critico: false },
    { fn: 'alertasDerechos', queHace: 'Avisos de plazos de derechos', cada: 24, critico: false },
    { fn: 'agregadosDiarios', queHace: 'Agregados de la consola', cada: 24, critico: false },
];

function nocturnos(stage) {
    const r = intentar(() => NOCTURNOS.map((n) => {
        const nombre = `${SERVICIO}-${stage}-${n.fn}`;
        let existe = true;
        try { aws('lambda', 'get-function-configuration', '--function-name', nombre, '--query', 'FunctionName'); }
        catch { existe = false; }
        if (!existe) return { ...n, existe: false, ultima: null, invocaciones: 0 };

        const d = aws('cloudwatch', 'get-metric-statistics',
            '--namespace', 'AWS/Lambda', '--metric-name', 'Invocations',
            '--dimensions', `Name=FunctionName,Value=${nombre}`,
            '--start-time', new Date(Date.now() - 3 * 24 * 3600000).toISOString(),
            '--end-time', new Date().toISOString(),
            '--period', '3600', '--statistics', 'Sum',
            '--query', 'Datapoints[?Sum>`0`].Timestamp');
        const ultima = (d || []).sort().pop() || null;
        return { ...n, existe: true, ultima, horasDesde: redondear(horas(ultima)) };
    }), 'procesos nocturnos');
    if (!r.ok) return { estado: NOSE, detalle: r.error, items: [] };

    const items = r.valor.map((n) => {
        if (!n.existe) return { ...n, salud: n.critico ? MAL : NOSE, nota: 'la función no existe en este ambiente' };
        if (n.ultima === null) return { ...n, salud: n.critico ? MAL : AVISO, nota: 'sin invocaciones en 3 días' };
        // Margen: se da por bueno hasta 1,5 veces su período.
        const tarde = n.horasDesde > n.cada * 1.5;
        return { ...n, salud: tarde ? (n.critico ? MAL : AVISO) : BIEN, nota: `hace ${n.horasDesde} h` };
    });
    // El detalle nombra todo lo que no está bien, no solo lo crítico: decir
    // "todos corrieron en plazo" con un proceso sin medir es mentir por omisión.
    const dudosos = items.filter((x) => x.salud !== BIEN);
    return {
        estado: peorDe(items.map((x) => x.salud)),
        items,
        detalle: dudosos.length
            ? dudosos.map((x) => `${x.fn} (${x.nota})`).join(' · ')
            : 'Todos corrieron en plazo.',
    };
}

/* ─── 6. Colas ───────────────────────────────────────────────────────────── */

function colas(stage) {
    const r = intentar(() => {
        const urls = aws('sqs', 'list-queues', '--queue-name-prefix', `${SERVICIO}-`, '--query', 'QueueUrls') || [];
        return urls.filter((u) => u.endsWith(`-${stage}`)).map((u) => {
            const at = aws('sqs', 'get-queue-attributes', '--queue-url', u,
                '--attribute-names', 'ApproximateNumberOfMessages', 'ApproximateNumberOfMessagesNotVisible',
                '--query', 'Attributes');
            return {
                cola: u.split('/').pop().replace(`${SERVICIO}-`, '').replace(`-${stage}`, ''),
                esperando: Number(at.ApproximateNumberOfMessages || 0),
                enVuelo: Number(at.ApproximateNumberOfMessagesNotVisible || 0),
            };
        });
    }, 'colas');
    if (!r.ok) return { estado: NOSE, detalle: r.error, items: [] };

    const items = r.valor;
    // Una cola de fallidos con algo adentro es un trabajo que se perdió.
    const fallidos = items.filter((c) => /fallid|dlq|muerto/i.test(c.cola) && c.esperando > 0);
    const atascadas = items.filter((c) => !/fallid|dlq|muerto/i.test(c.cola) && c.esperando > 50);
    return {
        estado: fallidos.length ? MAL : atascadas.length ? AVISO : BIEN,
        items,
        detalle: fallidos.length ? `Cola de fallidos con mensajes: ${fallidos.map((c) => `${c.cola} (${c.esperando})`).join(', ')}`
            : atascadas.length ? `Colas con acumulación: ${atascadas.map((c) => c.cola).join(', ')}`
                : `${items.length} colas, sin mensajes atascados.`,
    };
}

/* ─── 7. Certificados ───────────────────────────────────────────────────── */
//
// Un certificado que vence tumba el sitio entero y no dispara ninguna de las
// alarmas del sistema. ACM los renueva solo si la validación por DNS sigue en
// pie; si el registro se borró, la renovación falla en silencio.

function certificados() {
    const r = intentar(() => {
        const arns = aws('acm', 'list-certificates', '--query', 'CertificateSummaryList[].CertificateArn') || [];
        return arns.map((a) => {
            const c = aws('acm', 'describe-certificate', '--certificate-arn', a,
                '--query', 'Certificate.{nombres:SubjectAlternativeNames,estado:Status,vence:NotAfter,renovacion:RenewalEligibility,uso:InUseBy}');
            const dias = c.vence ? Math.floor((new Date(c.vence).getTime() - Date.now()) / 86400000) : null;
            return { nombres: c.nombres, estado: c.estado, dias, enUso: (c.uso || []).length > 0 };
        });
    }, 'certificados');
    if (!r.ok) return { estado: NOSE, detalle: r.error, items: [] };

    const items = r.valor.map((c) => ({
        ...c,
        salud: c.estado !== 'ISSUED' ? (c.enUso ? MAL : AVISO)
            : c.dias !== null && c.dias < 15 ? MAL
                : c.dias !== null && c.dias < 30 ? AVISO : BIEN,
    }));
    return {
        estado: peorDe(items.map((c) => c.salud)),
        items,
        detalle: items.filter((c) => c.salud !== BIEN).map((c) => `${c.nombres[0]}: ${c.estado}${c.dias !== null ? ` (${c.dias} d)` : ''}`).join(' · ')
            || `${items.length} certificados, todos emitidos y con holgura.`,
    };
}

/* ─── 8. Qué versión corre cada ambiente ─────────────────────────────────── */

function version(stage) {
    const r = intentar(() => {
        const s = aws('cloudformation', 'describe-stacks', '--stack-name', `${SERVICIO}-${stage}`,
            '--query', 'Stacks[0].{estado:StackStatus,cuando:LastUpdatedTime,etiquetas:Tags}');
        const commit = (s.etiquetas || []).find((t) => /commit/i.test(t.Key))?.Value || null;
        return { estado: s.estado, cuando: s.cuando, commit, horasDesde: redondear(horas(s.cuando)) };
    }, 'stack');
    if (!r.ok) return { estado: NOSE, detalle: r.error };

    const v = r.valor;
    const sano = /COMPLETE$/.test(v.estado) && !/ROLLBACK/.test(v.estado);
    // `estado` de CloudFormation y `estado` de salud son dos cosas: el stack se
    // informa como `estadoStack` para que el spread no pise el de salud, que es
    // el que entra en «el peor de todos».
    return {
        estadoStack: v.estado,
        cuando: v.cuando,
        commit: v.commit,
        horasDesde: v.horasDesde,
        estado: sano ? BIEN : MAL,
        detalle: `${v.estado}, último cambio hace ${v.horasDesde} h${v.commit ? ` (${v.commit.slice(0, 8)})` : ''}`,
    };
}

/* ─── 9. Cuánto espacio le queda al stack ────────────────────────────────── */

/** Recursos que CloudFormation acepta en un stack. No es configurable. */
const TECHO_CFN = 500;

/**
 * El margen, y a partir de cuándo deja de ser una curiosidad.
 *
 * `mal` es 20 porque por debajo de eso ya no cabe una funcionalidad nueva: una
 * función con su ruta y su tabla cuesta del orden de 7, y nunca llega sola.
 * Separado del resto para poder probarlo sin hablar con AWS.
 */
function margenDelTecho(usados, limite = TECHO_CFN) {
    const margen = limite - usados;
    const estado = margen <= 20 ? MAL : margen <= 60 ? AVISO : BIEN;
    return { usados, limite, margen, estado };
}

function techo(stage) {
    const r = intentar(() => {
        // Sin `--query length(...)`: esa expresión se aplica por página, así que
        // con 454 recursos imprime «100 100 100 100 54» y la cuenta sale 100. El
        // CLI pagina solo cuando se le pide el JSON completo; se cuenta acá.
        const res = aws('cloudformation', 'list-stack-resources',
            '--stack-name', `${SERVICIO}-${stage}`, '--query', 'StackResourceSummaries[].ResourceType');
        const porTipo = {};
        for (const t of res || []) porTipo[t] = (porTipo[t] || 0) + 1;
        return { usados: (res || []).length, porTipo };
    }, 'recursos del stack');
    if (!r.ok) return { estado: NOSE, detalle: r.error };

    const m = margenDelTecho(r.valor.usados);
    const top = Object.entries(r.valor.porTipo).sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([t, n]) => `${n} ${t.replace('AWS::', '')}`).join(', ');
    return {
        ...m,
        porTipo: r.valor.porTipo,
        detalle: `${m.usados} de ${m.limite} recursos, quedan ${m.margen}` + (top ? ` · ${top}` : ''),
    };
}

/* ─── 10. ¿Responde? ─────────────────────────────────────────────────────── */

function responde(url, queEs) {
    if (!url) return { estado: NOSE, detalle: `${queEs}: sin URL` };
    const r = intentar(() => {
        const t0 = Date.now();
        const codigo = execFileSync('curl', ['-sS', '-o', '/dev/null', '-w', '%{http_code}',
            '--max-time', '15', url], { encoding: 'utf8' }).trim();
        return { codigo, ms: Date.now() - t0 };
    }, queEs);
    if (!r.ok) return { estado: MAL, detalle: `${queEs}: no responde` };

    const { codigo, ms } = r.valor;
    // Un 401 o 403 es una respuesta: la API está en pie y está negando, que es
    // su trabajo. Lo que importa es que conteste algo y no un 5xx.
    const n = Number(codigo);
    return {
        estado: n === 0 ? MAL : n >= 500 ? MAL : n >= 400 && n < 500 ? BIEN : BIEN,
        codigo, ms, url,
        detalle: `HTTP ${codigo} en ${ms} ms`,
    };
}

/* ─── El informe ─────────────────────────────────────────────────────────── */

function informeDe(stage) {
    const salidaStack = (clave) => {
        try {
            return aws('cloudformation', 'describe-stacks', '--stack-name', `${SERVICIO}-${stage}`,
                '--query', `Stacks[0].Outputs[?OutputKey=='${clave}'].OutputValue | [0]`);
        } catch { return null; }
    };
    const api = salidaStack('HttpApiUrl');

    const bloques = {
        vigilancia: vigilancia(stage),
        alarmas: alarmas(stage),
        version: version(stage),
        techo: techo(stage),
        api: responde(api ? `${api}/personas` : null, 'API'),
        nocturnos: nocturnos(stage),
        colas: colas(stage),
        metricas: metricasPropias(stage),
        lambda: erroresLambda(stage),
    };
    return { stage, estado: peorDe(Object.values(bloques).map((b) => b.estado)), bloques };
}

function main() {
    const inicio = new Date().toISOString();
    if (!soloJson) process.stderr.write(`\n  Revisando ${STAGES.join(' y ')}…\n`);

    const ambientes = STAGES.map((s) => {
        if (!soloJson) process.stderr.write(`  · ${s}\n`);
        return informeDe(s);
    });
    const certs = certificados();
    const frontend = {
        prod: responde('https://buildandserve.cl', 'Frontend prod'),
        dev: responde('https://dev.buildandserve.cl', 'Frontend dev'),
    };

    const informe = {
        generadoEl: inicio,
        estado: peorDe([...ambientes.map((a) => a.estado), certs.estado, ...Object.values(frontend).map((f) => f.estado)]),
        ambientes, certificados: certs, frontend,
    };

    if (soloJson) { process.stdout.write(`${JSON.stringify(informe, null, 2)}\n`); return; }

    fs.writeFileSync(SALIDA, require('./salud-sistema-html')(informe));
    const etiqueta = { bien: 'TODO BIEN', aviso: 'CON AVISOS', mal: 'CON PROBLEMAS', nose: 'INCOMPLETO' }[informe.estado];
    process.stderr.write(`\n  Estado general: ${etiqueta}\n`);
    for (const a of informe.ambientes) {
        process.stderr.write(`\n  ── ${a.stage} (${a.estado}) ──\n`);
        for (const [k, b] of Object.entries(a.bloques)) {
            const marca = { bien: ' ok ', aviso: 'AVISO', mal: ' MAL', nose: ' ?? ' }[b.estado];
            process.stderr.write(`    [${marca}] ${k.padEnd(12)} ${b.detalle}\n`);
        }
    }
    process.stderr.write(`\n  Panel: ${SALIDA}\n\n`);
}

if (require.main === module) main();

module.exports = { _interno: { margenDelTecho, peorDe, TECHO_CFN } };
