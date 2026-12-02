import { execSync } from 'node:child_process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import borradoresRecorridos from './vite-borradores.ts'
import manualPendiente from './vite-manual-pendiente.ts'

/**
 * Commit del build, para que un ticket de soporte diga contra qué versión se
 * reportó la falla. Sin esto, "no puedo firmar" obliga a preguntar qué versión
 * tenía la persona, que es justo lo que el ticket viene a evitar.
 *
 * Si `git` no está disponible (un build desde un paquete sin repositorio), queda
 * vacío: no vale la pena romper el build por un dato de diagnóstico.
 */
function commitDelBuild(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim()
  } catch {
    return ''
  }
}

// https://vite.dev/config/
export default defineConfig({
  define: {
    __COMMIT__: JSON.stringify(commitDelBuild()),
  },
  plugins: [
    react(),
    // Los recorridos en borrador quedan fuera del build de prod (D-33).
    borradoresRecorridos(),
    // También las páginas del manual pendientes de revisión normativa.
    manualPendiente(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'apple-touch-icon.svg', 'pwa-192x192.svg', 'pwa-512x512.svg'],
      manifest: {
        name: 'Build & Serve',
        short_name: 'B&S',
        description: 'Aplicación para trabajadores de construcción',
        theme_color: '#1a1a2e',
        background_color: '#1a1a2e',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        icons: [
          {
            src: 'pwa-192x192.svg',
            sizes: '192x192',
            type: 'image/svg+xml'
          },
          {
            src: 'pwa-512x512.svg',
            sizes: '512x512',
            type: 'image/svg+xml'
          },
          {
            src: 'pwa-512x512.svg',
            sizes: '512x512',
            type: 'image/svg+xml',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // Las capturas del manual pesan varios MB y solo se ven al abrirlo, que
        // ya es un chunk aparte: precachearlas haría que cada instalación de la
        // app las descargue entera.
        globIgnores: ['manual-img/**'],
        // El bundle principal pasó los 2 MiB que Workbox precachea por
        // defecto. La app tiene modo offline real (firmas y sincronización),
        // así que dejarlo fuera del precaché rompería justo eso: se sube el
        // límite en vez de perder el chunk que sostiene la app sin red.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024
      }
    })
  ],
})
