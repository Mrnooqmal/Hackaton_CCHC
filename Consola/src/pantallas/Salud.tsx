import { useEffect, useState } from 'react';
import { traer, peorDe, type Carga, type Salud as TSalud, type Bloque, type Estado, type PropsPantalla } from '../datos';
import { Chip, Estado404, Frescura } from '../ui';

/**
 * Salud del sistema y de sus servicios.
 *
 * El orden de los bloques no es decorativo: «¿Alguien se enteraría?» va primero
 * porque entre el 21 de septiembre y el 20 de noviembre de 2026 las alarmas de
 * este sistema no le avisaban a nadie, con las seis en OK. Una pantalla que
 * ordenara por las alarmas habría dicho que todo estaba bien dos meses.
 */
const ORDEN_BLOQUES = ['vigilancia', 'alarmas', 'api', 'version', 'techo', 'nocturnos', 'colas', 'metricas', 'lambda'];

/**
 * Los bloques en el orden de arriba, y DESPUÉS los que no estén en la lista.
 *
 * Importa que no se filtren: el script de salud puede agregar un bloque nuevo, y
 * una pantalla que solo dibuje los que conoce lo mediría y lo escondería — el
 * mismo modo de falla que las alarmas sin suscriptor que esta pantalla existe
 * para delatar. Un bloque desconocido sale con su clave como título, feo pero
 * visible, y entra en el estado general igual que los demás.
 */
function enOrden(bloques: Record<string, Bloque>): string[] {
    const conocidos = ORDEN_BLOQUES.filter((k) => bloques[k]);
    const resto = Object.keys(bloques).filter((k) => !ORDEN_BLOQUES.includes(k));
    return [...conocidos, ...resto];
}

const TITULO: Record<string, string> = {
    vigilancia: '¿Alguien se enteraría?',
    alarmas: 'Alarmas',
    api: 'La API responde',
    version: 'Despliegue',
    nocturnos: 'Procesos nocturnos',
    colas: 'Colas',
    metricas: 'Incidencias propias (24 h)',
    lambda: 'Errores de funciones (24 h)',
    techo: 'Espacio del stack',
};

type Fila = Record<string, unknown>;
const filas = (b: Bloque): Fila[] => (Array.isArray(b.items) ? (b.items as Fila[]) : []);
const txt = (v: unknown) => (v === null || v === undefined ? 'sin dato' : String(v));
const ESTADO_ALARMA: Record<string, string> = { OK: 'OK', ALARM: 'en alarma', INSUFFICIENT_DATA: 'sin datos' };

function Detalle({ clave, bloque }: { clave: string; bloque: Bloque }) {
    const items = filas(bloque);

    if (clave === 'vigilancia') {
        const destinos = (bloque.destinos as string[] | undefined) ?? [];
        if (!destinos.length) return null;
        return <ul className="cs-nd" style={{ margin: 0, paddingLeft: 18 }}>{destinos.map((d) => <li key={d}>{d}</li>)}</ul>;
    }

    if (clave === 'alarmas') {
        return (
            <table>
                <thead><tr><th>Alarma y métrica</th><th className="cs-estado-alarma">Estado</th></tr></thead>
                <tbody>{items.map((a) => (
                    <tr key={txt(a.nombre)}>
                        <td>{txt(a.nombre)}<small className="mono">{txt(a.metrica)}</small></td>
                        <td className="cs-estado-alarma" title={txt(a.estado)}>
                            <Chip estado={a.salud as Estado} /><small>{ESTADO_ALARMA[txt(a.estado)] ?? txt(a.estado)}</small>
                        </td>
                    </tr>
                ))}</tbody>
            </table>
        );
    }

    if (clave === 'nocturnos') {
        return (
            <table>
                <thead><tr><th>Proceso</th><th>Qué hace</th><th>Última corrida</th></tr></thead>
                <tbody>{items.map((n) => (
                    <tr key={txt(n.fn)}>
                        <td className="mono">{txt(n.fn)}{n.critico ? <small className="aviso">no puede faltar</small> : null}</td>
                        <td>{txt(n.queHace)}</td>
                        <td><Chip estado={n.salud as Estado} /><small>{txt(n.nota)}</small></td>
                    </tr>
                ))}</tbody>
            </table>
        );
    }

    if (clave === 'colas') {
        return (
            <table>
                <thead><tr><th>Cola</th><th className="n">Esperando</th><th className="n">En vuelo</th></tr></thead>
                <tbody>{items.map((c) => (
                    <tr key={txt(c.cola)}>
                        <td className="mono">{txt(c.cola)}</td>
                        <td className="n">{txt(c.esperando)}</td>
                        <td className="n">{txt(c.enVuelo)}</td>
                    </tr>
                ))}</tbody>
            </table>
        );
    }

    if (clave === 'metricas') {
        return (
            <table>
                <thead><tr><th>Métrica</th><th className="n">Últimas {txt(bloque.horas)} h</th></tr></thead>
                <tbody>{items.map((m) => (
                    <tr key={txt(m.metrica)}>
                        <td className="mono">{txt(m.metrica)}</td>
                        <td className={`n ${Number(m.total) > 0 ? 'resalta' : ''}`}>{txt(m.total)}</td>
                    </tr>
                ))}</tbody>
            </table>
        );
    }

    if (clave === 'lambda') {
        if (!items.length) return null;
        return (
            <table>
                <thead><tr><th>Función</th><th className="n">Errores</th></tr></thead>
                <tbody>{items.map((f) => (
                    <tr key={txt(f.funcion)}>
                        <td className="mono">{txt(f.funcion)}</td>
                        <td className="n resalta">{txt(f.errores)}</td>
                    </tr>
                ))}</tbody>
            </table>
        );
    }

    if (clave === 'version' && bloque.estadoStack) {
        return <p className="mono cs-nd" style={{ margin: 0 }}>{txt(bloque.estadoStack)}{bloque.commit ? `, ${txt(bloque.commit)}` : ''}</p>;
    }

    return null;
}

export default function Salud(_: PropsPantalla) {
    const [carga, setCarga] = useState<Carga<TSalud>>({ estado: 'cargando' });

    useEffect(() => { void traer<TSalud>('datos/salud.json').then(setCarga); }, []);

    if (carga.estado !== 'listo') {
        return (
            <>
                <h1 className="cs-titulo">Salud del sistema</h1>
                <p className="cs-sub">Estado de los servicios de cada ambiente.</p>
                <Estado404
                    carga={carga}
                    queEs="datos de salud"
                    comoSeGenera={<>
                        Se generan a mano con <code>node scripts/salud-sistema.js --json</code> desde
                        {' '}<code>Backend/</code>, con credenciales de AWS, y no despliegan ni escriben
                        nada. En la consola publicada no se suben: son un archivo estático que no pasa
                        por la pantalla de ingreso, y <code>infra/publicar-consola.sh</code> se niega a
                        subir datos mientras la puerta del borde esté apagada. Para verlos en local,
                        {' '}<code>node servidor-local.mjs --datos &lt;carpeta&gt;</code>, o
                        {' '}<code>--ejemplo</code> con datos inventados.
                    </>}
                />
            </>
        );
    }

    const s = carga.datos;
    const general = peorDe([
        s.estado,
        ...s.ambientes.map((a) => a.estado),
        s.certificados.estado,
        ...Object.values(s.frontend).map((f) => f.estado),
    ]);

    return (
        <>
            <h1 className="cs-titulo">Salud del sistema</h1>
            <p className="cs-sub"><Frescura iso={s.generadoEl} cadaHoras={6} />. Solo lectura.</p>

            <div className={`cs-general ${general}`}>
                <div>
                    <strong>{{ bien: 'Todo bien', aviso: 'Con avisos', mal: 'Con problemas', nose: 'Incompleto' }[general]}</strong>
                    <p>
                        El estado general es el <strong>peor</strong> de todos los bloques: con un
                        solo problema, esto no dice «bien». Un bloque en «No se pudo medir» tampoco
                        cuenta como sano: significa que la consulta falló y no se sabe.
                    </p>
                </div>
            </div>

            {s.ambientes.map((a) => (
                <section className="cs-ambiente" key={a.stage}>
                    <h2>{a.stage} <Chip estado={a.estado} /></h2>
                    <div className="cs-grilla">
                        {enOrden(a.bloques).map((k) => {
                            const b = a.bloques[k];
                            return (
                                <article className={`cs-tarjeta ${b.estado}`} key={k}>
                                    <header><h3>{TITULO[k] ?? k}</h3><Chip estado={b.estado} /></header>
                                    <p className="cs-det">{b.detalle}</p>
                                    <Detalle clave={k} bloque={b} />
                                </article>
                            );
                        })}
                    </div>
                </section>
            ))}

            <section className="cs-ambiente">
                <h2>Transversal</h2>
                <div className="cs-grilla">
                    <article className={`cs-tarjeta ${s.certificados.estado}`}>
                        <header><h3>Certificados</h3><Chip estado={s.certificados.estado} /></header>
                        <p className="cs-det">{s.certificados.detalle}</p>
                        <table>
                            <thead><tr><th>Dominio</th><th>Estado</th><th className="n">Vence</th></tr></thead>
                            <tbody>{(s.certificados.items ?? []).map((c) => (
                                <tr key={c.nombres.join(',')}>
                                    <td className="mono">{c.nombres.join(', ')}{!c.enUso && <small>sin usar</small>}</td>
                                    <td><Chip estado={c.salud} /><small>{c.estado}</small></td>
                                    <td className="n">{c.dias === null ? 'sin dato' : `${c.dias} d`}</td>
                                </tr>
                            ))}</tbody>
                        </table>
                    </article>

                    {Object.entries(s.frontend).map(([amb, f]) => (
                        <article className={`cs-tarjeta ${f.estado}`} key={amb}>
                            <header><h3>Frontend {amb}</h3><Chip estado={f.estado} /></header>
                            <p className="cs-det">{f.detalle}</p>
                            {f.url && <p className="mono cs-nd" style={{ margin: 0 }}>{f.url}</p>}
                        </article>
                    ))}
                </div>
            </section>

            <footer className="cs-pie">
                <p>
                    <strong>Por qué «¿Alguien se enteraría?» va primero.</strong> Entre el 21 de
                    septiembre y el 20 de noviembre de 2026 las alarmas de este sistema no le
                    avisaban a nadie: la suscripción nunca se confirmó y SNS la borró a los tres
                    días. Dos meses sin vigilancia, con las seis alarmas en <code>OK</code>.
                </p>
                <p>
                    <code>INSUFFICIENT_DATA</code> en una alarma es normal: vigilan cosas que casi
                    nunca pasan. Lo que sería un problema es que la alarma no exista.
                </p>
            </footer>
        </>
    );
}
