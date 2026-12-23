import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { armarCatalogo } from '../scripts/catalogo-recorridos.mjs';
import {
    aDefinicion, aTexto, deDefinicion, formularioNuevo, pasoVacio, revisarVersion, rutaVistaPrevia, validar,
} from '../src/recorridos/modelo.ts';
import { PANTALLAS, todasLasAnclas } from '../../Frontend/src/ayuda/registro.ts';
import { RECORRIDOS } from '../../Frontend/src/ayuda/recorridos.ts';
import { PERMISSIONS } from '../../Frontend/src/permissions.ts';
import { calcularHuellas, revisarHuellas } from '../../Frontend/scripts/verificar-recorridos.mjs';

const catalogo = await armarCatalogo();
const ARCHIVO = readFileSync(fileURLToPath(new URL('../../Frontend/src/ayuda/recorridos.ts', import.meta.url)), 'utf8');
const sinComentarios = (s) => s.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
const evaluar = (bloque) => new Function('t', `return ${bloque.trim().replace(/,$/, '')};`)((es) => ({ es }));

const nuevoValido = () => ({
    ...formularioNuevo(),
    id: 'prueba-editor',
    pantalla: 'mis-firmas',
    titulo: 'Tus firmas',
    pasos: [{ ...pasoVacio(), ancla: 'mis-firmas.lista', titulo: 'Lo que tienes por firmar', descripcion: 'Aquí aparecen los documentos.' }],
});

test('el catálogo sale del registro real del frontend', () => {
    assert.deepEqual(Object.keys(catalogo.pantallas), Object.keys(PANTALLAS));
    const anclas = Object.entries(catalogo.anclas).flatMap(([p, as]) => Object.keys(as).map((a) => `${p}.${a}`));
    assert.deepEqual(anclas.sort(), todasLasAnclas().sort());
    assert.deepEqual(catalogo.permisos, [...new Set(Object.values(PERMISSIONS))].sort());
    assert.deepEqual(catalogo.recorridos.map((r) => r.id), RECORRIDOS.map((r) => r.id));
    assert.ok(catalogo.manual.some((m) => m.pagina === 'terreno/firmar'));
    assert.equal(catalogo.vistaPrevia['mis-firmas'], '/my-signatures?recorrido={id}&previa=1');
    assert.equal(catalogo.vistaPrevia.global, undefined, 'una pantalla sin ruta no tiene vista previa');
});

test('cada recorrido existente pasa por el formulario sin cambiar', () => {
    for (const def of RECORRIDOS) assert.deepEqual(aDefinicion(deDefinicion(def)), def, def.id);
});

test('el bloque de un recorrido existente es el mismo texto que hay en recorridos.ts', () => {
    const archivo = sinComentarios(ARCHIVO);
    for (const def of RECORRIDOS) assert.ok(archivo.includes(aTexto(def)), `el bloque de ${def.id} no calza con recorridos.ts`);
});

test('el bloque generado se evalúa a la misma definición, con textos difíciles', () => {
    const f = nuevoValido();
    f.titulo = "L'obra \\ de \"hoy\"";
    f.pasos[0].descripcion = 'Primera línea.\nSegunda línea con \u2028 separador.';
    f.vigenciaDesde = '2027-01-01';
    f.vigenciaHasta = '2027-02-01';
    f.ninguno = ['obras.crear'];
    const def = aDefinicion(f);
    assert.deepEqual(evaluar(aTexto(def)), def);
});

test('un formulario recién abierto ya genera bloque y errores, sin caerse', () => {
    const def = aDefinicion(formularioNuevo());
    assert.equal(def.id, '');
    assert.equal(def.pantalla, '');
    assert.match(aTexto(def), /id: '',/);
    const { errores } = validar(formularioNuevo(), null, catalogo);
    assert.ok(errores.some((e) => e.includes('la pantalla "" no está registrada')), errores.join('\n'));
    assert.equal(rutaVistaPrevia(def, catalogo), null);
});

test('un recorrido nuevo bien armado no tiene errores', () => {
    assert.deepEqual(validar(nuevoValido(), null, catalogo).errores, []);
});

test('los errores son los del validador del build', () => {
    const f = nuevoValido();
    f.id = 'Con Mayúsculas';
    f.pasos[0].ancla = 'inicio.accesos';
    f.pasos[0].titulo = 'x'.repeat(81);
    const { errores } = validar(f, null, catalogo);
    assert.ok(errores.some((e) => e.includes('el id tiene que ser minúsculas')), errores.join('\n'));
    assert.ok(errores.some((e) => e.includes('es de la pantalla inicio, no de mis-firmas')), errores.join('\n'));
    assert.ok(errores.some((e) => e.includes('81 caracteres; el máximo es 80')), errores.join('\n'));
});

test('un id que ya existe se marca como repetido', () => {
    const f = nuevoValido();
    f.id = 'mis-firmas';
    assert.ok(validar(f, null, catalogo).errores.some((e) => e.includes('el id está repetido')));
    assert.deepEqual(validar(deDefinicion(RECORRIDOS.find((r) => r.id === 'mis-firmas')), 'mis-firmas', catalogo).errores, []);
});

test('el manual pendiente de revisión normativa no se acepta, igual que en el build de prod', () => {
    const pendiente = catalogo.manual.find((m) => m.pendienteNormativa);
    if (!pendiente) return;
    const f = nuevoValido();
    f.manual = pendiente.pagina;
    assert.ok(validar(f, null, catalogo).errores.some((e) => e.includes(`"${pendiente.pagina}" no existe`)));
});

test('la regla de la versión es la misma que la de huellas.json', () => {
    const guardadas = calcularHuellas(RECORRIDOS);
    const conHuellas = { ...catalogo, huellas: guardadas };
    const publicado = RECORRIDOS.find((r) => r.estado === 'publicado');
    const casos = [
        { ...publicado },
        { ...publicado, titulo: { es: 'Otro título' } },
        { ...publicado, titulo: { es: 'Otro título' }, version: publicado.version + 1 },
        { ...publicado, version: publicado.version + 1 },
    ];
    if (publicado.version > 1) casos.push({ ...publicado, version: publicado.version - 1 });
    for (const def of casos) {
        const lista = RECORRIDOS.map((r) => (r.id === def.id ? def : r));
        const build = revisarHuellas(lista, guardadas).bloqueantes.length > 0;
        const editor = revisarVersion(def, def.id, conHuellas).error !== null;
        assert.equal(editor, build, `v${def.version} ${def.titulo.es}`);
    }

    const borrador = { ...publicado, estado: 'borrador' };
    const huellasBorrador = calcularHuellas(RECORRIDOS.map((r) => (r.id === publicado.id ? borrador : r)));
    const editado = { ...borrador, titulo: { es: 'Corregido' } };
    const lista = RECORRIDOS.map((r) => (r.id === publicado.id ? editado : r));
    assert.equal(revisarHuellas(lista, huellasBorrador).bloqueantes.length, 0);
    assert.equal(revisarVersion(editado, editado.id, { ...catalogo, recorridos: RECORRIDOS.map((r) => (r.id === publicado.id ? borrador : r)), huellas: huellasBorrador }).error, null);
});

test('cambiar un recorrido publicado sin subir la versión es un error, con la versión sugerida', () => {
    const def = RECORRIDOS.find((r) => r.estado === 'publicado');
    const f = deDefinicion(def);
    f.titulo = 'Un título distinto';
    const r = validar(f, def.id, catalogo);
    assert.ok(r.errores.some((e) => e.includes(`sube la versión a ${def.version + 1}`)), r.errores.join('\n'));
    f.version = def.version + 1;
    assert.deepEqual(validar(f, def.id, catalogo).errores, []);
});

test('avisos: renombrar uno existente y publicar uno nuevo directo', () => {
    const def = RECORRIDOS[0];
    const f = deDefinicion(def);
    f.id = 'otro-id';
    assert.ok(validar(f, def.id, catalogo).avisos.some((a) => a.includes('Cambiaste el id')));
    const n = { ...nuevoValido(), estado: 'publicado' };
    assert.ok(validar(n, null, catalogo).avisos.some((a) => a.includes('empieza en borrador')));
});

test('la ruta de la vista previa sale del listado del frontend', () => {
    assert.equal(rutaVistaPrevia(aDefinicion(nuevoValido()), catalogo), '/my-signatures?recorrido=prueba-editor&previa=1');
});
