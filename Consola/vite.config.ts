import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// La consola es un sitio estático: no habla con las tablas de la aplicación.
// Lee dos archivos JSON de su propio origen. Ver docs/consola-app.md.
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', sourcemap: false },
  server: { fs: { allow: ['.', '../Frontend/src'] } },
})
