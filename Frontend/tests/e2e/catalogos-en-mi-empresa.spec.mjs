import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const CATALOGOS = {
    temas: [{ codigo: 'ORDEN_Y_ASEO', label: 'Orden y aseo' }],
    recursos: [], riesgos: [], medidas: [],
};
const persona = (permisos, rol = 'jefe_obra') => ({
    personaId: 'p-1', tenantId: 't-1', rut: '12.345.678-5', nombre: 'Ana', apellidoPaterno: 'Rojas', rol,
    permisos, habilitado: true, passwordTemporal: false, pinConfigurado: true,
});

async function preparar(page, usuario) {
    await page.addInitScript((u) => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('sesionLocal', JSON.stringify(u));
    }, usuario);
    await page.route(`${API}/**`, async (ruta) => {
        const url = new URL(ruta.request().url());
        const json = (data) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
        if (url.pathname === '/auth/me') {
            return json({ success: true, data: { user: usuario, session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() } } });
        }
        if (url.pathname.endsWith('/catalogos-actividad')) {
            return json({ success: true, data: { catalogos: CATALOGOS, permisosTrabajoDef: {}, sembrado: true } });
        }
        if (url.pathname === '/personas') return json({ success: true, data: { total: 0, personas: [] } });
        return json({ success: true, data: [] });
    });
}

test('la dirección antigua de Catálogos lleva a la pestaña de Mi Empresa, con las mismas listas', async ({ page }) => {
    await preparar(page, persona(['cargos.gestionar']));
    await page.goto('/catalogos-actividad');
    await expect(page).toHaveURL(/\/mi-empresa\?tab=catalogos$/);
    await expect(page.getByRole('tab', { name: 'Catálogos' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: 'Temas tratados' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Nuevo ítem en Temas tratados' })).toBeVisible();
});

test('quien gestiona cargos sin poder ver la empresa entra a Mi Empresa y ve solo Catálogos', async ({ page }) => {
    await preparar(page, persona(['cargos.gestionar']));
    await page.goto('/mi-empresa');
    await expect(page.getByRole('tab', { name: 'Catálogos' })).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Catálogos', exact: true })).toHaveCount(0);
});

test('sin ninguno de los dos permisos no se entra a Mi Empresa', async ({ page }) => {
    await preparar(page, persona(['actividades.ver'], 'trabajador'));
    await page.goto('/mi-empresa?tab=catalogos');
    await expect(page).toHaveURL(/\/unauthorized$/);
});

test('con permiso de empresa pero sin el de cargos, la pestaña Catálogos no aparece', async ({ page }) => {
    await preparar(page, persona(['empresa.ver', 'empresa.epp']));
    await page.goto('/mi-empresa?tab=catalogos');
    await expect(page.getByRole('tab', { name: 'EPP' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Catálogos' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Temas tratados' })).toHaveCount(0);
});
