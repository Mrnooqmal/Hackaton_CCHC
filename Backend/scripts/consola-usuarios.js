#!/usr/bin/env node
/**
 * Usuarios de la consola de administracion. Ver docs/consola-login.md.
 *
 *   node scripts/consola-usuarios.js [usuario ...]
 *
 * Imprime la clave UNA vez y no la guarda en ninguna parte: lo que viaja al
 * despliegue es el hash. No toca AWS y no escribe ningun archivo.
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

    process.stdout.write('\n  Usuarios de la consola. La clave se muestra una sola vez.\n\n');
    for (const usuario of usuarios) {
        if (!/^[a-z0-9._-]{3,32}$/.test(usuario)) throw new Error(`usuario inválido: ${usuario}`);
        const secreto = clave();
        pares.push(`${usuario}:${await hashDe(usuario, secreto)}`);
        process.stdout.write(`    ${usuario.padEnd(12)} ${secreto}\n`);
    }

    // El separador es `;` y NO `,`: el hash de scrypt lleva comas adentro
    // (`$scrypt$ln=15,r=8,p=1,...`), así que con coma cada hash se parte.
    process.stdout.write('\n  Para desplegar (el hash no es la clave: no sirve para entrar):\n\n');
    process.stdout.write(`    export CONSOLA_USUARIOS='${pares.join(';')}'\n`);
    process.stdout.write(`    export CONSOLA_FIRMA='${crypto.randomBytes(32).toString('hex')}'\n`);
    process.stdout.write('    infra/desplegar-backend.sh <commit> dev\n\n');
    process.stdout.write('  CONSOLA_FIRMA se genera UNA vez y se guarda: cambiarla cierra las sesiones abiertas.\n');
    process.stdout.write('  Entregá cada clave por un canal distinto del correo donde llegan las alarmas.\n\n');
}

if (require.main === module) main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });

module.exports = { hashDe, clave, ALFABETO };
