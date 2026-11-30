// Capturas del manual: la app real contra un backend en memoria con datos
// inventados. Ver docs/capturas-manual.md.

import { defineConfig, devices } from '@playwright/test';

const PUERTO = 5184;

export default defineConfig({
    testDir: 'tests/capturas',
    testMatch: '*.spec.mjs',
    outputDir: 'test-results/capturas-trazas',
    workers: 1,
    reporter: 'list',
    timeout: 60000,
    expect: { timeout: 12000 },
    use: {
        ...devices['Desktop Chrome'],
        channel: process.env.CAPTURAS_CANAL || undefined,
        baseURL: `http://localhost:${PUERTO}`,
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
        colorScheme: 'light',
        locale: 'es-CL',
        timezoneId: 'America/Santiago',
        serviceWorkers: 'block',
        actionTimeout: 12000,
    },
    webServer: [
        { command: 'node ../Backend/scripts/demo-capturas/servidor.js', url: 'http://localhost:3011/__demo/estado', reuseExistingServer: false, timeout: 120000 },
        {
            command: `node ./node_modules/vite/bin/vite.js --port ${PUERTO} --strictPort`,
            env: { VITE_API_URL: 'http://localhost:3011' },
            url: `http://localhost:${PUERTO}/`,
            reuseExistingServer: false,
            timeout: 60000,
        },
    ],
});
