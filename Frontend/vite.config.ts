import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import borradoresRecorridos from './vite-borradores.ts'
import manualPendiente from './vite-manual-pendiente.ts'
import recursosPdfjs from './vite-pdfjs.ts'

/** Commit del build, para que un ticket diga contra qué versión se reportó. */
function commitDelBuild(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim()
  } catch {
    return ''
  }
}

function diasAccesoInicial(): number {
  const { diasVigencia } = JSON.parse(readFileSync(new URL('../Backend/lib/acceso-inicial.json', import.meta.url), 'utf8'))
  if (!Number.isInteger(diasVigencia) || diasVigencia < 1) throw new Error('Backend/lib/acceso-inicial.json: diasVigencia debe ser un entero positivo')
  return diasVigencia
}

// https://vite.dev/config/
export default defineConfig({
  define: {
    __COMMIT__: JSON.stringify(commitDelBuild()),
    __DIAS_ACCESO_INICIAL__: JSON.stringify(diasAccesoInicial()),
  },
  plugins: [
    react(),
    // Los recorridos en borrador quedan fuera del build de prod (D-33).
    borradoresRecorridos(),
    // También las páginas del manual pendientes de revisión normativa.
    manualPendiente(),
    // Decodificadores y fuentes que pide el visor de PDF.
    recursosPdfjs(),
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
        // Los recursos de PDF.js, igual: se piden solo si un documento los usa.
        globIgnores: ['manual-img/**', 'pdfjs-*/**'],
        // El bundle principal pasó los 2 MiB que Workbox precachea por
        // defecto. La app tiene modo offline real (firmas y sincronización),
        // así que dejarlo fuera del precaché rompería justo eso: se sube el
        // límite en vez de perder el chunk que sostiene la app sin red.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024
      }
    })
  ],
})
