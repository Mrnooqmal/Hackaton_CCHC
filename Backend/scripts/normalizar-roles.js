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

if (!['dev', 'prod'].includes(stage)) {
    salir('Uso: AWS_PROFILE=<perfil> node scripts/normalizar-roles.js --stage <dev|prod> [--empresa <tenantId>] [--ejecutar]');
}
if (!process.env.AWS_PROFILE && !process.env.AWS_ACCESS_KEY_ID) salir('Falta AWS_PROFILE.');

const readline = require('readline');
const { cargarEntornoDe, operadorActual } = require('./entorno');

cargarEntornoDe(stage, 'personasModule');

const { normalizarRoles } = require('../lib/normalizarRoles');

const preguntar = (texto) => new Promise((resolver) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(texto, (r) => { rl.close(); resolver(r.trim()); });
});

function imprimir(resultados) {
    let total = 0;
    for (const r of resultados) {
        const sinRol = Object.entries(r.sinRol);
        if (!r.cambios.length && !sinRol.length) continue;
        console.log(`  Empresa ${r.tenantId}  ${r.nombre}`);
        const porPar = {};
        for (const c of r.cambios) porPar[`"${c.de}" -> "${c.a}"`] = (porPar[`"${c.de}" -> "${c.a}"`] || 0) + 1;
        for (const [par, n] of Object.entries(porPar)) console.log(`      ${String(n).padStart(4)}  ${par}`);
        for (const [rol, n] of sinRol) console.log(`      ${String(n).padStart(4)}  "${rol}" no está en el catálogo de la empresa (no se toca)`);
        if (r.aplicados || r.cambiaronEntretanto) console.log(`      aplicados ${r.aplicados}, cambiaron entretanto ${r.cambiaronEntretanto}`);
        total += r.cambios.length;
    }
    return total;
}

(async () => {
    console.log(`\n  Roles guardados por nombre en ${stage}${empresa ? `, empresa ${empresa}` : ', todas las empresas'}`);
    console.log(`  Operador: ${operadorActual()}`);
    console.log(`  Modo: ${ejecutar ? 'EJECUCIÓN (pide confirmación)' : 'ensayo, no escribe nada'}\n`);

    const plan = await normalizarRoles({ tenantId: empresa });
    if (empresa && !plan.length) salir(`No existe la empresa ${empresa} en ${stage}.`);
    const pendientes = imprimir(plan);

    if (!pendientes) {
        console.log('\n  No hay roles que pasar a código.\n');
        return 0;
    }
    if (!ejecutar) {
        console.log(`\n  Ensayo: no se escribió nada. Para pasar a código los ${pendientes}, repite el comando con --ejecutar.\n`);
        return 0;
    }
    if (!process.stdin.isTTY) salir('La ejecución pide confirmación escrita: córrela en una terminal.');
    const palabra = `NORMALIZAR ${pendientes}`;
    const respuesta = await preguntar(`\n  Se cambiará el rol guardado de ${pendientes} personas en ${stage}. Escribe "${palabra}" para continuar: `);
    if (respuesta !== palabra) {
        console.log('\n  No coincide: no se escribió nada.\n');
        return 1;
    }

    console.log('');
    const hecho = await normalizarRoles({ tenantId: empresa, ejecutar: true });
    imprimir(hecho);
    const aplicados = hecho.reduce((n, r) => n + r.aplicados, 0);
    console.log(`\n  Aplicados: ${aplicados}. Repite el ensayo para confirmar que no queda nada.\n`);
    return 0;
})().then((codigo) => process.exit(codigo), (err) => {
    console.error(`\n  Error: ${err.message}\n`);
    process.exit(1);
});
