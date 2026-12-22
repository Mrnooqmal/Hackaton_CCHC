type Ubicacion = { pathname?: string; search?: string; hash?: string } | null | undefined;

export const rutaPedida = (desde: Ubicacion): string | undefined =>
    desde?.pathname ? `${desde.pathname}${desde.search || ''}${desde.hash || ''}` : undefined;
