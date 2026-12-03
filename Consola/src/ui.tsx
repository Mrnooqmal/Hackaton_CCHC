import type { ReactNode } from 'react';
import { ETIQUETA_ESTADO, frescura, type Carga, type Estado } from './datos';

/**
 * El distintivo de un estado.
 *
 * `texto` existe porque el color y la palabra son cosas distintas: los estados
 * de un ticket (recibido / en curso / resuelto) usan los mismos colores que la
 * salud del sistema, pero no se llaman igual.
 */
export function Chip({ estado, texto }: { estado: Estado; texto?: string }) {
    return <span className={`cs-chip ${estado}`}>{texto ?? ETIQUETA_ESTADO[estado]}</span>;
}

/** Un número que puede no existir. Nunca se dibuja un 0 por un dato ausente. */
export function Numero({ valor, sufijo = '' }: { valor: number | null | undefined; sufijo?: string }) {
    if (valor === null || valor === undefined) return <span className="cs-nd">sin datos</span>;
    return <>{valor.toLocaleString('es-CL')}{sufijo}</>;
}

export function Kpi({ valor, etiqueta, sufijo = '' }: { valor: number | null | undefined; etiqueta: string; sufijo?: string }) {
    return (
        <div className="cs-tarjeta cs-kpi">
            <b><Numero valor={valor} sufijo={sufijo} /></b>
            <span>{etiqueta}</span>
        </div>
    );
}

/** Barra de cumplimiento, con los mismos cortes 80/50 que usa la aplicación. */
export function Progreso({ progreso, pie }: { progreso: number | null; pie?: string }) {
    if (progreso === null) return <span className="cs-nd">sin exigibles</span>;
    const clase = progreso >= 80 ? 'alto' : progreso >= 50 ? 'medio' : 'bajo';
    return (
        <div className="cs-prog">
            <div className="cs-barra"><i className={clase} style={{ width: `${Math.max(progreso, 1.5)}%` }} /></div>
            <b>{progreso}%</b>
            {pie && <small>{pie}</small>}
        </div>
    );
}

export function Barras({ datos, maximo }: { datos: Array<[string, number]>; maximo?: number }) {
    const tope = maximo ?? Math.max(...datos.map(([, n]) => n), 1);
    return (
        <>
            {datos.map(([k, n]) => (
                <div className="cs-fila-barra" key={k}>
                    <span>{k}</span>
                    <i style={{ width: `${(n / tope) * 100}%` }} />
                    <span>{n.toLocaleString('es-CL')}</span>
                </div>
            ))}
        </>
    );
}

/**
 * Cuándo se calculó el dato que se está mirando.
 *
 * Va siempre visible: estas cifras las produce un proceso nocturno, y si el
 * proceso se detuviera la consola mostraría los mismos números para siempre sin
 * que nadie lo note. Pasadas 36 h lo dice en amarillo; pasadas 72, en rojo.
 */
export function Frescura({ iso, cadaHoras = 24 }: { iso: string | undefined; cadaHoras?: number }) {
    const f = frescura(iso, cadaHoras);
    return (
        <span>
            Calculado {f.texto}
            {f.estado !== 'bien' && <> · <Chip estado={f.estado} /></>}
        </span>
    );
}

/**
 * Lo que se muestra mientras no hay datos.
 *
 * «No está» y «falló» se dicen distinto a propósito: los datos no están en el
 * repositorio y se suben recién al publicar, así que la ausencia es el estado
 * normal y no un error que haya que ir a arreglar.
 */
export function Estado404({ carga, queEs, comoSeGenera }: {
    carga: Carga<unknown>;
    queEs: string;
    comoSeGenera: ReactNode;
}) {
    if (carga.estado === 'cargando') return <p className="cs-nd">Cargando {queEs}…</p>;
    if (carga.estado === 'error') {
        return (
            <div className="cs-nota">
                <h3>No se pudo leer {queEs}</h3>
                <p>{carga.motivo}</p>
            </div>
        );
    }
    return (
        <div className="cs-nota">
            <h3>Todavía no hay {queEs} publicados</h3>
            <p>
                Esto es lo esperado: <strong>los datos no viven en el repositorio.</strong> Se
                vuelcan en el momento de publicar y se suben detrás de la clave de esta consola,
                que la pide CloudFront antes de entregar cualquier archivo.
            </p>
            <p>{comoSeGenera}</p>
        </div>
    );
}
