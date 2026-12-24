// Subir un documento al Repositorio: se ofrece solo dentro de las dos carpetas en
// las que se sube a mano, y el documento queda en la carpeta desde la que se subió.
// Al subirlo se puede pedir la firma, que le llega a cada persona a Mis firmas.

import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const TIPOS = { OTRO: 'Documento General', PROCEDIMIENTO_TRABAJO: 'Procedimiento de Trabajo Seguro' };
const REGLAMENTO = { codigo: 'A', label: 'A', kit: [{ tipo: 'REGLAMENTO_INTERNO', plantilla: { fileKey: 'k', nombre: 'riohs.pdf', subidoEn: '2026-03-02T12:00:00Z' } }] };

const persona = (n, nombre, apellido, extra = {}) => ({
    personaId: `p-${n}`, tenantId: 't-1', rut: `1${n}.111.111-1`, nombre, apellido, cargo: 'CARPINTERO', estado: 'activo', habilitado: true, rol: 'trabajador', rolNombre: 'Persona trabajadora', rolTipo: 'trabajador',
    obraIds: ['o-1'], asignaciones: [{ obraId: 'o-1', cargos: ['CARPINTERO'], supervisorPersonaId: null }], ...extra,
});
const PERSONAS = [persona(1, 'Ana', 'Rojas'), persona(2, 'Beto', 'Díaz'), persona(3, 'Carla', 'Muñoz', { habilitado: false })];

async function preparar(page, { permisos = ['repositorio.ver', 'repositorio.subir'], documentos = [], avance = { cumplidos: 14, exigibles: 48, progreso: 38 }, fallan = 0, fallanFirmas = 0 } = {}) {
    const creados = [];
    // A quiénes se les pidió la firma, por documento.
    const pedidas = [];
    Object.defineProperty(creados, 'pedidas', { value: pedidas });
    let porFallar = fallan;
    let firmasPorFallar = fallanFirmas;
    const usuario = { personaId: 'p-1', tenantId: 't-1', nombre: 'Ana', apellidoPaterno: 'Rojas', rol: 'prevencionista', permisos, habilitado: true, passwordTemporal: false, pinConfigurado: true };
    await page.addInitScript((u) => {
        for (const [k, v] of Object.entries({ auth_token: 'token', session_id: 'sesion', sesionLocal: JSON.stringify(u), obraScope: 'obra', selectedObraId: 'o-1', tenant_id: 't-1' })) localStorage.setItem(k, v);
    }, usuario);
    await page.route(`${API}/**`, async (ruta) => {
        const pedido = ruta.request();
        const { pathname } = new URL(pedido.url());
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
        if (pedido.method() === 'OPTIONS') return ruta.fulfill({ status: 204, headers });
        const responder = (status, cuerpo) => ruta.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(cuerpo) });
        const json = (data) => responder(200, { success: true, data });
        if (pathname === '/auth/me') return json({ user: usuario, session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() } });
        if (pathname === '/ayuda/progreso') return json({ progreso: [], registrar: false });
        if (pathname === '/obras') return json([{ obraId: 'o-1', tenantId: 't-1', nombre: 'Obra de prueba', estado: 'activa' }]);
        if (pathname === '/tenants/t-1/cargos') return json({ cargos: [REGLAMENTO] });
        if (pathname === '/estructura/completitud') return avance ? json({ requisitos: [], bloques: [], resumen: avance }) : responder(500, { success: false, error: 'Error interno' });
        if (pathname === '/uploads/presigned-url') return json({ uploadUrl: `${API}/s3`, fileKey: 'k-1' });
        if (pathname === '/uploads/confirm') return json({ confirmed: true, documento: { url: 'k-1', nombre: 'a.pdf' } });
        if (pathname === '/documents' && pedido.method() === 'POST') {
            if (porFallar > 0) { porFallar -= 1; return responder(500, { success: false, error: 'Error interno' }); }
            creados.push(pedido.postDataJSON());
            return json({ ...creados.at(-1), documentId: `d-${creados.length}`, creatorName: 'Ana Rojas', createdAt: '2026-12-24T12:00:00Z', firmas: [], asignaciones: [] });
        }
        if (pathname === '/personas') return json({ total: PERSONAS.length, personas: PERSONAS });
        const asignar = pathname.match(/^\/documents\/([^/]+)\/assign$/);
        if (asignar) {
            if (firmasPorFallar > 0) { firmasPorFallar -= 1; return responder(500, { success: false, error: 'Error interno' }); }
            const { personaIds, notificar } = pedido.postDataJSON();
            pedidas.push({ id: asignar[1], personas: [...personaIds].sort(), notificar });
            return json({ recordados: 0, message: '', asignaciones: personaIds.map((personaId) => ({ personaId, estado: 'pendiente' })) });
        }
        if (pathname === '/documents') return json({ documents: documentos, types: TIPOS });
        if (pathname === '/signature-requests/pending/p-1') return json({ pendientes: [], total: 0 });
        if (pathname === '/signature-requests/history/p-1') return json({ historial: [], totalFirmas: 0, personaId: 'p-1' });
        return json([]);
    });
    await page.goto('/documents-repository');
    return creados;
}

const carpeta = (page, nombre) => page.getByRole('button', { name: new RegExp(`^${nombre}`) });
const botonSubir = (page) => page.locator('.repo-barra').getByRole('button', { name: 'Subir documento' });
const panel = (page) => page.getByRole('dialog', { name: 'Subir documento' });
const enviar = (page) => panel(page).getByRole('button', { name: 'Subir documento' }).click();
const archivo = (name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
const volver = (page) => page.getByRole('button', { name: 'Volver', exact: true }).click();

test('solo se ofrece dentro de Documentos de obra y Repositorio general, aunque estén vacías', async ({ page }) => {
    await preparar(page);
    for (const nombre of ['Documentos de obra', 'Repositorio general']) {
        await expect(carpeta(page, nombre)).toContainText('Sin documentos');
        await expect(botonSubir(page)).toHaveCount(0);
        await carpeta(page, nombre).click();
        await expect(page.getByText('Esta carpeta está vacía')).toBeVisible();
        await expect(botonSubir(page)).toBeVisible();
        await volver(page);
    }
    for (const nombre of ['Documentos de empresa', 'DS44']) {
        await carpeta(page, nombre).click();
        await expect(page.getByRole('button', { name: 'Volver', exact: true })).toBeVisible();
        await expect(botonSubir(page)).toHaveCount(0);
        await volver(page);
    }
});

test('el título viene del archivo, no pisa lo escrito, y el documento queda en su carpeta', async ({ page }) => {
    const creados = await preparar(page);
    await carpeta(page, 'Repositorio general').click();
    await botonSubir(page).click();
    await expect(panel(page)).toContainText('Repositorio general');
    const aviso = panel(page).getByRole('alert');
    await enviar(page);
    await expect(aviso).toHaveText('Selecciona el archivo.');

    const titulo = panel(page).getByLabel('Título');
    const elegir = (nombre) => panel(page).locator('input[type=file]').setInputFiles(archivo(nombre));
    await elegir('Plan_de_izaje.pdf');
    await expect(aviso).toHaveCount(0);
    await expect(titulo).toHaveValue('Plan de izaje');
    await elegir('Planos v2.pdf');
    await expect(titulo).toHaveValue('Planos v2');
    await titulo.fill('Planos de estructura');
    await elegir('otro.pdf');
    await expect(titulo).toHaveValue('Planos de estructura');

    await enviar(page);
    await expect(aviso).toHaveText('Elige el tipo de documento.');
    await panel(page).getByRole('button', { name: 'Tipo de documento' }).click();
    // Escape cierra el desplegable, no el panel con lo ya escrito.
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeVisible();
    await panel(page).getByRole('button', { name: 'Tipo de documento' }).click();
    await page.getByRole('option', { name: 'Documento General' }).click();
    await enviar(page);

    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Ver: Planos de estructura' })).toBeVisible();
    expect(creados).toEqual([expect.objectContaining({ tipo: 'OTRO', titulo: 'Planos de estructura', clasificacion: 'repositorio', obraId: 'o-1', archivoUrl: 'k-1', archivoNombre: 'otro.pdf' })]);
    await volver(page);
    await expect(carpeta(page, 'Repositorio general')).toContainText('1 documento');
    await expect(carpeta(page, 'Documentos de obra')).toContainText('Sin documentos');
});

test('si falla, el panel sigue abierto con lo escrito y se puede reintentar', async ({ page }) => {
    const creados = await preparar(page, { fallan: 1 });
    await carpeta(page, 'Documentos de obra').click();
    await botonSubir(page).click();
    await panel(page).locator('input[type=file]').setInputFiles(archivo('Acta.pdf'));
    await panel(page).getByRole('button', { name: 'Tipo de documento' }).click();
    await page.getByRole('option', { name: 'Documento General' }).click();
    await enviar(page);
    await expect(panel(page).getByRole('alert')).not.toBeEmpty();
    await expect(panel(page).getByLabel('Título')).toHaveValue('Acta');
    await enviar(page);
    await expect(panel(page)).toHaveCount(0);
    expect(creados).toEqual([expect.objectContaining({ clasificacion: 'obra' })]);
});

const llenar = async (page, nombre) => {
    await panel(page).locator('input[type=file]').setInputFiles(archivo(nombre));
    await panel(page).getByRole('button', { name: 'Tipo de documento' }).click();
    await page.getByRole('option', { name: 'Documento General' }).click();
};

test('con descripción y firmantes: se pide la firma a cada persona y la fila dice cuántas van', async ({ page }) => {
    const creados = await preparar(page);
    await carpeta(page, 'Repositorio general').click();
    await botonSubir(page).click();
    await llenar(page, 'Izaje.pdf');
    await panel(page).getByLabel('Descripción').fill('  Léelo antes de operar la grúa.  ');

    // Son opcionales, pero si se partió eligiendo falta terminar.
    await expect(panel(page).getByRole('region', { name: 'Firmantes' })).toContainText('Opcional');
    await panel(page).getByRole('radio', { name: 'Personas específicas' }).check();
    await enviar(page);
    await expect(panel(page).getByRole('alert')).toHaveText('Elige al menos a una persona.');
    expect(creados).toHaveLength(0);
    // Buscar a alguien y apretar Enter no envía el formulario.
    await panel(page).getByRole('searchbox').fill('Beto');
    await page.keyboard.press('Enter');
    await expect(panel(page)).toBeVisible();
    expect(creados).toHaveLength(0);
    await panel(page).getByRole('checkbox', { name: /Beto Díaz/ }).check();
    await panel(page).getByRole('searchbox').fill('');
    await expect(panel(page).getByRole('listitem').filter({ hasText: 'Carla Muñoz' })).toContainText('Sin enrolar');
    await panel(page).getByRole('checkbox', { name: /Carla Muñoz/ }).check();
    await expect(panel(page)).toContainText('Lo firman 2 personas');
    await enviar(page);

    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByText('Se pidió la firma a 2 personas')).toBeVisible();
    expect(creados).toEqual([expect.objectContaining({ titulo: 'Izaje', descripcion: 'Léelo antes de operar la grúa.' })]);
    expect(creados.pedidas).toEqual([{ id: 'd-1', personas: ['p-2', 'p-3'], notificar: true }]);
    const fila = page.locator('.repo-doc');
    await expect(fila).toContainText('Léelo antes de operar la grúa.');
    await expect(fila).toContainText('0 de 2 firmas');
});

test('si falla pedir las firmas, reintentar no sube el documento otra vez; y cerrar no lo pierde', async ({ page }) => {
    const creados = await preparar(page, { fallanFirmas: 2 });
    await carpeta(page, 'Documentos de obra').click();
    const subirConFirmas = async (nombre) => {
        await botonSubir(page).click();
        await llenar(page, nombre);
        await panel(page).getByRole('radio', { name: 'Toda la obra' }).check();
        await enviar(page);
        await expect(panel(page)).toContainText('quedó subido, pero sin sus firmantes');
        await expect(panel(page).getByLabel('Título')).toHaveCount(0);
    };
    await subirConFirmas('Acta.pdf');
    const pedir = panel(page).getByRole('button', { name: 'Pedir firmas' });
    await pedir.click();
    await expect(panel(page).getByRole('alert')).toBeVisible();
    await pedir.click();
    await expect(panel(page)).toHaveCount(0);
    expect(creados).toHaveLength(1);
    expect(creados.pedidas).toEqual([{ id: 'd-1', personas: ['p-1', 'p-2', 'p-3'], notificar: true }]);

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    const otros = await preparar(page, { fallanFirmas: 1 });
    await carpeta(page, 'Documentos de obra').click();
    await subirConFirmas('Minuta.pdf');
    await panel(page).getByRole('button', { name: 'Cerrar', exact: true }).last().click();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Ver: Minuta' })).toBeVisible();
    expect(otros).toHaveLength(1);
    expect(otros.pedidas).toEqual([]);
});

test('quien lo firma lo ve en Mis firmas con su descripción y su tipo, no como onboarding', async ({ page }) => {
    await preparar(page, { documentos: [{
        documentId: 'd-7', tipo: 'PROCEDIMIENTO_TRABAJO', tipoDescripcion: 'Procedimiento de Trabajo Seguro', titulo: 'Protocolo de izaje', descripcion: 'Léelo antes de operar la grúa.', clasificacion: 'repositorio',
        obraId: 'o-2', tenantId: 't-1', archivoUrl: 'k-1', archivoNombre: 'izaje.pdf', creatorName: 'Eva Soto', createdAt: '2026-12-24T12:00:00Z', firmas: [], asignaciones: [{ personaId: 'p-1', estado: 'pendiente' }],
    }] });
    await page.goto('/my-signatures');
    const tarjeta = page.locator('.msig-card:not([aria-hidden])');
    await expect(tarjeta).toContainText('Protocolo de izaje');
    await expect(tarjeta).toContainText('Léelo antes de operar la grúa.');
    await expect(tarjeta).toContainText('Procedimiento de Trabajo Seguro');
    await expect(tarjeta).not.toContainText('Onboarding');
});

test('sin permiso para subir, ni botón ni carpetas vacías', async ({ page }) => {
    await preparar(page, { permisos: ['repositorio.ver'], documentos: [{ documentId: 'd-9', tipo: 'OTRO', titulo: 'Planos', obraId: 'o-1', clasificacion: 'repositorio', s3Key: 'k', createdAt: '2026-11-10T12:00:00Z', firmas: [], asignaciones: [] }] });
    await expect(carpeta(page, 'Repositorio general')).toContainText('1 documento');
    await expect(carpeta(page, 'Documentos de obra')).toHaveCount(0);
    await carpeta(page, 'Repositorio general').click();
    await expect(page.getByRole('button', { name: 'Ver: Planos' })).toBeVisible();
    await expect(botonSubir(page)).toHaveCount(0);
});

test('el DS44 muestra el avance de la obra; si no se puede calcular, no inventa un cero', async ({ page }) => {
    await preparar(page);
    await expect(carpeta(page, 'DS44')).toContainText('38%');
    await expect(carpeta(page, 'DS44')).toContainText('14 de 48 completados');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await preparar(page, { avance: null });
    await expect(carpeta(page, 'Documentos de obra')).toBeVisible();
    await expect(page.locator('.repo-fuf-avance')).toHaveCount(0);
    await expect(carpeta(page, 'DS44')).not.toContainText('%');
});

test('Volver sale de cada carpeta, y desde una búsqueda deja en la carpeta en la que se estaba', async ({ page }) => {
    await preparar(page, { documentos: [{ documentId: 'd-9', tipo: 'OTRO', titulo: 'Planos', obraId: 'o-1', clasificacion: 'repositorio', s3Key: 'k', createdAt: '2026-11-10T12:00:00Z', firmas: [], asignaciones: [] }] });
    const atras = page.getByRole('button', { name: 'Volver', exact: true });
    const donde = (nombre) => expect(page.locator('.repo-donde').getByRole('heading')).toHaveText(nombre);
    await donde('Carpetas');
    await expect(atras).toHaveCount(0);
    await carpeta(page, 'Repositorio general').click();
    await donde('Repositorio general');
    await page.getByLabel('Buscar en todo el repositorio').fill('plan');
    await donde('Resultados de la búsqueda');
    await atras.click();
    await donde('Repositorio general');
    await atras.click();
    await donde('Carpetas');
    await expect(atras).toHaveCount(0);
});
