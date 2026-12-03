/**
 * Búsqueda de requisitos del DS 44. Ver docs/ds44-buscador.md.
 *
 * Existe porque el módulo está partido en cuatro fases y catorce temas, y para
 * encontrar algo había que saber en qué fase vivía. Lo que la persona sabe es
 * la palabra —«extintor», «comité paritario»—, no si eso es Hacer o Verificar.
 */

/**
 * Sin tildes y en minúsculas.
 *
 * No es cosmético: nadie escribe «Comité» con tilde en un teléfono en obra, y
 * sin esto «comite paritario» no encontraría nada.
 */
export const normalizar = (s: unknown): string => String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/**
 * Lo que un requisito aporta a la búsqueda.
 *
 * El catálogo del FUF llega por parámetro y no se importa acá: así esta
 * utilidad no depende de nada y se puede probar sola.
 */
export interface Buscable {
    item: number | null;
    titulo?: string | null;
    ambito?: string | null;
    detalle?: string | null;
    /** El texto del ítem en el formulario único de fiscalización. */
    textoItem?: string | null;
    /** El artículo del decreto, como «Art. 7 inc. 9». */
    articulo?: string | null;
    /** El tema con el que se agrupa en la pantalla. */
    tema?: string | null;
}

/** Todo lo que se puede escribir para llegar a un requisito. */
export function textoBuscable(r: Buscable): string {
    return normalizar([
        r.titulo,
        r.ambito,
        r.detalle,
        r.tema,
        r.textoItem,
        r.articulo,
        // El número solo y con prefijo: quien busca «12» y quien busca «FUF 12».
        r.item != null ? `fuf ${r.item} ${r.item}` : null,
    ].filter(Boolean).join(' · '));
}

/**
 * Las palabras de la consulta tienen que estar TODAS.
 *
 * Con 66 requisitos, exigir todas es lo que hace útil escribir una segunda
 * palabra: «capacitacion altura» acota, y con «o» en vez de «y» devolvería más
 * resultados que la primera sola, que es lo contrario de buscar.
 */
export function coincide(texto: string, consulta: string): boolean {
    const palabras = normalizar(consulta).split(/\s+/).filter(Boolean);
    if (!palabras.length) return true;
    return palabras.every((p) => texto.includes(p));
}

export interface ResultadoBusqueda<T> {
    requisito: T;
    fase: string;
    tema: string | null;
}

/**
 * Busca en TODAS las fases.
 *
 * Es el punto entero: buscar dentro de una fase obligaría a adivinar primero
 * cuál, que es justo lo que el buscador viene a evitar. Cada resultado dice de
 * qué fase y de qué tema salió, así que además enseña dónde estaba.
 */
export function buscarEnFases<T extends { id: string }>(
    porFase: Array<{ fase: string; requisitos: T[] }>,
    consulta: string,
    buscableDe: (r: T) => Buscable,
): Array<ResultadoBusqueda<T>> {
    if (!normalizar(consulta).trim()) return [];
    const vistos = new Set<string>();
    const salida: Array<ResultadoBusqueda<T>> = [];

    for (const { fase, requisitos } of porFase) {
        for (const r of requisitos) {
            // Un requisito puede figurar en dos fases; en la lista va una vez.
            if (vistos.has(r.id)) continue;
            const b = buscableDe(r);
            if (!coincide(textoBuscable(b), consulta)) continue;
            vistos.add(r.id);
            salida.push({ requisito: r, fase, tema: b.tema ?? null });
        }
    }
    return salida;
}
