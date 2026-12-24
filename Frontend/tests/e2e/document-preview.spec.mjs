import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';

const API = 'http://localhost:3001';
const FILES = 'https://files.invalid';

function spreadsheet() {
    const costs = XLSX.utils.aoa_to_sheet([['Matriz de costos', null, null], ['Partida', 'Costo', 'Observación'], ['Andamios', 1234567, '<img src=x onerror="window.xss=1">']]);
    costs['!merges'] = [XLSX.utils.decode_range('A1:C1')];
    costs.B3.z = '#,##0';
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, costs, 'Costos');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Casco']]), 'EPP');
    return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

function word() {
    const zip = new JSZip();
    const rels = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const pkg = 'http://schemas.openxmlformats.org/package/2006';
    zip.file('[Content_Types].xml', `<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file('_rels/.rels', `<Relationships xmlns="${pkg}/relationships"><Relationship Id="r1" Type="${rels}/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file('word/_rels/document.xml.rels', `<Relationships xmlns="${pkg}/relationships"><Relationship Id="bad" Type="${rels}/hyperlink" Target="javascript:window.xss=1" TargetMode="External"/><Relationship Id="ok" Type="${rels}/hyperlink" Target="https://example.com/" TargetMode="External"/></Relationships>`);
    const link = (id, text) => `<w:p><w:hyperlink r:id="${id}"><w:r><w:t>${text}</w:t></w:r></w:hyperlink></w:p>`;
    zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${rels}"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Procedimiento de trabajo en altura</w:t></w:r></w:p>${link('bad', 'Enlace malicioso')}${link('ok', 'Enlace normal')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`);
    return zip.generateAsync({ type: 'nodebuffer' });
}

async function openPreview(page, name, body) {
    const user = {
        personaId: 'p-1', tenantId: 't-1', nombre: 'Ana', apellidoPaterno: 'Rojas', rol: 'prevencionista',
        permisos: ['repositorio.ver'], habilitado: true, passwordTemporal: false, pinConfigurado: true,
    };
    await page.addInitScript((u) => {
        localStorage.setItem('auth_token', 'token-de-prueba');
        localStorage.setItem('session_id', 'sesion-de-prueba');
        localStorage.setItem('sesionLocal', JSON.stringify(u));
        localStorage.setItem('obraScope', 'obra');
        localStorage.setItem('selectedObraId', 'o-1');
    }, user);
    await page.route(`${FILES}/**`, (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body }));
    await page.route(`${API}/**`, (route) => {
        const { pathname } = new URL(route.request().url());
        const json = (data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
        if (pathname === '/auth/me') return json({ user, session: { expiresAt: new Date(Date.now() + 3600e3).toISOString() } });
        if (pathname === '/obras') return json([{ obraId: 'o-1', tenantId: 't-1', nombre: 'Obra de prueba', estado: 'activa' }]);
        if (pathname === '/documents') {
            return json({ types: {}, documents: [{ documentId: 'd-1', tenantId: 't-1', obraId: 'o-1', tipo: 'OTRO', titulo: 'Archivo de prueba', archivoNombre: name, s3Key: `tenants/t-1/documentos/${name}`, createdAt: '2026-11-10T12:00:00Z', asignaciones: [], firmas: [] }] });
        }
        if (pathname.startsWith('/uploads')) return json({ downloadUrl: `${FILES}/${name}?firma=1` });
        return json([]);
    });
    await page.goto('/documents-repository');
    await page.getByPlaceholder('Buscar en todo el repositorio…').fill('prueba');
    await page.getByRole('button', { name: 'Archivo de prueba', exact: true }).click();
}

test('an Excel file is shown as a table, with its sheets', async ({ page }, info) => {
    await openPreview(page, 'matriz.xlsx', spreadsheet());
    const sheet = page.getByRole('region', { name: 'Hoja Costos' });
    await expect(sheet.getByRole('cell', { name: 'Matriz de costos' })).toHaveAttribute('colspan', '3');
    await expect(sheet.getByRole('cell', { name: '1.234.567' })).toBeVisible();
    await expect(sheet.getByText('<img src=x')).toBeVisible();
    await page.screenshot({ path: info.outputPath('excel.png') });
    await page.getByRole('button', { name: 'EPP' }).click();
    await expect(page.getByRole('region', { name: 'Hoja EPP' }).getByRole('cell', { name: 'Casco' })).toBeVisible();
    expect(await page.evaluate(() => window.xss)).toBeUndefined();
});

for (const width of [1280, 360]) {
    test(`a Word file fits at ${width} px and drops unsafe links`, async ({ page }, info) => {
        await page.setViewportSize({ width, height: 800 });
        await openPreview(page, 'procedimiento.docx', await word());
        const viewer = page.getByRole('region', { name: 'Contenido del documento' });
        await expect(viewer.getByText('Procedimiento de trabajo en altura')).toBeVisible();
        await expect(viewer.locator('a', { hasText: 'Enlace normal' })).toHaveAttribute('rel', 'noopener noreferrer');
        await expect(viewer.locator('a', { hasText: 'Enlace malicioso' })).not.toHaveAttribute('href');
        await expect.poll(() => viewer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await page.screenshot({ path: info.outputPath('word.png') });
    });
}

test('a damaged file explains the problem', async ({ page }) => {
    await openPreview(page, 'roto.docx', Buffer.from('no es un documento'));
    await expect(page.getByRole('alert')).toContainText('No se pudo mostrar el documento');
    await expect(page.locator('.dpv-acciones').getByRole('button', { name: 'Descargar' })).toBeVisible();
});
