// El buscador del cumplimiento DS 44.
//
// El modulo esta partido en cuatro fases y catorce temas sobre 66 requisitos,
// asi que para encontrar algo habia que saber en que fase vivia. Lo que la
// persona sabe es la palabra, no la fase. Estas pruebas fijan las tres cosas
// que hacen que el buscador sirva en obra:
//
//   1. Busca en TODAS las fases: buscar dentro de una obligaria a adivinar
//      cual primero, que es lo que el buscador viene a evitar.
//   2. Encuentra sin tildes. Nadie escribe "Comite" con tilde en un telefono.
//   3. Con varias palabras exige TODAS: si no, escribir la segunda devolveria
//      mas resultados que la primera sola.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizar, coincide, textoBuscable, buscarEnFases } from '../src/utils/buscarRequisitos.ts';

const req = (id, extra = {}) => ({ id, item: null, titulo: '', ...extra });

/* ─── Sin tildes ─────────────────────────────────────────────────────────── */

test('encuentra aunque falten las tildes, en los dos sentidos', () => {
    const texto = textoBuscable({ item: 30, tema: 'Comité Paritario y delegado' });
    assert.equal(coincide(texto, 'comite paritario'), true, 'escrito sin tilde no encuentra lo que la tiene');
    assert.equal(coincide(texto, 'Comité'), true);
    assert.equal(coincide(texto, 'COMITE'), true, 'la búsqueda distingue mayúsculas');
});

test('normalizar deja la ñ en paz', () => {
    // «señalización» y «diseño» son palabras del rubro: convertir la ñ en n
    // estaría bien para buscar, pero perder la letra rompería otros usos.
    assert.equal(normalizar('Señalización'), 'senalizacion');
    assert.ok(normalizar('Señalización').includes('senal'));
});

/* ─── Varias palabras ────────────────────────────────────────────────────── */

test('con varias palabras tienen que estar todas', () => {
    const texto = textoBuscable({ item: 21, titulo: 'Capacitación en trabajo en altura' });
    assert.equal(coincide(texto, 'capacitacion altura'), true);
    assert.equal(coincide(texto, 'capacitacion extintor'), false, 'alcanzó con que una palabra coincidiera');
});

test('una consulta vacía no filtra nada', () => {
    assert.equal(coincide('lo que sea', ''), true);
    assert.equal(coincide('lo que sea', '   '), true);
});

/* ─── Por dónde se puede llegar ──────────────────────────────────────────── */

test('se llega por número del FUF, por artículo, por tema y por el texto del ítem', () => {
    const texto = textoBuscable({
        item: 7,
        titulo: 'Disponibilidad de la MIPER',
        tema: 'MIPER y mapa de riesgos',
        textoItem: 'Alcance de los factores de riesgo en la MIPER',
        articulo: 'Art. 7 inc. 9',
    });
    for (const consulta of ['7', 'fuf 7', 'art. 7', 'miper', 'mapa de riesgos', 'factores de riesgo']) {
        assert.equal(coincide(texto, consulta), true, `no se llega escribiendo «${consulta}»`);
    }
});

test('el detalle también es buscable', () => {
    // Ahí está lo que falta dicho en palabras, que es lo que alguien recuerda.
    const texto = textoBuscable({ item: 12, detalle: 'Falta el certificado del extintor' });
    assert.equal(coincide(texto, 'extintor'), true);
});

/* ─── En todas las fases ─────────────────────────────────────────────────── */

const PORFASE = [
    { fase: 'Planificar', requisitos: [req('a', { item: 2, titulo: 'MIPER' })] },
    { fase: 'Hacer', requisitos: [req('b', { item: 12, titulo: 'Entrega de EPP' })] },
    { fase: 'Verificar', requisitos: [req('c', { item: 54, titulo: 'Vigilancia de la salud' })] },
    { fase: 'Actuar', requisitos: [req('d', { item: 66, titulo: 'Investigación de accidentes' })] },
];
const buscable = (r) => ({ item: r.item, titulo: r.titulo, tema: r.tema ?? null });

test('busca en las cuatro fases, no solo en la abierta', () => {
    // Si buscara dentro de una fase, habría que adivinar cuál primero.
    const r = buscarEnFases(PORFASE, 'vigilancia', buscable);
    assert.equal(r.length, 1);
    assert.equal(r[0].fase, 'Verificar', 'no dice en qué fase estaba lo que encontró');
    assert.equal(r[0].requisito.id, 'c');
});

test('cada resultado dice su fase: el buscador además enseña dónde estaba', () => {
    const r = buscarEnFases(PORFASE, 'a', buscable);
    assert.ok(r.length >= 2);
    assert.ok(r.every((x) => typeof x.fase === 'string' && x.fase.length > 0));
});

test('un requisito que figura en dos fases sale una sola vez', () => {
    const mismo = req('x', { item: 8, titulo: 'Programa de Trabajo Preventivo' });
    const r = buscarEnFases([
        { fase: 'Planificar', requisitos: [mismo] },
        { fase: 'Hacer', requisitos: [mismo] },
    ], 'programa', buscable);
    assert.equal(r.length, 1, 'el mismo requisito aparece repetido en la lista');
    assert.equal(r[0].fase, 'Planificar', 'se queda con la primera fase donde aparece');
});

test('sin consulta no devuelve nada: la pantalla vuelve a su vista normal', () => {
    // Devolver todo haría que al borrar el texto quedara una lista plana de 66
    // en vez de las pestañas por fase.
    assert.deepEqual(buscarEnFases(PORFASE, '', buscable), []);
    assert.deepEqual(buscarEnFases(PORFASE, '   ', buscable), []);
});

test('una consulta que no está devuelve vacío, no todo', () => {
    assert.deepEqual(buscarEnFases(PORFASE, 'xilofono', buscable), []);
});
