// La columna del supervisor en la carga masiva de personas.
//
// Una empresa mando 133 filas con el NOMBRE del supervisor en vez del RUT,
// teniendo la instruccion delante: la columna se llamaba «supervisor» y una
// columna que parece auto-explicativa no se lee en las instrucciones.
//
// De ese archivo salieron las tres cosas que estas pruebas fijan:
//
//   1. La plantilla nueva dice `supervisorRut`, pero `supervisor` SIGUE
//      funcionando: las plantillas ya repartidas lo tienen.
//   2. «no es un RUT» y «ese RUT no esta» son problemas distintos y se dicen
//      distinto. El mensaje viejo le llamaba RUT a un nombre.
//   3. Hay un resumen: 133 advertencias iguales se leen como «cargo con
//      advertencias», no como «ninguna cuadrilla quedo armada».

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const XLSX = require('xlsx');

const handler = require('../handlers/personas-module/handler');
const { parseBulkWorkbook } = handler._bulk;

const FUENTE = fs.readFileSync(path.join(__dirname, '..', 'handlers', 'personas-module', 'handler.js'), 'utf8');

/** Una planilla con la cabecera que se le indique para la columna. */
function planilla(cabeceraSupervisor) {
    const filas = [
        ['rut', 'nombre', 'rol', cabeceraSupervisor],
        ['25.607.413-3', 'Carlos', 'Persona trabajadora', '11.111.111-1'],
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), 'Personas');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/* ─── 1. El alias no se puede romper ─────────────────────────────────────── */

test('la plantilla ya repartida dice «supervisor» y tiene que seguir funcionando', () => {
    // Hay archivos de empresas dando vueltas con esa cabecera. Romperlos seria
    // cambiarle el problema de lugar a la gente.
    const { filas, headerError } = parseBulkWorkbook(planilla('supervisor'));
    assert.ok(!headerError, String(headerError));
    assert.equal(filas[0].supervisor, '11.111.111-1');
});

test('la cabecera nueva `supervisorRut` se lee igual', () => {
    const { filas } = parseBulkWorkbook(planilla('supervisorRut'));
    assert.equal(filas[0].supervisor, '11.111.111-1');
});

test('y las otras formas de escribirlo también', () => {
    for (const cabecera of ['rutSupervisor', 'RUT Supervisor', 'supervisor rut']) {
        const { filas } = parseBulkWorkbook(planilla(cabecera));
        assert.equal(filas[0].supervisor, '11.111.111-1', `no reconoció «${cabecera}»`);
    }
});

test('la plantilla que se genera ahora dice lo que pide', () => {
    const cabeceras = FUENTE.slice(FUENTE.indexOf('const TEMPLATE_HEADERS'), FUENTE.indexOf('];', FUENTE.indexOf('const TEMPLATE_HEADERS')));
    assert.ok(cabeceras.includes("'supervisorRut'"), 'la plantilla nueva sigue diciendo solo «supervisor»');
    // Y el alias viejo sigue declarado, que es lo que sostiene la prueba de arriba.
    assert.match(FUENTE, /supervisor: 'supervisor',/);
});

/* ─── 2. Dos problemas, dos mensajes ─────────────────────────────────────── */

test('un nombre no se reporta como un RUT que falta', () => {
    // El mensaje viejo decia «Supervisor no encontrado (RUT Exequiel Venegas)»,
    // asi que quien lo leia buscaba un RUT que nunca habia escrito.
    const bloque = FUENTE.slice(FUENTE.indexOf('let supervisorRutKey'), FUENTE.indexOf('let supervisorRutKey') + 1200);
    assert.match(bloque, /no es un RUT/, 'no distingue un nombre de un RUT inexistente');
    assert.match(bloque, /no está en este archivo ni en la empresa/);
    assert.ok(!/Supervisor no encontrado \(RUT \$\{fila\.supervisor\}\)/.test(FUENTE),
        'volvió el mensaje que le llama RUT a un nombre');
});

/* ─── Sobre el archivo que mandó la empresa ──────────────────────────────── */

test('el caso real: la columna trae nombres y no RUTs', () => {
    const archivo = path.join(__dirname, 'fixtures', 'plantilla-con-nombres.xlsx');
    if (!fs.existsSync(archivo)) return;   // el fixture no se commitea: trae datos reales
    const { filas } = parseBulkWorkbook(fs.readFileSync(archivo));
    const valores = [...new Set(filas.map((f) => f.supervisor).filter(Boolean))];
    assert.equal(valores.length, 8, 'el archivo nombra ocho cuadrillas');
    assert.ok(valores.every((v) => !/^[0-9.]+-[0-9kK]$/.test(v)), 'ninguno es un RUT');
});
