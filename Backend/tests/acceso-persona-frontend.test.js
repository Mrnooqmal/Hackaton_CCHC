const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cargarTs, FRONTEND } = require('./cargar-ts');
const credenciales = require('../lib/credenciales');

const ahora = new Date('2026-12-03T12:00:00Z');
const antes = '2026-12-03T11:00:00Z';
const despues = '2026-12-03T13:00:00Z';

test('el estado de acceso que muestra la ficha y la lista', () => {
    const { estadoAcceso, pendienteDeActivacion } = cargarTs('accesoPersona.ts');
    assert.equal(estadoAcceso({ tieneAccesoWeb: false }, ahora), 'sin-acceso');
    assert.equal(estadoAcceso({ tieneAccesoWeb: true, activacionPendiente: true }, ahora), 'pendiente');
    assert.equal(estadoAcceso({ tieneAccesoWeb: true, activacionPendiente: true, passwordTemporal: true, passwordTemporalVence: despues }, ahora), 'temporal-vigente');
    assert.equal(estadoAcceso({ tieneAccesoWeb: true, activacionPendiente: true, passwordTemporal: true, passwordTemporalVence: antes }, ahora), 'temporal-vencida');
    assert.equal(estadoAcceso({ tieneAccesoWeb: true, activacionPendiente: true, credencialInicial: true, passwordTemporal: true, passwordTemporalVence: despues }, ahora), 'inicial-vigente');
    assert.equal(estadoAcceso({ tieneAccesoWeb: true, activacionPendiente: true, credencialInicial: true, passwordTemporal: true, passwordTemporalVence: antes }, ahora), 'inicial-vencida');
    assert.equal(estadoAcceso({ tieneAccesoWeb: true, passwordTemporal: true }, ahora), 'pendiente', 'una ficha vieja con los cuatro dígitos se activa como pendiente');
    assert.equal(estadoAcceso({ tieneAccesoWeb: true, passwordTemporal: false }, ahora), 'activo');
    assert.equal(pendienteDeActivacion({ passwordTemporal: true, passwordTemporalVence: despues }), false, 'una temporal con vencimiento sin la marca no es una activación');
});

test('se ofrece reactivar el acceso inicial salvo con una temporal de 2 horas vigente', () => {
    const { reactivable } = cargarTs('accesoPersona.ts');
    for (const e of ['pendiente', 'inicial-vigente', 'inicial-vencida', 'temporal-vencida']) assert.equal(reactivable(e), true, e);
    for (const e of ['temporal-vigente', 'activo', 'sin-acceso']) assert.equal(reactivable(e), false, e);
});

test('la pantalla de activación no guarda la contraseña temporal en el navegador', () => {
    for (const archivo of ['src/components/AccesoPlataforma.tsx', 'src/pages/ActivarAccesos.tsx']) {
        const codigo = fs.readFileSync(path.join(FRONTEND, archivo), 'utf8');
        assert.ok(!/localStorage|sessionStorage|indexedDB/.test(codigo), archivo);
        assert.ok(!/console\.(log|info|warn|error)/.test(codigo), archivo);
    }
});

test('la contraseña inicial vence a los 14 días, en el servidor y en las pantallas', () => {
    const ahora = new Date('2026-12-15T12:00:00Z');
    assert.equal(credenciales.DIAS_INICIAL, 14);
    assert.equal(credenciales.venceInicial(ahora), '2026-12-29T12:00:00.000Z');
    assert.equal(cargarTs('accesoPersona.ts').DIAS_ACCESO_INICIAL, credenciales.DIAS_INICIAL);
    assert.match(fs.readFileSync(path.join(FRONTEND, 'vite.config.ts'), 'utf8'), /__DIAS_ACCESO_INICIAL__: JSON\.stringify\(diasAccesoInicial\(\)\)/);
    assert.match(fs.readFileSync(path.join(FRONTEND, 'vite.config.ts'), 'utf8'), /'\.\.\/Backend\/lib\/acceso-inicial\.json'/);
});

test('los textos del estado de acceso dicen el plazo de la contraseña inicial', () => {
    const { textoEstadoAcceso } = cargarTs('accesoPersona.ts');
    const base = { tieneAccesoWeb: true, activacionPendiente: true, credencialInicial: true, passwordTemporal: true };
    assert.match(textoEstadoAcceso({ ...base, passwordTemporalVence: despues }, ahora), new RegExp(`\\(${credenciales.DIAS_INICIAL} días desde el registro`));
    assert.match(textoEstadoAcceso({ ...base, passwordTemporalVence: antes }, ahora), new RegExp(`^Pasaron ${credenciales.DIAS_INICIAL} días sin que entrara`));
});

test('toda pantalla que habla de los cuatro dígitos del RUT dice el plazo desde la constante, sin escribir el número', () => {
    const sinPlazo = [];
    const conNumero = [];
    const recorrer = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) recorrer(p);
            else if (/\.(tsx?|md)$/.test(e.name)) {
                const texto = fs.readFileSync(p, 'utf8');
                if (!/cuatro primeros d[ií]gitos|primeros 4 d[ií]gitos|4 primeros d[ií]gitos/i.test(texto)) continue;
                if (!/DIAS_ACCESO_INICIAL|\{\{diasAccesoInicial\}\}/.test(texto)) sinPlazo.push(path.relative(FRONTEND, p));
                if (/\b(7|14) d[ií]as|siete d[ií]as|catorce d[ií]as/i.test(texto)) conNumero.push(path.relative(FRONTEND, p));
            }
        }
    };
    recorrer(path.join(FRONTEND, 'src'));
    assert.deepEqual(sinPlazo, []);
    assert.deepEqual(conNumero, []);
});

test('el manual solo usa marcadores que el cargador reemplaza', () => {
    const marcadores = new Set();
    const recorrer = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) recorrer(p);
            else if (e.name.endsWith('.md')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/\{\{[^}]*\}\}/g)) marcadores.add(m[0]);
        }
    };
    recorrer(path.join(FRONTEND, 'src', 'manual', 'content'));
    assert.deepEqual([...marcadores], ['{{diasAccesoInicial}}']);
    assert.match(fs.readFileSync(path.join(FRONTEND, 'src', 'manual', 'content.ts'), 'utf8'), /replaceAll\('\{\{diasAccesoInicial\}\}', String\(DIAS_ACCESO_INICIAL\)\)/);
});
