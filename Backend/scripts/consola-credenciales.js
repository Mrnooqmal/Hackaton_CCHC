#!/usr/bin/env node
/**
 * Credenciales de la consola de administracion. Ver docs/consola-infra.md.
 *
 *   node scripts/consola-credenciales.js [usuario ...]
 *
 * Imprime la clave UNA vez y no la guarda: lo que viaja al despliegue es el
 * hash. No toca AWS y no escribe ningun archivo.
 */

const crypto = require('crypto');

/** 160 bits en base32 sin vocales: no se confunde al dictarla por telefono. */
const ALFABETO = '23456789BCDFGHJKLMNPQRSTVWXYZ';
function clave(grupos = 5, porGrupo = 5) {
    const bytes = crypto.randomBytes(grupos * porGrupo);
    const letras = Array.from(bytes, (b) => ALFABETO[b % ALFABETO.length]);
    return Array.from({ length: grupos }, (_, g) => letras.slice(g * porGrupo, (g + 1) * porGrupo).join('')).join('-');
}

const hashDe = (usuario, secreto) => crypto.createHash('sha256').update(`${usuario}:${secreto}`).digest('hex');

const usuarios = process.argv.slice(2).length ? process.argv.slice(2) : ['adrean', 'benjamin'];
const hashes = [];

process.stdout.write('\n  Credenciales de la consola. La clave se muestra una sola vez.\n\n');
for (const usuario of usuarios) {
    if (!/^[a-z0-9._-]{3,32}$/.test(usuario)) throw new Error(`usuario inválido: ${usuario}`);
    const secreto = clave();
    hashes.push(hashDe(usuario, secreto));
    process.stdout.write(`    ${usuario.padEnd(12)} ${secreto}\n`);
}

process.stdout.write('\n  Para desplegar (el hash no es la clave: no sirve para entrar):\n\n');
process.stdout.write(`    export CONSOLA_HASHES='${hashes.join(',')}'\n`);
process.stdout.write('    infra/desplegar-infra-consola.sh <commit>\n\n');
process.stdout.write('  Entregá cada clave por un canal distinto del correo donde llegan las alarmas.\n\n');

module.exports = { hashDe, clave, ALFABETO };
