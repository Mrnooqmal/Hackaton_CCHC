// Detalle de una encuesta, para quien la gestiona: los cargos salen con el
// nombre del catálogo de la empresa (la persona guarda el código), los
// pendientes van primero y los resultados se leen por pregunta.

import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';

const persona = (n, nombre, cargo, estado, responses) => ({
    personaId: `p-${n}`, workerId: `p-${n}`, nombre, apellido: 'Soto', rut: `1${n}.111.111-1`, cargo, estado,
    ...(estado === 'respondida' ? { respondedAt: '2026-12-12T13:30:00Z', responses } : {}),
});
const r = (op, escala, texto) => [{ questionId: 'q1', value: op }, { questionId: 'q2', value: escala }, { questionId: 'q3', value: texto }];

const ENCUESTA = {
    surveyId: 's-1', titulo: 'Clima de seguridad', descripcion: 'Cómo se percibe la seguridad en la obra.', estado: 'activa',
    createdAt: '2026-12-09T12:00:00Z', createdBy: 'p-9', audience: { tipo: 'cargo', cargo: 'OPERADOR_GRUA_TORRE' }, esFichaSalud: false,
    preguntas: [
        { questionId: 'q1', titulo: '¿Te sientes seguro en tu frente?', tipo: 'multiple', opciones: ['Siempre', 'A veces', 'Nunca'], required: true },
        { questionId: 'q2', titulo: '¿Qué nota le pones a la señalética?', tipo: 'escala', escalaMax: 5, required: true },
        { questionId: 'q3', titulo: '¿Qué mejorarías?', tipo: 'abierta', required: false },
    ],
    recipients: [
        persona(1, 'Ana', 'OPERADOR_GRUA_TORRE', 'respondida', r('Siempre', 5, 'Más luz en la escala')),
        persona(2, 'Beto', 'CARPINTERO', 'respondida', r('Siempre', 4, 'Nada')),
        persona(3, 'Carla', 'OPERADOR_GRUA_TORRE', 'respondida', r('A veces', 4, 'Orden en el acopio')),
        persona(4, 'Diego', 'OPERADOR_GRUA_TORRE', 'pendiente'),
    ],
    stats: { totalRecipients: 4, responded: 3, pending: 1, completionRate: 75 },
};

// Como la entrega el backend si es anónima: los valores por pregunta, y nadie con sus respuestas.
const ANONIMA = {
    ...ENCUESTA, anonima: true,
    respuestas: { q1: ['A veces', 'Siempre', 'Siempre'], q2: [4, 4, 5], q3: ['Más luz en la escala', 'Nada', 'Orden en el acopio'] },
    recipients: ENCUESTA.recipients.map((p) => ({ ...p, responses: undefined })),
};

async function preparar(page, encuesta = ENCUESTA, sesion = {}) {
    const enviados = [];
    await page.addInitScript(() => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('obraScope', 'empresa');
    });
    await page.route(`${API}/**`, async (ruta) => {
        const { pathname } = new URL(ruta.request().url());
        const json = (data) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
        if (pathname === '/auth/me') {
            return json({ success: true, data: {
                user: { personaId: 'p-9', tenantId: 't-1', nombre: 'Eva', apellidoPaterno: 'Rojas', rol: 'admin', permisos: [], habilitado: true, passwordTemporal: false, ...sesion },
                session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() },
            } });
        }
        if (pathname === '/ayuda/progreso') return json({ success: true, data: { progreso: [], registrar: false } });
        if (pathname === '/tenants/t-1/cargos') {
            return json({ success: true, data: { cargos: [
                { codigo: 'OPERADOR_GRUA_TORRE', label: 'Operador de grúa torre', kit: [] },
                { codigo: 'CARPINTERO', label: 'Carpintero de obra gruesa', kit: [] },
            ] } });
        }
        if (pathname.startsWith('/surveys/s-1/responses/')) { enviados.push(ruta.request().postDataJSON()); return json({ success: true, data: {} }); }
        if (pathname === '/surveys/s-1/eliminar') { enviados.push('eliminar'); return json({ success: true, data: { surveyId: 's-1' } }); }
        if (pathname === '/surveys') return json({ success: true, data: { total: 0, surveys: [] } });
        if (pathname === '/surveys/s-1') return json({ success: true, data: encuesta });
        return json({ success: true, data: [] });
    });
    return enviados;
}

test('detalle de encuesta: cuántos faltan, resultados por pregunta y destinatarios con el nombre de su cargo', async ({ page }) => {
    await preparar(page, ANONIMA);
    await page.goto('/surveys/s-1');
    await expect(page.getByText('Falta 1 persona por responder')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Cargo: Operador de grúa torre')).toBeVisible();
    await expect(page.locator('.survey-res li').filter({ hasText: 'Siempre' })).toContainText('67%');
    await expect(page.locator('.survey-escala')).toContainText('4,3');
    await expect(page.getByText('Más luz en la escala')).toBeVisible();

    await page.getByRole('tab', { name: /Destinatarios/ }).click();
    const filas = page.locator('.survey-dest li');
    await expect(filas).toHaveCount(4);
    // Anónima: nadie se puede abrir.
    await expect(filas.getByRole('link')).toHaveCount(0);
    await expect(filas.first()).toContainText('Diego Soto');
    await expect(filas.first()).toContainText('Operador de grúa torre');
    await expect(page.getByText('OPERADOR_GRUA_TORRE')).toHaveCount(0);

    await page.getByRole('searchbox', { name: 'Buscar destinatario' }).fill('carpintero de obra');
    await expect(filas).toHaveCount(1);
    await expect(filas).toContainText('Beto Soto');
    await page.getByRole('searchbox', { name: 'Buscar destinatario' }).fill('');
    await page.getByRole('button', { name: /Pendientes/ }).click();
    await expect(filas).toHaveCount(1);
});

test('detalle sin resultados: las preguntas se ven como al crearlas, con la respuesta propia marcada', async ({ page }) => {
    // Quien solo la responde recibe su propia fila.
    const eva = { ...persona(9, 'Eva', 'CARPINTERO', 'respondida', r('A veces', 4, 'Más luz')), personaId: 'p-9', workerId: 'p-9' };
    const ficha = { ...ENCUESTA, esFichaSalud: true, recipients: [eva] };
    await preparar(page, ficha);
    await page.goto('/surveys/s-1');
    const preguntas = page.locator('.sf-q');
    await expect(preguntas).toHaveCount(3, { timeout: 10000 });
    await expect(preguntas.nth(0).locator('.sf-opciones li')).toHaveText(['Siempre', 'A veces Tu respuesta', 'Nunca']);
    await expect(preguntas.nth(0)).toContainText('Obligatoria');
    await expect(preguntas.nth(1).locator('.sf-puntos li.is-mia')).toHaveText('4');
    await expect(preguntas.nth(2)).toContainText('Tu respuesta: Más luz');
    await expect(preguntas.nth(2)).not.toContainText('Obligatoria');
});

test('encuesta con nombre: se abre a quien respondió y se ven sus respuestas; al volver sigue el filtro', async ({ page }) => {
    const sinAbierta = { ...ENCUESTA.recipients[2], responses: r('A veces', 4, '').slice(0, 2) };
    await preparar(page, { ...ENCUESTA, anonima: false, recipients: [...ENCUESTA.recipients.slice(0, 2), sinAbierta, ENCUESTA.recipients[3]] });
    await page.goto('/surveys/s-1');
    await page.getByRole('tab', { name: /Destinatarios/ }).click({ timeout: 10000 });
    // Quien no ha respondido no se abre.
    await expect(page.locator('.survey-dest').getByRole('link')).toHaveCount(3);
    await page.getByRole('button', { name: /Respondieron/ }).click();
    await page.getByRole('link', { name: 'Ver respuestas de Carla Soto' }).click();

    const suyas = page.getByRole('region', { name: 'Respuestas de Carla Soto' });
    await expect(suyas.locator('.sf-opciones li.is-mia')).toHaveText('A veces Su respuesta');
    await expect(suyas.locator('.sf-puntos li.is-mia')).toHaveText('4');
    await expect(suyas.locator('.sf-q').nth(2)).toContainText('Sin responder');
    await expect(page.locator('.survey-dest')).toBeHidden();

    await page.goBack();
    await expect(suyas).toHaveCount(0);
    await expect(page.locator('.survey-dest li')).toHaveCount(3);
    await page.getByRole('link', { name: 'Ver respuestas de Ana Soto' }).click();
    await page.getByRole('tab', { name: /Resultados/ }).click();
    await expect(page.locator('.survey-res li').filter({ hasText: 'Siempre' })).toContainText('67%');
});

for (const [anonima, aviso] of [[true, 'Es anónima'], [false, 'No es anónima']]) {
    test(`al responder se avisa: ${aviso}`, async ({ page }) => {
        const eva = { ...persona(9, 'Eva', 'CARPINTERO', 'pendiente'), personaId: 'p-9', workerId: 'p-9' };
        await preparar(page, { ...ENCUESTA, anonima, recipients: [eva] });
        await page.goto('/surveys/s-1/responder');
        await expect(page.locator('.survey-detail-note')).toContainText(aviso, { timeout: 10000 });
    });
}

test('responder: avisa y lleva a lo que falta, cuenta lo respondido y envía la escala como número', async ({ page }) => {
    const eva = { ...persona(9, 'Eva', 'CARPINTERO', 'pendiente'), personaId: 'p-9', workerId: 'p-9' };
    const enviados = await preparar(page, { ...ENCUESTA, anonima: false, recipients: [eva] });
    await page.goto('/surveys/s-1/responder');
    const pie = page.locator('.sf-pie');
    await expect(pie).toContainText('0 de 3 respondidas', { timeout: 10000 });

    await page.getByRole('radiogroup', { name: '¿Te sientes seguro en tu frente?' }).getByRole('radio', { name: 'A veces' }).check();
    await expect(pie).toContainText('1 de 3 respondidas');
    await page.getByRole('button', { name: 'Firmar y enviar' }).click();
    await expect(pie).toHaveText('Falta 1 pregunta obligatoria.');
    const escala = page.getByRole('radiogroup', { name: '¿Qué nota le pones a la señalética?' });
    await expect(escala.getByRole('radio').first()).toBeFocused();
    await escala.getByRole('radio', { name: '4' }).check();
    await expect(page.locator('.sf-falta')).toHaveCount(0);

    const abierta = page.getByRole('textbox', { name: '¿Qué mejorarías?' });
    await abierta.pressSequentially('Más luz');
    await abierta.press('Enter');
    await abierta.pressSequentially('Orden');
    await expect(abierta).toHaveValue('Más luz\nOrden');
    await page.getByRole('button', { name: 'Firmar y enviar' }).click();
    const modal = page.getByRole('dialog');
    await expect(modal).toContainText('3 de 3');
    await modal.getByRole('checkbox').check();
    await modal.locator('input[inputmode=numeric], input[type=password]').first().click();
    await page.keyboard.type('1234');
    await modal.getByRole('button', { name: 'Confirmar firma' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0].responses).toEqual([
        { questionId: 'q1', value: 'A veces' }, { questionId: 'q2', value: 4 }, { questionId: 'q3', value: 'Más luz\nOrden' },
    ]);
});

test('verdadero o falso: se responde eligiendo una, y los resultados cuentan las dos', async ({ page }) => {
    const preguntas = [{ questionId: 'q1', titulo: 'El arnés se revisa antes de cada uso', tipo: 'verdadero_falso', opciones: ['Verdadero', 'Falso'], required: true }];
    const respondio = (n, nombre, valor) => persona(n, nombre, 'CARPINTERO', 'respondida', [{ questionId: 'q1', value: valor }]);
    const eva = { ...respondio(9, 'Eva', 'Falso'), personaId: 'p-9', workerId: 'p-9' };
    await preparar(page, { ...ENCUESTA, anonima: false, preguntas, recipients: [respondio(1, 'Ana', 'Verdadero'), respondio(2, 'Beto', 'Verdadero'), eva] });

    await page.goto('/surveys/s-1');
    const filas = page.locator('.survey-res li');
    await expect(filas).toHaveCount(2, { timeout: 10000 });
    await expect(filas.nth(0)).toContainText('Verdadero');
    await expect(filas.nth(0)).toContainText('67%');
    await expect(filas.nth(1)).toContainText('Tu respuesta');
    // La propia ya va marcada en su opción: no se repite debajo.
    await expect(page.locator('.survey-q-propia')).toHaveCount(0);

    await page.goto('/surveys/s-1/responder');
    const grupo = page.getByRole('radiogroup', { name: 'El arnés se revisa antes de cada uso' });
    await expect(grupo.getByRole('radio', { name: 'Falso' })).toBeChecked({ timeout: 10000 });
    await grupo.getByRole('radio', { name: 'Verdadero' }).check();
    await expect(grupo.getByRole('radio', { name: 'Falso' })).not.toBeChecked();
});

test('eliminar: pide confirmar, y solo entonces la elimina y vuelve a la lista', async ({ page }) => {
    const enviados = await preparar(page, ANONIMA);
    await page.goto('/surveys/s-1');
    await page.getByRole('button', { name: 'Eliminar' }).click({ timeout: 10000 });
    const aviso = page.getByRole('alertdialog', { name: '¿Eliminar esta encuesta?' });
    await expect(aviso).toContainText('Ya la respondieron 3 personas');
    await aviso.getByRole('button', { name: 'Cancelar' }).click();
    await expect(aviso).toHaveCount(0);
    expect(enviados).toEqual([]);

    await page.getByRole('button', { name: 'Eliminar' }).click();
    await aviso.getByRole('button', { name: 'Eliminar encuesta' }).click();
    await expect(page).toHaveURL(/\/surveys$/);
    expect(enviados).toEqual(['eliminar']);
});

test('sin el permiso de eliminar, o en la ficha de salud, no se ofrece', async ({ page }) => {
    await preparar(page, ANONIMA, { rol: 'prevencionista', permisos: ['encuestas.crear'] });
    await page.goto('/surveys/s-1');
    await expect(page.getByText('Falta 1 persona por responder')).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('button', { name: 'Eliminar' })).toHaveCount(0);
    await page.unrouteAll();
    await preparar(page, { ...ENCUESTA, esFichaSalud: true });
    await page.reload();
    await expect(page.getByText('Falta 1 persona por responder')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Eliminar' })).toHaveCount(0);
});

test('desde Mis firmas, quien gestiona ve solo sus propias respuestas', async ({ page }) => {
    // Eva creó la encuesta y además la respondió, sin contestar la pregunta opcional.
    const eva = { ...persona(9, 'Eva', 'CARPINTERO', 'respondida', r('Nunca', 2, '').slice(0, 2)) };
    const encuesta = { ...ANONIMA, recipients: [...ANONIMA.recipients, eva] };
    await preparar(page, encuesta, { permisos: ['encuestas.crear', 'encuestas.eliminar'] });
    await page.goto('/surveys/s-1?ver=mias');
    await expect(page.getByText(/Respondiste esta encuesta/)).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.sf-opciones .is-mia')).toContainText('Nunca');
    await expect(page.locator('.sf-q').last()).toContainText('Sin responder');
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(page.locator('.survey-res, .survey-escala')).toHaveCount(0);
    await expect(page.getByText('Más luz en la escala')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Eliminar/ })).toHaveCount(0);

    // Desde Encuestas, los resultados de todos siguen ahí.
    await page.goto('/surveys/s-1');
    await expect(page.getByRole('tab', { name: /Resultados/ })).toBeVisible();
    await expect(page.getByText('Más luz en la escala')).toBeVisible();
});
