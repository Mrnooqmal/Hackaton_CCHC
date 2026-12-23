// Actividades: los convocados y los responsables del plan se eligen con el mismo
// selector que los destinatarios de una encuesta.

import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const persona = (n, nombre, apellido, cargo, supervisor, extra = {}) => ({
    personaId: `p-${n}`, tenantId: 't-1', rut: `1${n}.111.111-1`, nombre, apellido, cargo, estado: 'activo', habilitado: true,
    ...(cargo === 'CAPATAZ' ? { rol: 'supervisor', rolNombre: 'Supervisor', rolTipo: 'supervisor' } : { rol: 'trabajador', rolNombre: 'Persona trabajadora', rolTipo: 'trabajador' }),
    obraIds: ['o-1'], asignaciones: [{ obraId: 'o-1', cargos: [cargo], supervisorPersonaId: supervisor || null }], ...extra,
});
const PERSONAS = [
    persona(1, 'Antonio', 'Soto', 'CAPATAZ'), persona(2, 'Beto', 'Díaz', 'CARPINTERO', 'p-1'), persona(3, 'Carla', 'Muñoz', 'CARPINTERO', 'p-1'),
    persona(4, 'Diego', 'Rojas', 'SOLDADOR'), persona(5, 'Elena', 'Vera', 'CAPATAZ'), persona(6, 'Fabián', 'Paz', 'CARPINTERO', 'p-1', { estado: 'inactivo' }),
];
// Una charla no se puede crear sin los catálogos de la empresa.
const CATALOGOS = { temas: [], recursos: [], riesgos: [], medidas: [] };
const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
const BORRADOR = {
    activityId: 'a-1', tenantId: 't-1', obraId: 'o-1', tipo: 'CHARLA_5MIN', titulo: 'Charla del plan', estado: 'borrador', origen: 'planificacion',
    fecha: hoy, horaInicio: '09:00', relatorId: 'p-1', responsables: ['p-1'], asistentes: [], asistentesRequeridos: [],
};

async function preparar(page, { fallas = 0 } = {}) {
    const enviados = [];
    let porFallar = fallas;
    await page.addInitScript(() => {
        for (const [k, v] of Object.entries({ auth_token: 'token-de-prueba', session_id: 'sesion', obraScope: 'obra', selectedObraId: 'o-1', tenant_id: 't-1' })) localStorage.setItem(k, v);
    });
    await page.route(`${API}/**`, async (ruta) => {
        const pedido = ruta.request();
        const { pathname } = new URL(pedido.url());
        const json = (data) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
        if (pathname === '/auth/me') {
            return json({
                user: { personaId: 'p-99', tenantId: 't-1', nombre: 'Eva', apellidoPaterno: 'Rojas', rol: 'admin', permisos: [], habilitado: true, passwordTemporal: false },
                session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() },
            });
        }
        if (pathname === '/ayuda/progreso') return json({ progreso: [], registrar: false });
        if (pathname === '/obras') return json({ total: 1, obras: [{ obraId: 'o-1', tenantId: 't-1', nombre: 'Edificio Norte', estado: 'activa' }] });
        if (pathname === '/tenants/t-1/cargos') return json({ cargos: [['CARPINTERO', 'Carpintero'], ['SOLDADOR', 'Soldador'], ['CAPATAZ', 'Capataz']].map(([codigo, label]) => ({ codigo, label, kit: [] })) });
        if (pathname === '/tenants/t-1/catalogos-actividad') return json({ catalogos: CATALOGOS, permisosTrabajoDef: {} });
        if (pathname === '/personas') {
            if (porFallar > 0) { porFallar--; return ruta.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'x' }) }); }
            return json({ total: PERSONAS.length, personas: PERSONAS });
        }
        if (pathname.startsWith('/activities') && pedido.method() !== 'GET') {
            enviados.push(pedido.postDataJSON());
            return json(pathname === '/activities/plan' ? { count: 4, omitidas: 0 } : { ...BORRADOR, estado: 'programada' });
        }
        if (pathname === '/activities') return json({ activities: [BORRADOR], total: 1 });
        if (pathname === '/ausencias') return json({ ausencias: [] });
        return json([]);
    });
    return enviados;
}

const elegirRelator = async (page, nombre) => {
    await page.getByRole('button', { name: 'Relator', exact: true }).last().click();
    await page.getByRole('option', { name: new RegExp(nombre) }).click();
};

test('Nueva actividad: el equipo del relator con un toque, más un cargo; quien dicta no queda convocado', async ({ page }) => {
    // Dos: en desarrollo, React monta la pantalla dos veces y pide la lista en cada una.
    const enviados = await preparar(page, { fallas: 2 });
    await page.goto('/activities/nueva');
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await page.getByPlaceholder('Ej: Uso correcto de EPP').fill('Orden y aseo');
    await expect(page.getByRole('button', { name: /Convocar al equipo/ })).toHaveCount(0);
    await elegirRelator(page, 'Antonio Soto');

    // Toda la obra es sin el relator ni la persona inactiva.
    await page.getByRole('radio', { name: 'Toda la obra' }).check();
    await expect(page.getByText('Se convoca a las 4 personas de Edificio Norte, sin contar a quien la dicta.')).toBeVisible();
    await page.getByRole('button', { name: 'Quitar a los convocados' }).click();
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);

    // Una forma elegida a medias se avisa, no se guarda sin nadie.
    await page.getByRole('radio', { name: 'Por cargo' }).check();
    await page.getByRole('button', { name: 'Crear actividad' }).click();
    await expect(page.getByText('Elige al menos un cargo.')).toBeVisible();
    await page.getByRole('checkbox', { name: /^Soldador/ }).check();

    // El atajo suma a quienes ya estaban.
    await page.getByRole('button', { name: 'Convocar al equipo de Antonio Soto (2)' }).click();
    await expect(page.getByRole('radio', { name: 'Personas específicas' })).toBeChecked();
    await expect(page.getByText('Se avisa a 3 personas convocadas al programarse.')).toBeVisible();
    await expect(page.getByRole('button', { name: /Convocar al equipo/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Crear actividad' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0].asistentesRequeridos.sort()).toEqual(['p-2', 'p-3', 'p-4']);
});

test('Nueva actividad: la cuadrilla del relator se puede elegir, y al cambiarlo entra a la lista', async ({ page }) => {
    const enviados = await preparar(page);
    await page.goto('/activities/nueva');
    await page.getByPlaceholder('Ej: Uso correcto de EPP').fill('Orden y aseo');
    await elegirRelator(page, 'Antonio Soto');
    await page.getByRole('radio', { name: 'Por cuadrilla' }).check();
    await page.getByRole('checkbox', { name: /Cuadrilla de Antonio Soto/ }).check();
    await expect(page.getByRole('group', { name: /Personas de Cuadrilla/ }).getByRole('listitem')).toHaveText([/Beto Díaz/, /Carla Muñoz/]);
    await elegirRelator(page, 'Elena Vera');
    await expect(page.getByText('Se avisa a 3 personas convocadas al programarse.')).toBeVisible();
    await page.getByRole('button', { name: 'Crear actividad' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0].asistentesRequeridos.sort()).toEqual(['p-1', 'p-2', 'p-3']);
});

test('Completar un borrador del plan convoca a los elegidos', async ({ page }) => {
    const enviados = await preparar(page);
    await page.goto('/activities');
    await page.getByRole('button', { name: 'Completar' }).first().click();
    const modal = page.getByRole('dialog');
    await modal.getByRole('button', { name: 'Convocar al equipo de Antonio Soto (2)' }).click();
    await modal.getByRole('checkbox', { name: /^Carla Muñoz/ }).uncheck();
    await modal.getByRole('button', { name: 'Guardar y programar' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0]).toMatchObject({ estado: 'programada', asistentesRequeridos: ['p-2'] });
});

test('Planificar el mes: cada ítem con sus responsables, por rol o uno por uno', async ({ page }) => {
    const enviados = await preparar(page);
    await page.goto('/activities/planificar');
    const items = page.locator('.ap-item');
    // Un borrador diario por responsable: no se ofrece a toda la obra ni cuadrillas.
    await expect(items.first().getByRole('radio')).toHaveCount(3);
    await items.first().getByRole('radio', { name: 'Por rol' }).check();
    await items.first().getByRole('checkbox', { name: /^Supervisor/ }).check();
    await expect(items.first().locator('.ap-item-head')).toContainText('2 responsables');

    await page.getByRole('button', { name: 'Agregar otro ítem' }).click();
    await page.getByRole('button', { name: 'Agregar otro ítem' }).click();
    await items.nth(2).getByRole('radio', { name: 'Personas específicas' }).check();
    await items.nth(2).getByRole('checkbox', { name: /^Diego Rojas/ }).check();
    await page.getByRole('button', { name: 'Generar planificación' }).click();
    await expect(page.getByText('El ítem 2 no tiene responsables asignados.')).toBeVisible();
    // Al quitar el del medio, los otros conservan lo suyo.
    await items.nth(1).getByRole('button', { name: /^Quitar/ }).click();
    await expect(items.nth(1).getByRole('checkbox', { name: /^Diego Rojas/ })).toBeChecked();
    await page.getByRole('button', { name: 'Generar planificación' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0].items.map((i) => [...i.responsables].sort())).toEqual([['p-1', 'p-5'], ['p-4']]);
});

test('Ficha de una persona: convocar a más, sin repetirla a ella ni a quien dicta', async ({ page }) => {
    const enviados = await preparar(page);
    const vacio = { epp: [], cargos: [], progreso: [], firmas: [], historial: [], pendientes: [], solicitudes: [], surveys: [], documents: [], entregas: [], items: [], notifications: [], messages: [], total: 0 };
    await page.route((url) => url.port === '3001' && !/^\/(auth|ayuda|obras|activities|ausencias|tenants\/t-1\/ca|personas$)/.test(url.pathname), (ruta) =>
        ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: /personas/.test(ruta.request().url()) ? PERSONAS[1] : vacio }) }));
    await page.goto('/personas/12111111-1');
    await page.getByText('Asignaciones', { exact: true }).click();
    await page.getByRole('button', { name: /^Actividad/ }).click();
    const modal = page.getByRole('dialog');
    await modal.getByPlaceholder('Ej: Uso correcto de EPP').fill('Orden y aseo');
    await elegirRelator(page, 'Antonio Soto');
    await modal.getByRole('button', { name: /Convocar a más personas/ }).click();
    await modal.getByRole('radio', { name: 'Toda la obra' }).check();
    await expect(modal).toContainText('Además de Beto, se convoca a las 3 personas de Edificio Norte, sin contar a quien la dicta.');

    // A medias se avisa, aunque la sección esté plegada.
    await modal.getByRole('radio', { name: 'Por cargo' }).check();
    await modal.getByRole('button', { name: /Convocar a más personas/ }).click();
    await modal.getByRole('button', { name: 'Programar actividad' }).click();
    await expect(modal.getByRole('alert')).toHaveText('Elige al menos un cargo.');
    await modal.getByRole('button', { name: 'Convocar al equipo de Antonio Soto (1)' }).click();
    await expect(modal.getByRole('button', { name: /Convocar a más personas/ })).toContainText('1 más: Carla Muñoz');
    await modal.getByRole('button', { name: 'Programar actividad' }).click();
    await expect.poll(() => enviados.length).toBe(1);
    expect(enviados[0]).toMatchObject({ relatorId: 'p-1', asistentesRequeridos: ['p-2', 'p-3'] });

    // Si la persona dicta, no queda convocada.
    await page.getByRole('button', { name: /^Actividad/ }).click();
    await modal.getByPlaceholder('Ej: Uso correcto de EPP').fill('Orden y aseo');
    await modal.getByText('Relator', { exact: true }).first().click();
    await modal.getByRole('button', { name: 'Programar actividad' }).click();
    await expect.poll(() => enviados.length).toBe(2);
    expect(enviados[1]).toMatchObject({ relatorId: 'p-2', asistentesRequeridos: [] });
});
