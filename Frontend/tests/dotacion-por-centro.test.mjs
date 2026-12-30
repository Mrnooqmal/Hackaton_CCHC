import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as espejo from '../src/utils/estructuraPreventiva.ts';
import { evalAplicabilidad } from '../src/utils/ds44.ts';

const require = createRequire(import.meta.url);
const servidor = require('../../Backend/lib/estructura-preventiva.js');

const AHORA = new Date('2026-12-28T13:00:00.000Z');
const enObra = (obraId, n, estado = 'activo') => Array.from({ length: n }, (_, i) => ({
    personaId: `${obraId}-${estado}-${i}`, estado, asignaciones: [{ obraId, estado: 'activa' }],
}));
const obra = (obraId, nombre, extra = {}) => ({ obraId, nombre, estado: 'activa', ...extra });

const ESCENARIOS = {
    'caso Bozco': {
        personas: [...enObra('mar', 50), ...enObra('pol', 30), ...enObra('hue', 35), ...enObra('ofi', 10)],
        obras: [obra('mar', 'Marchigüe'), obra('pol', 'Polpaico'), obra('hue', 'El Huertón'), obra('ofi', 'Oficina Central')],
    },
    'oficina central sin obra': {
        personas: [...enObra('mar', 50), ...enObra('pol', 30), ...enObra('hue', 35),
            ...Array.from({ length: 10 }, (_, i) => ({ personaId: `of${i}`, estado: 'activo', asignaciones: [] }))],
        obras: [obra('mar', 'Marchigüe'), obra('pol', 'Polpaico'), obra('hue', 'El Huertón')],
    },
    '25 y 26': {
        personas: [...enObra('a', 25), ...enObra('b', 26)],
        obras: [obra('a', 'A'), obra('b', 'B')],
    },
    '125 bajo 26 por centro': {
        personas: ['a', 'b', 'c', 'd', 'e'].flatMap((id) => enObra(id, 25)),
        obras: ['a', 'b', 'c', 'd', 'e'].map((id) => obra(id, id.toUpperCase())),
    },
    '100 y 101': {
        personas: [...enObra('a', 50), ...enObra('b', 51)],
        obras: [obra('a', 'A'), obra('b', 'B')],
    },
    'persona en dos obras, inactivas, pendientes y finalizada': {
        personas: [
            ...enObra('a', 24), ...enObra('a', 2, 'pendiente'), ...enObra('a', 3, 'inactivo'), ...enObra('a', 1, 'desvinculado'),
            { personaId: 'doble', estado: 'activo', asignaciones: [{ obraId: 'a', estado: 'activa' }, { obraId: 'b', estado: 'activa' }] },
            ...enObra('fin', 5),
        ],
        obras: [obra('a', 'A'), obra('b', 'B', { dotacionDeclarada: 12 }), obra('fin', 'Fin', { estado: 'finalizada' })],
    },
    'empresa sin obras': {
        personas: Array.from({ length: 30 }, (_, i) => ({ personaId: `p${i}`, estado: 'activo' })),
        obras: [],
    },
    'con comité registrado a nivel empresa y en una obra': {
        personas: [...enObra('a', 40), ...enObra('b', 15)],
        obras: [obra('a', 'A'), obra('b', 'B')],
        organos: [
            { organoId: 'emp', tipo: 'ComiteParitario', ambito: 'empresa', obraId: null, estado: 'Vigente', fechaTerminoMandato: '2028-01-01T00:00:00.000Z' },
            { organoId: 'ob', tipo: 'ComiteParitario', ambito: 'obra', obraId: 'a', estado: 'Vigente', fechaTerminoMandato: '2028-01-01T00:00:00.000Z' },
        ],
    },
};

const evaluar = (modulo, { personas, obras, organos = [] }) => {
    const entidad = modulo.dotacionDeEntidad({ personas, obras, organos, ahora: AHORA });
    const deEmpresa = organos.filter((o) => o.ambito === 'empresa');
    return {
        entidad,
        obligaciones: modulo.obligacionesDeAmbito({
            ambito: 'empresa', entidad, hayCphsVigente: modulo.hayCphsVigente(deEmpresa, AHORA),
        }),
    };
};

for (const [nombre, escenario] of Object.entries(ESCENARIOS)) {
    test(`el espejo del cliente da lo mismo que el servidor: ${nombre}`, () => {
        assert.deepEqual(evaluar(espejo, escenario), evaluar(servidor, escenario));
    });
}

test('el espejo y el servidor usan los mismos umbrales', () => {
    for (const k of ['UMBRAL_CPHS', 'UMBRAL_DELEGADO_MIN', 'UMBRAL_DPR']) assert.equal(espejo[k], servidor[k], k);
});

test('caso Bozco en el cliente: la empresa no exige comité y nombra las tres obras', () => {
    const { obligaciones } = evaluar(espejo, ESCENARIOS['caso Bozco']);
    assert.equal(obligaciones.ComiteParitario.obligatorio, false);
    assert.match(obligaciones.ComiteParitario.motivo, /Lo requieren Marchigüe, Polpaico y El Huertón\.$/);
    assert.equal(espejo.resumenObligacionesTexto(obligaciones),
        'Con 125 personas trabajadoras corresponde constituir Departamento de Prevención de Riesgos. '
        + 'El comité paritario se exige en 3 obras. El delegado de SST se exige en 1 obra.');
});

test('la fase Hacer de la obra mide el comité con la dotación de la obra, no la de la empresa', () => {
    assert.equal(evalAplicabilidad('cphs', { dotacionObra: 10 }), 'no_aplica');
    assert.equal(evalAplicabilidad('cphs', { dotacionObra: 25 }), 'no_aplica');
    assert.equal(evalAplicabilidad('cphs', { dotacionObra: 26 }), 'aplica');
    assert.equal(evalAplicabilidad('cphs', { dotacionObra: null }), 'verificar');
});

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const archivos = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) return archivos(ruta);
    return /\.(ts|tsx)$/.test(e.name) ? [ruta] : [];
});
const FUENTES = archivos(SRC).map((ruta) => ({ rel: relative(SRC, ruta), texto: readFileSync(ruta, 'utf8') }));
const DOMINIO = join('utils', 'estructuraPreventiva.ts');

test('ninguna pantalla compara la dotación contra un umbral suelto', () => {
    const patron = /(dotaci[oó]n\w*|tamano\w*|trabajadores\w*|\bn)\s*(>=?|<=?)\s*(9|10|25|26|100|101)\b/i;
    const fuera = FUENTES.filter((f) => f.rel !== DOMINIO && patron.test(f.texto)).map((f) => f.rel);
    assert.deepEqual(fuera, []);
});

test('ninguna pantalla usa cantidadTrabajadores como dotación', () => {
    const usan = FUENTES.filter((f) => f.rel !== join('api', 'tenants.api.ts') && /cantidadTrabajadores/.test(f.texto)).map((f) => f.rel);
    assert.deepEqual(usan, []);
});

test('solo el dominio cuenta personas por obra o empresa', () => {
    const fuera = FUENTES.filter((f) => f.rel !== DOMINIO && /\bdotacionDe(Obra|Empresa|Entidad)\s*\(/.test(f.texto)).map((f) => f.rel);
    assert.deepEqual(fuera, []);
});
