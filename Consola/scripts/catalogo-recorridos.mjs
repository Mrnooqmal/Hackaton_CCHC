#!/usr/bin/env node
// Generates src/generado/catalogo-recorridos.json from the frontend tour registry.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FRONTEND = fileURLToPath(new URL('../../Frontend/', import.meta.url));
const SALIDA = fileURLToPath(new URL('../src/generado/catalogo-recorridos.json', import.meta.url));

const cargar = (frontend, ruta) => import(pathToFileURL(join(frontend, ruta)).href);

const markdown = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return markdown(p);
    return d.name.endsWith('.md') ? [p] : [];
});

export async function armarCatalogo(frontend = FRONTEND) {
    const { PANTALLAS, ANCLAS } = await cargar(frontend, 'src/ayuda/registro.ts');
    const { RECORRIDOS } = await cargar(frontend, 'src/ayuda/recorridos.ts');
    const { PERMISSIONS } = await cargar(frontend, 'src/permissions.ts');
    const { paginaDeArchivo, pendienteNormativa } = await cargar(frontend, 'src/manual/publicacion.ts');
    const { rutaDeVistaPrevia } = await cargar(frontend, 'scripts/listar-recorridos.mjs');

    const base = join(frontend, 'src', 'manual', 'content');
    const manual = markdown(base)
        .map((f) => ({
            pagina: paginaDeArchivo(relative(base, f).split(sep).join('/')),
            pendienteNormativa: pendienteNormativa(readFileSync(f, 'utf8')),
        }))
        .sort((a, b) => a.pagina.localeCompare(b.pagina));

    const huellas = JSON.parse(readFileSync(join(frontend, 'src', 'ayuda', 'huellas.json'), 'utf8'));

    const vistaPrevia = Object.fromEntries(Object.keys(PANTALLAS)
        .map((p) => [p, rutaDeVistaPrevia({ id: '{id}', pantalla: p }, PANTALLAS)])
        .filter(([, ruta]) => ruta !== null));

    return {
        pantallas: PANTALLAS,
        anclas: ANCLAS,
        permisos: [...new Set(Object.values(PERMISSIONS))].sort(),
        manual,
        recorridos: RECORRIDOS,
        huellas,
        vistaPrevia,
    };
}

async function principal() {
    const catalogo = await armarCatalogo();
    mkdirSync(dirname(SALIDA), { recursive: true });
    writeFileSync(SALIDA, `${JSON.stringify(catalogo, null, 2)}\n`);
    const anclas = Object.values(catalogo.anclas).reduce((n, a) => n + Object.keys(a).length, 0);
    console.log(`Catálogo de recorridos: ${catalogo.recorridos.length} recorrido(s), ${Object.keys(catalogo.pantallas).length} pantalla(s), ${anclas} ancla(s).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await principal();
