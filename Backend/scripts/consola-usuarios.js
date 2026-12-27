#!/usr/bin/env node
/**
 * Usuarios de la consola de administracion. Ver docs/consola-login.md.
 *
 *   node scripts/consola-usuarios.js [usuario ...]
 *
 * Imprime la clave UNA vez y no la guarda en ninguna parte. Lo que se comparte
 * es la linea usuario:hash, que va al parametro /BuildAndServe/<stage>/consola/usuarios
 * (docs/operations.md, "Consola"). No toca AWS y no escribe ningun archivo.
 *
 * (El script `consola-credenciales.js` es otra cosa: genera los hashes de la
 * puerta opcional de CloudFront, que es una capa aparte y viene apagada.)
 */

const crypto = require('crypto');
const credenciales = require('../lib/credenciales');

/** 160 bits en base32 sin vocales: no se confunde al dictarla por telefono. */
const ALFABETO = '23456789BCDFGHJKLMNPQRSTVWXYZ';
function clave(grupos = 5, porGrupo = 5) {
    const bytes = crypto.randomBytes(grupos * porGrupo);
    const letras = Array.from(bytes, (b) => ALFABETO[b % ALFABETO.length]);
    return Array.from({ length: grupos }, (_, g) => letras.slice(g * porGrupo, (g + 1) * porGrupo).join('')).join('-');
}

/** El mismo scrypt con pimienta que guarda las contraseñas de las personas. */
const hashDe = (usuario, secreto) => credenciales.hashear(secreto, `consola:${usuario}`);

async function main() {
    const usuarios = process.argv.slice(2).length ? process.argv.slice(2) : ['adrean', 'benjamin'];
    const pares = [];

    process.stdout.write('\n  Usuarios de la consola. La clave se muestra una sola vez: guárdala en tu gestor de claves.\n\n');
    for (const usuario of usuarios) {
        if (!/^[a-z0-9._-]{3,32}$/.test(usuario)) throw new Error(`usuario inválido: ${usuario}`);
        const secreto = clave();
        pares.push(`${usuario}:${await hashDe(usuario, secreto)}`);
        process.stdout.write(`    ${usuario.padEnd(12)} ${secreto}\n`);
    }

    process.stdout.write('\n  Manda SOLO esta línea a quien administra la consola. Es el hash, no la clave: no sirve para entrar.\n\n');
    for (const par of pares) process.stdout.write(`    ${par}\n`);
    process.stdout.write('\n  La clave no se manda a nadie, por ningún canal.\n\n');
}

if (require.main === module) main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });

module.exports = { hashDe, clave, ALFABETO };
