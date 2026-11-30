// Vigila, sin navegador, que el catálogo de capturas siga calzando con el manual
// y que la siembra no traiga datos de nadie. Ver docs/capturas-manual.md.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAPTURAS } from './capturas/catalogo.mjs';

const ruta = (f) => fileURLToPath(new URL(f, import.meta.url));
const IMG = ruta('../public/manual-img');
const archivos = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? archivos(join(d, e.name)) : [join(d, e.name)]));
const IMAGENES = archivos(IMG).filter((f) => f.endsWith('.png')).map((f) => relative(IMG, f).split(sep).join('/').replace(/\.png$/, ''));
const MANUAL = archivos(ruta('../src/manual/content')).filter((f) => f.endsWith('.md')).map((f) => readFileSync(f, 'utf8')).join('\n');

test('cada captura tiene un archivo único y un texto que esperar', () => {
    const nombres = CAPTURAS.map((c) => c.archivo);
    assert.equal(new Set(nombres).size, nombres.length, 'archivos repetidos');
    for (const c of CAPTURAS) assert.ok(c.ver, c.archivo);
});

test('toda imagen publicada sale del catálogo, y todo el catálogo está publicado', () => {
    assert.deepEqual([...IMAGENES].sort(), CAPTURAS.map((c) => c.archivo).sort());
});

test('el manual no enlaza imágenes que no existen ni quedan imágenes sin usar', () => {
    const usadas = new Set([...MANUAL.matchAll(/\]\(\/img\/([^)]+)\.png\)/g)].map((m) => m[1]));
    assert.deepEqual([...usadas].sort(), [...IMAGENES].sort());
});

test('la siembra usa datos inventados', () => {
    const fuente = readFileSync(ruta('../../Backend/scripts/demo-capturas/semilla.js'), 'utf8');
    assert.deepEqual(fuente.match(/@[a-z0-9-]+\.[a-z.]+/gi)?.filter((d) => d !== '@example.com') ?? [], []);
    assert.ok(!/amazonaws|execute-api|buildandserve\.cl/.test(fuente), 'nada apunta a un ambiente real');
    assert.ok(!/\b\d{1,2}\.\d{3}\.\d{3}-[\dkK]\b/.test(fuente), 'los RUT se generan, no se copian');
});
