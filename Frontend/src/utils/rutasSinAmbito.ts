export const RUTAS_SIN_AMBITO: ReadonlySet<string> = new Set([
    '/login', '/recuperar-clave', '/restablecer-clave', '/register-admin',
    '/onboarding', '/unauthorized', '/equipo', '/about',
    '/change-password', '/enroll-me', '/seleccionar-obra', '/medicion-pin',
]);

export function esRutaSinAmbito(pathname: string): boolean {
    const ruta = pathname.toLowerCase().replace(/\/+$/, '') || '/';
    return RUTAS_SIN_AMBITO.has(ruta);
}
