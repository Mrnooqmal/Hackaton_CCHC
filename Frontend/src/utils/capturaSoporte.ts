/**
 * La captura que se adjunta a un ticket de soporte.
 *
 * Vive fuera del formulario porque la imagen puede entrar por tres puertas
 * —pegar con Ctrl+V, arrastrar al recuadro o elegir el archivo— y las tres
 * tienen que validar lo mismo. Con la regla escrita en cada manejador, una
 * puerta se queda atrás en el primer cambio.
 *
 * El servidor valida de nuevo: esto es para no gastar una subida en vano y para
 * poder decir qué pasa en vez de un error genérico de S3.
 */

/** Lo que el formulario acepta como captura. El servidor valida lo mismo. */
export const TIPOS_CAPTURA = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const MAX_CAPTURA = 10 * 1024 * 1024;

/** Qué tiene de malo este archivo, o `null` si sirve. */
export function problemaDeCaptura(archivo: File | null | undefined): string | null {
    if (!archivo) return 'No se pudo leer la imagen. Intenta de nuevo.';
    if (!TIPOS_CAPTURA.includes(archivo.type)) {
        return 'La captura tiene que ser una imagen (PNG, JPG, WEBP o GIF).';
    }
    if (archivo.size > MAX_CAPTURA) {
        return 'La captura pesa más de 10 MB. Recórtala o baja la calidad.';
    }
    // Un archivo de cero bytes pasa el tipo y el tamaño, y S3 lo acepta: la
    // captura rota se descubriría recién al abrir el ticket en la consola.
    if (archivo.size === 0) return 'La imagen llegó vacía. Vuelve a adjuntarla.';
    return null;
}

/**
 * La primera imagen de lo que traiga el portapapeles o el arrastre.
 *
 * Al pegar una captura, el portapapeles suele traer además una versión en texto
 * o en HTML; al arrastrar desde el escritorio pueden venir varios archivos. Se
 * toma la primera imagen y se ignora el resto: el ticket lleva una sola.
 */
export function imagenDe(archivos: ArrayLike<File> | null | undefined): File | null {
    return Array.from(archivos || []).find((f) => f?.type?.startsWith('image/')) || null;
}
