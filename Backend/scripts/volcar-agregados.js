#!/usr/bin/env node
/**
 * Vuelca los agregados de un ambiente al JSON que lee la consola.
 * Ver docs/consola-agregados.md y docs/consola-app.md.
 *
 *   node scripts/volcar-agregados.js --stage dev [--salida archivo.json]
 *
 * Solo lee. Toma la corrida MAS RECIENTE de cada empresa: la tabla guarda una
 * fila por empresa y por corrida (`tenantId` + `calculadoEl`), asi que sin
 * elegir se mezclarian corridas de dias distintos en el mismo documento.
 *
 * El archivo que escribe NO va al repositorio: se pasa a
 * infra/publicar-consola.sh con --datos, que lo sube detras de la puerta.
 */

const fs = require('fs');
const path = require('path');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand } = require('@aws-sdk/lib-dynamodb');
const { GLOBAL } = require('../lib/consola/agregados');

const opcion = (n, pd) => { const args = process.argv.slice(2); const i = args.indexOf(n); return i >= 0 ? args[i + 1] : pd; };

/** La mas reciente de cada empresa, comparando `calculadoEl` en ISO. */
function ultimaPorEmpresa(filas) {
    const ultima = new Map();
    for (const f of filas) {
        const previa = ultima.get(f.tenantId);
        if (!previa || String(f.calculadoEl) > String(previa.calculadoEl)) ultima.set(f.tenantId, f);
    }
    return ultima;
}

async function main() {
    // Los argumentos se leen acá y no al cargar el módulo: si no, importarlo
    // desde una prueba terminaría el proceso antes de la primera aserción.
    const stage = opcion('--stage');
    if (!stage) { process.stderr.write('Falta --stage dev|prod\n'); process.exit(1); }
    const SALIDA = opcion('--salida', path.join(require('os').tmpdir(), `agregados-${stage}.json`));
    const TABLA = `BuildAndServe-agregados-${stage}`;
    const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }));

    const filas = [];
    let desde;
    do {
        // Paginado: un Scan devuelve 1 MB por vez y callaria el resto.
        const r = await doc.send(new ScanCommand({ TableName: TABLA, ExclusiveStartKey: desde }));
        filas.push(...(r.Items || []));
        desde = r.LastEvaluatedKey;
    } while (desde);

    if (!filas.length) {
        process.stderr.write(`${TABLA} está vacía: el proceso nocturno todavía no corrió.\n`);
        process.stderr.write(`Se puede forzar: aws lambda invoke --function-name BuildAndServe-${stage}-agregadosDiarios /dev/stdout\n`);
        process.exit(1);
    }

    const ultima = ultimaPorEmpresa(filas);
    const global = ultima.get(GLOBAL) || null;
    ultima.delete(GLOBAL);
    const empresas = [...ultima.values()].sort((a, b) => String(a.empresa || '').localeCompare(String(b.empresa || '')));

    if (!global) { process.stderr.write('No hay fila global: el documento quedaría sin los indicadores de arriba.\n'); process.exit(1); }

    fs.writeFileSync(SALIDA, `${JSON.stringify({ global, empresas }, null, 2)}\n`);
    process.stderr.write(`\n  ${empresas.length} empresa(s), calculadas ${global.calculadoEl}\n`);
    process.stderr.write(`  ${SALIDA}\n\n`);
    process.stderr.write('  Este archivo NO va al repositorio. Para publicarlo:\n');
    process.stderr.write(`    infra/publicar-consola.sh <commit en main> --datos ${path.dirname(SALIDA)}\n\n`);
}

if (require.main === module) main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });

module.exports = { _interno: { ultimaPorEmpresa } };
