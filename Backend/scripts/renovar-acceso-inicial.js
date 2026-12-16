#!/usr/bin/env node

const args = process.argv.slice(2);
const valorDe = (flag) => {
    const i = args.indexOf(flag);
    return i !== -1 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
};
const stage = valorDe('--stage');
const empresa = valorDe('--empresa');
const ejecutar = args.includes('--ejecutar');

const salir = (mensaje) => {
    console.error(`\n  ${mensaje}\n`);
    process.exit(1);
};

const conocidos = new Set(['--stage', stage, '--empresa', empresa, '--ejecutar']);
if (!['dev', 'prod'].includes(stage) || (args.includes('--empresa') && !empresa) || args.some((a) => !conocidos.has(a))) {
    salir('Uso: AWS_PROFILE=<perfil> node scripts/renovar-acceso-inicial.js --stage <dev|prod> [--empresa <tenantId>] [--ejecutar]');
}
if (ejecutar && !process.stdin.isTTY) salir('La ejecución pide confirmación escrita: córrela en una terminal.');
if (!process.env.AWS_PROFILE && !process.env.AWS_ACCESS_KEY_ID) salir('Falta AWS_PROFILE.');

const readline = require('readline');
const { cargarEntornoDe, operadorActual } = require('./entorno');

cargarEntornoDe(stage, 'personasModule');

const { DIAS_INICIAL } = require('../lib/credenciales');
const { planear, renovar, nombreDeEmpresa } = require('../lib/renovarAccesoInicial');

const preguntar = (texto) => new Promise((resolver) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(texto, (r) => { rl.close(); resolver(r.trim()); });
});

const n = (x) => String(x).padStart(5);

function imprimir(plan, { hecho = false } = {}) {
    console.log(`  ${'Empresa'.padEnd(38)} ${'vig.'.padStart(5)} ${'venc.'.padStart(5)} ${'total'.padStart(5)} ${'ya'.padStart(5)} ${'2 h'.padStart(5)}${hecho ? `  ${'hechas'.padStart(6)} ${'camb.'.padStart(5)} ${'s/ini'.padStart(5)}` : ''}`);
    for (const r of plan) {
        const fila = `  ${r.tenantId.slice(0, 8)}  ${(r.nombre ?? '(sin ficha de empresa)').slice(0, 28).padEnd(28)} ${n(r.vigentes)} ${n(r.vencidas)} ${n(r.renovar.length)} ${n(r.yaRenovadas)} ${n(r.temporalVigente)}`;
        console.log(hecho ? `${fila}  ${String(r.renovadas).padStart(6)} ${n(r.cambiaronEntretanto)} ${n(r.sinInicial)}` : fila);
    }
    console.log('\n  vig.: inicial vigente que se renueva; venc.: vencida o sin vencimiento; ya: ya vence en');
    console.log(`  ${DIAS_INICIAL} días (no se toca); 2 h: temporal de terreno vigente (no se toca).`);
    if (hecho) console.log('  camb.: cambió desde el ensayo (no se tocó); s/ini: su RUT no da contraseña inicial.');
    return plan.reduce((t, r) => t + r.renovar.length, 0);
}

(async () => {
    console.log(`\n  Acceso inicial pendiente en ${stage}${empresa ? `, empresa ${empresa}` : ', todas las empresas'}`);
    console.log(`  Operador: ${operadorActual()}`);
    console.log(`  Plazo: ${DIAS_INICIAL} días desde ahora`);
    console.log(`  Modo: ${ejecutar ? 'EJECUCIÓN (pide confirmación)' : 'ensayo, no escribe nada'}\n`);

    if (empresa && (await nombreDeEmpresa(empresa)) === null) salir(`No existe la empresa ${empresa} en ${stage}.`);

    const plan = await planear({ tenantId: empresa });
    const total = imprimir(plan);

    if (!total) {
        console.log('\n  No hay accesos iniciales que renovar.\n');
        return 0;
    }
    if (!ejecutar) {
        console.log(`\n  Ensayo: no se escribió nada. Para renovar los ${total}, repite el comando con --ejecutar.\n`);
        return 0;
    }
    const palabra = `RENOVAR ${total}`;
    const respuesta = await preguntar(`\n  Se renovará por ${DIAS_INICIAL} días el acceso inicial de ${total} personas en ${stage}. Escribe "${palabra}" para continuar: `);
    if (respuesta !== palabra) {
        console.log('\n  No coincide: no se escribió nada.\n');
        return 1;
    }

    const operador = operadorActual();
    console.log('');
    let hecho;
    try {
        hecho = await renovar(plan, { actor: { id: operador, tipo: 'operador', nombre: 'Soporte de Build & Serve' }, ahora: new Date() });
    } catch (err) {
        if (err.parcial) imprimir(err.parcial, { hecho: true });
        throw err;
    }
    imprimir(hecho, { hecho: true });
    const renovadas = hecho.reduce((t, r) => t + r.renovadas, 0);
    console.log(`\n  Renovadas: ${renovadas} de ${total}. Repite el ensayo para confirmar que no queda nada.\n`);
    return 0;
})().then((codigo) => process.exit(codigo), (err) => {
    console.error(`\n  Error: ${err.message}\n`);
    process.exit(1);
});
