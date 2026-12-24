// Mis firmas → Historial: el listado, el detalle y volver a ver lo que se firmó.

import { test, expect } from '@playwright/test';
import { jsPDF } from 'jspdf';

const PDF = (() => {
    const pdf = new jsPDF();
    for (let n = 1; n <= 12; n++) {
        if (n > 1) pdf.addPage();
        pdf.text(`Capítulo ${n}: uso de casco y arnés`, 20, 30);
    }
    return Buffer.from(pdf.output('arraybuffer'));
})();

const API = 'http://localhost:3001';
const YO = 'p-1';
const firma = (id, dia, extra = {}) => ({
    signatureId: id, token: `tk-${id}-9f3a7c21`, personaId: YO, workerNombre: 'María Soto Pérez', workerRut: '12.345.678-5', estado: 'valida',
    metodoValidacion: 'PIN', timestamp: `2026-${dia}T13:42:00.000Z`, createdAt: `2026-${dia}T13:42:00.000Z`, solicitanteNombre: 'Ana Rojas', ...extra,
});
const deReferencia = (referenciaTipo, referenciaId, requestTitulo, requestTipoLabel, requestTipo) => ({ referenciaTipo, referenciaId, requestTitulo, requestTipoLabel, requestTipo });
const adjunto = (n) => ({ nombre: `${n}.pdf`, url: `tenants/t-1/${n}.pdf`, tipo: 'application/pdf', 'tamaño': 1000 });
const HISTORIAL = [
    { firma: firma('doc', '12-19', deReferencia('document', 'd-1', 'Reglamento interno de orden, higiene y seguridad', 'Reglamento Interno', 'DOCUMENTO')), solicitud: null },
    { firma: firma('enc', '12-19', deReferencia('survey', 's-1', 'Clima de seguridad en la obra', 'Encuesta', 'ENCUESTA')), solicitud: null },
    { firma: firma('act', '12-03', deReferencia('activity', 'a-1', 'Trabajo en altura y uso de arnés', 'Charla Diaria de 5 Minutos', 'CHARLA_5MIN')), solicitud: null },
    {
        firma: firma('vieja', '11-20', {
            ...deReferencia('document', 'd-2', 'Procedimiento de excavación', 'Procedimiento de Trabajo', 'DOCUMENTO'), estado: 'superada',
            versionFirmada: { version: 1, s3Key: 'tenants/t-1/excavacion-v1.pdf', archivoNombre: 'excavacion-v1.pdf' },
        }), solicitud: null,
    },
    {
        firma: firma('varios', '11-04', { requestTitulo: 'Entrega de elementos de protección personal', requestTipo: 'ENTREGA_EPP', documentosFirmados: [adjunto('recibo-epp'), adjunto('ficha-arnes')] }),
        solicitud: { titulo: 'Entrega de EPP', trabajadores: [{ firmado: true }, { firmado: true }, { firmado: false }], documentos: [] },
    },
    {
        firma: firma('sin', '10-08', { requestTitulo: 'Inspección de andamios', requestTipo: 'INSPECCION', estado: 'disputada', disputaInfo: { motivo: 'No estuve en la obra ese día.' }, documentosFirmados: [] }),
        solicitud: { titulo: 'Inspección de andamios', descripcion: 'Revisión de los andamios del eje 4 antes del hormigonado.', trabajadores: [], documentos: [] },
    },
];

async function preparar(page, { permisos = ['actividades.ver'], historial = HISTORIAL, falla = [], archivo = PDF } = {}) {
    const pedidos = [];
    await page.addInitScript(() => {
        for (const [k, v] of Object.entries({ auth_token: 'token-de-prueba', session_id: 'sesion', obraScope: 'obra', selectedObraId: 'o-1', tenant_id: 't-1' })) localStorage.setItem(k, v);
    });
    await page.route(`${API}/**`, async (ruta) => {
        const pedido = ruta.request();
        const { pathname } = new URL(pedido.url());
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
        if (pedido.method() === 'OPTIONS') return ruta.fulfill({ status: 204, headers });
        const json = (data) => ruta.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
        pedidos.push(pathname === '/uploads/download-url' ? `archivo ${pedido.postDataJSON().fileKey}` : pathname);
        if (falla.includes(pathname)) return ruta.fulfill({ status: 404, headers, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Documento no encontrado' }) });
        if (pathname === '/auth/me') {
            return json({
                user: { personaId: YO, tenantId: 't-1', nombre: 'María', apellido: 'Soto', rol: 'trabajador', permisos, habilitado: true, passwordTemporal: false },
                session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() },
            });
        }
        if (pathname === '/ayuda/progreso') return json({ progreso: [], registrar: false });
        if (pathname === '/obras') return json({ total: 1, obras: [{ obraId: 'o-1', tenantId: 't-1', nombre: 'Edificio Norte', estado: 'activa' }] });
        if (pathname === `/signature-requests/history/${YO}`) return json({ historial, totalFirmas: historial.length, personaId: YO });
        if (pathname === `/signature-requests/pending/${YO}`) return json({ pendientes: [], total: 0 });
        if (pathname === '/documents/d-1') return json({ documentId: 'd-1', titulo: 'Reglamento', tipo: 'REGLAMENTO', tipoDescripcion: 'Reglamento Interno', fecha: '2026-11-13', version: 2, archivoNombre: 'reglamento-v2.pdf', s3Key: 'tenants/t-1/reglamento-v2.pdf', firmas: [{ personaId: YO }], asignaciones: [{ personaId: YO, estado: 'firmado' }] });
        if (pathname === '/documents/d-1/download-firmado') return json({ estado: 'listo', url: `${API}/firmado.pdf` });
        if (pathname === '/documents') return json({ documents: [], types: {} });
        if (pathname === '/uploads/download-url') return json({ downloadUrl: `${API}/s3/${pedido.postDataJSON().fileKey.split('/').pop()}` });
        if (pathname.endsWith('.pdf')) return ruta.fulfill({ status: 200, headers, contentType: 'application/pdf', body: archivo });
        if (pathname === '/surveys/s-1') return json({ surveyId: 's-1', titulo: 'Clima de seguridad en la obra', preguntas: [], recipients: [{ personaId: YO, nombre: 'María', estado: 'respondida', respondedAt: '2026-12-19T13:42:00.000Z' }], createdAt: '2026-12-10T12:00:00.000Z' });
        if (pathname === '/ausencias') return json({ ausencias: [] });
        if (pathname === '/personas') return json({ total: 0, personas: [] });
        if (pathname === '/activities') return json({ activities: [], types: {} });
        if (pathname === '/activities/a-1') {
            return json({
                activityId: 'a-1', tipo: 'CHARLA_5MIN', titulo: 'Trabajo en altura y uso de arnés', fecha: '2026-12-03', horaInicio: '08:00', relatorId: 'p-9', obraId: 'o-2', estado: 'completada',
                // A un trabajador, de los demás asistentes solo le llega el identificador.
                asistentes: [{ personaId: YO, nombre: 'María Soto Pérez', cargo: '', firma: { timestamp: '2026-12-03T11:05:00.000Z' } }, { personaId: 'p-7' }], asistentesRequeridos: [YO],
            });
        }
        return json([]);
    });
    return pedidos;
}

const abrirHistorial = async (page) => {
    await page.goto('/my-signatures');
    await page.getByRole('tab', { name: /Historial/ }).click();
    await expect(page.getByRole('heading', { name: 'Diciembre' })).toBeVisible();
};
const visor = (page) => page.locator('.dpv-modal');
/** El archivo que se está viendo: el mismo que se abre en otra pestaña. */
const abierto = (page) => visor(page).getByRole('link', { name: 'Abrir en otra pestaña' });
const hojas = (page) => visor(page).locator('.pdf-hoja');

test('las firmas van por mes; solo la excepción lleva su estado, y se filtran', async ({ page }) => {
    await preparar(page);
    await abrirHistorial(page);
    await expect(page.locator('.survey-tramo > h2')).toHaveText(['Diciembre', 'Noviembre', 'Octubre']);
    await expect(page.locator('.msig-estado')).toHaveText(['Versión anterior', 'Disputada']);
    await page.getByPlaceholder(/Buscar/).fill('excavación');
    await expect(page.locator('.msig-fila')).toHaveCount(1);
    await page.getByPlaceholder(/Buscar/).fill('nada de esto');
    await expect(page.getByText('Ninguna firma coincide con la búsqueda.')).toBeVisible();
});

test('un documento vigente se abre con su anexo de firmas, desde la fila y desde el detalle', async ({ page }) => {
    await preparar(page);
    await abrirHistorial(page);
    await page.getByRole('button', { name: /^Ver documento: Reglamento/ }).click();
    await expect(abierto(page)).toHaveAttribute('href', `${API}/firmado.pdf`);
    await expect(visor(page).getByRole('heading')).toHaveText('Reglamento interno de orden, higiene y seguridad');
    await page.keyboard.press('Escape');
    await expect(visor(page)).toHaveCount(0);

    await page.getByRole('button', { name: 'Reglamento interno de orden, higiene y seguridad', exact: true }).click();
    const detalle = page.locator('.df-modal');
    await expect(detalle).toContainText('María Soto Pérez');
    await expect(detalle).toContainText('19 de diciembre de 2026, 10:42');
    await detalle.getByRole('button', { name: 'Ver documento' }).click();
    await expect(hojas(page).first().locator('canvas')).toBeVisible();
    // Escape cierra el visor y deja el detalle.
    await page.keyboard.press('Escape');
    await expect(visor(page)).toHaveCount(0);
    await expect(detalle).toBeVisible();
});

test('de una versión anterior se abre el archivo que se firmó, no el vigente', async ({ page }) => {
    const pedidos = await preparar(page);
    await abrirHistorial(page);
    await page.getByRole('button', { name: /^Ver documento: Procedimiento/ }).click();
    await expect(abierto(page)).toHaveAttribute('href', /excavacion-v1\.pdf/);
    expect(pedidos).toContain('archivo tenants/t-1/excavacion-v1.pdf');
    expect(pedidos).not.toContain('/documents/d-2');
});

test('si no se sabe qué versión se firmó, no se ofrece otra', async ({ page }) => {
    const { versionFirmada: _, ...sinVersion } = HISTORIAL[3].firma;
    await preparar(page, { historial: [HISTORIAL[0], { firma: sinVersion, solicitud: null }] });
    await abrirHistorial(page);
    await expect(page.getByRole('button', { name: /^Ver documento/ })).toHaveCount(1);
    await page.getByRole('button', { name: 'Procedimiento de excavación' }).click();
    await expect(page.locator('.df-modal')).toContainText('no está disponible');
});

test('con varios adjuntos se elige en el detalle; sin nada que abrir, se lee la solicitud', async ({ page }) => {
    await preparar(page);
    await abrirHistorial(page);
    await page.getByRole('button', { name: /^Ver 2 documentos/ }).click();
    await page.locator('.df-modal').getByRole('button', { name: /ficha-arnes/ }).click();
    await expect(abierto(page)).toHaveAttribute('href', /ficha-arnes\.pdf/);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Inspección de andamios' }).click();
    await expect(page.locator('.df-modal')).toContainText('Revisión de los andamios del eje 4');
    await expect(page.locator('.df-modal')).toContainText('No estuve en la obra ese día.');
    await expect(page.locator('.df-modal').getByRole('button', { name: /^Ver/ })).toHaveCount(0);
});

test('una encuesta lleva a su detalle, y volver deja en el historial', async ({ page }) => {
    await preparar(page);
    await abrirHistorial(page);
    await page.getByRole('button', { name: /^Ver encuesta/ }).click();
    await expect(page).toHaveURL(/\/surveys\/s-1\?ver=mias$/);
    await expect(page.getByText(/Respondiste esta encuesta/)).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Diciembre' })).toBeVisible();
});

test('una actividad se abre en Actividades aunque sea de otra obra; sin permiso no se ofrece', async ({ page }) => {
    await preparar(page);
    await abrirHistorial(page);
    await page.getByRole('button', { name: /^Ver actividad/ }).click();
    const actividad = page.getByRole('dialog', { name: 'Trabajo en altura y uso de arnés' });
    await expect(actividad).toContainText('María Soto Pérez');
    await expect(actividad).toContainText('Participante');
    await expect(page).toHaveURL(/\/activities$/);

    await page.unrouteAll();
    await preparar(page, { permisos: [] });
    await abrirHistorial(page);
    await expect(page.getByRole('button', { name: /^Ver actividad/ })).toHaveCount(0);
});

test('si el documento no se puede abrir, se dice y el visor no queda cargando', async ({ page }) => {
    await preparar(page, { falla: ['/documents/d-1'] });
    await abrirHistorial(page);
    await page.getByRole('button', { name: /^Ver documento: Reglamento/ }).click();
    await expect(page.getByText('Documento no encontrado')).toBeVisible();
    await expect(visor(page)).toHaveCount(0);
});

const abrirReglamento = async (page) => {
    await abrirHistorial(page);
    await page.getByRole('button', { name: /^Ver documento: Reglamento/ }).click();
};

test('el visor: los datos en una línea, las hojas a medida que se leen, el tamaño y el texto que se copia', async ({ page }) => {
    await preparar(page);
    await abrirReglamento(page);
    // La fecha del documento es la que se escribió, no la del día anterior.
    await expect(visor(page).locator('.modal-subtitle')).toHaveText(/Reglamento Interno.*Versión 2.*13 nov 2026.*Firmas 1 de 1/);
    await expect(hojas(page)).toHaveCount(12);
    await expect(hojas(page).first().locator('canvas')).toBeVisible();
    await expect(hojas(page).nth(9).locator('canvas')).toHaveCount(0);

    const control = visor(page).getByRole('group', { name: 'Página y tamaño' });
    await expect(control).toContainText('1 de 12');
    await hojas(page).nth(9).scrollIntoViewIfNeeded();
    await expect(hojas(page).nth(9).locator('canvas')).toBeVisible();
    await expect(control).toContainText(/(9|10) de 12/);
    await expect(hojas(page).first().locator('canvas')).toHaveCount(0);

    const ancho = () => hojas(page).nth(9).evaluate((el) => el.offsetWidth);
    const antes = await ancho();
    await control.getByRole('button', { name: 'Acercar' }).click();
    await expect.poll(ancho).toBeGreaterThan(antes * 1.2);
    await expect(control).toContainText(/(9|10) de 12/);
    await control.getByRole('button', { name: /Volver a 100%/ }).click();
    await expect.poll(ancho).toBe(antes);

    // El texto calza con el dibujo: empieza a 20 de los 210 mm de la hoja.
    const texto = hojas(page).nth(9).getByText('Capítulo 10: uso de casco y arnés');
    const [letra, hoja] = [await texto.boundingBox(), await hojas(page).nth(9).boundingBox()];
    expect(Math.abs((letra.x - hoja.x) / hoja.width - 20 / 210)).toBeLessThan(0.01);
});

// Una hoja en blanco y negro como las de un escáner (CCITT), con un rectángulo negro arriba.
const ESCANEADO = Buffer.from('JVBERi0xLjQKJSBjcmVhdGVkIGJ5IFBpbGxvdyAxMC4yLjAgUERGIGRyaXZlcgo0IDAgb2JqPDwKL1R5cGUgL0NhdGFsb2cKL1BhZ2VzIDUgMCBSCj4+ZW5kb2JqCjUgMCBvYmo8PAovVHlwZSAvUGFnZXMKL0NvdW50IDEKL0tpZHMgWyAyIDAgUiBdCj4+ZW5kb2JqCjEgMCBvYmo8PAovVHlwZSAvWE9iamVjdAovU3VidHlwZSAvSW1hZ2UKL1dpZHRoIDQwMAovSGVpZ2h0IDU2MAovRmlsdGVyIFsgL0NDSVRURmF4RGVjb2RlIF0KL0RlY29kZVBhcm1zIFsgPDwKL0sgLTEKL0JsYWNrSXMxIHRydWUKL0NvbHVtbnMgNDAwCi9Sb3dzIDU2MAo+PiBdCi9CaXRzUGVyQ29tcG9uZW50IDEKL0NvbG9yU3BhY2UgL0RldmljZUdyYXkKL0xlbmd0aCAzMjYKPj5zdHJlYW0KJqBoC////////////////////yBY3V////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////4//////////////////////////////////////////////////////////////////////////////////////wAQAQAJAAABAwABAAAAkAEAAAEBAwABAAAAMAIAAAIBAwABAAAAAQAAAAMBAwABAAAABAAAAAYBAwABAAAAAQAAABEBBAABAAAACAAAABYBAwABAAAAMAIAABcBBAABAAAA0wAAABwBAwABAAAAAQAAAAAAAAAKZW5kc3RyZWFtCmVuZG9iagoyIDAgb2JqPDwKL1Jlc291cmNlcyA8PAovUHJvY1NldCBbIC9QREYgL0ltYWdlQiBdCi9YT2JqZWN0IDw8Ci9pbWFnZSAxIDAgUgo+Pgo+PgovTWVkaWFCb3ggWyAwIDAgNDAwLjAgNTYwLjAgXQovQ29udGVudHMgMyAwIFIKL1R5cGUgL1BhZ2UKL1BhcmVudCA1IDAgUgo+PmVuZG9iagozIDAgb2JqPDwKL0xlbmd0aCA0Nwo+PnN0cmVhbQpxIDQwMC4wMDAwMDAgMCAwIDU2MC4wMDAwMDAgMCAwIGNtIC9pbWFnZSBEbyBRCgplbmRzdHJlYW0KZW5kb2JqCjYgMCBvYmo8PAovQ3JlYXRpb25EYXRlIChEOjIwMjYxMjI0MDM0MTU4WikKL01vZERhdGUgKEQ6MjAyNjEyMjQwMzQxNThaKQo+PmVuZG9iagp4cmVmCjAgNwowMDAwMDAwMDAwIDY1NTM2IGYgCjAwMDAwMDAxNTEgMDAwMDAgbiAKMDAwMDAwMDcxOSAwMDAwMCBuIAowMDAwMDAwODgxIDAwMDAwIG4gCjAwMDAwMDAwNDcgMDAwMDAgbiAKMDAwMDAwMDA5NCAwMDAwMCBuIAowMDAwMDAwOTc2IDAwMDAwIG4gCnRyYWlsZXIKPDwKL1Jvb3QgNCAwIFIKL1NpemUgNwovSW5mbyA2IDAgUgo+PgpzdGFydHhyZWYKMTA1OAolJUVPRg==', 'base64');
const negroEnHoja = (page) => hojas(page).first().locator('canvas').evaluate((c) => c.getContext('2d').getImageData(c.width / 2, c.height * 0.3, 1, 1).data[0] < 60);

test('un documento escaneado se ve, también donde la CSP no deja usar WebAssembly', async ({ page }) => {
    await preparar(page, { archivo: ESCANEADO });
    await page.route('**/pdfjs-*/wasm/*.wasm', (ruta) => ruta.abort());
    await abrirReglamento(page);
    await expect.poll(() => negroEnHoja(page)).toBe(true);
    // Con una sola página, no se cuentan.
    await expect(visor(page).locator('.pdf-control')).not.toContainText('de 1');
});

test('si PDF.js no puede con el archivo, queda el visor del navegador', async ({ page }) => {
    await preparar(page, { archivo: Buffer.from('no es un pdf') });
    await abrirReglamento(page);
    await expect(visor(page).locator('iframe')).toHaveAttribute('src', `${API}/firmado.pdf`);
});
