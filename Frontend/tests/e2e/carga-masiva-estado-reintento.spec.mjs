import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const admin = {
    personaId: 'p-1', tenantId: 't-1', rut: '12.345.678-5', nombre: 'Ana', apellidoPaterno: 'Rojas', rol: 'admin',
    permisos: ['personas.crear', 'personas.ver'], habilitado: true, passwordTemporal: false, pinConfigurado: true,
};
const ESTADO = {
    cargaId: 'c-1', estado: 'en_proceso', creadaEn: '2026-12-15T15:00:00.000Z', terminadaEn: null,
    total: 3, procesadas: 1, creadas: 0, fallidas: 1,
    filasFallidas: [{ fila: 2, rut: '12.345.678-9', motivo: 'RUT invalido', tipoFallo: 'error', reintentable: false }],
    filasEnReintento: [
        {
            fila: 3, rut: '11.111.111-1', intentos: 1, maxIntentos: 4,
            explicacion: 'Un servicio interno no respondió.', detalle: null, reintentandoAhora: false,
            proximoIntentoEn: '2026-12-15T15:06:00.000Z',
        },
        {
            fila: 4, rut: '22.222.222-2', intentos: 2, maxIntentos: 4,
            explicacion: 'Hubo un problema al crear a esta persona.', detalle: 'Algo inesperado al guardar la ficha',
            reintentandoAhora: true, proximoIntentoEn: null,
        },
    ],
    correosFallidos: [], avisos: [], sinSupervisor: [],
};

async function abrir(page, estado) {
    await page.clock.setFixedTime(new Date('2026-12-15T15:00:00Z'));
    await page.addInitScript((u) => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('sesionLocal', JSON.stringify(u));
    }, admin);
    await page.route(`${API}/**`, async (ruta) => {
        const url = new URL(ruta.request().url());
        const json = (data) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
        if (url.pathname === '/auth/me') return json({ success: true, data: { user: admin, session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() } } });
        if (url.pathname === '/personas/cargas/c-1') return json({ success: true, data: estado });
        if (url.pathname === '/personas/cargas') {
            const { cargaId, estado: e, creadaEn, total, procesadas, creadas, fallidas } = estado;
            return json({ success: true, data: { cargas: [{ cargaId, estado: e, creadaEn, total, procesadas, creadas, fallidas }] } });
        }
        return json({ success: true, data: [] });
    });
    await page.goto('/personas/carga-masiva');
    await page.getByRole('region', { name: 'Cargas recientes' }).getByRole('button').click();
}

test('las filas que esperan reintento se ven con qué pasó y cuándo es el próximo intento, además de las fallidas', async ({ page }) => {
    await abrir(page, ESTADO);
    const caja = page.locator('.cm-reintento');
    await expect(caja).toContainText('2 filas esperan un nuevo intento');
    await expect(caja).toContainText('no tienes que hacer nada');
    await expect(caja).toContainText('Si después de 4 intentos siguen fallando, quedan como fallidas con su motivo.');

    const fila3 = caja.locator('tbody tr').filter({ hasText: '11.111.111-1' });
    await expect(fila3).toContainText('Un servicio interno no respondió.');
    await expect(fila3).toContainText('Intento 2 de 4 a las 12:06 (en 6 minutos)');

    const fila4 = caja.locator('tbody tr').filter({ hasText: '22.222.222-2' });
    await expect(fila4).toContainText('Hubo un problema al crear a esta persona.');
    await expect(fila4.locator('.cm-reintento-detalle')).toHaveText('Algo inesperado al guardar la ficha');
    await expect(fila4).toContainText('Reintentando ahora (intento 2 de 4)');

    await expect(page.getByRole('cell', { name: 'RUT invalido' })).toBeVisible();
});

test('sin filas en reintento no aparece la caja', async ({ page }) => {
    await abrir(page, { ...ESTADO, filasEnReintento: [] });
    await expect(page.getByRole('cell', { name: 'RUT invalido' })).toBeVisible();
    await expect(page.locator('.cm-reintento')).toHaveCount(0);
});

test('un servidor que aún no manda filasEnReintento no rompe la pantalla', async ({ page }) => {
    const { filasEnReintento, ...anterior } = ESTADO;
    await abrir(page, anterior);
    await expect(page.getByRole('cell', { name: 'RUT invalido' })).toBeVisible();
    await expect(page.locator('.cm-reintento')).toHaveCount(0);
});
