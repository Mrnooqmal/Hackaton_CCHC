#!/usr/bin/env node

const args = process.argv.slice(2);
const valorDe = (flag) => {
    const i = args.indexOf(flag);
    return i !== -1 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
};
const stage = valorDe('--stage');
const empresa = valorDe('--empresa');
const dias = Number(valorDe('--dias') || 30);
const ejecutar = args.includes('--ejecutar');

const salir = (mensaje) => {
    console.error(`\n  ${mensaje}\n`);
    process.exit(1);
};

if (!['dev', 'prod'].includes(stage)) {
    salir('Uso: AWS_PROFILE=<perfil> node scripts/reparar-cuadrillas.js --stage <dev|prod> [--empresa <tenantId>] [--dias 30] [--ejecutar]');
}
if (!Number.isInteger(dias) || dias < 1 || dias > 30) salir('--dias va de 1 a 30: las cargas vencen a los 30 días.');
if (!process.env.AWS_PROFILE && !process.env.AWS_ACCESS_KEY_ID) salir('Falta AWS_PROFILE.');

const readline = require('readline');
const { cargarEntornoDe, operadorActual } = require('./entorno');

cargarEntornoDe(stage, 'personasModule');

const cargas = require('../lib/cargas');
const { dependenciasCarga } = require('../handlers/personas-module/handler');

const ETIQUETAS = {
    [cargas.REPARACION.A_VINCULAR]: 'a vincular',
    [cargas.REPARACION.YA_VINCULADA]: 'ya vinculadas',
    [cargas.REPARACION.OTRO_SUPERVISOR]: 'con otro supervisor (no se tocan)',
    [cargas.REPARACION.SUPERVISOR_NO_ESTA]: 'supervisor que no está en la empresa',
    [cargas.REPARACION.PERSONA_NO_ESTA]: 'persona que ya no está',
    [cargas.REPARACION.FUERA_DE_LA_OBRA]: 'ya no está en esa obra',
    [cargas.REPARACION.SIN_RUT_RECONOCIDO]: 'pidió supervisor, sin RUT reconocido (no recuperable)',
};

const preguntar = (texto) => new Promise((resolver) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(texto, (r) => { rl.close(); resolver(r.trim()); });
});

async function recorrer(lista, deps, conEjecucion) {
    const resultados = [];
    for (const c of lista) {
        const r = await cargas.repararCuadrillas(c.cargaId, deps, { ejecutar: conEjecucion });
        if (r) resultados.push(r);
    }
    return resultados;
}

function imprimir(resultados) {
    const total = Object.fromEntries(Object.keys(ETIQUETAS).map((k) => [k, 0]));
    for (const r of resultados) {
        const conAlgo = Object.entries(r.conteo).filter(([, n]) => n > 0);
        if (!conAlgo.length) continue;
        console.log(`  ${r.creadaEn.slice(0, 16).replace('T', ' ')}  empresa ${r.tenantId}  carga ${r.cargaId}  (${r.estado}, ${r.procesadas}/${r.total})`);
        for (const [k, n] of conAlgo) {
            console.log(`      ${String(n).padStart(4)}  ${ETIQUETAS[k]}`);
            total[k] += n;
        }
    }
    console.log('\n  Total (persona y obra):');
    for (const [k, n] of Object.entries(total)) console.log(`      ${String(n).padStart(4)}  ${ETIQUETAS[k]}`);
    return total;
}

(async () => {
    console.log(`\n  Reparación de cuadrillas en ${stage}${empresa ? `, empresa ${empresa}` : ''}, cargas de los últimos ${dias} días`);
    console.log(`  Operador: ${operadorActual()}`);
    console.log(`  Modo: ${ejecutar ? 'EJECUCIÓN (pide confirmación)' : 'ensayo, no escribe nada'}\n`);

    const lista = await cargas.cargasRecientes({ dias, tenantId: empresa });
    console.log(`  ${lista.length} cargas encontradas.\n`);
    if (!lista.length) return 0;

    const deps = dependenciasCarga();
    const plan = imprimir(await recorrer(lista, deps, false));
    const pendientes = plan[cargas.REPARACION.A_VINCULAR];

    if (!ejecutar) {
        console.log(pendientes
            ? `\n  Ensayo: no se escribió nada. Para vincular las ${pendientes}, repite el comando con --ejecutar.\n`
            : '\n  No hay nada que vincular.\n');
        return 0;
    }
    if (!pendientes) {
        console.log('\n  No hay nada que vincular.\n');
        return 0;
    }
    if (!process.stdin.isTTY) salir('La ejecución pide confirmación escrita: córrela en una terminal.');
    const palabra = `VINCULAR ${pendientes}`;
    const respuesta = await preguntar(`\n  Se fijará el supervisor en ${pendientes} asignaciones de ${stage}. Escribe "${palabra}" para continuar: `);
    if (respuesta !== palabra) {
        console.log('\n  No coincide: no se escribió nada.\n');
        return 1;
    }

    console.log('');
    const hechos = await recorrer(lista, deps, true);
    const vinculadas = hechos.reduce((n, r) => n + r.vinculadas, 0);
    console.log(`  Vinculadas: ${vinculadas}. Repite el ensayo para confirmar que no queda nada por vincular.\n`);
    return 0;
})().then((codigo) => process.exit(codigo), (err) => {
    console.error(`\n  Error: ${err.message}\n`);
    process.exit(1);
});
