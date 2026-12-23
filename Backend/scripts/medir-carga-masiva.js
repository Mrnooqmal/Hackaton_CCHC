#!/usr/bin/env node

const args = process.argv.slice(2);
const valorDe = (flag) => {
    const i = args.indexOf(flag);
    return i !== -1 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
};
const stage = valorDe('--stage');
const modo = valorDe('--modo') || 'desplegado';
const totalFilas = Number(valorDe('--filas') || 400);
const etiqueta = valorDe('--etiqueta') || modo;

if (stage !== 'dev' || !['desplegado', 'local'].includes(modo)) {
    console.error('\n  Uso: node scripts/medir-carga-masiva.js --stage dev [--modo desplegado|local] [--filas 400] [--etiqueta antes]\n  Solo corre en dev.\n');
    process.exit(1);
}
if (!Number.isInteger(totalFilas) || totalFilas < 1 || totalFilas > 1000) {
    console.error('\n  --filas va de 1 a 1000.\n');
    process.exit(1);
}
if (!process.env.AWS_PROFILE && !process.env.AWS_ACCESS_KEY_ID) {
    console.error('\n  Falta AWS_PROFILE.\n');
    process.exit(1);
}
process.env.AWS_REGION = process.env.AWS_REGION || 'us-east-1';

const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { cargarEntornoDe } = require('./entorno');

if (modo === 'local') {
    cargarEntornoDe(stage, 'trabajadorCola');
    cargarEntornoDe(stage, 'personasModule');
}

const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand } = require('@aws-sdk/lib-dynamodb');
const desechable = require('./e2e/empresa-desechable');
const { ambiente, crearCliente } = require('./e2e/cliente');
const { pdfDeUnaPagina } = require('./e2e/pdf-minimo');

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION }));
const TABLA_DOCUMENTOS = `BuildAndServe-documents-${stage}`;
const FUNCION_COLA = `/aws/lambda/BuildAndServe-${stage}-trabajadorCola`;
const CUERPO_RUT_DESDE = 45_000_000;
const LOTE = 10;
const CONCURRENCIA = 5;
const TIMEOUT_COLA_MS = 60_000;

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const exigir = (ok, mensaje, r) => {
    if (!ok) throw new Error(`${mensaje}${r ? `: HTTP ${r.status} ${JSON.stringify(r.cuerpo).slice(0, 300)}` : ''}`);
};

function digitoVerificador(cuerpo) {
    let suma = 0;
    let factor = 2;
    for (const d of String(cuerpo).split('').reverse()) {
        suma += Number(d) * factor;
        factor = factor === 7 ? 2 : factor + 1;
    }
    const dv = 11 - (suma % 11);
    return dv === 11 ? '0' : dv === 10 ? 'K' : String(dv);
}

const rutSintetico = (base, i) => {
    const cuerpo = base + i;
    return `${cuerpo}-${digitoVerificador(cuerpo)}`;
};

async function entrar(c, empresa) {
    const login = await c.pedir('POST', '/auth/login', { cuerpo: { rut: empresa.adminRut, password: empresa.adminPassword } });
    exigir(login.status === 200 && login.cuerpo?.data?.token, 'No se pudo entrar como administrador', login);
    const nueva = `Medicion-${crypto.randomBytes(6).toString('hex')}`;
    const cambio = await c.pedir('POST', '/auth/change-password', {
        token: login.cuerpo.data.token,
        cuerpo: { passwordNuevo: nueva, confirmarPassword: nueva },
    });
    exigir(cambio.status === 200, 'No se pudo cambiar la contraseña del administrador', cambio);
    return cambio.cuerpo?.data?.token || login.cuerpo.data.token;
}

async function subirPlantilla(c, token, tenantId) {
    const archivo = pdfDeUnaPagina('Plantilla de medición', ['Documento de prueba de la carga masiva.']);
    const huella = crypto.createHash('sha256').update(archivo).digest('base64');
    const pre = await c.pedir('POST', '/uploads/presigned-url', {
        token,
        cuerpo: { fileName: 'plantilla.pdf', fileType: 'application/pdf', fileSize: archivo.length, categoria: 'documentos', tenantId, checksumSha256: huella },
    });
    exigir(pre.status === 200 && pre.cuerpo?.data?.uploadUrl, 'No se pudo prefirmar la plantilla', pre);
    const puesto = await fetch(pre.cuerpo.data.uploadUrl, {
        method: 'PUT', body: archivo, headers: { 'Content-Type': 'application/pdf', 'x-amz-checksum-sha256': huella },
    });
    exigir(puesto.ok, `S3 rechazó la plantilla (HTTP ${puesto.status})`);
    const conf = await c.pedir('POST', '/uploads/confirm', {
        token, cuerpo: { fileKey: pre.cuerpo.data.fileKey, fileName: 'plantilla.pdf', fileType: 'application/pdf', fileSize: archivo.length },
    });
    exigir(conf.status === 200, 'No se pudo confirmar la plantilla', conf);
    return pre.cuerpo.data.fileKey;
}

async function prepararCatalogo(c, token, tenantId, fileKey) {
    const leido = await c.pedir('GET', `/tenants/${tenantId}/cargos`, { token });
    exigir(leido.status === 200, 'No se pudo leer el catálogo de cargos', leido);
    const cargos = leido.cuerpo.data.cargos.map((cargo) => ({
        ...cargo,
        kit: cargo.kit.map((it) => (it.alcancePlantilla === 'tenant'
            ? { ...it, plantilla: { fileKey, nombre: 'plantilla.pdf', tipo: 'application/pdf', subidoEn: new Date().toISOString() } }
            : it)),
    }));
    const guardado = await c.pedir('PUT', `/tenants/${tenantId}/cargos`, { token, cuerpo: { cargos } });
    exigir(guardado.status === 200, 'No se pudo guardar el catálogo de cargos', guardado);
    const carpintero = cargos.find((x) => x.codigo === 'CARPINTERO') || cargos[0];
    return { cargo: carpintero.label, documentosPorPersona: carpintero.kit.filter((it) => it.alcancePlantilla === 'tenant').length };
}

async function crearObra(c, token) {
    const r = await c.pedir('POST', '/obras', {
        token, cuerpo: { nombre: 'Obra Medicion Carga', fechaInicio: new Date().toISOString().slice(0, 10) },
    });
    exigir(r.status === 201, 'No se pudo crear la obra', r);
    return r.cuerpo.data.obra;
}

function filasSinteticas(n, { cargo, obra }) {
    const base = CUERPO_RUT_DESDE + crypto.randomInt(4_000_000);
    return Array.from({ length: n }, (_, i) => ({
        filaExcel: i + 2,
        rut: rutSintetico(base, i),
        nombre: `Persona${i + 1}`,
        apellidoPaterno: 'Medicion',
        apellidoMaterno: 'Carga',
        rol: 'Persona trabajadora',
        cargo,
        obra: obra.nombre,
    }));
}

async function confirmarDesplegado(c, token, filas) {
    const conf = await c.pedir('POST', '/personas/carga-masiva/confirmar', { token, cuerpo: { filas, sendWelcomeEmail: false } });
    exigir(conf.status === 202 && conf.cuerpo?.data?.cargaId, 'No se pudo confirmar la carga', conf);
    return { cargaId: conf.cuerpo.data.cargaId };
}

function prepararColaLocal() {
    const cola = require('../lib/cola');
    const capturados = [];
    const encolarReal = cola.encolar;
    cola.encolar = async (nombre, mensajes, opciones) => {
        if (nombre !== 'CARGAS') return encolarReal(nombre, mensajes, opciones);
        for (const m of mensajes) capturados.push({ cuerpo: m, intento: 1 });
        return undefined;
    };
    return capturados;
}

async function confirmarLocal(capturados, tenantId, iniciadaPor, filas, obraId) {
    const cargas = require('../lib/cargas');
    const validadas = filas.map((fila) => ({
        fila, valida: true, rutKey: fila.rut.replace(/[.-]/g, '').toLowerCase(), obraIds: [obraId], supervisorRutKey: null,
    }));
    const r = await cargas.crearCarga({ tenantId, filas: validadas, enviarCorreo: false, iniciadaPor: { personaId: iniciadaPor, nombre: 'Medicion' } });
    const trabajador = require('../handlers/cola/trabajador');
    const lotes = [];
    let reintentos = 0;
    const correr = async () => {
        for (;;) {
            const tanda = capturados.splice(0, LOTE);
            if (!tanda.length) {
                if (capturados.length === 0) return;
                continue;
            }
            const Records = tanda.map((m, i) => ({
                messageId: `${Date.now()}-${i}-${crypto.randomBytes(3).toString('hex')}`,
                body: JSON.stringify(m.cuerpo),
                attributes: { ApproximateReceiveCount: String(m.intento) },
                _m: m,
            }));
            const t0 = Date.now();
            const salida = await trabajador.handler({ Records });
            lotes.push(Date.now() - t0);
            const fallidos = new Set((salida.batchItemFailures || []).map((f) => f.itemIdentifier));
            for (const rec of Records) {
                if (!fallidos.has(rec.messageId)) continue;
                reintentos++;
                if (rec._m.intento < 6) capturados.push({ cuerpo: rec._m.cuerpo, intento: rec._m.intento + 1 });
            }
        }
    };
    const ejecucion = Promise.all(Array.from({ length: CONCURRENCIA }, correr));
    return { cargaId: r.cargaId, ejecucion, lotes, reintentos: () => reintentos };
}

async function seguir(c, token, cargaId) {
    const muestras = [];
    const inicio = Date.now();
    let ultimo = null;
    let sinAvance = 0;
    for (;;) {
        await esperar(5000);
        const r = await c.pedir('GET', `/personas/cargas/${cargaId}`, { token });
        if (r.status !== 200) continue;
        const e = r.cuerpo.data;
        const procesadas = e.procesadas ?? 0;
        muestras.push({ s: Math.round((Date.now() - inicio) / 1000), procesadas });
        process.stdout.write(`\r   ${muestras.at(-1).s}s  procesadas ${procesadas}/${e.total}  creadas ${e.creadas}  fallidas ${e.fallidas}   `);
        if (procesadas >= e.total) return { estado: e, muestras, segundos: (Date.now() - inicio) / 1000 };
        sinAvance = procesadas === ultimo ? sinAvance + 1 : 0;
        ultimo = procesadas;
        if (sinAvance >= 120) return { estado: e, muestras, segundos: (Date.now() - inicio) / 1000, detenida: true };
    }
}

const percentil = (lista, p) => {
    if (!lista.length) return null;
    const orden = [...lista].sort((a, b) => a - b);
    return orden[Math.min(orden.length - 1, Math.floor((p / 100) * orden.length))];
};

function duracionesDesplegadas(desde, hasta) {
    const consulta = 'filter @type = "REPORT" | stats count() as lotes, avg(@duration) as prom, pct(@duration, 50) as p50, pct(@duration, 95) as p95, max(@duration) as max, max(@maxMemoryUsed) as memoria';
    const id = JSON.parse(execFileSync('aws', [
        'logs', 'start-query', '--log-group-name', FUNCION_COLA,
        '--start-time', String(Math.floor(desde / 1000)), '--end-time', String(Math.ceil(hasta / 1000) + 60),
        '--query-string', consulta, '--output', 'json',
    ], { encoding: 'utf8' })).queryId;
    for (let i = 0; i < 30; i++) {
        execFileSync('sleep', ['2']);
        const r = JSON.parse(execFileSync('aws', ['logs', 'get-query-results', '--query-id', id, '--output', 'json'], { encoding: 'utf8' }));
        if (r.status === 'Complete') return Object.fromEntries((r.results[0] || []).map((x) => [x.field, x.value]));
    }
    return null;
}

function tiemposAgotados(desde, hasta) {
    const r = JSON.parse(execFileSync('aws', [
        'logs', 'filter-log-events', '--log-group-name', FUNCION_COLA,
        '--start-time', String(desde), '--end-time', String(hasta + 60_000),
        '--filter-pattern', '"Task timed out"', '--output', 'json',
    ], { encoding: 'utf8' }));
    return (r.events || []).length;
}

async function documentosDeLaEmpresa(tenantId) {
    const items = [];
    let desde;
    do {
        const r = await doc.send(new QueryCommand({
            TableName: TABLA_DOCUMENTOS, IndexName: 'tenantId-index',
            KeyConditionExpression: 'tenantId = :t', ExpressionAttributeValues: { ':t': tenantId },
            ProjectionExpression: 'documentId, tipo, obraId, asignaciones, estado',
            ...(desde ? { ExclusiveStartKey: desde } : {}),
        }));
        items.push(...(r.Items || []));
        desde = r.LastEvaluatedKey;
    } while (desde);
    return items;
}

function revisarDocumentos(documentos, adminId) {
    const porPersona = new Map();
    for (const d of documentos) {
        for (const a of d.asignaciones || []) {
            if (!a.personaId || a.personaId === adminId) continue;
            if (!porPersona.has(a.personaId)) porPersona.set(a.personaId, []);
            porPersona.get(a.personaId).push(d);
        }
    }
    let conDuplicados = 0;
    for (const lista of porPersona.values()) {
        const claves = lista.map((d) => `${d.obraId || 'empresa'}|${d.tipo}`);
        if (new Set(claves).size !== claves.length) conDuplicados++;
    }
    const cantidades = [...porPersona.values()].map((l) => l.length);
    return {
        documentos: documentos.length,
        personasConDocumentos: porPersona.size,
        personasConDuplicados: conDuplicados,
        minimoPorPersona: cantidades.length ? Math.min(...cantidades) : 0,
        maximoPorPersona: cantidades.length ? Math.max(...cantidades) : 0,
    };
}

(async () => {
    const amb = ambiente(stage);
    const c = crearCliente(amb);
    console.log(`\n  Medición de la carga masiva en ${stage}, modo ${modo} (${etiqueta}), ${totalFilas} filas\n  API: ${amb.api}\n`);
    const capturados = modo === 'local' ? prepararColaLocal() : null;
    await desechable.borrarPendientes(stage);

    let tenantId = null;
    const ids = [];
    let error = null;
    let errorBorrado = null;
    let resultado = null;
    let interrumpido = false;
    const alInterrumpir = () => {
        if (interrumpido) process.exit(130);
        interrumpido = true;
        console.error('\n  Interrumpida: se borra la empresa. Otra interrupción corta sin borrar.');
    };
    process.on('SIGINT', alInterrumpir);
    process.on('SIGTERM', alInterrumpir);

    try {
        const empresa = await desechable.crearEmpresa(stage);
        tenantId = empresa.tenantId;
        ids.push(empresa.adminPersonaId);
        console.log(`  Empresa desechable: ${empresa.nombre} (${tenantId})`);
        const token = await entrar(c, empresa);
        const fileKey = await subirPlantilla(c, token, tenantId);
        const { cargo, documentosPorPersona } = await prepararCatalogo(c, token, tenantId, fileKey);
        const obra = await crearObra(c, token);
        console.log(`  Cargo "${cargo}" con ${documentosPorPersona} documentos con plantilla; obra ${obra.obraId}`);

        const filas = filasSinteticas(totalFilas, { cargo, obra });
        const inicio = Date.now();
        const lanzada = modo === 'local'
            ? await confirmarLocal(capturados, tenantId, empresa.adminPersonaId, filas, obra.obraId)
            : await confirmarDesplegado(c, token, filas);
        console.log(`  Carga ${lanzada.cargaId} confirmada\n`);
        const seguimiento = await seguir(c, token, lanzada.cargaId);
        if (lanzada.ejecucion) await lanzada.ejecucion;
        const fin = Date.now();
        console.log('\n');

        const lotes = lanzada.lotes ? {
            lotes: lanzada.lotes.length,
            p50: percentil(lanzada.lotes, 50), p95: percentil(lanzada.lotes, 95), max: Math.max(...lanzada.lotes),
            sobre60s: lanzada.lotes.filter((ms) => ms > TIMEOUT_COLA_MS).length,
            reintentos: lanzada.reintentos(),
        } : { ...duracionesDesplegadas(inicio, fin), tiemposAgotados: tiemposAgotados(inicio, fin) };

        resultado = {
            etiqueta, modo, filas: totalFilas,
            totalSegundos: Number(seguimiento.segundos.toFixed(1)), detenida: Boolean(seguimiento.detenida),
            creadas: seguimiento.estado.creadas, fallidas: seguimiento.estado.fallidas,
            pendientes: seguimiento.estado.total - seguimiento.estado.procesadas,
            motivos: [...new Set((seguimiento.estado.filasFallidas || []).map((f) => f.motivo).filter(Boolean))].slice(0, 5),
            colaMs: lotes,
            documentos: revisarDocumentos(await documentosDeLaEmpresa(tenantId), empresa.adminPersonaId),
            documentosEsperadosPorPersona: documentosPorPersona,
            avance: seguimiento.muestras.filter((_, i) => i % 6 === 0),
        };
    } catch (err) {
        error = err;
        tenantId = tenantId || err.tenantId || null;
    } finally {
        if (tenantId) {
            try {
                await desechable.borrarEmpresa(stage, tenantId, ids);
            } catch (err) {
                errorBorrado = err;
            }
        }
    }

    if (resultado) console.log(JSON.stringify(resultado, null, 2));
    if (error) console.error(`\n  La medición falló: ${error.stack || error.message}`);
    if (errorBorrado) console.error(`\n  EL BORRADO NO QUEDÓ CONFIRMADO: ${errorBorrado.message}`);
    return !error && !errorBorrado ? 0 : 1;
})().then((codigo) => process.exit(codigo), (err) => {
    console.error(`\n  Error: ${err.message}\n`);
    process.exit(1);
});
