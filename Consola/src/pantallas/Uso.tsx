import { useEffect, useState } from 'react';
import { traerDeApi, type Agregados, type Carga, type PropsPantalla } from '../datos';
import { Barras, Estado404, Frescura, Kpi } from '../ui';

const FRANJAS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const tabla = (t: string) => t.replace('_TABLE', '').toLowerCase();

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
                    comoSeGenera={<>Mismo archivo que la pantalla de Empresas: <code>public/datos/agregados.json</code>.</>}
                />
            </>
        );
    }

    const { global: g, empresas } = carga.datos;

    const porTabla = Object.entries(g.registros.porTabla)
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([t, n]) => [tabla(t), n] as [string, number]);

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
