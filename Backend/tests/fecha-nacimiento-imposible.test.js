process.env.CAMPO_HMAC_KEY = 'clave-de-prueba-hmac';
process.env.CAMPO_CIFRADO_LOCAL_KEY = require('crypto').randomBytes(32).toString('base64');
process.env.CREDENCIAL_PEPPER = 'pimienta-de-prueba';

const { prepararEntorno, crearDobleTablas } = require('./doble-dynamo-tablas');
const esquemas = prepararEntorno();

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { docClient } = require('../lib/clients/dynamodb');
const { TenantService } = require('../lib/services/TenantService');
const { PersonaService } = require('../lib/services/PersonaService');
const { edadEn, problemaEdadMinima } = require('../lib/gobernanza/consentimiento');

const HOY = new Date('2026-12-15T12:00:00Z');
const IMPOSIBLES = ['1989-02-31', '1990-02-29', '1989-04-31', '1989-06-31', '1989-13-01', '1989-00-10', '1989-12-00', '1989-12-32'];

test('una fecha que no existe en el calendario no es válida, en vez de correrse al mes siguiente', () => {
    for (const f of IMPOSIBLES) {
        assert.equal(edadEn(f, HOY), null, f);
        assert.equal(problemaEdadMinima(f, HOY), 'La fecha de nacimiento no es válida', f);
    }
});

test('las fechas reales siguen valiendo, incluido el 29 de febrero de un año bisiesto y la fecha con hora', () => {
    for (const f of ['2000-02-29', '1989-12-08', '1989-02-28', '1989-04-30', '1989-12-08T00:00:00.000Z']) {
        assert.equal(problemaEdadMinima(f, HOY), null, f);
    }
    assert.equal(edadEn('1989-12-08', HOY), 37);
});

test('la ficha no se crea ni se actualiza con una fecha que no existe', async () => {
    const doble = crearDobleTablas(docClient, esquemas);
    try {
        const T = (await new TenantService().setup({ nombre: 'Constructora Calendario', rutEmpresa: '76.543.210-3' })).tenantId;
        const servicio = new PersonaService();
        await assert.rejects(
            servicio.crear(T, { rut: '11.111.111-1', nombre: 'Pedro', rol: 'Persona trabajadora', fechaNacimiento: '1989-02-31' }),
            (err) => err.message === 'La fecha de nacimiento no es válida' && err.statusCode === 400,
        );
        const { persona } = await servicio.crear(T, { rut: '11.111.111-1', nombre: 'Pedro', rol: 'Persona trabajadora', fechaNacimiento: '1989-02-28' });
        await assert.rejects(
            servicio.actualizar(T, persona.personaId, { fechaNacimiento: '1989-04-31' }),
            (err) => err.message === 'La fecha de nacimiento no es válida',
        );
    } finally {
        doble.restaurar();
    }
});
