const credenciales = require('../credenciales');
const auditoria = require('../gobernanza/auditoria');

async function reconfirmarContrasena({ event, sesion, persona, password, motivo, ahora }) {
    const { valido } = persona?._passwordHash
        ? await credenciales.verificar(password, persona._passwordHash, persona.personaId)
        : { valido: false };
    await auditoria.registrar({
        tenantId: sesion.tenantId,
        operacion: valido ? 'identidad.verificada' : 'identidad.verificacion_fallida',
        resultado: valido ? 'exito' : 'denegado',
        actor: { id: sesion.personaId, tipo: 'persona', rol: sesion.rol },
        titulares: [sesion.personaId],
        origen: auditoria.origenDe(event),
        detalle: { motivo },
    }, ahora ? { ahora } : undefined);
    return valido;
}

module.exports = { reconfirmarContrasena };
