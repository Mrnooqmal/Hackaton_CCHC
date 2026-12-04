export const MIN_NOMBRE_EMPRESA = 2;

export function nombreEmpresaValido(nombre: string): boolean {
    return nombre.replace(/\s/g, '').length >= MIN_NOMBRE_EMPRESA;
}
