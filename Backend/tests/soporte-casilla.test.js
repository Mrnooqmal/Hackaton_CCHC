// Los tickets de soporte llegan a la bandeja compartida del equipo, no al correo
// de una persona, y no hay variable de entorno que lo cambie al desplegar.
//
// Nace de un descuido real: el módulo se construyó apuntando a un Gmail personal
// para probar los correos, y ese valor quedó como valor por omisión en
// `serverless.yml`. Desplegado así, los tickets de una empresa en marcha blanca
// habrían llegado a la casilla privada de una persona —que puede estar de
// vacaciones, o dejar el proyecto— y nadie se habría enterado hasta que alguien
// reclamara que nunca le respondieron.
//
// Es la misma regla que `alertas-operacion.test.js` fija para las alarmas, y por
// la misma razón.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const yml = fs.readFileSync(path.join(__dirname, '..', 'serverless.yml'), 'utf8');
const handler = fs.readFileSync(path.join(__dirname, '..', 'handlers', 'soporte', 'handler.js'), 'utf8');

/** La línea de una clave de `environment` o de `custom`, tal como está escrita. */
const lineaDe = (clave) => yml.split('\n').find((l) => new RegExp(`^\\s+${clave}:`).test(l));

const valorDe = (clave) => {
    const linea = lineaDe(clave);
    assert.ok(linea, `existe ${clave} en serverless.yml`);
    return linea.split(':').slice(1).join(':').trim();
};

test('la casilla de los tickets es la bandeja compartida, sin variable que la reemplace', () => {
    const linea = lineaDe('SOPORTE_EMAIL');
    assert.ok(linea, 'existe SOPORTE_EMAIL en el entorno del provider');

    // Ni `${env:}`, ni `${opt:}`, ni `${ssm:}`: nada que dependa del equipo de
    // quien despliega. La única indirección permitida es a otra clave del propio
    // archivo, que está en el repositorio y se revisa en el diff.
    assert.ok(
        !/\$\{(env|opt|ssm|aws):/.test(linea),
        'ninguna variable de entorno, opción de la CLI ni parámetro de SSM reemplaza la casilla',
    );

    // Y es exactamente la casilla de las alarmas: una sola dirección que
    // mantener, y queda cubierta por la prueba que ya la fija.
    assert.equal(valorDe('SOPORTE_EMAIL'), '${self:custom.destinatarioAlertas}');
});

test('el respaldo del handler apunta a la misma casilla que serverless.yml', () => {
    const m = handler.match(/process\.env\.SOPORTE_EMAIL\s*\|\|\s*'([^']+)'/);
    assert.ok(m, 'el handler declara un respaldo para cuando falte la variable');
    const respaldo = m[1];

    // Si la Lambda se queda sin la variable, el ticket tiene que ir igual a donde
    // alguien lo lee. Un respaldo distinto al de serverless.yml sería un segundo
    // destino que nadie recuerda revisar.
    assert.equal(respaldo, valorDe('destinatarioAlertas'),
        'el respaldo del handler y la casilla de serverless.yml son la misma');
});

test('ninguna casilla de soporte es de un proveedor de correo personal', () => {
    // El dominio importa: una bandeja en el dominio propio la puede reasignar el
    // equipo cuando alguien se va. Una casilla personal, no.
    for (const [donde, valor] of [
        ['serverless.yml', valorDe('destinatarioAlertas')],
        ['handlers/soporte/handler.js', handler.match(/process\.env\.SOPORTE_EMAIL\s*\|\|\s*'([^']+)'/)[1]],
    ]) {
        assert.match(valor, /@buildandserve\.cl$/,
            `la casilla de ${donde} está en el dominio propio`);
    }
});

test('el canal directo que muestra el formulario es esa misma casilla', () => {
    // El formulario nombra la casilla como canal directo para los P1 («si la
    // aplicación no carga, escríbenos directo»). Si esa dirección no existiera, o
    // fuera otra, el único camino que funciona cuando el sistema no funciona
    // llevaría a ninguna parte.
    const modal = fs.readFileSync(
        path.join(__dirname, '..', '..', 'Frontend', 'src', 'components', 'soporte', 'SoporteModal.tsx'),
        'utf8',
    );
    const m = modal.match(/CANAL_CORREO\s*=\s*'([^']+)'/);
    assert.ok(m, 'el formulario declara el canal de correo directo');
    assert.equal(m[1], valorDe('destinatarioAlertas'),
        'el canal que ve quien no puede trabajar es la casilla que de verdad se atiende');
});
