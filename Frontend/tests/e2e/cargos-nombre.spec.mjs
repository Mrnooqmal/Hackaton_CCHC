// Las personas guardan el CÓDIGO de su cargo. En pantalla va el nombre del
// catálogo de la empresa, también el de los cargos que ella creó o renombró.

import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';

test('Personas muestra el nombre del cargo del catálogo de la empresa, no su código', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('obraScope', 'empresa');
        localStorage.setItem('tenant_id', 't-1');
    });
    const persona = (n, nombre, cargo) => ({
        personaId: `p-${n}`, tenantId: 't-1', rut: `1${n}.111.111-1`, nombre, apellido: 'Soto', cargo,
        rol: 'trabajador', estado: 'activo', habilitado: true, obraIds: [], createdAt: '2026-11-01T12:00:00Z',
    });
    const personas = [persona(1, 'Carla', 'OPERADOR_GRUA_TORRE'), persona(2, 'Beto', 'CARPINTERO')];
    await page.route(`${API}/**`, async (ruta) => {
        const { pathname } = new URL(ruta.request().url());
        const json = (data) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
        if (pathname === '/auth/me') {
            return json({
                user: { personaId: 'p-9', tenantId: 't-1', nombre: 'Eva', apellidoPaterno: 'Rojas', rol: 'admin', permisos: [], habilitado: true, passwordTemporal: false },
                session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() },
            });
        }
        if (pathname === '/ayuda/progreso') return json({ progreso: [], registrar: false });
        if (pathname === '/tenants/t-1/cargos') {
            return json({ cargos: [
                { codigo: 'OPERADOR_GRUA_TORRE', label: 'Operador de grúa torre', kit: [] },
                { codigo: 'CARPINTERO', label: 'Carpintero de obra gruesa', kit: [] },
            ] });
        }
        if (pathname === '/personas') return json({ total: personas.length, personas });
        return json([]);
    });

    await page.goto('/personas');
    await expect(page.getByText('Operador de grúa torre').first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Carpintero de obra gruesa').first()).toBeVisible();
    await expect(page.getByText('OPERADOR_GRUA_TORRE')).toHaveCount(0);
});

// Los demás lugares que listan personas: con una obra elegida y un cargo que la
// empresa creó (JEFE_GRUA no existe en la semilla).
async function enObra(page) {
    const enviados = [];
    let pedidosDeCargos = 0;
    await page.addInitScript(() => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('obraScope', 'obra');
        localStorage.setItem('selectedObraId', 'o-1');
        localStorage.setItem('tenant_id', 't-1');
    });
    const persona = (n, nombre, cargo) => ({
        personaId: `p-${n}`, userId: `p-${n}`, tenantId: 't-1', rut: `1${n}.111.111-1`, nombre, apellido: 'Soto',
        nombreCompleto: `${nombre} Soto`, cargo, rol: 'trabajador', estado: 'activo', habilitado: true, obraIds: ['o-1'],
    });
    const personas = [persona(1, 'Carla', 'JEFE_GRUA'), persona(2, 'Beto', 'CARPINTERO')];
    await page.route(`${API}/**`, async (ruta) => {
        const pedido = ruta.request();
        const { pathname } = new URL(pedido.url());
        const json = (data) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
        if (pathname === '/auth/me') {
            return json({
                user: { personaId: 'p-9', tenantId: 't-1', nombre: 'Eva', apellidoPaterno: 'Rojas', rol: 'admin', permisos: [], habilitado: true, passwordTemporal: false },
                session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() },
            });
        }
        if (pathname === '/ayuda/progreso') return json({ progreso: [], registrar: false });
        if (pathname === '/obras') return json({ total: 1, obras: [{ obraId: 'o-1', tenantId: 't-1', nombre: 'Edificio Norte', estado: 'activa' }] });
        if (pathname === '/tenants/t-1/cargos') {
            pedidosDeCargos += 1;
            return json({ cargos: [
                { codigo: 'JEFE_GRUA', label: 'Jefe de grúa', kit: [] },
                { codigo: 'CARPINTERO', label: 'Carpintero de obra gruesa', kit: [] },
                { codigo: 'SOLDADOR', label: 'Soldador', kit: [] },
            ] });
        }
        if (pathname === '/personas') return json({ total: personas.length, personas });
        if (pathname === '/tenants/t-1/catalogos-actividad') return json({ catalogos: null, permisosTrabajoDef: {} });
        if (pathname === '/inbox/recipients') {
            // Con una obra elegida, el backend junta los cargos de la asignación.
            const recipients = [personas[0], { ...personas[1], cargo: 'CARPINTERO, JEFE_GRUA' }, persona(3, 'Dora', 'CARPINTERO')];
            return json({ recipients, grouped: {}, total: recipients.length });
        }
        if (pathname === '/incidents' && pedido.method() === 'POST') {
            enviados.push(pedido.postDataJSON());
            return json({ incidentId: 'i-1' });
        }
        if (pathname === '/incidents/i-1') {
            // Un reporte anterior, guardado con el código.
            return json({
                incidentId: 'i-1', obraId: 'o-1', tipo: 'accidente', clasificacion: 'incidente', gravedad: 'leve', estado: 'abierto',
                descripcion: 'Golpe en la mano', fecha: '2026-12-10', hora: '10:00', createdAt: '2026-12-10T13:00:00Z',
                trabajador: { nombre: 'Carla Soto', rut: '', genero: '', cargo: 'JEFE_GRUA' },
            });
        }
        return json([]);
    });
    return { enviados, pedidosDeCargos: () => pedidosDeCargos };
}

test('Notificaciones filtra destinatarios por el nombre del cargo, también a quien tiene varios', async ({ page }) => {
    await enObra(page);
    await page.goto('/inbox');
    await page.getByRole('button', { name: /Nuevo mensaje|Redactar/ }).first().click();
    const filas = page.locator('.recipient-item');
    if (await filas.count() === 0 && await page.getByText('Selecciona una obra para ver').isVisible()) {
        await page.getByRole('button', { name: 'Obra', exact: true }).or(page.getByRole('combobox', { name: 'Obra' })).first().click();
        await page.getByRole('option', { name: /Edificio Norte/ }).click();
    }
    await expect(filas).toHaveCount(3);
    await expect(filas.filter({ hasText: 'Beto' })).toContainText('Carpintero de obra gruesa, Jefe de grúa');
    await expect(page.getByText('JEFE_GRUA')).toHaveCount(0);

    await page.locator('.msd-trigger', { hasText: 'Cargo' }).click();
    await expect(page.getByRole('checkbox', { name: /Soldador/ })).toBeDisabled();
    await page.getByRole('checkbox', { name: 'Jefe de grúa', exact: true }).check();
    await expect(filas).toHaveCount(2);
    await expect(filas.filter({ hasText: 'Dora' })).toHaveCount(0);
});

test('El reporte de incidente guarda el nombre del cargo, y uno antiguo con código se lee bien', async ({ page }) => {
    const { enviados } = await enObra(page);
    await page.goto('/incidents/reportar');
    await page.getByText('Incidente', { exact: true }).first().click();
    await page.getByPlaceholder('Escribe nombre o RUT…').fill('Carla');
    await expect(page.locator('.inc-autocomplete-option')).toContainText('Jefe de grúa');
    await page.locator('.inc-autocomplete-option').click();
    await page.getByPlaceholder(/Describe con detalle/).fill('Golpe en la mano');
    await page.getByRole('checkbox').last().check();
    await page.getByRole('button', { name: 'Reportar incidente' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0].trabajador).toMatchObject({ nombre: 'Carla Soto', cargo: 'Jefe de grúa' });

    await expect(page).toHaveURL(/\/incidents\/i-1/);
    await expect(page.getByText('Carla Soto · Jefe de grúa')).toBeVisible();
    await expect(page.getByText('JEFE_GRUA')).toHaveCount(0);
});

test('Nueva actividad lista a los trabajadores con el nombre de su cargo y pide el catálogo una vez', async ({ page }) => {
    const { pedidosDeCargos } = await enObra(page);
    await page.goto('/activities/nueva');
    await page.getByRole('radio', { name: 'Personas específicas' }).check({ timeout: 10000 });
    await expect(page.locator('.sp-personas').getByText(/Jefe de grúa/)).toBeVisible();
    await expect(page.locator('.sp-personas').getByText(/Carpintero de obra gruesa/)).toBeVisible();
    await expect(page.getByText('JEFE_GRUA')).toHaveCount(0);
    expect(pedidosDeCargos()).toBe(1);
});
