import { useEffect, useState } from 'react';
import { traerDeApi, etiquetaTabla, fechaCorta, type Agregados, type Carga, type PropsPantalla } from '../datos';
import { Barras, Estado404, Frescura, Kpi } from '../ui';

const FRANJAS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));

export default function Uso({ sesion, alCaducar }: PropsPantalla) {
    const [carga, setCarga] = useState<Carga<Agregados>>({ estado: 'cargando' });

    useEffect(() => { void traerDeApi<Agregados>('/consola/agregados', sesion, alCaducar).then(setCarga); }, [sesion, alCaducar]);

    if (carga.estado !== 'listo') {
        return (
            <>
                <h1 className="cs-titulo">Uso</h1>
                <p className="cs-sub">Volumen de registros por tabla y por mes.</p>
                <Estado404
                    carga={carga}
                    queEs="agregados"
                    comoSeGenera={<>Salen de los mismos agregados que la pantalla de Empresas: los calcula cada noche el proceso <code>agregadosDiarios</code> y los entrega la API de la consola.</>}
                />
            </>
        );
    }

    const { global: g, empresas } = carga.datos;

    const porTabla = Object.entries(g.registros.porTabla)
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([t, n]) => [etiquetaTabla(t), n] as [string, number]);

    // Los meses se suman entre empresas: la pregunta es cuánto se usa la
    // plataforma, no cuánto la usa cada una (eso está en Empresas).
    const porMes: Record<string, number> = {};
    for (const e of empresas) {
        for (const [mes, tablas] of Object.entries(e.registros.porMes)) {
            porMes[mes] = (porMes[mes] ?? 0) + Object.values(tablas).reduce((a, b) => a + b, 0);
        }
    }
    const meses = Object.entries(porMes).sort(([a], [b]) => a.localeCompare(b));

    const horas: Record<string, number> = {};
    for (const e of empresas) {
        for (const [h, n] of Object.entries(e.actividad.firmasPorHora)) horas[h] = (horas[h] ?? 0) + n;
    }
    const maxHora = Math.max(...Object.values(horas), 1);
    const totalFirmas = Object.values(horas).reduce((a, b) => a + b, 0);

    return (
        <>
            <h1 className="cs-titulo">Uso</h1>
            <p className="cs-sub"><Frescura iso={g.calculadoEl} /></p>

            <div className="cs-kpis">
                <Kpi valor={g.registros.total} etiqueta="registros en total" />
                <Kpi valor={porTabla.length} etiqueta="módulos con uso" />
                <Kpi valor={totalFirmas} etiqueta="firmas" />
                <Kpi valor={meses.length} etiqueta="meses con actividad" />
            </div>

            <div className="cs-grilla">
                <article className="cs-tarjeta">
                    <header><h3>Registros por tabla</h3></header>
                    <p className="cs-det">No incluye la bandeja de notificaciones internas ni los tickets de soporte.</p>
                    <Barras datos={porTabla} />
                </article>

                <article className="cs-tarjeta">
                    <header><h3>Registros por mes</h3></header>
                    <p className="cs-det">Suma de todas las constructoras, por la fecha de creación de cada registro.</p>
                    {meses.length ? <Barras datos={meses} /> : <p className="cs-nd">Sin registros fechados.</p>}
                </article>
            </div>

            <article className="cs-tarjeta" style={{ marginTop: 12 }}>
                <header><h3>Firmas por hora (hora de Chile)</h3></header>
                <p className="cs-det">
                    La hora importa: en producción la firma ocurre en la charla de cinco minutos
                    antes de entrar a la obra, así que se concentra temprano.
                </p>
                <div className="cs-horas">
                    {FRANJAS.map((h) => (
                        <div
                            key={h}
                            className={horas[h] ? undefined : 'cero'}
                            style={{ height: `${((horas[h] ?? 0) / maxHora) * 100}%` }}
                            title={`${h}:00 — ${horas[h] ?? 0} firmas`}
                        />
                    ))}
                </div>
                <div className="cs-horas-et">{FRANJAS.map((h) => <span key={h}>{h}</span>)}</div>
            </article>

            <article className="cs-tarjeta" style={{ marginTop: 12 }}>
                <header><h3>Licencias de enrolamiento</h3></header>
                <p className="cs-det">
                    Se emiten por script, una por constructora que va a entrar, y el enlace sirve
                    una sola vez. Hasta ahora saber cuántas había vivas obligaba a abrir la tabla.
                </p>
                {g.licencias === null ? (
                    <p className="cs-nd">
                        El proceso nocturno no pudo leer la tabla de licencias. No es que no haya
                        ninguna: es que no se sabe.
                    </p>
                ) : (
                    <table className="cs-pares">
                        <tbody>
                            <tr><th>Emitidas</th><td>{g.licencias.total}</td></tr>
                            <tr><th>Vigentes</th><td>{g.licencias.vigentes}</td></tr>
                            <tr><th>Usadas</th><td>{g.licencias.usadas} · son las empresas que entraron</td></tr>
                            <tr><th>Revocadas</th><td>{g.licencias.revocadas}</td></tr>
                            <tr>
                                <th>Vencidas sin usar</th>
                                <td className={g.licencias.vencidas > 0 ? 'aviso' : undefined}>
                                    {g.licencias.vencidas === 0
                                        ? 'ninguna'
                                        : `${g.licencias.vencidas} · o se perdió el correo, o cambiaron de idea`}
                                </td>
                            </tr>
                            {g.licencias.proximoVencimiento && (
                                <tr>
                                    <th>Próxima en vencer</th>
                                    <td>{fechaCorta(g.licencias.proximoVencimiento)}</td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                )}
            </article>

            <footer className="cs-pie">
                <p>
                    Estos son los números que <code>docs/poc-ebco.md</code> armó a mano para la
                    marcha blanca. Acá salen del proceso nocturno, así que no hay que rehacerlos
                    para la siguiente constructora.
                </p>
            </footer>
        </>
    );
}
