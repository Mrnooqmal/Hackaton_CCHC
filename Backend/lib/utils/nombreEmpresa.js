const MIN_NOMBRE_EMPRESA = 2;

function caracteresNombre(nombre) {
    return typeof nombre === 'string' ? nombre.replace(/\s/g, '').length : 0;
}

function problemaNombreEmpresa(nombre) {
    if (caracteresNombre(nombre) === 0) return 'Falta el nombre de la empresa';
    if (caracteresNombre(nombre) < MIN_NOMBRE_EMPRESA) {
        return `El nombre de la empresa debe tener al menos ${MIN_NOMBRE_EMPRESA} caracteres`;
    }
    return null;
}

module.exports = { MIN_NOMBRE_EMPRESA, caracteresNombre, problemaNombreEmpresa };
