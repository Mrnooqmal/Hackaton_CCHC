#!/usr/bin/env node
/**
 * Reporte de personas y documentos que quedaron mal por los errores de cargos
 * corregidos en diciembre de 2026. SOLO LEE: el cliente rechaza cualquier
 * comando que no sea Query o Scan.
 *
 *   AWS_PROFILE=<perfil> node scripts/reporte-cargos.js --stage dev|prod [--empresa <tenantId>] [--salida archivo.xlsx]
 *
 * Qué errores busca:
 *  1. La carga masiva guardaba como «Otro» (o como el cargo de fábrica más
 *     parecido) un cargo creado o renombrado por la empresa.
 *  2. El onboarding entregaba el kit de ese otro cargo.
 *  3. Al cambiar de cargo seguía activo el IRL del anterior y no se creaba el nuevo.
 *
 * El archivo lleva nombres de personas: NO va al repositorio. No lee RUT ni salud.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand, ScanCommand } = require('@aws-sdk/lib-dynamodb');
const ds44 = require('../lib/ds44');

const EMPRESA_DOC_TIPOS = ['REGLAMENTO_INTERNO', 'POLITICA_SSO'];
const SIN_DOCUMENTO = ['ENTREGA_EPP', 'ENCUESTA', 'INGRESO_VIGILANCIA'];

/** Cómo se resolvía un cargo antes del arreglo: solo con los de fábrica. */
const comoAntes = (texto) => ds44.normalizeCargoCodigo(texto, ds44.DS44_CARGOS);
/** Las personas de la carga masiva en cola tienen un identificador v5 (lib/cargas.js, personaIdDe). */
const vinoPorExcel = (p) => String(p.personaId || '')[14] === '5';
const nombreDe = (p) => [p.nombre, p.apellidoPaterno || p.apellido, p.apellidoMaterno].filter(Boolean).join(' ');
const claveDoc = (d) => d.kitItemKey || d.tipo;

/**
 * Por qué un cargo guardado por la carga masiva puede no ser el que decía el
 * Excel, o null si no hay motivo para dudar.
 */
function motivoDeDuda(p, codigo, catalogo) {
    const real = ds44.resolverCargo(codigo, catalogo);
    if (!real || !vinoPorExcel(p)) return null;
    // Los cargos de la empresa que el sistema anterior habría guardado con este código.
    const confundibles = catalogo.filter((c) => c.codigo !== real && comoAntes(c.label) === real).map((c) => `«${c.label}»`);
    if (confundibles.length) {
        return { causa: 'Error corregido', problema: `Si el Excel decía ${confundibles.slice(0, 4).join(', ')}${confundibles.length > 4 ? ` u otro de ${confundibles.length} cargos` : ''}, se guardó con este cargo` };
    }
    if (real === 'OTRO') return { causa: 'Cargo no reconocido', problema: 'Quedó en el cargo «Otro»: el Excel pudo decir un cargo que la empresa no tiene en su lista' };
    return null;
}

/** Una fila por persona con algo que decir de su cargo; null si está bien. */
function analizarPersona(p, catalogo, nombre) {
    const enObra = [...new Set((p.asignaciones || []).flatMap((a) => a.cargos || []))];
    const propios = [...new Set([p.cargo, ...enObra].filter(Boolean))];
    const fila = {
        personaId: p.personaId, persona: nombreDe(p), cargo: p.cargo ? nombre(p.cargo) : 'Sin cargo', cargoEnObra: enObra.map(nombre).join(', '),
        origen: vinoPorExcel(p) ? 'Carga por Excel' : 'Creada a mano', sugerido: '',
    };
    const inexistentes = propios.filter((c) => !ds44.resolverCargo(c, catalogo));
    if (inexistentes.length) {
        return { ...fila, certeza: 'Seguro', causa: 'Cargo inexistente', problema: `${inexistentes.map((c) => `«${nombre(c)}»`).join(', ')} no está entre los cargos de la empresa` };
    }
    const codigo = (c) => ds44.resolverCargo(c, catalogo);
    const distinto = Boolean(p.cargo) && enObra.length > 0 && !enObra.some((c) => codigo(c) === codigo(p.cargo));
    const duda = propios.map((c) => motivoDeDuda(p, c, catalogo)).find(Boolean);
    if (distinto) {
        // Alguien corrigió el cargo en la obra y no en la ficha: es la mejor pista que queda.
        const obraDudosa = enObra.some((c) => motivoDeDuda(p, c, catalogo));
        return {
            ...fila, certeza: 'Por revisar', causa: duda?.causa || 'Ficha y obra distintas',
            problema: `Su ficha y su obra tienen cargos distintos${duda ? `. ${duda.problema}` : ''}`,
            sugerido: duda && !obraDudosa ? enObra.map(nombre).join(', ') : '',
        };
    }
    return duda ? { ...fila, certeza: 'Por revisar', ...duda } : null;
}

/**
 * Función pura: recibe lo guardado de una empresa y devuelve los hallazgos.
 * @returns {{ personas: object[], documentos: object[], faltantes: object[], otrosFaltantes: number }}
 */
function analizarEmpresa({ tenant, personas = [], obras = [], documentos = [] }) {
    const reglas = tenant.reglas || {};
    const catalogo = ds44.catalogoDeCargos(reglas.cargos);
    const nombre = ds44.nombradorDeCargos(reglas);
    const r = { personas: [], documentos: [], faltantes: [], otrosFaltantes: 0 };
    const obraPorId = new Map(obras.map((o) => [o.obraId, o]));

    // De qué cargos es cada archivo de plantilla, de la empresa y de cada obra.
    const duenos = new Map();
    const anotar = (archivo, cargo) => archivo && duenos.set(archivo, (duenos.get(archivo) || new Set()).add(cargo));
    for (const c of catalogo) for (const it of c.kit || []) anotar(it.plantilla?.fileKey, c.codigo);
    for (const o of obras) {
        for (const [cargo, items] of Object.entries(o.plantillasOnboarding || {})) {
            for (const pl of Object.values(items || {})) anotar(pl?.fileKey, ds44.normalizeCargoCodigo(cargo, reglas.cargos));
        }
    }

    const porPersonaObra = new Map();
    for (const d of documentos) {
        if (d.clasificacion !== 'diario' || d.estado === 'archivado' || !d.cargosOrigen?.length) continue;
        for (const a of d.asignaciones || []) {
            const k = `${a.personaId}|${d.obraId}`;
            porPersonaObra.set(k, [...(porPersonaObra.get(k) || []), d]);
        }
    }

    for (const p of personas) {
        const hallazgo = analizarPersona(p, catalogo, nombre);
        if (hallazgo) r.personas.push(hallazgo);
        for (const asig of p.asignaciones || []) {
            if (asig.estado && asig.estado !== 'activa' && asig.estado !== 'activo') continue;
            const obra = obraPorId.get(asig.obraId) || {};
            const crudos = asig.cargos?.length ? asig.cargos : [p.cargo].filter(Boolean);
            const cargos = [...new Set(crudos.map((c) => ds44.normalizeCargoCodigo(c, reglas.cargos)))];
            const kit = cargos.length ? ds44.resolveKitUnion(reglas.cargos, cargos) : [];
            const docs = porPersonaObra.get(`${p.personaId}|${asig.obraId}`) || [];
            const base = {
                personaId: p.personaId, persona: nombreDe(p), obra: obra.nombre || asig.obraId,
                cargo: cargos.map(nombre).join(', ') || 'Sin cargo',
            };
            const esperado = (it) => {
                if (it.alcancePlantilla === 'tenant') return it.plantilla?.fileKey || null;
                if (it.alcancePlantilla !== 'obra') return null;
                for (const c of it.cargosOrigen) {
                    const m = obra.plantillasOnboarding?.[c] || {};
                    const pl = m[it.key] || m[it.tipo];
                    if (pl?.fileKey) return pl.fileKey;
                }
                return null;
            };

            const malos = new Map();
            for (const d of docs) {
                const it = kit.find((x) => x.key === claveDoc(d)) || kit.find((x) => x.tipo === d.tipo);
                const suyos = ds44.cargosDeDocumento(d, reglas.cargos, crudos);
                const deOtro = !suyos.some((c) => cargos.includes(c));
                const malAnotado = !d.cargosOrigen.some((c) => cargos.includes(c));
                const archivoEsperado = it ? esperado(it) : null;
                const mismoArchivo = Boolean(d.s3Key) && d.s3Key === archivoEsperado;
                const duenosArchivo = [...(duenos.get(d.s3Key) || [])];
                const archivoAjeno = duenosArchivo.length > 0 && !duenosArchivo.some((c) => cargos.includes(c));

                let problema = null; let certeza = 'Seguro';
                // Nació del cargo que la persona tiene hoy, pero ese cargo está en duda.
                const enDuda = !deOtro && crudos.every((c) => motivoDeDuda(p, c, catalogo));
                if (enDuda) {
                    problema = 'Se creó con un cargo por revisar: si el cargo cambia, este documento también';
                    certeza = 'Por revisar';
                } else if (mismoArchivo) problema = null; // anotado con otro cargo, pero es el archivo correcto
                else if (!cargos.length) problema = 'La persona no tiene cargo en la obra y conserva un documento de un cargo';
                else if (!it && (deOtro || malAnotado)) problema = 'No forma parte del kit de su cargo';
                else if (it && (deOtro || archivoAjeno)) problema = 'Es de otro cargo';
                else if (it && malAnotado && d.s3Key && archivoEsperado) {
                    problema = 'Su archivo no es el vigente de su cargo: puede ser de otro cargo o una versión anterior';
                    certeza = 'Por revisar';
                }
                if (!problema) continue;
                if (!enDuda) malos.set(claveDoc(d), d);
                const asignacion = (d.asignaciones || []).find((a) => a.personaId === p.personaId) || {};
                const firmado = asignacion.estado === 'firmado' || Boolean(asignacion.fechaFirma);
                r.documentos.push({
                    ...base, documento: d.titulo || d.tipo, problema, certeza,
                    cargoDelDocumento: (archivoAjeno ? duenosArchivo : d.cargosOrigen).map(nombre).join(', '),
                    archivo: d.archivoNombre || 'Sin archivo', firmado: firmado ? 'Sí' : 'No',
                    creado: String(d.createdAt || '').slice(0, 10), documentId: d.documentId,
                });
            }

            const afectada = malos.size > 0 || crudos.some((c) => comoAntes(c) !== ds44.normalizeCargoCodigo(c, reglas.cargos));
            for (const it of kit) {
                if (EMPRESA_DOC_TIPOS.includes(it.tipo) || SIN_DOCUMENTO.includes(it.accion) || !esperado(it)) continue;
                if (it.cargosOrigen.every((c) => obra.aplicabilidadKit?.[c]?.[it.key] === 'no_aplica')) continue;
                const tiene = docs.some((d) => (claveDoc(d) === it.key || d.tipo === it.tipo) && malos.get(claveDoc(d)) !== d);
                if (tiene) continue;
                if (!afectada) { r.otrosFaltantes++; continue; }
                r.faltantes.push({
                    ...base, documento: it.titulo,
                    detalle: malos.has(it.key) ? 'En su lugar tiene el de otro cargo' : 'No se le creó',
                });
            }
        }
    }
    return r;
}

// ─── Lectura ─────────────────────────────────────────────────────────────────

function clienteDeLectura() {
    const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }));
    return {
        async todo(Comando, params) {
            if (Comando !== QueryCommand && Comando !== ScanCommand) throw new Error('Este reporte solo lee');
            const items = [];
            let desde;
            do {
                const r = await doc.send(new Comando({ ...params, ExclusiveStartKey: desde }));
                items.push(...(r.Items || []));
                desde = r.LastEvaluatedKey;
            } while (desde);
            return items;
        },
    };
}

/** Solo los campos que el análisis usa: ni RUT, ni salud, ni contacto, ni credenciales. */
const proyeccion = (campos) => ({
    ProjectionExpression: campos.map((c) => `#${c}`).join(', '),
    ExpressionAttributeNames: Object.fromEntries(campos.map((c) => [`#${c}`, c])),
});

async function leerEmpresa(bd, tabla, tenant) {
    const deEmpresa = (prefijo, campos) => ({
        KeyConditionExpression: 'PK = :p AND begins_with(SK, :s)',
        ExpressionAttributeValues: { ':p': `TENANT#${tenant.tenantId}`, ':s': prefijo }, ...proyeccion(campos),
    });
    const [personas, obras, documentos] = await Promise.all([
        bd.todo(QueryCommand, { TableName: tabla('personas'), ...deEmpresa('PERSONA#', ['personaId', 'nombre', 'apellido', 'apellidoPaterno', 'apellidoMaterno', 'cargo', 'estado', 'asignaciones']) }),
        bd.todo(QueryCommand, { TableName: tabla('obras'), ...deEmpresa('OBRA#', ['obraId', 'nombre', 'plantillasOnboarding', 'aplicabilidadKit']) }),
        bd.todo(QueryCommand, {
            TableName: tabla('documents'), IndexName: 'tenantId-index', KeyConditionExpression: 'tenantId = :t',
            ExpressionAttributeValues: { ':t': tenant.tenantId },
            ...proyeccion(['documentId', 'obraId', 'clasificacion', 'estado', 'tipo', 'titulo', 'kitItemKey', 'cargosOrigen', 's3Key', 'archivoNombre', 'asignaciones', 'createdAt']),
        }),
    ]);
    return { tenant, personas: personas.filter((p) => p.personaId && p.estado !== 'desvinculado'), obras: obras.filter((o) => o.obraId), documentos };
}

// ─── Salida ──────────────────────────────────────────────────────────────────

const HOJAS = {
    Personas: ['personas', { empresa: 'Empresa', persona: 'Persona', cargo: 'Cargo en su ficha', cargoEnObra: 'Cargo en sus obras', sugerido: 'Cargo sugerido', causa: 'Causa probable', problema: 'Qué pasa', certeza: 'Certeza', origen: 'Cómo entró', personaId: 'Id persona' }],
    Documentos: ['documentos', { empresa: 'Empresa', persona: 'Persona', obra: 'Obra', cargo: 'Cargo de la persona', documento: 'Documento', cargoDelDocumento: 'Cargo del documento', problema: 'Qué pasa', certeza: 'Certeza', firmado: 'Firmado', archivo: 'Archivo', creado: 'Creado', documentId: 'Id documento' }],
    'Documentos que faltan': ['faltantes', { empresa: 'Empresa', persona: 'Persona', obra: 'Obra', cargo: 'Cargo de la persona', documento: 'Documento que falta', detalle: 'Detalle', personaId: 'Id persona' }],
};

async function escribirExcel(salida, stage, resultados) {
    const ExcelJS = require('exceljs');
    const libro = new ExcelJS.Workbook();
    const hoja = (titulo, columnas, filas) => {
        const h = libro.addWorksheet(titulo, { views: [{ state: 'frozen', ySplit: 1 }] });
        h.columns = Object.entries(columnas).map(([key, header]) => ({
            key, header, width: Math.min(60, Math.max(12, header.length + 2, ...filas.map((f) => String(f[key] ?? '').length + 2))),
        }));
        h.addRows(filas);
        h.getRow(1).font = { bold: true };
        if (filas.length) h.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: h.columns.length } };
    };
    hoja('Resumen', { empresa: 'Empresa', personasTotal: 'Personas', personasSeguro: 'Cargo inexistente', porError: 'Por revisar: error corregido', noReconocido: 'Por revisar: cargo no reconocido', distintas: 'Por revisar: ficha y obra distintas', conSugerencia: 'De ellas, con cargo sugerido', docs: 'Documentos equivocados', firmados: 'De ellos, firmados', docsRevisar: 'Documentos por revisar', faltantes: 'Documentos que faltan', otrosFaltantes: 'Faltantes por otra causa' }, resultados.map((r) => r.resumen));
    for (const [titulo, [campo, columnas]] of Object.entries(HOJAS)) {
        hoja(titulo, columnas, resultados.flatMap((r) => r[campo].map((f) => ({ ...f, empresa: r.resumen.empresa }))));
    }
    hoja('Cómo leerlo', { nota: 'Nota' }, [
        `Ambiente: ${stage}. Generado el ${new Date().toISOString()}. Solo lectura: no se modificó nada.`,
        '«Seguro»: los datos guardados lo demuestran. «Por revisar»: calza con el error, pero también puede ser correcto.',
        'El cargo que decía el Excel no se guarda, así que «por revisar» se confirma con la empresa o con la planilla original.',
        '«Error corregido»: la empresa tiene un cargo que el sistema anterior confundía con el guardado. «Cargo no reconocido»: quedó «Otro» sin que haya uno así en su lista.',
        '«Cargo sugerido»: el que alguien puso en la obra después; la ficha conserva el de la carga.',
        'Un documento firmado de otro cargo puede ser historial legítimo de un cargo anterior.',
        '«Documentos que faltan» incluye solo a personas afectadas por estos errores, y solo documentos con plantilla subida.',
        '«Faltantes por otra causa»: a la persona le falta un documento, pero su cargo no está afectado por estos errores.',
        'No incluye personas desvinculadas ni documentos archivados.',
    ].map((nota) => ({ nota })));
    await libro.xlsx.writeFile(salida);
    fs.chmodSync(salida, 0o600);
}

const resumir = (tenant, personas, r) => ({
    empresa: tenant.nombre || tenant.tenantId,
    personasTotal: personas.length,
    personasSeguro: r.personas.filter((x) => x.certeza === 'Seguro').length,
    porError: r.personas.filter((x) => x.causa === 'Error corregido').length,
    noReconocido: r.personas.filter((x) => x.causa === 'Cargo no reconocido').length,
    distintas: r.personas.filter((x) => x.causa === 'Ficha y obra distintas').length,
    conSugerencia: r.personas.filter((x) => x.sugerido).length,
    docs: r.documentos.filter((x) => x.certeza === 'Seguro').length,
    firmados: r.documentos.filter((x) => x.certeza === 'Seguro' && x.firmado === 'Sí').length,
    docsRevisar: r.documentos.filter((x) => x.certeza !== 'Seguro').length,
    faltantes: r.faltantes.length,
    otrosFaltantes: r.otrosFaltantes,
});

async function main() {
    const args = process.argv.slice(2);
    const opcion = (n, pd) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : pd; };
    const stage = opcion('--stage');
    if (!['dev', 'prod'].includes(stage)) throw new Error('Uso: AWS_PROFILE=<perfil> node scripts/reporte-cargos.js --stage dev|prod [--empresa <tenantId>] [--salida archivo.xlsx]');
    const salida = path.resolve(opcion('--salida', path.join(os.tmpdir(), `reporte-cargos-${stage}.xlsx`)));
    if (salida.startsWith(path.resolve(__dirname, '../..') + path.sep)) throw new Error('La salida lleva nombres de personas: elige una ruta fuera del repositorio.');

    const bd = clienteDeLectura();
    const tabla = (n) => `BuildAndServe-${n}-${stage}`;
    const empresa = opcion('--empresa');
    const tenants = (await bd.todo(ScanCommand, { TableName: tabla('tenants'), ...proyeccion(['tenantId', 'SK', 'nombre', 'reglas']) }))
        .filter((t) => t.tenantId && String(t.SK).startsWith('METADATA#') && (!empresa || t.tenantId === empresa));

    const resultados = [];
    for (const tenant of tenants) {
        const datos = await leerEmpresa(bd, tabla, tenant);
        const r = analizarEmpresa(datos);
        resultados.push({ ...r, resumen: resumir(tenant, datos.personas, r) });
    }
    resultados.sort((a, b) => a.resumen.empresa.localeCompare(b.resumen.empresa));
    await escribirExcel(salida, stage, resultados);
    console.table(resultados.map((r) => r.resumen));
    console.log(`${tenants.length} empresa(s) en ${stage}. Solo lectura.\n${salida}`);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });

module.exports = { _interno: { analizarEmpresa, clienteDeLectura } };
