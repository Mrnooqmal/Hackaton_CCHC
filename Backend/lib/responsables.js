/**
 * Quién de nosotros responde por cada empresa.
 *
 * La marcha blanca se reparte entre cuatro personas. Cuando entra un ticket,
 * el correo interno tiene que decir a quién le toca: sin eso el ticket queda
 * en "alguien lo verá", que es como terminaron los dos reales sin responder.
 *
 * Esto NO cambia los correos que recibe el cliente: siguen saliendo igual y
 * llegando a donde llegan hoy. Es información nuestra, para repartir trabajo.
 *
 * El mapa va por `tenantId`, no por nombre de empresa: el nombre lo edita el
 * propio cliente desde Mi Empresa, y un cambio de razón social dejaría el
 * ticket sin responsable en silencio. El id no cambia nunca.
 *
 * Una empresa que no esté acá NO es un error: `responsableDe` devuelve `null`
 * y el ticket muestra un guion. Nunca inventar un responsable.
 */

const EQUIPO = {
    bpinto: 'Benjamín Pinto',
    acardenas: 'Alonso Cárdenas',
    atorres: 'Adrean Torres',
    bsanchez: 'Benjamín Sánchez',
};

/**
 * `tenantId` → clave del equipo.
 *
 * El comentario de cada línea es el nombre de la empresa en producción y la
 * región de sus obras al 30-12-2026, para revisar el mapa sin consultar la
 * tabla.
 */
const POR_TENANT = {
    // Benjamín Pinto
    'ddecb512-d969-497a-abd9-745663ef749d': 'bpinto',    // Boetsch
    '44da802a-a3c6-41d0-95c5-9b2b83464a43': 'bpinto',    // Guzman y Larrain Viviendas Economicas SpA
    '89438528-4e4d-44d4-a1fa-68620eb34d9c': 'bpinto',    // Bottai hnos SA
    '628b75d2-ca13-4b43-98d1-82903b06c605': 'bpinto',    // Concremag SA

    // Alonso Cárdenas
    '5ef5ab21-f0ae-4b45-9050-279449f428b6': 'acardenas', // Constructora Avellaneda Spa
    '1990d33b-5e9b-4b0c-a8a3-cf4fb77f156e': 'acardenas', // Empresa LD
    'aaed3c6a-18f3-416e-8f91-bf0949ec3231': 'acardenas', // Maderas enco
    '74143917-2f6b-4d56-a5c6-c8f6332d05b7': 'acardenas', // Constructora Vilicic SA
    'da8bbd49-5ccd-40be-b828-4574c0263eb7': 'acardenas', // Constructora Martínez Araujo SPA

    // Adrean Torres
    '9fd48e40-6ff6-40a0-b641-22e204f13a56': 'atorres',   // suralis
    '65fc5417-1f41-4033-850e-bd03c2b651a7': 'atorres',   // CAV Construcciones ltda
    '0b658463-8552-40e8-b222-46b2b214b746': 'atorres',   // Bozic Ingeniería y Construcción Ltda
    'ce90a562-a207-43f5-a421-017272496c80': 'atorres',   // Lavin y Cia. Ltda

    // Benjamín Sánchez
    'a5fed3b0-1704-4372-9cd3-36ba2543ac23': 'bsanchez',  // Constructora LN SPA
    'f7bcb010-d0b2-4ea5-be35-d52d0f6804a5': 'bsanchez',  // IHV = Montajes Hector Vega Ltda.
};

/**
 * El nombre del responsable de una empresa, o `null` si no tiene uno asignado.
 * @param {string} tenantId
 * @returns {{nombre: string} | null}
 */
function responsableDe(tenantId) {
    const clave = POR_TENANT[tenantId];
    if (!clave) return null;
    const nombre = EQUIPO[clave];
    // Una clave que no esté en EQUIPO es un error de edición del mapa, no del
    // dato: se trata como "sin responsable" y el ticket igual se guarda.
    return nombre ? { nombre } : null;
}

/** Empresas con responsable asignado. Para revisar el mapa desde un script. */
const tenantsConResponsable = () => Object.keys(POR_TENANT);

module.exports = { responsableDe, tenantsConResponsable, EQUIPO, POR_TENANT };
