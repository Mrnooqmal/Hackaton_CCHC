// La captura que se adjunta a un ticket de soporte (src/utils/capturaSoporte.ts).
//
// La imagen entra por tres puertas —pegar con Ctrl+V, arrastrar al recuadro o
// elegir el archivo— y las tres validan con estas dos funciones. Lo que se
// prueba acá es la REGLA; que cada puerta la use es cosa del formulario.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { problemaDeCaptura, imagenDe } from '../src/utils/capturaSoporte.ts';

/** Un archivo falso: solo se miran el tipo y el tamaño. */
const archivo = (type, size, name = 'captura.png') => ({ type, size, name });

/* ─── Qué se acepta ──────────────────────────────────────────────────────── */

test('una imagen normal se acepta', () => {
    for (const tipo of ['image/png', 'image/jpeg', 'image/webp', 'image/gif']) {
        assert.equal(problemaDeCaptura(archivo(tipo, 400 * 1024)), null, `rechazó ${tipo}`);
    }
});

test('un PDF no es una captura', () => {
    // Importa porque el recuadro acepta arrastrar: alguien va a soltar el
    // contrato ahí, y S3 lo tomaría sin chistar.
    const problema = problemaDeCaptura(archivo('application/pdf', 1024, 'contrato.pdf'));
    assert.ok(problema, 'aceptó un PDF como captura');
    assert.match(problema, /imagen/i, 'el aviso no dice que tiene que ser una imagen');
});

test('una imagen de más de 10 MB se rechaza', () => {
    assert.equal(problemaDeCaptura(archivo('image/png', 10 * 1024 * 1024)), null, 'rechazó justo en el límite');
    const problema = problemaDeCaptura(archivo('image/png', 10 * 1024 * 1024 + 1));
    assert.ok(problema, 'aceptó una imagen por sobre el tope que el servidor rechaza');
    assert.match(problema, /10 MB/, 'el aviso no dice cuál es el tope');
});

test('una imagen vacía se rechaza', () => {
    // Pasa el tipo y el tamaño, y S3 la acepta: el archivo roto se descubriría
    // recién al abrir el ticket en la consola, cuando ya no se puede preguntar.
    assert.ok(problemaDeCaptura(archivo('image/png', 0)), 'aceptó un archivo de cero bytes');
});

test('sin archivo hay problema, no un reporte mudo', () => {
    assert.ok(problemaDeCaptura(null));
    assert.ok(problemaDeCaptura(undefined));
});

/* ─── Qué se elige de lo que llega ───────────────────────────────────────── */

test('del portapapeles se toma la imagen y se ignora el resto', () => {
    // Al pegar una captura, el portapapeles suele traer también texto o HTML.
    const lista = [archivo('text/plain', 20, 'nota.txt'), archivo('image/png', 900, 'pantalla.png')];
    assert.equal(imagenDe(lista)?.name, 'pantalla.png');
});

test('con varias imágenes se toma la primera: el ticket lleva una', () => {
    const lista = [archivo('image/png', 10, 'una.png'), archivo('image/jpeg', 10, 'dos.jpg')];
    assert.equal(imagenDe(lista)?.name, 'una.png');
});

test('si no hay ninguna imagen, no se elige nada', () => {
    assert.equal(imagenDe([archivo('application/pdf', 10, 'contrato.pdf')]), null);
    assert.equal(imagenDe([]), null);
    assert.equal(imagenDe(null), null);
    assert.equal(imagenDe(undefined), null);
});

test('un elemento sin tipo no rompe la búsqueda', () => {
    // `clipboardData.files` puede traer entradas raras según el navegador; una
    // excepción acá dejaría el pegado sin funcionar y sin explicación.
    assert.equal(imagenDe([{}, archivo('image/png', 10, 'ok.png')])?.name, 'ok.png');
});
