import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

const DIAS = JSON.parse(readFileSync(new URL('../../../Backend/lib/acceso-inicial.json', import.meta.url), 'utf8')).diasVigencia;

test.use({ baseURL: 'http://localhost:5182' });

test('el manual dice el plazo de la contraseña inicial y no muestra el marcador', async ({ page }) => {
    for (const [ruta, frase] of [
        ['/manual/empezar/ingresar', `durante ${DIAS} días desde que te registran`],
        ['/manual/empresa/personas', `como contraseña, durante ${DIAS} días`],
        ['/manual/roles/trabajador', `(sirve ${DIAS} días)`],
    ]) {
        await page.goto(ruta);
        await expect(page.getByRole('main')).toContainText(frase);
        await expect(page.getByRole('main')).not.toContainText('{{');
    }
});
