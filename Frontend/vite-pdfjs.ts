// Lo que PDF.js pide aparte, según el documento que se abre: los decodificadores
// de escaneos (JBIG2 y JPEG 2000), las fuentes estándar que un PDF puede no
// traer (entre ellas las de los vistos y casillas) y los mapas de caracteres.
// Sin ellos, una página escaneada sale en blanco.
//
// PDF.js los busca por su nombre dentro de una carpeta, así que no pueden pasar
// por el bundle, que les cambia el nombre. La carpeta lleva la versión: al
// actualizar PDF.js no se mezclan con los que el navegador tenga guardados.

import type { Plugin } from 'vite';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const paquete = createRequire(import.meta.url).resolve('pdfjs-dist/package.json');
const RAIZ = dirname(paquete);
const CARPETAS = ['wasm', 'standard_fonts', 'cmaps'];
const { version } = JSON.parse(readFileSync(paquete, 'utf8')) as { version: string };

/** La misma carpeta que arma `VisorPdf` con la versión que exporta PDF.js. */
export const CARPETA_PDFJS = `pdfjs-${version}`;

const TIPOS: Record<string, string> = { js: 'text/javascript', wasm: 'application/wasm' };

export default function recursosPdfjs(): Plugin {
    return {
        name: 'recursos-pdfjs',
        configureServer(server) {
            server.middlewares.use(`/${CARPETA_PDFJS}`, (pedido, respuesta, seguir) => {
                const [, carpeta, archivo] = (pedido.url ?? '').split('?')[0].split('/');
                const ruta = join(RAIZ, carpeta ?? '', archivo ?? '');
                if (!CARPETAS.includes(carpeta) || !archivo || archivo.includes('..') || !existsSync(ruta)) return seguir();
                respuesta.setHeader('Content-Type', TIPOS[archivo.split('.').pop() ?? ''] ?? 'application/octet-stream');
                respuesta.end(readFileSync(ruta));
            });
        },
        generateBundle() {
            for (const carpeta of CARPETAS) {
                for (const archivo of readdirSync(join(RAIZ, carpeta))) {
                    this.emitFile({ type: 'asset', fileName: `${CARPETA_PDFJS}/${carpeta}/${archivo}`, source: readFileSync(join(RAIZ, carpeta, archivo)) });
                }
            }
        },
    };
}
