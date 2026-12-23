// La consola y el agregador tienen que hablar del mismo documento.
//
// La consola no consulta tablas: lee un JSON. Eso la hace barata y segura, pero
// deja un riesgo nuevo — si el agregador renombra un campo, la consola no falla:
// dibuja un hueco, o peor, un `undefined` donde iba una cifra de cumplimiento, y
// nadie se entera hasta que alguien mira y no entiende.
//
// Esta prueba construye un agregado con el MISMO código que corre en la Lambda y
// comprueba que cada campo que las pantallas leen existe de verdad.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const agregados = require(path.join(aqui, '..', '..', 'Backend', 'lib', 'consola', 'agregados.js'));

/** Un agregado realista, armado con el código de producción. */
function agregadoDeEjemplo() {
    return agregados.agregadoDeEmpresa({
        empresa: { tenantId: 't-1', nombre: 'EBCO', cantidadTrabajadores: '29', createdAt: '2026-06-22T14:00:00Z' },
        personas: [{ rol: 'trabajador', estado: 'activo', createdAt: '2026-06-22T15:00:00Z', ultimoAcceso: '2026-09-03T14:00:00Z' }],
        obras: [{ obraId: 'o-1', estado: 'activa', dotacionDeclarada: 134 }],
        registros: { SIGNATURES_TABLE: [{ createdAt: '2026-08-01T11:00:00Z' }] },
        incidentes: [{ tipo: 'accidente', gravedad: 'leve', diasPerdidos: 2 }],
        cumplimiento: { empresa: { cumplidos: 10, exigibles: 12 }, obras: { 'o-1': { cumplidos: 40, exigibles: 100, progreso: 40 } } },
        cargas: [{ creadaEn: '2026-11-20T10:00:00Z', estado: 'completada', total: 5, creadas: 5, fallidas: 0, enviarCorreo: true }],
        eventos: [{ operacion: 'credencial.enlace_activacion', en: '2026-11-20T10:05:00Z' }],
        calculadoEl: '2026-11-29T06:10:00Z',
    });
}

/** Sigue una ruta tipo `a.b.c` y falla diciendo dónde se cortó. */
function enRuta(objeto, ruta) {
    let actual = objeto;
    for (const paso of ruta.split('.')) {
        assert.ok(actual !== null && actual !== undefined && typeof actual === 'object',
            `${ruta}: se cortó antes de "${paso}"`);
        assert.ok(paso in actual, `${ruta}: falta "${paso}"`);
        actual = actual[paso];
    }
    return actual;
}

/* ─── Lo que lee la pantalla de Empresas ─────────────────────────────────── */

const CAMPOS_EMPRESA = [
    'tenantId', 'empresa', 'calculadoEl',
    'personas.total', 'personas.conAcceso', 'personas.nuncaAccedieron',
    // El detalle de cada fila: en qué se reparte la dotación y en qué módulos
    // trabajó la empresa. `registros.porTabla` ya está más abajo.
    'personas.porRol',
    'obras.total', 'obras.sinDotacion',
    // Accesos sin activar: a quién se le puede escribir y a quién hay que
    // activar en terreno. Es lo que convierte «nunca entraron» en una tarea.
    'accesos.pendientes', 'accesos.conCorreo', 'accesos.sinCorreo', 'accesos.suprimidas',
    'accesos.proximoVencimiento', 'accesos.vencidas',
    // Cargas masivas y envíos: las dos preguntas que obligaban a abrir una tabla.
    'cargas.total', 'cargas.filas', 'cargas.creadas', 'cargas.fallidas', 'cargas.enProceso',
    // Los campos de DENTRO de `cargas.ultima`, no solo que el objeto exista:
    // renombrar `pidioCorreo` dejaría la pantalla diciendo «sin correo de
    // bienvenida» para todas las empresas, en silencio y sin fallar nada.
    'cargas.ultima.creadaEn', 'cargas.ultima.estado', 'cargas.ultima.pidioCorreo',
    'correos.enlacesEnviados', 'correos.ultimoEnvio',
    'masaLaboral.valor', 'masaLaboral.origen', 'masaLaboral.aproximada',
    'cumplimiento.consolidado.progreso', 'cumplimiento.consolidado.cumplidos', 'cumplimiento.consolidado.exigibles',
    'siniestralidad.accidentes', 'siniestralidad.tasaAccidentabilidad',
    'registros.total', 'registros.porTabla', 'registros.porMes',
    'actividad.ultimoRegistro', 'actividad.ultimoAcceso', 'actividad.firmasPorHora',
    'cumplimiento.obras',
];

test('el agregado trae todos los campos que la pantalla de Empresas dibuja', () => {
    const a = agregadoDeEjemplo();
    for (const ruta of CAMPOS_EMPRESA) enRuta(a, ruta);
});

const CAMPOS_GLOBAL = [
        'calculadoEl', 'empresas', 'personas', 'personasConAcceso', 'obras',
        'accesos.pendientes', 'accesos.conCorreo', 'accesos.sinCorreo', 'accesos.vencidas',
        'licencias',
        'masaLaboral.valor', 'masaLaboral.aproximada',
        'cumplimiento.progreso', 'cumplimiento.cumplidos', 'cumplimiento.exigibles',
        'siniestralidad.accidentes', 'siniestralidad.diasPerdidos',
        'registros.total', 'registros.porTabla',
    ];

test('el global trae todos los campos de los indicadores de arriba', () => {
    const g = agregados.agregadoGlobal([agregadoDeEjemplo()], '2026-11-29T06:10:00Z');
    for (const ruta of CAMPOS_GLOBAL) enRuta(g, ruta);
});

/* ─── Los valores que pueden faltar, faltan como null ────────────────────── */

test('lo que no se sabe llega como null, no como 0 ni undefined', () => {
    // La consola distingue «sin datos» de un 0, y para eso necesita null. Un
    // `undefined` se dibujaría como un hueco sin explicación.
    const vacio = agregados.agregadoDeEmpresa({ empresa: { tenantId: 't-vacio' } });

    assert.equal(vacio.cumplimiento.consolidado.progreso, null);
    assert.equal(vacio.siniestralidad.tasaAccidentabilidad, null);
    assert.equal(vacio.masaLaboral.valor, null);
    assert.equal(vacio.actividad.ultimoRegistro, null);
    // Una empresa sin cargas no trae una «última carga» inventada, y sin
    // pendientes no trae una fecha de vencimiento.
    assert.equal(vacio.cargas.ultima, null);
    assert.equal(vacio.accesos.proximoVencimiento, null);
    assert.equal(vacio.correos.ultimoEnvio, null);
    // Las licencias llegan null cuando el proceso no pudo leer la tabla: un 0
    // diría que no hay ninguna emitida, que es otra cosa.
    assert.equal(agregados.agregadoGlobal([vacio], '2026-11-29T06:10:00Z').licencias, null);

    for (const ruta of ['cumplimiento.consolidado.progreso', 'masaLaboral.valor']) {
        assert.notEqual(enRuta(vacio, ruta), undefined, `${ruta} llega undefined`);
    }
});

test('el origen de la masa laboral es uno de los tres que la pantalla sabe mostrar', () => {
    // Empresas.tsx tiene un texto por origen; uno nuevo saldría en blanco.
    const conObras = agregados.agregadoDeEmpresa({
        empresa: { tenantId: 't' }, obras: [{ obraId: 'o', dotacionDeclarada: 10 }],
    });
    const conFicha = agregados.agregadoDeEmpresa({
        empresa: { tenantId: 't', cantidadTrabajadores: 10 }, obras: [{ obraId: 'o', dotacionDeclarada: null }],
    });
    const sinNada = agregados.agregadoDeEmpresa({ empresa: { tenantId: 't' } });

    assert.deepEqual(
        [conObras.masaLaboral.origen, conFicha.masaLaboral.origen, sinNada.masaLaboral.origen],
        ['obras', 'ficha', 'ninguno'],
    );
});

/* ─── Lo que la consola NO debe recibir ──────────────────────────────────── */

test('el documento que llega a la consola no trae ningun dato personal', () => {
    const a = agregados.agregadoDeEmpresa({
        empresa: { tenantId: 't-1', nombre: 'EBCO' },
        personas: [{
            rol: 'trabajador', estado: 'activo',
            nombre: 'Juana', apellido: 'Pérez', rutCifrado: 'xxx', rutHmac: 'yyy',
            email: 'juana@ejemplo.cl', personaId: 'p-1', vigilanciaSalud: 'cifrado',
        }],
    });
    const texto = JSON.stringify(a);
    for (const prohibido of ['Juana', 'Pérez', 'rutCifrado', 'rutHmac', 'xxx', 'yyy',
        'juana@ejemplo.cl', 'personaId', 'p-1', 'vigilanciaSalud']) {
        assert.ok(!texto.includes(prohibido), `el documento filtró "${prohibido}"`);
    }
});

/* ─── Los datos reales nunca se publican ─────────────────────────────────── */

test('los datos reales estan fuera del repositorio y del build', () => {
    const ignore = fs.readFileSync(path.join(aqui, '..', '.gitignore'), 'utf8');
    assert.match(ignore, /public\/datos\/\*\.json/,
        'una consola sin autenticación con los datos de todas las constructoras adentro es lo que este diseño evita');

    const datos = path.join(aqui, '..', 'public', 'datos');
    const commiteados = fs.readdirSync(datos).filter((f) => f.endsWith('.json'));
    // Si hay volcados locales, están ignorados; lo que no puede haber es uno
    // seguido por git. Se comprueba con git, no mirando la carpeta.
    const { execFileSync } = require('child_process');
    const seguidos = execFileSync('git', ['ls-files', 'public/datos'], { cwd: path.join(aqui, '..'), encoding: 'utf8' })
        .split('\n').filter((l) => l.endsWith('.json'));
    assert.deepEqual(seguidos, [], `hay datos reales commiteados: ${seguidos.join(', ')}`);
    assert.ok(commiteados.length >= 0);
});

/* ─── Ningun bloque de salud se cae de la pantalla ───────────────────────── */

test('la pantalla de Salud no descarta los bloques que no conoce', () => {
    // El script de salud puede agregar un bloque. Si la pantalla dibujara solo
    // los de su lista, ese bloque se mediria y quedaria invisible: el mismo modo
    // de falla que las alarmas sin suscriptor que esta pantalla existe para
    // delatar. Se comprueba sobre el texto porque el sintoma es una ausencia, y
    // una ausencia no se ve en el resultado.
    const salud = fs.readFileSync(path.join(aqui, '..', 'src', 'pantallas', 'Salud.tsx'), 'utf8');

    assert.ok(!/ORDEN_BLOQUES\s*\.filter\([^)]*\)\s*\.map/.test(salud),
        'la pantalla volvio a dibujar solo los bloques de su lista');
    assert.match(salud, /enOrden\(a\.bloques\)\.map/,
        'los bloques se dibujan por enOrden(), que deja al final los desconocidos');

    // enOrden se extrae y se corre: la lista no puede perder claves.
    const cuerpo = salud.slice(salud.indexOf('const ORDEN_BLOQUES'), salud.indexOf('const TITULO'));
    const enOrden = new Function(`${cuerpo.replace(/: Record<string, Bloque>|: string\[\]/g, '')}; return enOrden;`)();
    // El fixture incluye `alarmas` a proposito: sin esa clave, la asercion de
    // que la vigilancia va primero pasa aunque alguien invierta las dos en la
    // lista, porque un bloque ausente se salta.
    const bloques = { lambda: {}, alarmas: {}, vigilancia: {}, inventado: {}, techo: {} };
    assert.deepEqual(enOrden(bloques).sort(), Object.keys(bloques).sort());
    assert.equal(enOrden(bloques)[0], 'vigilancia', 'la vigilancia va primero');
    assert.equal(enOrden(bloques).at(-1), 'inventado', 'lo desconocido va al final, no afuera');
});

/* ─── Los tres datos que la pantalla saca del consolidado ────────────────── */

test('el agregado distingue quien tiene acceso de quien nunca lo uso', () => {
    // Es la pregunta de la marcha blanca: a esas personas se les dio una cuenta
    // y no sirvió de nada. Sumar los dos daría «habilitados», que es otra cosa.
    const a = agregados.agregadoDeEmpresa({
        empresa: { tenantId: 't' },
        personas: [
            { rol: 'trabajador', estado: 'activo', ultimoAcceso: '2026-11-20T10:00:00Z' },
            { rol: 'trabajador', estado: 'activo', ultimoAcceso: null },
            { rol: 'trabajador', estado: 'activo', ultimoAcceso: null },
        ],
    });
    assert.equal(a.personas.conAcceso, 1);
    assert.equal(a.personas.nuncaAccedieron, 2);
});

test('el ultimo acceso y el ultimo registro son campos distintos', () => {
    // La pantalla marca en amarillo una empresa que hace semanas no entra,
    // aunque tenga registros recientes: si fueran el mismo campo, una carga
    // hecha por nosotros taparía que la empresa dejó de usar el sistema.
    const a = agregados.agregadoDeEmpresa({
        empresa: { tenantId: 't' },
        personas: [{ rol: 'trabajador', estado: 'activo', ultimoAcceso: '2026-09-01T10:00:00Z' }],
        registros: { SIGNATURES_TABLE: [{ createdAt: '2026-11-28T10:00:00Z' }] },
    });
    assert.equal(a.actividad.ultimoAcceso, '2026-09-01T10:00:00Z');
    assert.equal(a.actividad.ultimoRegistro, '2026-11-28T10:00:00Z');
    assert.notEqual(a.actividad.ultimoAcceso, a.actividad.ultimoRegistro);
});

test('el cumplimiento viene obra por obra y no solo consolidado', () => {
    // El consolidado suma ítems, así que una obra chica con todo pendiente se
    // diluye entre las grandes. La pantalla muestra la peor por eso.
    const a = agregados.agregadoDeEmpresa({
        empresa: { tenantId: 't' },
        obras: [{ obraId: 'grande' }, { obraId: 'chica' }],
        cumplimiento: {
            empresa: { cumplidos: 0, exigibles: 0 },
            obras: {
                grande: { cumplidos: 95, exigibles: 100, progreso: 95 },
                chica: { cumplidos: 2, exigibles: 10, progreso: 20 },
            },
        },
    });
    const obras = Object.entries(a.cumplimiento.obras);
    assert.equal(obras.length, 2);
    const peor = obras.reduce((x, y) => (y[1].progreso < x[1].progreso ? y : x));
    assert.equal(peor[0], 'chica');
    assert.ok(a.cumplimiento.consolidado.progreso > 80,
        'el consolidado se ve bien y esconde la obra en 20%: por eso se muestra la peor');
});

/* ─── Los datos de ejemplo del servidor local ───────────────────────────── */

const EJEMPLO = path.join(aqui, '..', 'datos-ejemplo');
const ejemplo = (nombre) => JSON.parse(fs.readFileSync(path.join(EJEMPLO, nombre), 'utf8'));

test('los datos de ejemplo traen todo lo que las pantallas dibujan', () => {
    const { global, empresas } = ejemplo('agregados.json');
    for (const ruta of CAMPOS_GLOBAL) enRuta(global, ruta);
    assert.ok(empresas.length > 0);
    const hastaNull = (o, ruta) => ruta.split('.').reduce((a, k) => (a === null ? null : enRuta(a, k)), o);
    for (const ruta of CAMPOS_EMPRESA) {
        for (const e of empresas) hastaNull(e, ruta);
        assert.ok(empresas.some((e) => hastaNull(e, ruta) !== null), `${ruta}: ninguna empresa de ejemplo lo trae`);
    }
    const salud = ejemplo('salud.json');
    for (const ruta of ['generadoEl', 'estado', 'ambientes', 'certificados.items', 'frontend']) enRuta(salud, ruta);
});

test('los datos de ejemplo son los que produce su generador, con el código del backend', async () => {
    const { generarAgregados, generarTickets, generarSalud } = await import('../datos-ejemplo/generar.mjs');
    const igual = (nombre, datos) => assert.deepEqual(ejemplo(nombre), JSON.parse(JSON.stringify(datos)),
        `${nombre} no está al día: corre node datos-ejemplo/generar.mjs`);
    igual('agregados.json', generarAgregados());
    igual('tickets.json', generarTickets());
    igual('salud.json', generarSalud());
});

test('los datos de ejemplo son inventados y no entran al build', () => {
    const texto = ['agregados.json', 'tickets.json', 'salud.json'].map((f) => fs.readFileSync(path.join(EJEMPLO, f), 'utf8')).join('\n');
    assert.doesNotMatch(texto, /\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/, 'parece haber un RUT');
    for (const correo of texto.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []) assert.fail(`hay un correo: ${correo}`);
    for (const e of ejemplo('agregados.json').empresas) assert.match(e.empresa, /\(ejemplo\)$/, `${e.empresa} no se ve inventada`);
    for (const t of ejemplo('tickets.json')) assert.match(t.mensaje, /^Mensaje de ejemplo/);
    assert.ok(!path.relative(path.join(aqui, '..', 'public'), EJEMPLO).match(/^[^.]/), 'datos-ejemplo no puede vivir dentro de public/');
});
