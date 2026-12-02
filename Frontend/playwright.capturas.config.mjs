import { defineConfig, devices } from '@playwright/test';

const PUERTO = 5184;
const PUERTO_API = Number(process.env.DEMO_PUERTO || 3011);
const API = `http://localhost:${PUERTO_API}`;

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
        {
            command: 'node ../Backend/scripts/demo-capturas/servidor.js',
            env: { DEMO_PUERTO: String(PUERTO_API), CAPTURAS_PUERTO_FRONTEND: String(PUERTO) },
            url: `${API}/__demo/estado`,
            reuseExistingServer: false,
            timeout: 120000,
        },
        {
            command: `node ./node_modules/vite/bin/vite.js --port ${PUERTO} --strictPort`,
            env: { VITE_API_URL: API },
            url: `http://localhost:${PUERTO}/`,
            reuseExistingServer: false,
            timeout: 60000,
        },
    ],
});
