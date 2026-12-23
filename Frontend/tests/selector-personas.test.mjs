import test from 'node:test';
import assert from 'node:assert/strict';
import { coincide, palabrasDe, tramos } from '../src/utils/buscarPersonas.ts';
import { alternarGrupo, alternarPersona, buscarEnGrupos, faltaElegir, gruposPorRol, idsElegidos, personasElegidas, resumenParcial } from '../src/utils/gruposPersonas.ts';

const CAMPOS = ['Antonio Muñoz', '12.345.678-K', 'Jefe de grúa'];
const calza = (q, campos = CAMPOS) => coincide(palabrasDe(q), campos);

test('encuentra por nombre, cargo o RUT, sin importar tildes, orden ni puntos', () => {
    for (const q of ['', '  ', 'munoz antonio', 'GRUA', 'antonio grúa', '12.345.678-k', '12345678k', '12345', '345.678']) assert.ok(calza(q), q);
    for (const q of ['beto', 'antonio beto', '999', '12.345.679']) assert.ok(!calza(q), q);
    assert.ok(!calza('123', ['Antonio', undefined, null]));
});

test('marca lo que coincide sobre el texto original', () => {
    const marcado = (texto, q) => tramos(texto, palabrasDe(q)).map((t) => (t.marcado ? `[${t.texto}]` : t.texto)).join('');
    assert.equal(marcado('Antonio Muñoz', 'munoz an'), '[An]tonio [Muñoz]');
    assert.equal(marcado('Grúa · 12.345.678-K', '345678k'), 'Grúa · 12.[345.678-K]');
    assert.equal(marcado('Beto', 'x'), 'Beto');
    // Con la tilde como carácter aparte (NFD), la letra marcada la conserva.
    assert.equal(marcado('Mun\u0303oz', 'mun'), '[Mun]\u0303oz');
});

const p = (id, nombre, cargo) => ({ personaId: id, nombre, apellido: '', rut: `${id}.111.111-1`, cargo });
const [ana, beto, caro, dani, eva] = [p('1', 'Ana', 'CAP'), p('2', 'Beto', 'CARP'), p('3', 'Caro', 'CARP'), p('4', 'Dani', 'SOLD'), p('5', 'Eva', 'CARP')];
const NOMBRES = { CAP: 'Capataz', CARP: 'Carpintero', SOLD: 'Soldador' };
const cuadrillas = [{ id: 'A', nombre: 'Cuadrilla de Ana', personas: [ana, beto, caro] }, { id: 'B', nombre: 'Cuadrilla de Dani', personas: [dani, caro] }];
const VACIA = { elegidos: [], excluidos: [] };
const reciben = (sel) => personasElegidas(cuadrillas, sel.elegidos, sel.excluidos).sort();

test('buscar en grupos: nombra a quien coincide dentro del suyo y avisa de quien no tiene', () => {
    const buscar = (q) => {
        const r = buscarEnGrupos(cuadrillas, [ana, beto, caro, dani, eva], palabrasDe(q), (c) => NOMBRES[c] || '');
        return [r.encontrados.map((e) => [e.grupo.id, e.coinciden.map((w) => w.nombre)]), r.sueltas.map((w) => w.nombre)];
    };
    assert.deepEqual(buscar(''), [[['A', []], ['B', []]], []]);
    assert.deepEqual(buscar('beto'), [[['A', ['Beto']]], []]);
    assert.deepEqual(buscar('carpintero'), [[['A', ['Beto', 'Caro']], ['B', ['Caro']]], ['Eva']]);
    assert.deepEqual(buscar('cuadrilla'), [[['A', []], ['B', []]], []]);
    assert.deepEqual(buscar('ana'), [[['A', ['Ana']]], []]);
    assert.deepEqual(buscar('zzz'), [[], []]);
});

test('marcar a una persona de un grupo sin elegir la deja solo a ella', () => {
    let sel = alternarPersona(cuadrillas, VACIA, '2', cuadrillas[0]);
    assert.deepEqual([sel.elegidos, reciben(sel)], [['A'], ['2']]);
    sel = alternarPersona(cuadrillas, sel, '1', cuadrillas[0]);
    assert.deepEqual(reciben(sel), ['1', '2']);
    // Marcar el grupo a medias lo completa.
    assert.deepEqual(reciben(alternarGrupo(cuadrillas, sel, cuadrillas[0])), ['1', '2', '3']);
    // Quitar a todos lo deja como al principio.
    sel = alternarPersona(cuadrillas, alternarPersona(cuadrillas, sel, '1', cuadrillas[0]), '2', cuadrillas[0]);
    assert.deepEqual(sel, VACIA);
});

test('elegir a alguien de otro grupo no le quita la encuesta a quien ya la recibe', () => {
    const conA = alternarGrupo(cuadrillas, VACIA, cuadrillas[0]);
    // Caro está en las dos cuadrillas y ya la recibe por la de Ana.
    assert.deepEqual(reciben(alternarPersona(cuadrillas, conA, '4', cuadrillas[1])), ['1', '2', '3', '4']);
});

test('el resumen de un grupo a medias dice el lado más corto', () => {
    assert.equal(resumenParcial([ana, beto], [caro]), 'Sin Caro');
    assert.equal(resumenParcial([ana], [beto, caro]), 'Solo Ana');
    assert.equal(resumenParcial([ana, beto], [caro, dani, eva]), 'Solo Ana y Beto');
    assert.equal(resumenParcial([ana, beto, caro], [dani, eva]), 'Sin Dani y Eva');
    assert.equal(resumenParcial([ana], []), '');
    assert.equal(resumenParcial([], [ana]), '');
});

test('un grupo por rol de sistema, con el nombre de la empresa y sin separar las fichas antiguas', () => {
    const con = (w, rol, rolNombre, rolTipo = null) => ({ ...w, rol, rolNombre, rolTipo });
    const grupos = gruposPorRol([
        con(eva, 'Persona trabajadora', 'Maestro', 'trabajador'), con(ana, 'trabajador', 'Maestro', 'trabajador'),
        con(beto, 'supervisor', 'Capataz', 'supervisor'), con(caro, 'jefe_de_bodega', 'Jefe de Bodega'),
    ]);
    assert.deepEqual(grupos.map((g) => [g.id, g.nombre, g.personas.map((w) => w.nombre)]), [
        ['supervisor', 'Capataz', ['Beto']], ['jefe_de_bodega', 'Jefe de Bodega', ['Caro']], ['trabajador', 'Maestro', ['Ana', 'Eva']],
    ]);
    // Sin el permiso de ver personas el listado no trae el rol.
    assert.deepEqual(gruposPorRol([ana, beto]), []);
});

test('a quiénes alcanza cada forma de elegir', () => {
    const grupos = { rol: [], cargo: [], cuadrilla: cuadrillas };
    const seleccion = { rol: VACIA, cargo: VACIA, cuadrilla: { elegidos: ['A', 'B'], excluidos: ['2'] } };
    const ids = (modo) => idsElegidos(modo, [ana, beto, caro], grupos, seleccion, ['5']);
    assert.deepEqual([ids(null), ids('obra'), ids('todos'), ids('cargo'), ids('personalizado')], [[], ['1', '2', '3'], ['1', '2', '3'], [], ['5']]);
    // Caro está en las dos cuadrillas: cuenta una vez.
    assert.deepEqual(ids('cuadrilla').sort(), ['1', '3', '4']);
    assert.equal(faltaElegir('cuadrilla'), 'Elige al menos una cuadrilla.');
    assert.equal(faltaElegir('personalizado'), 'Elige al menos a una persona.');
});
