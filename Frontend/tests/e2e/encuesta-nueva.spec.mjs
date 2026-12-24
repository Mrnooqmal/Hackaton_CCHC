// Crear una encuesta: las preguntas se editan sobre la vista de quien responde y
// los destinatarios se eligen por grupos (varios cargos o cuadrillas), de los que
// se puede quitar a alguien.

import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';

const CARGOS = [
    ['CARPINTERO', 'Carpintero'], ['JEFE_GRUA', 'Jefe de grúa'], ['SOLDADOR', 'Soldador'], ['TRAZADOR', 'Trazador'],
    ['ENFIERRADOR', 'Enfierrador'], ['ELECTRICISTA', 'Electricista'], ['JORNAL', 'Jornal'], ['PINTOR', 'Pintor'], ['CAPATAZ', 'Capataz'],
];
const persona = (n, nombre, apellido, cargo, supervisor, obraId = 'o-1') => ({
    personaId: `p-${n}`, tenantId: 't-1', rut: `1${n}.111.111-1`, nombre, apellido, cargo, estado: 'activo',
    ...(cargo === 'CAPATAZ' ? { rol: 'supervisor', rolNombre: 'Supervisor', rolTipo: 'supervisor' } : { rol: 'trabajador', rolNombre: 'Persona trabajadora', rolTipo: 'trabajador' }),
    habilitado: true, obraIds: [obraId], asignaciones: [{ obraId, cargos: [cargo], supervisorPersonaId: supervisor || null }],
});
const PERSONAS = [
    persona(1, 'Antonio', 'Soto', 'CAPATAZ'), persona(2, 'Beto', 'Díaz', 'CARPINTERO', 'p-1'), persona(3, 'Carla', 'Muñoz', 'CARPINTERO', 'p-1'),
    persona(4, 'Diego', 'Rojas', 'SOLDADOR', 'p-1'), persona(5, 'Elena', 'Vera', 'CAPATAZ'), persona(6, 'Fabián', 'Lara', 'ENFIERRADOR', 'p-5'),
    persona(7, 'Gloria', 'Pino', 'ELECTRICISTA', 'p-5'), persona(8, 'Hugo', 'Cid', 'TRAZADOR', 'p-5'), persona(9, 'Inés', 'Mora', 'JORNAL'),
    persona(10, 'Juan', 'Paz', 'PINTOR'), persona(11, 'Karen', 'Ríos', 'JEFE_GRUA'),
    // Otra obra: ni su cuadrilla ni su gente se ofrecen mirando la obra o-1.
    persona(12, 'Luis', 'Nova', 'CAPATAZ', null, 'o-2'), persona(13, 'Mario', 'Gil', 'CARPINTERO', 'p-12', 'o-2'),
];

async function abrir(page) {
    const enviados = [];
    await page.addInitScript(() => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('obraScope', 'obra');
        localStorage.setItem('selectedObraId', 'o-1');
        localStorage.setItem('tenant_id', 't-1');
    });
    await page.route(`${API}/**`, async (ruta) => {
        const pedido = ruta.request();
        const { pathname, searchParams } = new URL(pedido.url());
        const json = (data) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
        if (pathname === '/auth/me') {
            return json({
                user: { personaId: 'p-99', tenantId: 't-1', nombre: 'Eva', apellidoPaterno: 'Rojas', rol: 'admin', permisos: [], habilitado: true, passwordTemporal: false },
                session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() },
            });
        }
        if (pathname === '/ayuda/progreso') return json({ progreso: [], registrar: false });
        if (pathname === '/obras') return json({ total: 2, obras: [{ obraId: 'o-1', tenantId: 't-1', nombre: 'Edificio Norte', estado: 'activa' }, { obraId: 'o-2', tenantId: 't-1', nombre: 'Puente Sur', estado: 'activa' }] });
        if (pathname === '/tenants/t-1/cargos') return json({ cargos: CARGOS.map(([codigo, label]) => ({ codigo, label, kit: [] })) });
        if (pathname === '/personas') {
            const obraId = searchParams.get('obraId');
            const personas = PERSONAS.filter((p) => !obraId || p.obraIds.includes(obraId));
            return json({ total: personas.length, personas });
        }
        if (pathname === '/surveys' && pedido.method() === 'POST') { enviados.push(pedido.postDataJSON()); return json({ surveyId: 's-1' }); }
        if (pathname === '/surveys') return json({ total: 0, surveys: [] });
        return json([]);
    });
    await page.goto('/surveys/nueva');
    await expect(page.getByLabel('Título de la encuesta')).toBeVisible({ timeout: 15000 });
    return enviados;
}

/** Dos preguntas: una de opciones y una escala. */
async function escribirPreguntas(page) {
    await page.getByLabel('Título de la encuesta').fill('Clima de seguridad');
    await page.getByLabel('Pregunta 1', { exact: true }).fill('¿Te sientes seguro en tu frente?');
    await page.getByLabel('Pregunta 1', { exact: true }).press('Enter');
    for (const opcion of ['Siempre', 'A veces']) { await page.keyboard.type(opcion); await page.keyboard.press('Enter'); }
    await page.keyboard.type('Nunca');
    await page.getByRole('button', { name: 'Agregar pregunta' }).click();
    await page.keyboard.type('¿Qué nota le pones a la señalética?');
    await page.getByRole('button', { name: 'Tipo de respuesta' }).click();
    await page.getByRole('option', { name: 'Escala' }).click();
}

const buscar = (page, texto) => page.getByRole('searchbox', { name: 'Buscar por nombre, RUT o cargo' }).fill(texto);
const continuar = (page) => page.getByRole('button', { name: 'Continuar' }).click();

test('por cuadrilla: varias a la vez, quitando a una persona de una de ellas', async ({ page }) => {
    const enviados = await abrir(page);
    await escribirPreguntas(page);
    // La primera quedó como la verá quien responda, con las opciones escritas a puro teclado.
    await expect(page.locator('.sf-q').first().locator('.sf-opciones li')).toHaveText(['Siempre', 'A veces', 'Nunca']);
    await continuar(page);

    await expect(page.getByText('Aún no le llega a nadie')).toBeVisible();
    await page.getByRole('button', { name: 'Crear encuesta' }).click();
    await expect(page.getByRole('alert')).toHaveText('Elige a quién le llega la encuesta.');

    await page.getByRole('radio', { name: 'Por cuadrilla' }).check();
    await expect(page.locator('.sp-grupo')).toHaveCount(2);
    await page.getByRole('checkbox', { name: /Cuadrilla de Antonio Soto/ }).check();
    await page.getByRole('checkbox', { name: /Cuadrilla de Elena Vera/ }).check();
    await expect(page.locator('.sf-pie')).toHaveText('Le llega a 8 personas');

    // Al marcarla se desplegó sola.
    const gente = page.getByRole('group', { name: 'Personas de Cuadrilla de Antonio Soto' });
    await expect(gente.getByRole('listitem').first()).toContainText('Supervisor');
    await gente.getByRole('checkbox', { name: /Antonio Soto/ }).uncheck();
    await expect(page.locator('.sp-grupo').first()).toContainText('Sin Antonio Soto');
    await expect(page.locator('.sf-pie')).toHaveText('Le llega a 7 personas');

    await page.getByRole('button', { name: 'Crear encuesta' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0]).toMatchObject({
        titulo: 'Clima de seguridad', audienceType: 'cuadrilla', anonima: false, excluidos: ['p-1'],
        cuadrillas: [{ obraId: 'o-1', supervisorPersonaId: 'p-1' }, { obraId: 'o-1', supervisorPersonaId: 'p-5' }],
        preguntas: [{ tipo: 'multiple', opciones: ['Siempre', 'A veces', 'Nunca'], required: true }, { tipo: 'escala', escalaMax: 5 }],
    });
});

test('toda la obra: solo las personas de la obra elegida, a todo el ancho de la página', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    const enviados = await abrir(page);
    await escribirPreguntas(page);
    await continuar(page);
    await page.getByRole('switch', { name: 'Respuestas anónimas' }).check();
    await expect(page.locator('.sf-anonima')).toContainText('no qué respondió cada persona');
    await expect(page.getByRole('radio', { name: 'Toda la empresa' })).toHaveCount(0);
    await page.getByRole('radio', { name: 'Toda la obra' }).check();
    await expect(page.locator('.sp-nota')).toHaveText('Le llega a las 11 personas de Edificio Norte.');
    await expect(page.locator('.sf-pie')).toHaveText('Le llega a 11 personas');

    // El contenido y los botones terminan donde termina el encabezado.
    const derecha = (sel) => page.locator(sel).last().evaluate((el) => Math.round(el.getBoundingClientRect().right));
    const borde = await page.locator('[role=tablist]').first().evaluate((el) => Math.round(el.getBoundingClientRect().right));
    expect(await derecha('.sp-modos')).toBe(borde);
    expect(await derecha('.ui-form-page-actions-inner .btn')).toBe(borde);

    await page.getByRole('button', { name: 'Crear encuesta' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0]).toMatchObject({ audienceType: 'obra', obraDestino: 'o-1', anonima: true });
});

test('por rol de sistema: entre toda la obra y por cargo, quitando a una persona', async ({ page }) => {
    const enviados = await abrir(page);
    await escribirPreguntas(page);
    await continuar(page);
    await expect(page.locator('.sp-modo')).toHaveText(['Toda la obra', 'Por rol', 'Por cargo', 'Por cuadrilla', 'Personas específicas']);
    await page.getByRole('radio', { name: 'Por rol' }).check();
    await page.getByRole('button', { name: 'Crear encuesta' }).click();
    await expect(page.getByRole('alert')).toHaveText('Elige al menos un rol.');
    await expect(page.locator('.sp-grupo-nombre')).toHaveText(['Persona trabajadora', 'Supervisor']);
    await page.getByRole('checkbox', { name: /^Supervisor/ }).check();
    const gente = page.getByRole('group', { name: 'Personas de Supervisor' });
    await expect(gente.getByRole('listitem')).toHaveText([/Antonio Soto.*Capataz/, /Elena Vera.*Capataz/]);
    await gente.getByRole('checkbox', { name: /Elena Vera/ }).uncheck();
    await page.getByRole('searchbox', { name: 'Buscar por nombre, RUT, cargo o rol' }).fill('soldador');
    await page.getByRole('group', { name: 'Personas de Persona trabajadora' }).getByRole('checkbox', { name: /Diego Rojas/ }).check();
    await expect(page.locator('.sf-pie')).toHaveText('Le llega a 2 personas');
    await page.getByRole('button', { name: 'Crear encuesta' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0]).toMatchObject({ audienceType: 'rol', rolesDestino: ['supervisor', 'trabajador'], obraDestino: 'o-1' });
    expect(enviados[0].excluidos).toHaveLength(9 - 1 + 1);
});

test('por cargo: varios cargos; volver a marcar el grupo devuelve a quien se quitó', async ({ page }) => {
    const enviados = await abrir(page);
    await escribirPreguntas(page);
    await continuar(page);
    await page.getByRole('radio', { name: 'Por cargo' }).check();
    await buscar(page, 'carp');
    await expect(page.locator('.sp-grupo')).toHaveCount(1);
    await page.getByRole('checkbox', { name: /Carpintero/ }).check();
    await buscar(page, '');
    await page.getByRole('checkbox', { name: /Soldador/ }).check();
    const gente = page.getByRole('group', { name: 'Personas de Carpintero' });
    await gente.getByRole('checkbox', { name: /Beto Díaz/ }).uncheck();
    await expect(page.locator('.sf-pie')).toHaveText('Le llega a 2 personas');
    await page.getByRole('checkbox', { name: /^Carpintero/ }).click();
    await expect(gente.getByRole('checkbox', { name: /Beto Díaz/ })).toBeChecked();
    // Quitar a todos de a uno desmarca el grupo, que se pliega y baja como con su casilla.
    await expect(page.locator('.sp-grupo-nombre').first()).toHaveText('Carpintero');
    for (const nombre of [/Beto/, /Carla/]) await gente.getByRole('checkbox', { name: nombre }).click();
    await expect(page.getByRole('checkbox', { name: /^Carpintero/ })).not.toBeChecked();
    await expect(page.locator('.sp-grupo-nombre')).toHaveText(['Soldador', 'Capataz', 'Carpintero', 'Electricista', 'Enfierrador', 'Jefe de grúa', 'Jornal', 'Pintor', 'Trazador']);
    await expect(gente).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: /^Carpintero/ })).toBeFocused();
    // Y marcarlos a todos de a uno lo sube al completarse.
    await page.getByRole('button', { name: 'Ver personas de Carpintero' }).click();
    await gente.getByRole('checkbox', { name: /Beto/ }).check();
    await expect(page.locator('.sp-grupo-nombre').nth(2)).toHaveText('Carpintero');
    await gente.getByRole('checkbox', { name: /Carla/ }).check();
    await expect(page.locator('.sp-grupo-nombre').nth(1)).toHaveText('Carpintero');
    await page.getByRole('checkbox', { name: /^Carpintero/ }).uncheck();
    await expect(page.locator('.sf-pie')).toHaveText('Le llega a 1 persona');
    await page.getByRole('button', { name: 'Crear encuesta' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0]).toMatchObject({ audienceType: 'cargo', cargosDestino: ['SOLDADOR'], obraDestino: 'o-1', excluidos: [] });
});

test('buscar a una persona la muestra dentro de su grupo, y ahí mismo se elige solo a ella', async ({ page }) => {
    const enviados = await abrir(page);
    await escribirPreguntas(page);
    await continuar(page);
    await page.getByRole('radio', { name: 'Por cargo' }).check();
    // Sin marcar el cargo también se puede desplegar.
    await page.getByRole('button', { name: 'Ver personas de Soldador' }).click();
    await expect(page.getByRole('group', { name: 'Personas de Soldador' })).toContainText('Diego Rojas');

    await buscar(page, 'diaz beto');
    const carpinteros = page.getByRole('group', { name: 'Personas de Carpintero' });
    await expect(page.locator('.sp-grupo')).toHaveCount(1);
    await expect(carpinteros.getByRole('listitem')).toHaveText([/Beto Díaz/]);
    await page.getByRole('button', { name: 'Ocultar personas de Carpintero' }).click();
    await expect(carpinteros).toHaveCount(0);
    await page.getByRole('button', { name: 'Ver personas de Carpintero' }).click();
    await carpinteros.getByRole('checkbox', { name: /Beto Díaz/ }).check();
    await expect(page.locator('.sf-pie')).toHaveText('Le llega a 1 persona');
    await expect(page.locator('.sp-grupo')).toContainText('Sin Carla Muñoz');
    // Enter en el buscador no crea la encuesta.
    await page.getByRole('searchbox').press('Enter');
    expect(enviados).toHaveLength(0);

    // Por RUT sin puntos, en las cuadrillas: la búsqueda se conserva al cambiar.
    await buscar(page, '141111111');
    await page.getByRole('radio', { name: 'Por cuadrilla' }).check();
    await expect(page.getByRole('group', { name: 'Personas de Cuadrilla de Antonio Soto' }).getByRole('listitem')).toHaveText([/Diego Rojas/]);
    // Quien no tiene cuadrilla se encuentra en las personas específicas.
    await buscar(page, 'pintor');
    await expect(page.locator('.sp-vacio')).toContainText('Juan Paz no tiene cuadrilla.');
    await page.getByRole('button', { name: 'Buscar en Personas específicas' }).click();
    await expect(page.getByRole('group', { name: 'Personas', exact: true }).getByRole('listitem')).toHaveText([/Juan Paz/]);
    await expect(page.getByRole('searchbox')).toBeFocused();

    await page.getByRole('radio', { name: 'Por cargo' }).check();
    await page.getByRole('button', { name: 'Crear encuesta' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0]).toMatchObject({ audienceType: 'cargo', cargosDestino: ['CARPINTERO'], excluidos: ['p-3'] });
});

test('al marcar un grupo se despliega y sube con los ya elegidos, en el orden en que se eligieron', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await abrir(page);
    await escribirPreguntas(page);
    await continuar(page);
    await page.getByRole('radio', { name: 'Por cargo' }).check();
    const nombres = page.locator('.sp-grupo-nombre');
    const cargo = (nombre) => page.getByRole('checkbox', { name: new RegExp(`^${nombre}`) });
    const personas = (nombre) => page.getByRole('group', { name: `Personas de ${nombre}` });
    const ALFABETICO = ['Capataz', 'Carpintero', 'Electricista', 'Enfierrador', 'Jefe de grúa', 'Jornal', 'Pintor', 'Soldador', 'Trazador'];
    await expect(nombres).toHaveText(ALFABETICO);

    // Tocar la fila, en el nombre o en el espacio libre, solo despliega y pliega.
    const fila = page.locator('.sp-grupo-fila').first();
    await fila.click({ position: { x: 60, y: 26 } });
    await expect(personas('Capataz')).toBeVisible();
    await expect(cargo('Capataz')).not.toBeChecked();
    await fila.click({ position: { x: 400, y: 26 } });
    await expect(personas('Capataz')).toHaveCount(0);
    // La casilla marca; plegar después la fila no la desmarca.
    await fila.click({ position: { x: 9, y: 26 } });
    await expect(cargo('Capataz')).toBeChecked();
    await expect(personas('Capataz')).toBeVisible();
    await fila.click({ position: { x: 60, y: 26 } });
    await expect(personas('Capataz')).toHaveCount(0);
    await expect(cargo('Capataz')).toBeChecked();
    await cargo('Capataz').uncheck();

    // El último de la lista, con el teclado: queda primero, abierto, a la vista y con el foco.
    await cargo('Trazador').press('Space');
    await cargo('Pintor').press('Space');
    await expect(nombres).toHaveText(['Trazador', 'Pintor', ...ALFABETICO.filter((n) => n !== 'Trazador' && n !== 'Pintor')]);
    await expect(personas('Trazador')).toContainText('Hugo Cid');
    await expect(personas('Pintor')).toBeInViewport({ ratio: 1 });
    await expect(cargo('Pintor')).toBeFocused();

    // Elegir a una sola persona no mueve su grupo bajo el cursor; sube con la acción siguiente.
    await page.getByRole('button', { name: 'Ver personas de Carpintero' }).click();
    await personas('Carpintero').getByRole('checkbox', { name: /Beto/ }).check();
    await expect(nombres.nth(3)).toHaveText('Carpintero');
    await cargo('Jornal').check();
    await expect(nombres).toHaveText(['Trazador', 'Pintor', 'Carpintero', 'Jornal', 'Capataz', 'Electricista', 'Enfierrador', 'Jefe de grúa', 'Soldador']);

    // Desmarcado se pliega y vuelve a su lugar.
    await cargo('Trazador').uncheck();
    await expect(nombres.last()).toHaveText('Trazador');
    await expect(personas('Trazador')).toHaveCount(0);

    // Lo marcado en una búsqueda queda arriba y abierto al borrarla.
    await buscar(page, 'soldador');
    await cargo('Soldador').check();
    await expect(personas('Soldador')).toContainText('Diego Rojas');
    await buscar(page, '');
    await expect(nombres.nth(3)).toHaveText('Soldador');
    await expect(personas('Soldador')).toBeVisible();
});

test('personas específicas: todas las de la obra elegida, menos a quien se desmarca', async ({ page }) => {
    const enviados = await abrir(page);
    await escribirPreguntas(page);
    await continuar(page);
    await page.getByRole('radio', { name: 'Personas específicas' }).check();
    const lista = page.getByRole('group', { name: 'Personas', exact: true });
    await expect(lista).toContainText('Beto Díaz');
    await expect(lista).not.toContainText('Mario Gil');

    await page.getByRole('checkbox', { name: /Todas las personas de Edificio Norte/ }).check();
    await expect(page.locator('.sf-pie')).toHaveText('Le llega a 11 personas');
    await lista.getByRole('checkbox', { name: /Elena Vera/ }).uncheck();
    await expect(page.locator('.sp-grupo-fila')).toContainText('Sin Elena Vera');
    // Con una búsqueda, la casilla marca o quita solo a quienes se ven.
    await buscar(page, 'carpintero');
    await page.getByRole('checkbox', { name: 'Las 2 personas que coinciden' }).uncheck();
    await buscar(page, '');
    await expect(page.locator('.sf-pie')).toHaveText('Le llega a 8 personas');
    await page.getByRole('button', { name: 'Crear encuesta' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0].audienceType).toBe('personalizado');
    expect(enviados[0].ruts).toHaveLength(8);
    expect(enviados[0].ruts).not.toContain('15.111.111-1');
});

test('preguntas: avisa qué falta y lleva ahí; se duplican, ordenan y eliminan', async ({ page }) => {
    await abrir(page);
    await continuar(page);
    await expect(page.getByRole('alert')).toHaveText('Escribe el título de la encuesta.');
    await expect(page.getByLabel('Título de la encuesta')).toBeFocused();
    await escribirPreguntas(page);

    await page.getByRole('button', { name: 'Duplicar pregunta' }).click();
    await page.getByLabel('Pregunta 3', { exact: true }).fill('');
    await page.getByRole('button', { name: 'Subir pregunta' }).click();
    await page.getByLabel('Título de la encuesta').click();
    await continuar(page);
    await expect(page.getByRole('alert')).toHaveText('Pregunta 2: escribe qué quieres preguntar.');
    await expect(page.getByLabel('Pregunta 2', { exact: true })).toBeFocused();
    await page.getByRole('button', { name: 'Eliminar pregunta' }).click();
    await expect(page.locator('.sf-q')).toHaveCount(2);

    await page.getByRole('button', { name: /Editar pregunta 1/ }).click();
    await page.getByLabel('Opción 4', { exact: true }).fill('Nunca');
    await continuar(page);
    await expect(page.getByRole('alert')).toContainText('«Nunca» está repetida');
});

test('verdadero o falso: las opciones vienen puestas y se conservan las escritas si se vuelve a selección múltiple', async ({ page }) => {
    const enviados = await abrir(page);
    await escribirPreguntas(page);
    const elegirTipo = async (nombre) => {
        await page.getByRole('button', { name: 'Tipo de respuesta' }).click();
        await page.getByRole('option', { name: nombre }).click();
    };
    const primera = page.locator('.sf-q').first();
    await page.getByRole('button', { name: /Editar pregunta 1/ }).click();
    await elegirTipo('Verdadero o falso');
    await expect(primera.locator('.sf-opciones li')).toHaveText(['Verdadero', 'Falso']);
    await expect(primera.getByRole('button', { name: 'Agregar opción' })).toHaveCount(0);
    await elegirTipo('Selección múltiple');
    await expect(page.getByLabel('Opción 1', { exact: true })).toHaveValue('Siempre');
    await elegirTipo('Verdadero o falso');

    await continuar(page);
    await page.getByRole('radio', { name: 'Toda la obra' }).check();
    await page.getByRole('button', { name: 'Crear encuesta' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0].preguntas[0]).toMatchObject({ tipo: 'verdadero_falso', required: true });
    expect(enviados[0].preguntas[0].opciones).toBeUndefined();
});
