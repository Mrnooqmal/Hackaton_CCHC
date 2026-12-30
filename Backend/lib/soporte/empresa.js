// Lo que el ticket necesita saber de la empresa que reporta:
// docs/soporte-tickets.md §3.
//
// Las dos cosas salen de la tabla y nunca del cuerpo de la petición: un nombre
// puesto por el navegador podría desviar las reglas del buzón, y un
// responsable puesto por el cliente sería, derechamente, elegir quién de
// nosotros lo atiende.

const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { docClient } = require('../clients/dynamodb');
const { responsableDe } = require('../responsables');

const TABLA = () => process.env.TENANTS_TABLE;

/**
 * Nombre de la empresa y quién de nosotros la atiende.
 *
 * El responsable sale del campo `responsable` del tenant, que es la fuente de
 * verdad y se puede editar sin desplegar. Si está vacío —una empresa que
 * todavía no se migró— cae al mapa en código. Si no está en ninguno de los
 * dos, devuelve `null` y el ticket muestra un guion: nunca se inventa uno.
 *
 * @returns {Promise<{nombre: string|null, responsable: string|null}>}
 */
const datosDeEmpresa = async (tenantId) => {
    if (!tenantId) return { nombre: null, responsable: null };
    const r = await docClient.send(new GetCommand({
        TableName: TABLA(),
        Key: { PK: `TENANT#${tenantId}`, SK: `METADATA#${tenantId}` },
        ProjectionExpression: '#n, responsable',
        ExpressionAttributeNames: { '#n': 'nombre' },
    }));
    const deLaTabla = String(r.Item?.responsable || '').trim();
    return {
        nombre: String(r.Item?.nombre || '').trim() || null,
        responsable: deLaTabla || responsableDe(tenantId)?.nombre || null,
    };
};

/** Compatibilidad: quien solo quiere el nombre. */
const nombreDeEmpresa = async (tenantId) => (await datosDeEmpresa(tenantId)).nombre;

module.exports = { datosDeEmpresa, nombreDeEmpresa };
