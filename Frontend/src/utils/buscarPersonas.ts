/**
 * Búsqueda de personas por nombre, RUT o cargo, igual en todos los selectores.
 *
 * Cada palabra escrita tiene que aparecer en algún campo, en cualquier orden:
 * "soto antonio" encuentra a Antonio Soto y "beto carp", a Beto si es
 * carpintero. No distingue tildes ni mayúsculas, y el RUT se puede escribir con
 * o sin puntos y guion.
 */

const sinTildes = (texto: string) => texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const soloRut = (texto: string) => texto.replace(/[.\-\s]/g, '');
/** Empieza con un número y no lleva más letras que la K final. */
const pareceRut = (palabra: string) => /^\d[\d.-]*k?$/.test(palabra);

export const palabrasDe = (busqueda: string): string[] => sinTildes(busqueda).split(/\s+/).filter(Boolean);

const estaEn = (campo: string, palabra: string) => {
    const texto = sinTildes(campo);
    return texto.includes(palabra) || (pareceRut(palabra) && soloRut(texto).includes(soloRut(palabra)));
};

/** Si todas las palabras aparecen en alguno de los campos. Sin palabras, coincide todo. */
export const coincide = (palabras: string[], campos: (string | null | undefined)[]): boolean =>
    palabras.every((p) => campos.some((c) => c && estaEn(c, p)));

/** El texto partido en tramos, para marcar en pantalla lo que coincide con la búsqueda. */
export const tramos = (texto: string, palabras: string[]): { texto: string; marcado: boolean }[] => {
    // Se compara letra a letra para que las posiciones calcen con el texto original.
    const letras = [...texto];
    const marcadas = letras.map(() => false);
    palabras.forEach((palabra) => {
        const rut = pareceRut(palabra);
        const buscada = rut ? soloRut(palabra) : palabra;
        let plano = '';
        const posicion: number[] = [];
        letras.forEach((letra, i) => {
            for (const c of rut ? soloRut(sinTildes(letra)) : sinTildes(letra)) { plano += c; posicion.push(i); }
        });
        for (let desde = plano.indexOf(buscada); buscada && desde >= 0; desde = plano.indexOf(buscada, desde + buscada.length)) {
            const hasta = posicion[desde + buscada.length - 1];
            for (let i = posicion[desde]; i <= hasta; i += 1) marcadas[i] = true;
        }
    });
    const partes: { texto: string; marcado: boolean }[] = [];
    letras.forEach((letra, i) => {
        const ultima = partes[partes.length - 1];
        if (ultima && ultima.marcado === marcadas[i]) ultima.texto += letra;
        else partes.push({ texto: letra, marcado: marcadas[i] });
    });
    return partes;
};
