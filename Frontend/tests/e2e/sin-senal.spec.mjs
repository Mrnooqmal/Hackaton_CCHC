// Prueba en terreno del 11 de noviembre de 2026 (dev), Encuestas:
//   1. Con señal: "Trabajadores alcanzados 48 de 0 en la obra" (esa cifra ya no se muestra).
//   2. Sin señal: "Todas · 0" y "Encuestas creadas 0".
//   4. Sin señal: tres avisos apilados (uno rojo) y "Nueva encuesta" a la vista.
//
// "Sin señal" como en Android: el navegador cree que hay red (`navigator.onLine`
// sigue en true) pero las peticiones a la API no llegan a ninguna parte.

import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';

async function prepararApp(page, { sinSenal, encuestas = [] }) {
    await page.addInitScript(() => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('obraScope', 'empresa');
    });
    await page.route(`${API}/**`, async (ruta) => {
        const url = new URL(ruta.request().url());
        const json = (data) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
        if (url.pathname === '/auth/me') {
            return json({ success: true, data: {
                user: { personaId: 'p-1', tenantId: 't-1', nombre: 'Ana', apellidoPaterno: 'Rojas', rol: 'admin', permisos: [], habilitado: true, passwordTemporal: false },
                session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() },
            } });
        }
        if (sinSenal) return ruta.abort('internetdisconnected');
        if (url.pathname === '/ayuda/progreso') return json({ success: true, data: { progreso: [], registrar: false } });
        if (url.pathname === '/surveys') return json({ success: true, data: { total: encuestas.length, surveys: encuestas } });
        return json({ success: true, data: [] });
    });
}

test('sin señal, Encuestas: un solo aviso, neutro; "No disponible sin conexión" en vez de ceros; nada que necesite conexión', async ({ page }) => {
    await prepararApp(page, { sinSenal: true });
    await page.goto('/surveys');
    await expect(page.getByRole('heading', { name: 'Encuestas', level: 1 })).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('No disponible sin conexión').first()).toBeVisible({ timeout: 10000 });

    // Un solo aviso de que no hay señal, el del layout, y no rojo.
    await expect(page.getByText(/Sin señal/)).toHaveCount(1);
    const aviso = page.locator('.sincronizador-firmas--sin-senal');
    await expect(aviso).toHaveCount(1);
    await expect(page.locator('.alert-danger, .alert-error, [role="alert"]')).toHaveCount(0);
    await expect(page.getByText(/No hay señal\. Esto se carga/)).toHaveCount(0);

    // Ni ceros ni cuentas.
    await expect(page.getByText(/% de respuesta/)).toHaveCount(0);
    await expect(page.locator('.survey-panel')).toHaveCount(0);

    // Nada que necesite conexión.
    await expect(page.getByRole('button', { name: /Nueva encuesta|Crear/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Enviar ahora' })).toHaveCount(0);
});

test('con señal, Encuestas creadas: por fecha de creación, con las completadas a la vista; se invierte, se busca y se filtra', async ({ page }) => {
    const encuesta = (n, estado, responded) => ({
        surveyId: `s-${n}`, titulo: `Encuesta ${n}`, descripcion: '', estado, createdAt: '2026-11-0' + n + 'T12:00:00Z',
        createdBy: n === 1 ? 'p-1' : 'p-2', totalPreguntas: 2, audience: { tipo: 'todos' }, stats: { totalRecipients: 16, responded }, miAsignacion: null,
    });
    await prepararApp(page, { sinSenal: false, encuestas: [encuesta(1, 'activa', 4), encuesta(2, 'activa', 8), encuesta(3, 'completada', 16)] });
    await page.goto('/surveys');
    const fila = (n) => page.getByRole('link', { name: new RegExp(`Encuesta ${n}`) });
    await expect(fila(1)).toContainText('4 de 16', { timeout: 10000 });
    await expect(page.getByText('58% de respuesta')).toBeVisible();
    await expect(page.getByText('Trabajadores alcanzados')).toHaveCount(0);
    await expect(page.getByText(/Sin señal/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Nueva encuesta/ })).toBeVisible();

    const titulos = page.locator('a.survey-row .survey-row-title');
    await expect(titulos).toHaveText(['Encuesta 3', 'Encuesta 2', 'Encuesta 1']);
    // El mes se dice una sola vez, al margen.
    await expect(page.getByRole('heading', { name: /^Noviembre/ })).toHaveCount(1);
    await expect(fila(3)).toContainText('Completada');
    await expect(fila(1)).toContainText('25%');
    await page.getByRole('button', { name: /Fecha de creación/ }).click();
    await expect(titulos).toHaveText(['Encuesta 1', 'Encuesta 2', 'Encuesta 3']);

    await page.getByRole('searchbox', { name: 'Buscar encuesta' }).fill('encuesta 3');
    await expect(fila(3)).toBeVisible();
    await expect(fila(1)).toHaveCount(0);
    await page.getByRole('searchbox', { name: 'Buscar encuesta' }).fill('');

    await page.getByRole('button', { name: 'Creadas por mí' }).click();
    await expect(fila(1)).toBeVisible();
    await expect(fila(2)).toHaveCount(0);
});

test('Encuestas: el día se escribe una sola vez; lo pendiente ofrece "Responder" y lo respondido, "Ver"', async ({ page }) => {
    const encuesta = (n, dia, estado) => ({
        surveyId: `s-${n}`, titulo: `Encuesta ${n}`, descripcion: '', estado: 'activa', createdAt: `2026-11-${dia}T12:00:00Z`,
        createdBy: 'p-2', totalPreguntas: 2, audience: { tipo: 'todos' }, stats: { totalRecipients: 4, responded: 1 },
        miAsignacion: { estado, respondedAt: estado === 'respondida' ? '2026-11-21T12:00:00Z' : null },
    });
    await prepararApp(page, { sinSenal: false, encuestas: [encuesta(1, '20', 'pendiente'), encuesta(2, '20', 'pendiente'), encuesta(3, '04', 'respondida')] });
    await page.goto('/surveys');
    const dias = page.locator('a.survey-row time > span');
    await expect(dias).toHaveText(['20', '20', '4'], { timeout: 10000 });
    // El repetido queda solo para el lector de pantalla.
    await expect(page.locator('a.survey-row time > .fm-sr')).toHaveCount(1);

    await page.getByRole('tab', { name: /Mis encuestas/ }).click();
    await expect(page.locator('a.survey-row time > .fm-sr')).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Responder Encuesta 1' })).toHaveAttribute('href', '/surveys/s-1/responder');
    const respondida = page.getByRole('link', { name: 'Ver Encuesta 3' });
    await expect(respondida).toHaveAttribute('href', '/surveys/s-3');
    await expect(respondida).toContainText('Ver');
});

test('sin señal, Inicio y Mis firmas no dicen "Al día" ni "Todo al día": no está disponible', async ({ page }) => {
    await prepararApp(page, { sinSenal: true });
    await page.goto('/');
    await expect(page.getByText('No disponible sin conexión').first()).toBeVisible({ timeout: 10000 });
    for (const falso of ['Al día', 'Todo al día', 'Nada hoy', 'Ninguno', 'Sin actividades']) {
        await expect(page.getByText(falso, { exact: true })).toHaveCount(0);
    }
    await expect(page.getByText(/Sin señal/)).toHaveCount(1);

    await page.goto('/my-signatures');
    await expect(page.getByText('No disponible sin conexión').first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Todo al día', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/de 0 al día/)).toHaveCount(0);
    await page.getByRole('tab', { name: /Historial/ }).click();
    await expect(page.getByText('Sin historial', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/Sin señal/)).toHaveCount(1);
});
