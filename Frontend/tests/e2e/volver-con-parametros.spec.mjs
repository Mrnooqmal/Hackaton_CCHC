import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const admin = {
    personaId: 'p-1', tenantId: 't-1', rut: '12.345.678-5', nombre: 'Ana', apellidoPaterno: 'Rojas', rol: 'admin',
    permisos: ['personas.crear', 'personas.ver'], habilitado: true, passwordTemporal: false, pinConfigurado: true,
};
const ESTADO = {
    cargaId: 'c-1', estado: 'en_proceso', creadaEn: '2026-12-15T15:00:00.000Z', terminadaEn: null,
    total: 3, procesadas: 1, creadas: 1, fallidas: 0,
    filasFallidas: [], correosFallidos: [], avisos: [], sinSupervisor: [],
};

test('el enlace a una carga abre su avance aunque antes haya que elegir el ámbito', async ({ page }) => {
    await page.addInitScript((u) => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('sesionLocal', JSON.stringify(u));
    }, admin);
    await page.route(`${API}/**`, async (ruta) => {
        const url = new URL(ruta.request().url());
        const json = (data) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
        if (url.pathname === '/auth/me') return json({ success: true, data: { user: admin, session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() } } });
        if (url.pathname === '/personas/cargas/c-1') return json({ success: true, data: ESTADO });
        if (url.pathname === '/personas/cargas') return json({ success: true, data: { cargas: [] } });
        return json({ success: true, data: [] });
    });
    await page.goto('/personas/carga-masiva?carga=c-1');
    await expect(page.getByText('1 de 3 filas')).toBeVisible();
    await expect(page).toHaveURL(/\/personas\/carga-masiva\?carga=c-1$/);
});
