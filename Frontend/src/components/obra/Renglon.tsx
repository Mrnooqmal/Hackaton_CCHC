import { LuArrowRight } from 'react-icons/lu';

/** Un renglón de los módulos: qué es, cómo está y qué se puede hacer. */
export function Renglon({ titulo, dato, falta = false, articulo, nota, amplio = false, children }: {
    titulo: string;
    dato: React.ReactNode;
    /** El dato pide hacer algo. */
    falta?: boolean;
    articulo?: string;
    /** Una segunda línea, si el dato no basta. */
    nota?: React.ReactNode;
    /** En el teléfono, las acciones bajan a su propia línea. */
    amplio?: boolean;
    children?: React.ReactNode;
}) {
    return (
        <div className={`pm-fila${amplio ? ' pm-fila--amplia' : ''}`}>
            <div className="pm-texto">
                <span className="pm-titulo">{titulo}</span>
                <span className="pm-dato"><span className={falta ? 'pm-falta' : undefined}>{dato}</span>{articulo && ` · ${articulo}`}</span>
                {nota && <span className="pm-dato">{nota}</span>}
            </div>
            {children && <div className="pm-acciones">{children}</div>}
        </div>
    );
}

/** Enlace de un renglón: solo lleva a otra parte, no cambia nada. */
export function Ver({ que, texto = 'Ver', onClick }: { que: string; texto?: string; onClick: () => void }) {
    return (
        <button type="button" className="pm-ver" aria-label={`${texto} ${que}`} onClick={onClick}>
            {texto} <LuArrowRight size={16} aria-hidden="true" />
        </button>
    );
}

export function RenglonesSkeleton({ filas }: { filas: number }) {
    return (
        <div className="pm-lista" aria-busy="true" aria-label="Cargando">
            {Array.from({ length: filas }, (_, i) => (
                <div key={i} className="pm-fila">
                    <div className="pm-texto" style={{ gap: 9 }}>
                        <span className="ob-skel" style={{ width: '46%', height: 13 }} />
                        <span className="ob-skel" style={{ width: '64%', height: 11 }} />
                    </div>
                </div>
            ))}
        </div>
    );
}

/** Lo que no se pudo cargar no es lo mismo que una lista vacía. */
export function NoCargo({ mensaje, onReintentar }: { mensaje: string; onReintentar: () => void }) {
    return (
        <div className="pm-fila">
            <p className="pm-aviso pm-texto" role="alert">{mensaje}</p>
            <button type="button" className="ob-btn" onClick={onReintentar}>Reintentar</button>
        </div>
    );
}
