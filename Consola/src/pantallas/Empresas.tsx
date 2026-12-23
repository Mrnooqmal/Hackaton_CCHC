import { Fragment, useEffect, useState } from 'react';
import { traerDeApi, fechaHora, fechaCorta, etiquetaRol, etiquetaTabla, type Agregados, type Carga, type PropsPantalla } from '../datos';
import { Barras, Estado404, Frescura, Kpi, Numero, Progreso } from '../ui';

/** Las columnas de la tabla: lo que tiene que abarcar la fila del detalle. */
const COLUMNAS = 12;

/** Días sin que nadie de la empresa entre. 14 = dos semanas hábiles. */
const DIAS_CALLADA = 14;

/**
 * Una empresa que dejó de entrar.
 *
 * El último *registro* y el último *acceso* no son lo mismo: una empresa puede
 * tener registros recientes cargados por nosotros y hace semanas que nadie de
 * ella abre la aplicación. Nada más en el sistema delata eso.
 */
function callada(ultimoAcceso: string | null) {
    if (!ultimoAcceso) return true;
    const dias = (Date.now() - new Date(ultimoAcceso).getTime()) / 86400000;
    return Number.isFinite(dias) && dias > DIAS_CALLADA;
}

/**
 * La obra con menor cumplimiento, de las que tienen exigibles.
 *
 * El consolidado de una empresa puede verse bien y esconder una obra en 20%:
 * es la suma de los ítems, así que una obra chica con todo pendiente se diluye
 * entre las grandes. El número accionable es cuál arrastra al resto.
 */
function peorObra(obras: Agregados['empresas'][number]['cumplimiento']['obras']) {
    const conExigibles = Object.entries(obras).filter(([, o]) => o.exigibles > 0 && o.progreso !== null);
    if (conExigibles.length < 2) return null;   // con una sola obra, el consolidado ya es esa obra
    return conExigibles.reduce((a, b) => ((b[1].progreso ?? 100) < (a[1].progreso ?? 100) ? b : a));
}

/**
 * Lo que la fila no cabe: en qué se reparte la dotación y en qué módulos
 * trabajó la empresa.
 *
 * Las dos cifras de la fila —personas y registros— dicen *cuánto*, y eso no
 * alcanza para saber qué hacer. Una empresa con 142 personas que son 133
 * trabajadores y ningún prevencionista no está en el mismo problema que una
 * con 5 prevencionistas; y 333 registros que son 129 documentos y 115
 * actividades cuentan una historia distinta que 333 registros de estructura.
 * Los agregados ya traen los dos desgloses: hasta ahora solo se podían leer
 * entrando al JSON a mano.
 */
function Detalle({ empresa: e }: { empresa: Agregados['empresas'][number] }) {
    const roles = Object.entries(e.personas.porRol)
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1]);
    const modulos = Object.entries(e.registros.porTabla)
        .filter(([, n]) => n > 0)
        .sort((x, y) => y[1] - x[1]);
    const acc = e.accesos;

    return (
        <div className="cs-grilla">
            <article className="cs-tarjeta">
                <header><h3>Personas por rol</h3></header>
                {roles.length
                    ? <Barras datos={roles.map(([r, n]) => [etiquetaRol(r), n])} />
                    : <p className="cs-nd">Sin personas cargadas.</p>}
            </article>

            <article className="cs-tarjeta">
                <header><h3>Registros por módulo</h3></header>
                <p className="cs-det">
                    En qué trabajó esta empresa. Un módulo que no aparece es un módulo
                    que no se usó: la lista omite los que están en cero.
                </p>
                {modulos.length
                    ? <Barras datos={modulos.map(([t, n]) => [etiquetaTabla(t), n])} />
                    : <p className="cs-nd">Ningún registro todavía: la empresa entró pero no usó ningún módulo.</p>}
            </article>

            <article className="cs-tarjeta">
                <header><h3>Accesos sin activar</h3></header>
                <p className="cs-det">
                    A quién se le puede mandar el enlace de 72 horas y a quién hay que
                    activar en terreno. Es la diferencia entre un número y una tarea.
                </p>
                {acc.pendientes > 0 ? (
                    <table className="cs-pares">
                        <tbody>
                            <tr><th>Pendientes</th><td>{acc.pendientes}</td></tr>
                            <tr><th>Con correo</th><td>{acc.conCorreo}: se les puede enviar el enlace</td></tr>
                            <tr>
                                <th>Sin correo</th>
                                <td className={acc.sinCorreo > 0 ? 'aviso' : undefined}>
                                    {acc.sinCorreo}{acc.sinCorreo > 0 && ': hay que activarlas en terreno'}
                                </td>
                            </tr>
                            <tr>
                                <th>Direcciones suprimidas</th>
                                <td className={acc.suprimidas ? 'aviso' : undefined}>
                                    {acc.suprimidas === null
                                        ? <span className="cs-nd">no se pudo consultar</span>
                                        : acc.suprimidas === 0
                                            ? 'ninguna'
                                            : `${acc.suprimidas}: el reenvío les va a fallar siempre`}
                                </td>
                            </tr>
                            <tr>
                                <th>Clave inicial</th>
                                <td className={acc.vencidas > 0 ? 'aviso' : undefined}>
                                    {acc.vencidas > 0
                                        ? `${acc.vencidas} ya vencidas: hay que reactivarlas`
                                        : acc.proximoVencimiento
                                            ? `la primera vence el ${fechaCorta(acc.proximoVencimiento)}`
                                            : 'sin dato'}
                                </td>
                            </tr>
                        </tbody>
                    </table>
                ) : <p className="cs-nd">Nadie pendiente: todas las personas con acceso ya eligieron su contraseña.</p>}
            </article>

            <article className="cs-tarjeta">
                <header><h3>Cargas masivas y correos</h3></header>
                <p className="cs-det">
                    Una carga que pide correo manda el enlace a cada persona cargada; sin
                    la casilla marcada, la nómina queda cargada y muda.
                </p>
                <table className="cs-pares">
                    <tbody>
                        <tr>
                            <th>Cargas</th>
                            <td>
                                {e.cargas.total === 0
                                    ? <span className="cs-nd">ninguna: la nómina se cargó a mano o no se cargó</span>
                                    : `${e.cargas.total}, con ${e.cargas.creadas} personas creadas de ${e.cargas.filas} filas`}
                            </td>
                        </tr>
                        {e.cargas.fallidas > 0 && (
                            <tr><th>Filas fallidas</th><td className="aviso">{e.cargas.fallidas}</td></tr>
                        )}
                        {e.cargas.enProceso > 0 && (
                            <tr>
                                <th>En proceso</th>
                                <td className="aviso">
                                    {e.cargas.enProceso}: una carga que lleva horas así está atascada
                                </td>
                            </tr>
                        )}
                        {e.cargas.ultima && (
                            <tr>
                                <th>Última carga</th>
                                <td>
                                    {fechaHora(e.cargas.ultima.creadaEn)}, {e.cargas.ultima.estado ?? 'sin estado'}
                                    {', '}
                                    <span className={e.cargas.ultima.pidioCorreo ? undefined : 'aviso'}>
                                        {e.cargas.ultima.pidioCorreo ? 'pidió correo' : 'sin correo de bienvenida'}
                                    </span>
                                </td>
                            </tr>
                        )}
                        <tr>
                            <th>Enlaces enviados</th>
                            <td className={e.correos.enlacesEnviados === 0 && acc.pendientes > 0 ? 'aviso' : undefined}>
                                {e.correos.enlacesEnviados === 0
                                    ? 'ninguno'
                                    : `${e.correos.enlacesEnviados}, el último el ${fechaCorta(e.correos.ultimoEnvio)}`}
                            </td>
                        </tr>
                    </tbody>
                </table>
            </article>
        </div>
    );
}

export default function Empresas({ sesion, alCaducar }: PropsPantalla) {
    const [carga, setCarga] = useState<Carga<Agregados>>({ estado: 'cargando' });
    // Qué empresa tiene el detalle abierto. Una a la vez: la tabla ya es ancha,
    // y lo que se compara entre empresas son las columnas, no los detalles.
    const [abierta, setAbierta] = useState<string | null>(null);

    useEffect(() => { void traerDeApi<Agregados>('/consola/agregados', sesion, alCaducar).then(setCarga); }, [sesion, alCaducar]);

    if (carga.estado !== 'listo') {
        return (
            <>
                <h1 className="cs-titulo">Empresas</h1>
                <p className="cs-sub">Una fila por constructora: personas, obras y cumplimiento.</p>
                <Estado404
                    carga={carga}
                    queEs="agregados"
                    comoSeGenera={<>
                        Los calcula cada noche el proceso <code>agregadosDiarios</code> y los entrega
                        la API de la consola, con la sesión de esta pantalla. Si no hay ninguno, el
                        proceso todavía no corrió en este ambiente. En local,
                        {' '}<code>node servidor-local.mjs</code> los toma de <code>--datos &lt;carpeta&gt;</code>
                        {' '}(un volcado de <code>volcar-agregados.js</code>) o de <code>--ejemplo</code>.
                    </>}
                />
            </>
        );
    }

    const { global: g, empresas } = carga.datos;

    // El global no trae este conteo: se suma acá. Es el número que contesta
    // «¿lo están usando?», que es otra pregunta que «¿cuántos hay?».
    const nuncaEntraron = empresas.reduce((a, e) => a + e.personas.nuncaAccedieron, 0);
    const calladas = empresas.filter((e) => callada(e.actividad.ultimoAcceso)).length;
    // Si NINGUNA obra declara dotación, el cumplimiento y la siniestralidad de
    // todo el panel están calculados sobre una masa laboral supuesta. Eso no
    // puede quedar en la letra chica de una celda.
    const obrasSinDotacion = empresas.reduce((n, e) => n + e.obras.sinDotacion, 0);
    const vencidas = empresas.reduce((n, e) => n + (e.accesos?.vencidas || 0), 0);

    return (
        <>
            <h1 className="cs-titulo">Empresas</h1>
            <p className="cs-sub">
                <Frescura iso={g.calculadoEl} />. {g.empresas} constructoras
                {calladas > 0 && <>, <span className="aviso">{calladas} sin entrar hace más de {DIAS_CALLADA} días</span></>}
                {vencidas > 0 && <>, <span className="aviso">{vencidas} claves iniciales vencidas</span></>}
            </p>

            {obrasSinDotacion > 0 && (
                <p className="cs-aviso-fuerte" role="note">
                    <strong>{obrasSinDotacion} obras no declaran dotación.</strong> El cumplimiento y
                    las tasas de siniestralidad de esas obras se calculan sobre una masa laboral
                    supuesta, la de la ficha de la empresa o ninguna, así que no son comparables
                    con las de una obra que sí la declaró.
                </p>
            )}

            <div className="cs-kpis">
                <Kpi valor={g.empresas} etiqueta="empresas" />
                <Kpi valor={g.personas} etiqueta={`personas, ${g.personasConAcceso} accedieron`} />
                <Kpi valor={nuncaEntraron} etiqueta="con acceso y nunca entraron" />
                <Kpi
                    valor={g.accesos?.pendientes}
                    etiqueta={g.accesos
                        ? `sin activar, ${g.accesos.sinCorreo} sin correo`
                        : 'sin activar'}
                />
                <Kpi valor={g.obras} etiqueta="obras" />
                <Kpi valor={g.masaLaboral.valor} etiqueta={`masa laboral${g.masaLaboral.aproximada ? ' (aproximada)' : ''}`} />
                <Kpi valor={g.cumplimiento.progreso} etiqueta={`cumplimiento, ${g.cumplimiento.cumplidos} de ${g.cumplimiento.exigibles}`} sufijo="%" />
                <Kpi valor={g.siniestralidad.accidentes} etiqueta={`accidentes, ${g.siniestralidad.diasPerdidos} días perdidos`} />
            </div>

            <article className="cs-tarjeta">
                <table>
                    <thead>
                        <tr>
                            <th>Empresa</th>
                            <th />
                            <th className="n">Personas</th>
                            <th className="n">Nunca entraron</th>
                            <th className="n">Sin activar</th>
                            <th className="n">Obras</th>
                            <th className="n">Masa laboral</th>
                            <th>Cumplimiento FUF</th>
                            <th className="n">Accidentes</th>
                            <th className="n">Registros</th>
                            <th>Último registro</th>
                            <th>Último acceso</th>
                        </tr>
                    </thead>
                    <tbody>
                        {empresas.map((e) => {
                            const c = e.cumplimiento.consolidado;
                            const m = e.masaLaboral;
                            const estaAbierta = abierta === e.tenantId;
                            return (
                                <Fragment key={e.tenantId}>
                                <tr>
                                    <td>
                                        <strong>{e.empresa ?? e.tenantId}</strong>
                                        <small className="mono">{e.tenantId.slice(0, 8)}</small>
                                    </td>
                                    <td>
                                        <button
                                            type="button"
                                            className="cs-enlace"
                                            aria-expanded={estaAbierta}
                                            onClick={() => setAbierta(estaAbierta ? null : e.tenantId)}
                                        >
                                            {estaAbierta ? 'Ocultar' : 'Detalle'}
                                        </button>
                                    </td>
                                    <td className="n">
                                        {e.personas.total}
                                        <small>{e.personas.conAcceso} con acceso</small>
                                    </td>
                                    <td className="n">
                                        {e.personas.nuncaAccedieron > 0
                                            ? <span className="aviso">{e.personas.nuncaAccedieron}</span>
                                            : 'sin dato'}
                                        <small>
                                            {e.personas.conAcceso > 0
                                                ? `${Math.round((e.personas.nuncaAccedieron / (e.personas.conAcceso + e.personas.nuncaAccedieron)) * 100)}% de los habilitados`
                                                : 'sin accesos dados'}
                                        </small>
                                    </td>
                                    <td className="n">
                                        {e.accesos.pendientes > 0
                                            ? <span className={e.accesos.vencidas > 0 ? 'aviso' : undefined}>{e.accesos.pendientes}</span>
                                            : 'sin dato'}
                                        <small className={e.accesos.vencidas > 0 || e.accesos.suprimidas ? 'aviso' : undefined}>
                                            {e.accesos.pendientes === 0 ? 'al día'
                                                : e.accesos.vencidas > 0 ? `${e.accesos.vencidas} con la clave vencida`
                                                    : e.accesos.sinCorreo > 0 ? `${e.accesos.sinCorreo} sin correo`
                                                        : `vence ${fechaCorta(e.accesos.proximoVencimiento)}`}
                                        </small>
                                    </td>
                                    <td className="n">
                                        {e.obras.total}
                                        {e.obras.sinDotacion > 0 && <small className="aviso">{e.obras.sinDotacion} sin dotación</small>}
                                    </td>
                                    <td className="n">
                                        <Numero valor={m.valor} />
                                        <small className={m.aproximada ? 'aviso' : undefined}>
                                            {m.origen === 'obras' ? 'de las obras'
                                                : m.origen === 'ficha' ? 'de la ficha, aproximada'
                                                    : 'sin declarar'}
                                        </small>
                                    </td>
                                    <td>
                                        <Progreso progreso={c.progreso} pie={`${c.cumplidos} de ${c.exigibles} ítems`} />
                                        {(() => {
                                            const peor = peorObra(e.cumplimiento.obras);
                                            if (!peor || peor[1].progreso === null) return null;
                                            const brecha = (c.progreso ?? 0) - peor[1].progreso;
                                            return (
                                                <small className={brecha >= 15 ? 'aviso' : undefined}>
                                                    peor obra {peor[1].progreso}%
                                                </small>
                                            );
                                        })()}
                                    </td>
                                    <td className="n">
                                        {e.siniestralidad.accidentes}
                                        <small>tasa {e.siniestralidad.tasaAccidentabilidad ?? 'sin dato'}</small>
                                    </td>
                                    <td className="n">{e.registros.total.toLocaleString('es-CL')}</td>
                                    <td><small>{fechaHora(e.actividad.ultimoRegistro)}</small></td>
                                    <td>
                                        <small className={callada(e.actividad.ultimoAcceso) ? 'aviso' : undefined}>
                                            {fechaHora(e.actividad.ultimoAcceso)}
                                        </small>
                                    </td>
                                </tr>
                                {estaAbierta && (
                                    <tr className="cs-detalle">
                                        <td colSpan={COLUMNAS}>
                                            <Detalle empresa={e} />
                                        </td>
                                    </tr>
                                )}
                                </Fragment>
                            );
                        })}
                    </tbody>
                </table>
            </article>

            <footer className="cs-pie">
                <p>
                    <strong>«Nunca entraron» son personas con acceso web que no lo usaron una sola vez.</strong>
                    {' '}No es lo mismo que no tener acceso: a esas se les dio una cuenta y no sirvió de nada.
                    {' '}Y el <strong>último acceso</strong> no es el último registro: una empresa puede tener
                    registros recientes cargados por nosotros y hace semanas que nadie de ella abre la
                    aplicación. Nada más en el sistema delata eso.
                </p>
                <p>
                    <strong>El cumplimiento consolidado es la suma de los ítems</strong> de la
                    entidad y de cada obra, no el promedio de los porcentajes: promediar le daría a
                    una oficina de 12 personas el mismo peso que a una obra de 134.
                </p>
                <p>
                    <strong>La masa laboral sale de la dotación declarada de cada obra.</strong>
                    {' '}Cuando ninguna la declara se cae a la cantidad de la ficha de la empresa, y
                    se marca aproximada: ese número se declaró al dar de alta la empresa y nadie lo
                    mantiene. Donde falta, dice «sin datos» y nunca 0: un 0 se leería como un hecho.
                </p>
            </footer>
        </>
    );
}
