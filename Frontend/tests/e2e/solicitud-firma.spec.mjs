// Nueva solicitud de firma: los firmantes se eligen con el mismo selector que los
// destinatarios de una encuesta, y al backend le llega la lista final de personas.

import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const persona = (n, nombre, apellido, cargo, supervisor, habilitado = true, obraId = 'o-1') => ({
    personaId: `p-${n}`, tenantId: 't-1', rut: `1${n}.111.111-1`, nombre, apellido, cargo, estado: 'activo', habilitado,
    ...(cargo === 'CAPATAZ' ? { rol: 'supervisor', rolNombre: 'Supervisor', rolTipo: 'supervisor' } : { rol: 'trabajador', rolNombre: 'Persona trabajadora', rolTipo: 'trabajador' }),
    obraIds: [obraId], asignaciones: [{ obraId, cargos: [cargo], supervisorPersonaId: supervisor || null }],
});
const PERSONAS = [
    persona(1, 'Antonio', 'Soto', 'CAPATAZ'), persona(2, 'Beto', 'Díaz', 'CARPINTERO', 'p-1'), persona(3, 'Carla', 'Muñoz', 'CARPINTERO', 'p-1', false),
    persona(4, 'Diego', 'Rojas', 'SOLDADOR', 'p-1'), persona(5, 'Elena', 'Vera', 'JORNAL'),
    persona(6, 'Mario', 'Gil', 'CARPINTERO', null, true, 'o-2'),
];

async function abrir(page, { fallas = 0 } = {}) {
    const enviados = [];
    let porFallar = fallas;
    await page.addInitScript(() => {
        for (const [k, v] of Object.entries({ auth_token: 'token-de-prueba', session_id: 'sesion', obraScope: 'obra', selectedObraId: 'o-1', tenant_id: 't-1' })) localStorage.setItem(k, v);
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
        if (pathname === '/obras') return json({ total: 1, obras: [{ obraId: 'o-1', tenantId: 't-1', nombre: 'Edificio Norte', estado: 'activa' }] });
        if (pathname === '/tenants/t-1/cargos') return json({ cargos: [['CARPINTERO', 'Carpintero'], ['SOLDADOR', 'Soldador'], ['JORNAL', 'Jornal'], ['CAPATAZ', 'Capataz']].map(([codigo, label]) => ({ codigo, label, kit: [] })) });
        if (pathname === '/personas') {
            if (porFallar > 0) { porFallar--; return ruta.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'x' }) }); }
            const personas = PERSONAS.filter((p) => !searchParams.get('obraId') || p.obraIds.includes(searchParams.get('obraId')));
            return json({ total: personas.length, personas });
        }
        if (pathname === '/signature-requests' && pedido.method() === 'POST') {
            const cuerpo = pedido.postDataJSON();
            enviados.push(cuerpo);
            return json({ requestId: 'r-1', ...cuerpo, estado: 'pendiente', trabajadores: [], totalRequeridos: cuerpo.trabajadoresIds.length, totalFirmados: 0, fechaCreacion: new Date().toISOString() });
        }
        if (pathname === '/signature-requests') return json({ requests: [], total: 0, types: {} });
        return json([]);
    });
    await page.goto('/signature-requests');
    await page.getByRole('button', { name: /Nueva Solicitud/i }).first().click();
    return { enviados, modal: page.getByRole('dialog') };
}

test('los firmantes se eligen por cargo, quitando a una persona, y se avisa de quien está sin enrolar', async ({ page }) => {
    const { enviados, modal } = await abrir(page);
    const crear = modal.getByRole('button', { name: 'Crear Solicitud' });
    await expect(modal.getByRole('group', { name: '¿Quién debe firmar?' }).getByRole('radio')).toHaveCount(5);
    await expect(crear).toBeDisabled();

    await modal.getByRole('radio', { name: 'Por cargo' }).check();
    await modal.getByRole('checkbox', { name: /^Carpintero/ }).check();
    const gente = modal.getByRole('group', { name: 'Personas de Carpintero' });
    // Seguir al grupo desplaza el contenido, no el modal: su encabezado queda a la vista.
    await expect(modal.getByRole('heading', { name: 'Nueva Solicitud de Firma' })).toBeInViewport();
    expect(await modal.evaluate((el) => el.scrollTop)).toBe(0);
    // Solo las personas de la obra elegida.
    await expect(gente.getByRole('listitem')).toHaveText([/Beto Díaz/, /Carla Muñoz.*Sin enrolar/]);
    await expect(modal).toContainText('1 de las personas elegidas está sin enrolar');
    await gente.getByRole('checkbox', { name: /Carla Muñoz/ }).uncheck();
    await expect(modal).not.toContainText('elegidas está sin enrolar');
    await modal.getByRole('checkbox', { name: /^Soldador/ }).check();
    await expect(modal).toContainText('2 firmantes seleccionados');
    // Enter en el buscador no envía la solicitud.
    await modal.getByRole('searchbox').press('Enter');
    expect(enviados).toHaveLength(0);

    await crear.click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0].trabajadoresIds.sort()).toEqual(['p-2', 'p-4']);
    await expect(modal).toHaveCount(0);

    // La siguiente parte sin nadie elegido.
    await page.getByRole('button', { name: /Nueva Solicitud/i }).first().click();
    await expect(modal.getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(crear).toBeDisabled();
});

test('toda la obra firma; si las personas no cargan, se reintenta sin perder lo escrito', async ({ page }) => {
    const { enviados, modal } = await abrir(page, { fallas: 1 });
    await modal.getByPlaceholder('Charla 5 Minutos').fill('Charla del lunes');
    await expect(modal).toContainText('No se pudo cargar a las personas.');
    await modal.getByRole('button', { name: 'Reintentar' }).click();
    await modal.getByRole('radio', { name: 'Toda la obra' }).check();
    await expect(modal).toContainText('Firman las 5 personas de Edificio Norte.');
    await modal.getByRole('button', { name: 'Crear Solicitud' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0].titulo).toBe('Charla del lunes');
    expect(enviados[0].trabajadoresIds).toHaveLength(5);
});
