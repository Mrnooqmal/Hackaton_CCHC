// Un proceso nocturno que recorre una tabla necesita permiso para recorrerla.
//
// Nace de un fallo real en producción, encontrado el 26 de noviembre de 2026 por
// `scripts/salud-sistema.js` en su primera corrida: `alertasDerechos` fallaba
// todos los días con
//
//   AccessDeniedException: ... is not authorized to perform: dynamodb:Scan
//   on resource: .../BuildAndServe-gobernanza-prod
//
// El aviso diario de plazos de solicitudes de derechos (Ley 21.719) no corría en
// prod, y nadie se enteraba: las alarmas vigilan métricas propias del sistema, no
// los errores de las funciones. El handler usaba `ScanCommand` y el rol tenía
// Query, GetItem, PutItem y UpdateItem — todo menos Scan.
//
// Esta prueba ata las dos cosas: si un handler recorre una tabla con Scan, el rol
// que lo ejecuta tiene que permitirlo.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const YML = fs.readFileSync(path.join(RAIZ, 'serverless.yml'), 'utf8');

/**
 * Statements del rol COMPARTIDO: los del `provider`, que están antes de
 * `package:`. Los de `RolGobernanza` y `RolSupresion` viven en `resources` y se
 * miran aparte. El lector es el mismo de gobernanza-permisos.test.js.
 */
function statementsCompartidos() {
    const yml = YML.slice(0, YML.indexOf('\npackage:'));
    const lineas = yml.split('\n');
    const res = [];
    for (let i = 0; i < lineas.length; i++) {
        const m = /^(\s*)- Effect: (Allow|Deny)\s*$/.exec(lineas[i]);
        if (!m) continue;
        const sangria = m[1].length;
        const st = { efecto: m[2], acciones: [], recursos: [] };
        let campo = null;
        for (let j = i + 1; j < lineas.length; j++) {
            const l = lineas[j];
            if (l.trim() === '' || l.trim().startsWith('#')) continue;
            if (l.length - l.trimStart().length <= sangria) break;
            const t = l.trim();
            let mm;
            if ((mm = /^Action:\s*\[(.*)\]\s*$/.exec(t))) { st.acciones.push(...mm[1].split(',').map((x) => x.trim())); campo = null; continue; }
            if ((mm = /^Action:\s*(\S+)\s*$/.exec(t))) { st.acciones.push(mm[1].replace(/['"]/g, '')); campo = null; continue; }
            if (/^Action:\s*$/.test(t)) { campo = 'acciones'; continue; }
            if ((mm = /^Resource:\s*(\S.*)$/.exec(t))) { st.recursos.push(mm[1]); campo = null; continue; }
            if (/^Resource:\s*$/.test(t)) { campo = 'recursos'; continue; }
            if (/^[A-Za-z]+:/.test(t)) { campo = null; continue; }
            if (campo && t.startsWith('- ')) st[campo].push(t.slice(2).trim());
        }
        res.push(st);
    }
    return res;
}

/** Acciones de DynamoDB que el rol compartido concede sobre un recurso. */
function accionesCompartidasSobre(recurso) {
    const acciones = new Set();
    for (const st of statementsCompartidos()) {
        if (st.efecto !== 'Allow') continue;
        if (!st.recursos.some((r) => new RegExp(`${recurso}\\b`).test(r))) continue;
        for (const a of st.acciones) {
            const m = /^dynamodb:(\w+)$/.exec(a);
            if (m) acciones.add(m[1]);
        }
    }
    return acciones;
}

/* ─── El caso que falló ──────────────────────────────────────────────────── */

test('el rol compartido puede recorrer la tabla de gobernanza', () => {
    const acciones = accionesCompartidasSobre('GobernanzaTable');
    assert.ok(acciones.has('Scan'),
        'alertasDerechos recorre la tabla de gobernanza con Scan y el rol tiene que permitirlo');
});

test('permitir Scan no abre el borrado: la tabla sigue solo creciendo', () => {
    const acciones = accionesCompartidasSobre('GobernanzaTable');
    for (const prohibida of ['DeleteItem', 'DeleteTable', 'BatchWriteItem']) {
        assert.ok(!acciones.has(prohibida),
            `el rol compartido no puede ${prohibida} en la tabla de gobernanza`);
    }
});

test('el aviso diario sigue usando Scan: si deja de usarlo, este permiso sobra', () => {
    // Si alguien agrega un índice y cambia el Scan por un Query, el permiso deja
    // de hacer falta y conviene quitarlo. La prueba lo recuerda.
    const derechos = fs.readFileSync(path.join(RAIZ, 'handlers', 'gobernanza', 'derechos.js'), 'utf8');
    const diarias = derechos.slice(derechos.indexOf('alertasDiarias'));
    assert.match(diarias, /new ScanCommand\(/,
        'si alertasDiarias ya no recorre la tabla, quitar dynamodb:Scan de GobernanzaTable');
});

/* ─── Los demás procesos nocturnos que recorren tablas ───────────────────── */

test('todo proceso nocturno que recorre una tabla con Scan tiene el permiso', () => {
    // `RolGobernanza` ya concede Scan por comodín sobre todas las tablas del
    // servicio, así que la retención diaria está cubierta; esto lo fija para que
    // no se pierda al recortar ese comodín.
    const rol = YML.slice(YML.indexOf('    RolGobernanza:'), YML.indexOf('    RolAgregados:') > 0
        ? YML.indexOf('    RolAgregados:') : YML.indexOf('    # ─── Colas'));
    assert.match(rol, /dynamodb:Scan/, 'RolGobernanza recorre todas las fuentes del inventario');
});
