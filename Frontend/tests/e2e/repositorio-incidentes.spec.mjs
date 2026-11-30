import { test, expect } from '@playwright/test';

const API = 'http://localhost:3001';
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
const OBRA = { obraId: 'o-1', tenantId: 't-1', nombre: 'Obra de prueba', estado: 'activa' };

const caso = (incidentId, extra) => ({
    incidentId, tipo: 'accidente', clasificacion: 'incidente', gravedad: 'leve', fecha: '2026-11-10', hora: '10:00', createdAt: null,
    anonimizadoEl: null, estado: 'abierto', clasificado: true, avance: { cumplidos: 1, total: 3, porcentaje: 33 },
    requeridos: [], informeInvestigacion: false, ...extra,
});

const CASOS = [
    caso('i-cerrado', { estado: 'cerrado', fecha: '2026-11-28' }),
    caso('i-abierto', {}),
    caso('i-hallazgo', { tipo: 'condicion_subestandar', clasificacion: 'hallazgo', gravedad: null, fecha: '2026-11-20', avance: { cumplidos: 0, total: 0, porcentaje: 100 } }),
    caso('i-anonimo', { anonimizadoEl: '2040-01-01T00:00:00.000Z', estado: 'cerrado', fecha: '2025-01-01' }),
];

const PAPEL = {
    papelId: 'papel-1', tipo: 'diat', nombreArchivo: 'diat.pdf', tipoMime: 'application/pdf', subidoPor: null,
    subidoEn: '2026-11-11T12:00:00.000Z', fechaDocumento: null, tamano: 1000, contieneSalud: true,
};

async function preparar(page, { permisos = ['repositorio.ver', 'incidentes.historial'], tema = 'light', esperaDeCasos = null } = {}) {
    const llamadas = [];
    const usuario = {
        personaId: 'p-1', tenantId: 't-1', nombre: 'Ana', apellidoPaterno: 'Rojas', rol: 'prevencionista',
        permisos, habilitado: true, passwordTemporal: false, pinConfigurado: true,
    };
    await page.addInitScript(([u, t]) => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('sesionLocal', JSON.stringify(u));
        localStorage.setItem('obraScope', 'obra');
        localStorage.setItem('selectedObraId', 'o-1');
        localStorage.setItem('theme', t);
    }, [usuario, tema]);
    await page.route(`${API}/**`, async (ruta) => {
        const { pathname } = new URL(ruta.request().url());
        const json = (data) => ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
        llamadas.push(pathname);
        if (pathname === '/auth/me') return json({ user: usuario, session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() } });
        if (pathname === '/obras') return json([OBRA]);
        if (pathname === '/documents') return json({ documents: [], types: {} });
        if (pathname === '/incidents/casos-resumen') {
            await esperaDeCasos;
            return json(CASOS);
        }
        if (pathname === '/incidents/i-abierto/documents') {
            return json({
                archivos: [
                    PAPEL,
                    { ...PAPEL, papelId: 'papel-2', tipo: 'otro', contieneSalud: false, anulado: { anuladoEn: '2026-11-12T12:00:00.000Z', anuladoPor: 'p-1', motivo: 'Archivo equivocado' } },
                    { ...PAPEL, papelId: 'informe-firmado', tipo: 'informe_investigacion', nombreArchivo: 'Informe firmado desde la obra', firmado: true, tamano: null },
                ],
                fotos: [{ url: PIXEL }, { url: null }],
                requeridos: [], avance: { cumplidos: 1, total: 3, porcentaje: 33 },
            });
        }
        if (pathname === '/incidents/i-abierto/documents/papel-1/enlace') return json({ url: `${API}/archivo` });
        return json([]);
    });
    return llamadas;
}

const carpeta = (page) => page.getByRole('button', { name: /Incidentes y hallazgos/ });
const casos = (page) => page.locator('.repo-caso-cabecera');
const deCasos = (llamadas) => llamadas.filter((r) => /^\/incidents\/[^/]+\/documents$/.test(r));

test('la carpeta ordena los casos y pide los documentos de un caso solo al desplegarlo', async ({ page }) => {
    const llamadas = await preparar(page);
    await page.goto('/documents-repository');
    await expect(carpeta(page)).toContainText('4 casos');
    await carpeta(page).click();

    await expect(casos(page)).toHaveCount(4);
    await expect(casos(page).nth(0)).toContainText('Hallazgo');
    await expect(casos(page).nth(1)).toContainText('Abierto');
    await expect(casos(page).nth(2)).toContainText('Cerrado');
    await expect(casos(page).nth(3)).toContainText('Anonimizado');
    expect(deCasos(llamadas)).toEqual([]);

    await casos(page).nth(1).click();
    await expect(page.getByText('Informe firmado desde la obra')).toBeVisible();
    await expect(page.getByText('Anulado', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Anular' })).toHaveCount(0);
    expect([...new Set(deCasos(llamadas))]).toEqual(['/incidents/i-abierto/documents']);
    expect(llamadas.filter((r) => r.startsWith('/uploads') || r.includes('/enlace'))).toEqual([]);

    await page.getByRole('button', { name: 'Descargar' }).first().click();
    await expect.poll(() => llamadas.includes('/incidents/i-abierto/documents/papel-1/enlace')).toBe(true);
    await page.waitForURL(`${API}/archivo`);

    await page.goto('/documents-repository');
    await carpeta(page).click();
    await casos(page).nth(1).click();
    await page.getByRole('button', { name: 'Ver foto 1 del caso' }).click();
    await expect(page.getByRole('dialog', { name: 'Foto 1 del caso' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cerrar imagen' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Foto 1 del caso' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Ver foto 1 del caso' })).toBeFocused();

    await page.getByRole('radio', { name: /Hallazgos/ }).click();
    await expect(casos(page)).toHaveCount(1);
});

test('un caso anonimizado no pide documentos y el buscador encuentra casos', async ({ page }) => {
    const llamadas = await preparar(page);
    await page.goto('/documents-repository');
    await carpeta(page).click();
    await casos(page).nth(3).click();
    await expect(page.getByText(/No tiene documentos para mostrar aquí/)).toBeVisible();
    expect(deCasos(llamadas)).toEqual([]);

    await page.getByPlaceholder('Buscar en todo el repositorio…').fill('condicion');
    await expect(casos(page)).toHaveCount(1);
    await expect(page.getByText('Sin resultados')).toHaveCount(0);
});

test('al buscar mientras cargan los casos muestra la carga y no «Sin resultados»', async ({ page }) => {
    let soltar;
    await preparar(page, { esperaDeCasos: new Promise((r) => { soltar = r; }) });
    await page.goto('/documents-repository');
    await expect(carpeta(page)).toContainText('Cargando…');
    await page.getByPlaceholder('Buscar en todo el repositorio…').fill('condicion');
    await expect(page.getByText('Buscando en los casos…')).toBeVisible();
    await expect(page.getByText('Sin resultados')).toHaveCount(0);
    soltar();
    await expect(casos(page)).toHaveCount(1);
    await expect(page.getByText('Buscando en los casos…')).toHaveCount(0);
});

test('sin incidentes.historial no hay carpeta ni se piden casos', async ({ page }) => {
    const llamadas = await preparar(page, { permisos: ['repositorio.ver'] });
    await page.goto('/documents-repository');
    await expect(page.getByText('DS44 · Cumplimiento')).toBeVisible();
    await expect(carpeta(page)).toHaveCount(0);
    expect(llamadas.filter((r) => r.startsWith('/incidents'))).toEqual([]);
});

for (const tema of ['light', 'dark']) {
    test(`en el teléfono la carpeta no se desborda (${tema})`, async ({ page }, info) => {
        await page.setViewportSize({ width: 360, height: 780 });
        await preparar(page, { tema });
        await page.goto('/documents-repository');
        await expect(carpeta(page)).toContainText('4 casos');
        const sobra = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        const enLaRaiz = await sobra();
        await carpeta(page).click();
        await casos(page).nth(1).click();
        await expect(page.getByText('Informe firmado desde la obra')).toBeVisible();
        expect(await sobra()).toBeLessThanOrEqual(enLaRaiz);
        await page.screenshot({ path: info.outputPath(`carpeta-${tema}.png`), fullPage: true });
    });
}
