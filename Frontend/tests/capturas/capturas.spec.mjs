// Genera las imágenes de catalogo.mjs. Ver docs/capturas-manual.md.

import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAPTURAS } from './catalogo.mjs';
import { RECORRIDOS } from '../../src/ayuda/recorridos.ts';

const RAIZ = fileURLToPath(new URL('../..', import.meta.url));
const DESTINO = process.env.CAPTURAS_PUBLICAR ? join(RAIZ, 'public', 'manual-img') : join(RAIZ, 'test-results', 'capturas');
const API = 'http://localhost:3011';

let estado;
const sesiones = {};

test.beforeAll(async ({ request }) => {
    await expect.poll(async () => {
        estado = await (await request.get(`${API}/__demo/estado`)).json();
        return Boolean(estado);
    }, { timeout: 120000 }).toBe(true);
});

async function sesionDe(request, clave) {
    if (clave === 'temporal') return estado.temporal;
    if (sesiones[clave]) return sesiones[clave];
    const r = await (await request.post(`${API}/auth/login`, { data: { rut: estado.personas[clave].rut, password: estado.password } })).json();
    let token = r.data?.token;
    if (!token) {
        const s = await (await request.post(`${API}/auth/select-tenant`, { data: { selectionToken: r.data.selectionToken, tenantId: estado.tenantId } })).json();
        token = s.data.token;
    }
    sesiones[clave] = token;
    return token;
}

// El que completa el enrolamiento cambia a la persona: va al final.
for (const c of [...CAPTURAS].sort((a, b) => Number(Boolean(a.ultima)) - Number(Boolean(b.ultima)))) {
    test(c.archivo, async ({ page, request }) => {
        const errores = [];
        page.on('pageerror', (e) => errores.push(e.message));
        const token = c.quien ? await sesionDe(request, c.quien) : null;
        const ambito = c.ambito === undefined ? 'obra' : c.ambito;
        await page.addInitScript((d) => {
            if (!d.token) return;
            localStorage.setItem('auth_token', d.token);
            localStorage.setItem('session_id', d.token);
            localStorage.setItem('tenant_id', d.tenantId);
            localStorage.setItem('theme', 'light');
            if (d.ambito) localStorage.setItem('obraScope', d.ambito);
            if (d.ambito === 'obra') localStorage.setItem('selectedObraId', d.obraId);
        }, { token, ambito, tenantId: estado.tenantId, obraId: estado.obras.lilas });
        // Sin recorridos guiados encima de la captura y sin salir del equipo.
        const progreso = RECORRIDOS.map((d) => ({ recorridoId: d.id, version: d.version, estado: 'completado', ultimoPaso: d.pasos.length, cierres: 0, actualizadoEn: new Date().toISOString() }));
        await page.route(`${API}/ayuda/progreso**`, (ruta) => ruta.fulfill({ json: { success: true, data: ruta.request().method() === 'GET' ? { progreso, registrar: false } : {} } }));
        await page.route(/^https?:\/\/(?!localhost[:/]|fonts\.googleapis\.com|fonts\.gstatic\.com)/, (ruta) => ruta.abort());

        await page.goto(typeof c.ruta === 'function' ? c.ruta(estado) : c.ruta);
        await page.waitForLoadState('networkidle');
        if (c.pasos) await c.pasos(page, estado);
        await expect(page.getByText(c.ver).first()).toBeVisible();
        await page.waitForLoadState('networkidle');
        await page.evaluate(() => document.fonts.ready);
        if (c.marcar) {
            const marca = c.marcar(page).first();
            await expect(marca).toBeVisible();
            // El círculo va suelto sobre la página: así ningún contenedor lo recorta.
            await page.waitForTimeout(400);
            await marca.evaluate((el) => {
                const b = el.getBoundingClientRect();
                const c = document.createElement('div');
                c.style.cssText = `position:fixed;left:${b.left - 8}px;top:${b.top - 8}px;width:${b.width + 16}px;height:${b.height + 16}px;border:3px solid #e11d48;border-radius:16px;box-sizing:border-box;pointer-events:none;z-index:2147483647`;
                document.body.appendChild(c);
            });
        }
        await page.waitForTimeout(400);
        await page.screenshot({ path: join(DESTINO, `${c.archivo}.png`), animations: 'disabled', caret: 'hide' });
        expect(errores).toEqual([]);
    });
}
