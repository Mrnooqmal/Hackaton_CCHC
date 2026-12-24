// Firmar: todas las firmas de la app usan el mismo modal. Aquí, un documento en
// Mis firmas, la firma asistida desde Personas y una solicitud.

import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const YO = 'p-1';
const JUAN = {
    personaId: 'p-2', tenantId: 't-1', nombre: 'Juan', apellido: 'Pérez Muñoz', rut: '15.222.333-4', cargo: 'CARPINTERO', rol: 'trabajador', estado: 'activo', habilitado: true,
    obraIds: ['o-1'], asignaciones: [{ obraId: 'o-1', cargos: ['CARPINTERO'] }],
};
const documento = (n, titulo, de, tipo) => ({
    documentId: `d-${n}`, tenantId: 't-1', obraId: 'o-1', tipo: `TIPO_${n}`, tipoDescripcion: tipo, titulo, archivoNombre: `archivo-${n}.png`, s3Key: `t-1/archivo-${n}.png`,
    createdAt: '2026-12-10T12:00:00Z', createdByNombre: 'Ana Rojas', firmas: [], asignaciones: [{ personaId: de, estado: 'pendiente' }],
});
const SOLICITUD = {
    requestId: 'r-1', tenantId: 't-1', tipo: 'DOCUMENTO', titulo: 'Plan de gestión ante emergencias', descripcion: 'Léelo completo: cambia el punto de encuentro de la obra.', solicitanteId: 'p-9', solicitanteNombre: 'Ana Rojas',
    documentos: [{ nombre: 'plan-emergencias.png', url: 't-1/plan-emergencias.png', tipo: 'image/png', 'tamaño': 48000 }], estado: 'en_proceso', fechaCreacion: '2026-12-20T12:00:00Z', fechaLimite: null,
    trabajadores: [{ personaId: YO, workerId: YO, nombre: 'María', firmado: false }, { personaId: 'p-2', workerId: 'p-2', nombre: 'Juan', firmado: true }], totalRequeridos: 2, totalFirmados: 1,
};
const hoy = new Date().toLocaleDateString('sv');
const CHARLA = {
    activityId: 'a-1', tipo: 'CHARLA_5MIN', tipoDescripcion: 'Charla de 5 minutos', titulo: 'Uso del arnés en altura', descripcion: 'Revisar los puntos de anclaje antes de subir.', fecha: hoy, horaInicio: '00:00',
    relatorId: YO, responsables: [YO], empresaId: 't-1', obraId: 'o-1', asistentesRequeridos: ['p-2'], asistentes: [], estado: 'programada', createdAt: `${hoy}T10:00:00Z`, updatedAt: `${hoy}T10:00:00Z`,
};
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function preparar(page, { rol = 'admin', obra = 'obra' } = {}) {
    const enviados = [];
    await page.addInitScript((o) => {
        for (const [k, v] of Object.entries({ auth_token: 'token-de-prueba', session_id: 'sesion', obraScope: o, selectedObraId: 'o-1', tenant_id: 't-1' })) localStorage.setItem(k, v);
    }, obra);
    const firmados = new Set();
    await page.route(`${API}/**`, async (ruta) => {
        const pedido = ruta.request();
        const { pathname, searchParams } = new URL(pedido.url());
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
        if (pedido.method() === 'OPTIONS') return ruta.fulfill({ status: 204, headers });
        const responder = (cuerpo, status = 200) => ruta.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(cuerpo) });
        const json = (data) => responder({ success: true, data });
        if (/\/sign|^\/signatures$|\/attendance$/.test(pathname) && pedido.method() === 'POST') {
            const cuerpo = pedido.postDataJSON();
            enviados.push([pathname, cuerpo]);
            if (cuerpo.pin !== '1234') return responder({ success: false, error: 'PIN incorrecto' }, 400);
            firmados.add(pathname.split('/')[2]);
            return json({ signature: {}, message: 'ok' });
        }
        if (pathname === '/auth/me') {
            return json({
                user: { personaId: YO, tenantId: 't-1', nombre: 'María', apellido: 'Soto Pérez', rol, permisos: [], habilitado: true, passwordTemporal: false, pinConfigurado: true },
                session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() },
            });
        }
        if (pathname === '/ayuda/progreso') return json({ progreso: [], registrar: false });
        if (pathname === '/obras') return json({ total: 1, obras: [{ obraId: 'o-1', tenantId: 't-1', nombre: 'Edificio Norte', estado: 'activa' }] });
        if (pathname === '/obras/o-1') return json({ obraId: 'o-1', tenantId: 't-1', nombre: 'Edificio Norte', estado: 'activa' });
        if (pathname === '/personas') return json({ total: 1, personas: [JUAN] });
        if (pathname === `/signature-requests/pending/${YO}`) return json({ pendientes: [SOLICITUD], total: 1 });
        if (pathname === `/signature-requests/history/${YO}`) return json({ historial: [], totalFirmas: 0, personaId: YO });
        if (pathname === '/signature-requests') return json({ requests: [SOLICITUD], total: 1, types: {} });
        if (pathname === '/documents') {
            return json({ types: {}, documents: [documento(1, 'Procedimiento de trabajo en altura', 'p-2', 'Procedimiento de Trabajo'), documento(2, 'Reglamento interno', 'p-2', 'Reglamento Interno')].filter((d) => !firmados.has(d.documentId) && (searchParams.get('pendienteDe') ?? 'p-2') === 'p-2') });
        }
        if (pathname === '/uploads/download-url') return json({ downloadUrl: `${API}/s3/${pedido.postDataJSON().fileKey.split('/').pop()}` });
        if (pathname.startsWith('/s3/')) return ruta.fulfill({ status: 200, headers, contentType: 'image/png', body: PIXEL });
        if (pathname === '/activities') return json({ activities: [CHARLA], total: 1, types: {} });
        if (pathname === '/ausencias') return json({ ausencias: [] });
        return json([]);
    });
    return enviados;
}

const modal = (page) => page.locator('.fm-modal');

test('Mis firmas: se lee, se declara y se firma con el PIN; un PIN equivocado se explica y se vuelve a escribir', async ({ page }) => {
    const enviados = await preparar(page);
    await page.goto('/my-signatures');
    await page.getByRole('button', { name: 'Firmar', exact: true }).first().click();
    const m = modal(page);
    await expect(m.getByRole('heading')).toHaveText('Plan de gestión ante emergencias');
    await expect(m.locator('.modal-subtitle')).toContainText('Solicitó Ana Rojas');
    await expect(m.locator('.modal-subtitle')).toContainText('1 de 2 ya firmaron');
    await expect(m).toContainText('cambia el punto de encuentro');

    // El documento se abre encima, y Escape vuelve a la firma.
    await m.getByRole('button', { name: 'Ver documento: plan-emergencias.png' }).click();
    await expect(page.locator('.dpv-modal img')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.dpv-modal')).toHaveCount(0);

    const pin = m.getByLabel('Tu PIN de firma');
    const confirmar = m.getByRole('button', { name: 'Confirmar firma' });
    await expect(pin).toBeDisabled();
    await expect(m).toContainText('Se habilita al marcar la declaración');
    await m.getByRole('checkbox').check();
    await expect(pin).toBeFocused();
    await expect(m.locator('.fm-firmante')).toHaveText('María Soto Pérez');
    await page.keyboard.type('99a99');
    await expect(pin).toHaveValue('9999');
    // El ojo muestra los dígitos y el cursor no se va del campo.
    await m.getByRole('button', { name: 'Mostrar PIN' }).click();
    await expect(m.locator('.fm-casillas')).toHaveText('9999');
    await expect(pin).toBeFocused();
    await m.getByRole('button', { name: 'Ocultar PIN' }).click();
    await expect(m.locator('.fm-casillas')).toHaveText('');
    // Dos veces el mismo error: las dos se dice y se limpia.
    for (let i = 0; i < 2; i++) {
        await confirmar.click();
        await expect(m.getByRole('alert')).toContainText('PIN incorrecto');
        await expect(pin).toHaveValue('');
        await pin.fill('9999');
        await expect(m.getByRole('alert')).toHaveCount(0);
    }
    await pin.fill('1234');
    await page.keyboard.press('Enter');
    await expect(m).toHaveCount(0);
    expect(enviados.at(-1)[1]).toMatchObject({ requestId: 'r-1', pin: '1234' });
});

test('en el celular: revisar, continuar y firmar con el teclado de la pantalla, sin desplazarse', async ({ page }) => {
    const enviados = await preparar(page);
    for (const alto of [844, 667, 553]) {
        await page.setViewportSize({ width: 375, height: alto });
        await page.goto('/my-signatures');
        await page.getByRole('button', { name: 'Firmar', exact: true }).first().click();
        const m = modal(page);
        await expect(m.getByRole('button', { name: 'Confirmar firma' })).toBeHidden();
        const seguir = m.getByRole('button', { name: 'Continuar a firmar' });
        await expect(seguir).toBeDisabled();
        await m.getByRole('checkbox').check();
        await seguir.click();
        const cuerpo = m.locator('.modal-body');
        expect(await cuerpo.evaluate((el) => el.scrollHeight - el.clientHeight), `sobra alto a ${alto} px`).toBeLessThanOrEqual(1);
        for (const d of '1234') await m.getByRole('button', { name: d, exact: true }).click();
        await expect(m.getByText('4 de 4 dígitos ingresados')).toBeAttached();
        // Las casillas, al centro del modal; el ojo va en el teclado.
        const [caja, todo] = [await m.locator('.fm-casillas').boundingBox(), await m.locator('.modal-body').boundingBox()];
        expect(Math.abs(caja.x + caja.width / 2 - todo.x - todo.width / 2)).toBeLessThanOrEqual(1);
        await m.locator('.fm-teclado').getByRole('button', { name: 'Mostrar PIN' }).click();
        await expect(m.locator('.fm-casillas')).toContainText('1234');
    }
    await modal(page).getByRole('button', { name: 'Confirmar firma' }).click();
    await expect(modal(page)).toHaveCount(0);
    expect(enviados).toHaveLength(1);
});

test('Solicitudes de firma: firma con el mismo modal, con su declaración', async ({ page }) => {
    const enviados = await preparar(page);
    await page.goto('/signature-requests');
    await page.getByRole('button', { name: /^Firmar/ }).first().click();
    const m = modal(page);
    await expect(m.getByRole('heading')).toHaveText('Plan de gestión ante emergencias');
    await m.getByRole('checkbox').check();
    await m.getByLabel('Tu PIN de firma').fill('1234');
    await m.getByRole('button', { name: 'Confirmar firma' }).click();
    await expect(m).toHaveCount(0);
    expect(enviados.at(-1)).toEqual(['/signatures', expect.objectContaining({ requestId: 'r-1', pin: '1234' })]);
});

test('firma asistida: se elige el documento, se lee en el visor y firma la persona, sin mostrar su PIN', async ({ page }) => {
    const enviados = await preparar(page);
    await page.goto('/personas');
    // El menú de la persona se cierra si la lista se vuelve a dibujar mientras carga.
    await expect(async () => {
        await page.getByText('Juan Pérez Muñoz').first().click();
        await page.getByRole('button', { name: 'Firmar asistido' }).click({ timeout: 1000 });
    }).toPass({ timeout: 15000 });

    const lista = page.getByRole('dialog');
    await expect(lista.getByRole('heading')).toHaveText('Documentos pendientes');
    await expect(lista).toContainText('Juan Pérez Muñoz');
    await lista.getByRole('button', { name: /Procedimiento de trabajo en altura/ }).click();

    const m = modal(page);
    await expect(m.locator('.fm-firmante')).toHaveText('Juan Pérez Muñoz');
    await expect(m.getByRole('button', { name: 'Mostrar' })).toHaveCount(0);
    await m.getByRole('button', { name: /^Ver documento/ }).click();
    await expect(page.locator('.dpv-modal img')).toBeVisible();
    await page.keyboard.press('Escape');

    // Volver deja en la lista; al entrar de nuevo se parte de cero.
    await m.getByRole('checkbox').check();
    await m.getByRole('button', { name: 'Volver' }).click();
    await lista.getByRole('button', { name: /Procedimiento de trabajo en altura/ }).click();
    await expect(m.getByRole('checkbox')).not.toBeChecked();
    await m.getByRole('checkbox').check();
    await m.getByLabel('PIN de firma de Juan Pérez Muñoz').fill('1234');
    await m.getByRole('button', { name: 'Confirmar firma' }).click();
    await expect(page.getByText('Documento firmado correctamente.')).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('button', { name: /Procedimiento/ })).toHaveCount(0);
    expect(enviados.at(-1)).toEqual(['/documents/d-1/sign-assisted', expect.objectContaining({ firmanteId: 'p-2', asistidoPor: YO, pin: '1234' })]);
});

test('asistencia a una actividad: cada persona firma con su PIN sobre su nombre', async ({ page }) => {
    const enviados = await preparar(page);
    await page.goto('/activities');
    await page.getByRole('button', { name: 'Registrar asistencia' }).first().click();
    const lista = page.getByRole('dialog', { name: 'Registrar asistencia' });
    await lista.getByText('Juan Pérez Muñoz').click();
    await lista.getByRole('button', { name: /^Firmar 1 asistencia/ }).click();
    const m = modal(page);
    await expect(m.getByRole('heading')).toHaveText('Uso del arnés en altura');
    await expect(m.locator('.fm-firmante')).toHaveText('Juan Pérez Muñoz');
    await expect(m.getByRole('button', { name: 'Mostrar' })).toHaveCount(0);
    await m.getByRole('checkbox', { name: 'Juan Pérez Muñoz declara haber participado en esta actividad' }).check();
    await m.getByLabel('PIN de firma de Juan Pérez Muñoz').fill('1234');
    await m.getByRole('button', { name: 'Confirmar firma' }).click();
    await expect(m).toHaveCount(0);
    expect(enviados).toHaveLength(1);
    expect(enviados[0][0]).toBe('/activities/a-1/attendance');
});

test('en el celular el menú de la persona no deja «Firmar asistido» fuera de la pantalla', async ({ page }) => {
    await preparar(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/personas');
    const firmar = page.getByRole('button', { name: 'Firmar asistido' });
    await expect(async () => {
        await page.getByText('Juan Pérez Muñoz').first().click({ timeout: 1000 });
        await expect(firmar).toBeInViewport({ ratio: 1, timeout: 1000 });
    }).toPass({ timeout: 15000 });
    await firmar.click();
    await expect(page.getByRole('dialog', { name: 'Documentos pendientes' })).toBeVisible();
});
