import { useEffect, useState } from 'react';
import { traerDeApi, fechaHora, type Agregados, type Carga, type PropsPantalla } from '../datos';
import { Estado404, Frescura, Kpi, Numero, Progreso } from '../ui';

export default function Empresas({ sesion, alCaducar }: PropsPantalla) {
    const [carga, setCarga] = useState<Carga<Agregados>>({ estado: 'cargando' });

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
                        Los calcula el proceso nocturno <code>agregadosDiarios</code> y quedan en la
                        tabla <code>AGREGADOS_TABLE</code>. Para mirarlos antes de que exista el
                        endpoint autenticado, se vuelcan a <code>public/datos/agregados.json</code>.
                    </>}
                />
            </>
        );
    }

    const { global: g, empresas } = carga.datos;

    return (
        <>
            <h1 className="cs-titulo">Empresas</h1>
            <p className="cs-sub"><Frescura iso={g.calculadoEl} /> · {g.empresas} constructoras</p>

            <div className="cs-kpis">
                <Kpi valor={g.empresas} etiqueta="empresas" />
                <Kpi valor={g.personas} etiqueta={`personas · ${g.personasConAcceso} accedieron`} />
                <Kpi valor={g.obras} etiqueta="obras" />
                <Kpi valor={g.masaLaboral.valor} etiqueta={`masa laboral${g.masaLaboral.aproximada ? ' (aproximada)' : ''}`} />
                <Kpi valor={g.cumplimiento.progreso} etiqueta={`cumplimiento · ${g.cumplimiento.cumplidos} de ${g.cumplimiento.exigibles}`} sufijo="%" />
                <Kpi valor={g.siniestralidad.accidentes} etiqueta={`accidentes · ${g.siniestralidad.diasPerdidos} días perdidos`} />
            </div>

            <article className="cs-tarjeta">
                <table>
                    <thead>
                        <tr>
                            <th>Empresa</th>
                            <th className="n">Personas</th>
                            <th className="n">Obras</th>
                            <th className="n">Masa laboral</th>
                            <th>Cumplimiento FUF</th>
                            <th className="n">Accidentes</th>
                            <th className="n">Registros</th>
                            <th>Último registro</th>
                        </tr>
                    </thead>
                    <tbody>
                        {empresas.map((e) => {
                            const c = e.cumplimiento.consolidado;
                            const m = e.masaLaboral;
                            return (
                                <tr key={e.tenantId}>
                                    <td>
                                        <strong>{e.empresa ?? e.tenantId}</strong>
                                        <small className="mono">{e.tenantId.slice(0, 8)}</small>
                                    </td>
                                    <td className="n">
                                        {e.personas.total}
                                        <small>{e.personas.conAcceso} con acceso</small>
                                    </td>
                                    <td className="n">
                                        {e.obras.total}
                                        {e.obras.sinDotacion > 0 && <small className="aviso">{e.obras.sinDotacion} sin dotación</small>}
                                    </td>
                                    <td className="n">
                                        <Numero valor={m.valor} />
                                        <small className={m.aproximada ? 'aviso' : undefined}>
                                            {m.origen === 'obras' ? 'de las obras'
                                                : m.origen === 'ficha' ? 'de la ficha · aproximada'
                                                    : 'sin declarar'}
                                        </small>
                                    </td>
                                    <td><Progreso progreso={c.progreso} pie={`${c.cumplidos} de ${c.exigibles} ítems`} /></td>
                                    <td className="n">
                                        {e.siniestralidad.accidentes}
                                        <small>tasa {e.siniestralidad.tasaAccidentabilidad ?? '—'}</small>
                                    </td>
                                    <td className="n">{e.registros.total.toLocaleString('es-CL')}</td>
                                    <td><small>{fechaHora(e.actividad.ultimoRegistro)}</small></td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </article>

            <footer className="cs-pie">
                <p>
                    <strong>El cumplimiento consolidado es la suma de los ítems</strong> de la
                    entidad y de cada obra, no el promedio de los porcentajes: promediar le daría a
                    una oficina de 12 personas el mismo peso que a una obra de 134.
                </p>
                <p>
                    <strong>La masa laboral sale de la dotación declarada de cada obra.</strong>
                    {' '}Cuando ninguna la declara se cae a la cantidad de la ficha de la empresa, y
                    se marca aproximada: ese número se declaró al dar de alta la empresa y nadie lo
                    mantiene. Donde falta, dice «sin datos» y nunca 0 — un 0 se leería como un hecho.
                </p>
            </footer>
        </>
    );
}
