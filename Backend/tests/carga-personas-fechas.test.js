// Las fechas reales de Excel en la carga masiva de personas.
//
// Excel guarda una fecha como un numero de serie. Nuestra plantilla fuerza esa
// columna a texto para que no pase, pero una empresa que usa su propio archivo
// —o que reescribe la columna y deja que Excel la convierta— manda `34453` en
// vez de «1994-04-29».
//
// Lo peor era DONDE se notaba: la validacion del lote no mira la fecha, asi que
// el archivo pasaba la revision y recien al importar fallaba fila por fila con
// «La fecha de nacimiento no es valida». Un archivo de 133 personas se caia
// entero despues de decirle a la empresa que estaba bien.

const test = require('node:test');
const assert = require('node:assert');
const XLSX = require('xlsx');

const { _bulk } = require('../handlers/personas-module/handler');
const { problemaEdadMinima } = require('../lib/gobernanza/consentimiento');

const { aFechaTexto, parseBulkWorkbook } = _bulk;

/**
 * Un .xlsx con la columna de fecha como FECHA de verdad, no como texto.
 *
 * Los numeros son los SERIALES, que es literalmente lo que guarda Excel y lo
 * que trae el archivo que mando la empresa. Construir el fixture con objetos
 * `Date` seria peor: la libreria los convierte usando la zona horaria local y
 * en Chile (−03) una fecha a medianoche UTC se guarda como el dia anterior. Esa
 * corrida es del fixture, no del lector: el lector hace aritmetica sobre el
 * serial y no toca zonas horarias.
 */
const SERIAL = { '1994-04-29': 34453, '1969-12-27': 25564 };

function planillaConFechasReales() {
    const filas = [
        ['rut', 'nombre', 'apellido Paterno', 'fecha Nacimiento', 'rol', 'supervisor'],
        ['25.607.413-3', 'Carlos', 'Bonilla', SERIAL['1994-04-29'], 'Persona trabajadora', ''],
        ['9.794.787-2', 'Claudia', 'Concha', SERIAL['1969-12-27'], 'Persona trabajadora', ''],
    ];
    const ws = XLSX.utils.aoa_to_sheet(filas);
    // El formato de fecha, como lo deja Excel. El lector mira el valor, no el
    // formato, pero el fixture tiene que parecerse al archivo real.
    for (const celda of ['D2', 'D3']) if (ws[celda]) ws[celda].z = 'yyyy-mm-dd';
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Personas');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/* ─── La conversión ──────────────────────────────────────────────────────── */

test('un número de serie de Excel se convierte a AAAA-MM-DD', () => {
    assert.equal(aFechaTexto(34453), '1994-04-29');
    assert.equal(aFechaTexto(25564), '1969-12-27');
});

test('la fecha convertida pasa la validación de edad', () => {
    // Es el punto: antes llegaba «34453» y la creación de la ficha lo rechazaba.
    assert.equal(problemaEdadMinima('34453') !== null, true, 'el serial crudo debería ser inválido');
    assert.equal(problemaEdadMinima(aFechaTexto(34453)), null);
});

test('una fecha que ya viene como texto se respeta tal cual', () => {
    // La plantilla nuestra manda la columna en texto: no se puede tocar lo que
    // ya estaba bien.
    assert.equal(aFechaTexto('1990-05-12'), '1990-05-12');
    assert.equal(aFechaTexto('  1990-05-12  '), '1990-05-12');
});

test('lo vacío sigue vacío: la fecha es opcional', () => {
    for (const v of ['', null, undefined]) assert.equal(aFechaTexto(v), '');
});

test('un texto que no es fecha no se inventa', () => {
    // Si alguien escribe «ayer», tiene que llegar «ayer» y fallar la validación
    // con su nombre, no convertirse en una fecha cualquiera.
    assert.equal(aFechaTexto('ayer'), 'ayer');
    assert.equal(aFechaTexto('29/04/1994'), '29/04/1994');
});

/* ─── Sobre un archivo de verdad ─────────────────────────────────────────── */

test('una planilla con fechas reales se lee sin una sola fecha inválida', () => {
    const { headerError, filas } = parseBulkWorkbook(planillaConFechasReales());
    assert.ok(!headerError, String(headerError));
    assert.equal(filas.length, 2);
    assert.deepEqual(filas.map((f) => f.fechaNacimiento), ['1994-04-29', '1969-12-27']);
    assert.deepEqual(filas.filter((f) => problemaEdadMinima(f.fechaNacimiento)), []);
});

test('las cabeceras con espacios se reconocen igual', () => {
    // La empresa mandó «apellido Paterno» y «fecha Nacimiento», con espacio.
    const { filas } = parseBulkWorkbook(planillaConFechasReales());
    assert.equal(filas[0].apellidoPaterno, 'Bonilla');
    assert.ok(filas[0].fechaNacimiento);
});

test('el RUT y el teléfono NO se tocan: la conversión es solo de la fecha', () => {
    // Convertir cualquier número rompería un RUT sin puntos o un teléfono.
    const { filas } = parseBulkWorkbook(planillaConFechasReales());
    assert.equal(filas[0].rut, '25.607.413-3');
});
