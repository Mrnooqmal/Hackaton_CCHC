// Onboarding por cargo: guardar está siempre a la vista, se ve qué documento
// falta en cada cargo y los documentos de empresa están a la vista, aparte de los cargos.

import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';

const doc = (nombre) => ({ fileKey: `k/${nombre}`, nombre, tipo: 'application/pdf', subidoEn: '2026-11-02T12:00:00Z' });
const item = (key, titulo, extra = {}) => ({
    key, tipo: key, titulo, naturaleza: 'procedimiento_corporativo', alcancePlantilla: 'tenant', accion: 'DIFUSION_FIRMA', ...extra,
});
const empresa = [item('RI_76', 'Reglamento Interno', { plantilla: doc('reglamento.pdf') }), item('POLITICA_SST', 'Política SST')];
const CARGOS = [
    { codigo: 'CARPINTERO', label: 'Carpintero', kit: [
        ...empresa,
        item('IRL', 'IRL del carpintero', { naturaleza: 'derivado_miper', bloqueante: true }),
        ...Array.from({ length: 12 }, (_, i) => item(`PR_${i}`, `Procedimiento ${i + 1}`, i === 0 ? { plantilla: doc('altura.pdf') } : {})),
        item('EPP', 'Entrega de EPP', { naturaleza: 'evidencia_individual', alcancePlantilla: 'persona' }),
    ] },
    { codigo: 'TRAZADOR', label: 'Trazador', kit: [...empresa, item('IRL', 'IRL del trazador', { naturaleza: 'derivado_miper', plantilla: doc('irl.pdf') })] },
];

/** `responder`: qué contesta el servidor al pedir los cargos; por defecto, los de arriba. */
async function preparar(page, { responder, personas = {}, alGuardar, ruta: destino = '/cargos-onboarding' } = {}) {
    const guardados = [];
    await page.addInitScript(() => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('obraScope', 'empresa');
    });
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
            if (ruta.request().method() === 'GET') return (responder?.(ruta) ?? json({ cargos: CARGOS, personas }));
            guardados.push(ruta.request().postDataJSON());
            return alGuardar?.(ruta) ?? json({ documentosSincronizados: 2 });
        }
        return json([]);
    });
    await page.goto(destino);
    if (!responder && destino === '/cargos-onboarding') await expect(page.getByRole('textbox', { name: 'Nombre del cargo' })).toHaveValue('Carpintero', { timeout: 10000 });
    return guardados;
}

for (const [nombre, viewport] of [['escritorio', { width: 1280, height: 720 }], ['teléfono', { width: 390, height: 664 }]]) {
    test(`guardar cambios está a la vista arriba y abajo de la página: ${nombre}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await preparar(page);
        const guardar = page.getByRole('button', { name: 'Guardar cambios' });
        await expect(guardar).toBeInViewport({ ratio: 1 });
        await expect(guardar).toBeDisabled();
        await expect(page.getByRole('button', { name: /^Documentos de empresa/ })).toBeInViewport({ ratio: 1 });
        await page.getByText('Entrega de EPP').first().scrollIntoViewIfNeeded();
        await expect(guardar).toBeInViewport({ ratio: 1 });
    });
}

test('se cambia el nombre y se elimina un ítem: avisa que falta guardar, guarda y lo confirma', async ({ page }) => {
    const guardados = await preparar(page);
    await page.getByRole('textbox', { name: 'Nombre del cargo' }).fill('Carpintero de obra gruesa');
    await expect(page.getByText('Cambios sin guardar')).toBeVisible();

    await page.getByRole('button', { name: 'Acciones de Procedimiento 12' }).click();
    await page.getByRole('menuitem', { name: 'Eliminar ítem' }).click();
    await page.getByRole('button', { name: 'Eliminar ítem' }).click();
    await expect(page.getByRole('button', { name: 'Editar Procedimiento 12' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText(/Cambios guardados.*2 documentos/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();
    const enviado = JSON.stringify(guardados);
    expect(guardados).toHaveLength(1);
    expect(enviado).toContain('Carpintero de obra gruesa');
    expect(enviado).not.toContain('Procedimiento 12');
});

test('se ve cuántos documentos faltan, sin contar los de empresa, que tienen su propio recuadro', async ({ page }) => {
    await preparar(page);
    const lista = page.getByRole('navigation', { name: 'Cargos' });
    await expect(page.getByText('1 de 13 documentos cargados')).toBeVisible();
    await expect(lista.getByRole('button', { name: 'Trazador: Documento cargado' })).toBeVisible();
    await lista.getByRole('button', { name: 'Documentos de empresa: 1 de 2 documentos cargados' }).click();
    await expect(page.getByRole('heading', { name: 'Documentos de empresa' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Abrir reglamento.pdf' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Subir documento: Política SST' })).toBeVisible();
});

for (const [caso, falla, aviso] of [
    ['error del servidor', (ruta) => ruta.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Error interno.' }) }), 'No se pudieron cargar los cargos'],
    ['sin señal', (ruta) => ruta.abort('internetdisconnected'), 'No disponible sin conexión'],
]) {
    test(`si los cargos no cargan (${caso}), no se muestra el catálogo predefinido ni se puede guardar`, async ({ page }) => {
        const guardados = await preparar(page, { responder: falla });
        await expect(page.getByText(aviso)).toBeVisible({ timeout: 10000 });
        await expect(page.getByRole('textbox', { name: 'Nombre del cargo' })).toHaveCount(0);
        await expect(page.getByText('Jornal de aseo y acarreo')).toHaveCount(0);
        await expect(page.getByRole('button', { name: /Nuevo cargo|Restablecer/ })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();
        expect(guardados).toHaveLength(0);
    });
}

test('tras un error del servidor, reintentar trae los cargos de la empresa y vuelve a dejar guardar', async ({ page }) => {
    let caido = true;
    await preparar(page, { responder: (ruta) => (caido ? ruta.fulfill({ status: 500, contentType: 'application/json', body: '{"success":false}' }) : undefined) });
    await expect(page.getByText('No se pudieron cargar los cargos')).toBeVisible({ timeout: 10000 });
    caido = false;
    await page.getByRole('button', { name: 'Reintentar' }).click();
    const nombre = page.getByRole('textbox', { name: 'Nombre del cargo' });
    await expect(nombre).toHaveValue('Carpintero');
    await nombre.fill('Carpintero de obra gruesa');
    await expect(page.getByRole('button', { name: 'Guardar cambios' })).toBeEnabled();
});

const gente = (n) => Array.from({ length: n }, (_, i) => ({ personaId: `p-${i}`, nombre: `Persona ${i + 1}` }));
const pedirEliminar = async (page) => {
    await page.getByRole('button', { name: 'Más acciones del cargo' }).click();
    await page.getByRole('menuitem', { name: 'Eliminar cargo' }).click();
    return page.getByRole('dialog');
};

test('un cargo que alguien tiene no se puede eliminar, y se ve quiénes son', async ({ page }) => {
    await preparar(page, { personas: { CARPINTERO: gente(8) } });
    const aviso = await pedirEliminar(page);
    await expect(aviso.getByText('No se puede eliminar «Carpintero»')).toBeVisible();
    await expect(aviso.getByText(/8 personas tienen este cargo/)).toBeVisible();
    await expect(aviso.getByRole('listitem')).toHaveText([...gente(6).map((p) => p.nombre), 'y 2 más']);
    await expect(aviso.getByRole('button', { name: 'Eliminar cargo' })).toHaveCount(0);
});

test('un cargo de fábrica que nadie tiene se elimina, pero siempre queda al menos uno', async ({ page }) => {
    const guardados = await preparar(page, { personas: { TRAZADOR: gente(1) } });
    const aviso = await pedirEliminar(page);
    await aviso.getByRole('button', { name: 'Eliminar cargo' }).click();
    await expect(page.getByRole('textbox', { name: 'Nombre del cargo' })).toHaveValue('Trazador');
    await page.getByRole('button', { name: 'Más acciones del cargo' }).click();
    await expect(page.getByRole('menuitem', { name: 'Eliminar cargo' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText(/Cambios guardados/)).toBeVisible();
    expect(guardados[0].cargos.map((c) => c.codigo)).toEqual(['TRAZADOR']);
});

test('si el servidor rechaza la eliminación, se ve su motivo y el cambio sigue sin guardar', async ({ page }) => {
    const motivo = 'No se guardó: hay personas con el cargo «Carpintero» (Ana Soto). Cámbiales el cargo antes de eliminarlo.';
    await preparar(page, { alGuardar: (ruta) => ruta.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, error: motivo }) }) });
    await (await pedirEliminar(page)).getByRole('button', { name: 'Eliminar cargo' }).click();
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText(motivo)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Guardar cambios' })).toBeEnabled();
});

test('restablecer se bloquea mientras alguien tenga un cargo propio', async ({ page }) => {
    const propio = { codigo: 'RIGGER', label: 'Rigger', kit: [] };
    await preparar(page, { responder: (ruta) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { cargos: [...CARGOS, propio], personas: { RIGGER: gente(2), CARPINTERO: gente(1) } } }) }) });
    await page.getByRole('button', { name: 'Restablecer catálogo' }).click({ timeout: 10000 });
    const aviso = page.getByRole('dialog');
    await expect(aviso.getByRole('listitem')).toHaveText(['Rigger: 2 personas']);
    await expect(aviso.getByRole('button', { name: 'Restablecer' })).toHaveCount(0);
});

test('el código del cargo no se ve en ninguna parte, y no se crean dos cargos con el mismo nombre', async ({ page }) => {
    const renombrados = [{ ...CARGOS[0], codigo: 'JORNAL_ASEO', label: 'Enfierrador' }, CARGOS[1]];
    const responder = (ruta) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { cargos: renombrados, personas: { JORNAL_ASEO: gente(3) } } }) });
    const sinCodigo = async () => { expect(await page.locator('body').evaluate((b) => b.outerHTML)).not.toContain('JORNAL_ASEO'); expect(page.url()).not.toContain('JORNAL_ASEO'); };

    await preparar(page, { responder, ruta: '/mi-empresa?tab=cargos' });
    const fila = page.getByRole('link', { name: /Enfierrador/ });
    await expect(fila).toContainText('3 personas', { timeout: 10000 });
    await sinCodigo();
    await page.getByRole('button', { name: /cuadrícula|grilla|tarjetas/i }).first().click();
    await expect(fila).toContainText('3 personas');
    await sinCodigo();

    await fila.click();
    await expect(page.getByRole('textbox', { name: 'Nombre del cargo' })).toHaveValue('Enfierrador');
    await sinCodigo();
    await page.getByRole('button', { name: 'Nuevo cargo' }).first().click();
    await page.getByRole('textbox', { name: /Nombre del cargo \*/ }).fill('  enfierrador ');
    await expect(page.getByText('Ya existe un cargo con ese nombre.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Crear cargo' })).toBeDisabled();
    await sinCodigo();
});
