import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { IconType } from 'react-icons';
import { FiMoreHorizontal } from 'react-icons/fi';

export interface ActionMenuItem {
    label: string;
    icon: IconType;
    onClick: () => void;
    /** Acción que quita algo: va en el color de alerta. */
    peligro?: boolean;
    disabled?: boolean;
}

/** Botón "⋯" con las acciones poco frecuentes de un elemento. */
export default function ActionMenu({ label, items }: { label: string; items: ActionMenuItem[] }) {
    const id = useId();
    const botonRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ top: number; right: number; arriba: boolean } | null>(null);

    const total = items.length;
    /** Junto al botón; si el botón salió de la pantalla, se cierra. */
    const ubicar = useCallback(() => {
        const r = botonRef.current?.getBoundingClientRect();
        if (!r || r.bottom < 0 || r.top > window.innerHeight) { setPos(null); return; }
        const alto = total * 40 + 16;
        const arriba = window.innerHeight - r.bottom < alto && r.top > alto;
        setPos({ top: arriba ? r.top - 4 : r.bottom + 4, right: document.documentElement.clientWidth - r.right, arriba });
    }, [total]);
    const cerrar = (devolverFoco = true) => {
        setPos(null);
        if (devolverFoco) botonRef.current?.focus();
    };

    const abierto = pos !== null;
    useEffect(() => {
        if (!abierto) return;
        menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    }, [abierto]);

    // El menú es fijo: si la página se mueve, sigue a su botón.
    useEffect(() => {
        if (!abierto) return;
        window.addEventListener('scroll', ubicar, true);
        window.addEventListener('resize', ubicar);
        return () => {
            window.removeEventListener('scroll', ubicar, true);
            window.removeEventListener('resize', ubicar);
        };
    }, [abierto, ubicar]);

    const alTeclear = (e: React.KeyboardEvent) => {
        if (e.key === 'Escape') { e.stopPropagation(); cerrar(); return; }
        if (e.key === 'Tab') { cerrar(); return; }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const botones = [...menuRef.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        const i = botones.indexOf(document.activeElement as HTMLButtonElement);
        botones[(i + (e.key === 'ArrowDown' ? 1 : -1) + botones.length) % botones.length]?.focus();
    };

    return (
        <>
            <button ref={botonRef} type="button" className="ui-menu-boton" aria-label={label} title={label}
                aria-haspopup="menu" aria-expanded={abierto} aria-controls={abierto ? id : undefined}
                onClick={() => (abierto ? cerrar() : ubicar())}>
                <FiMoreHorizontal size={18} aria-hidden="true" />
            </button>
            {pos && createPortal(
                <>
                    <div className="ui-menu-fondo" onClick={() => cerrar(false)} />
                    <div ref={menuRef} id={id} role="menu" aria-label={label} className="ui-menu" onKeyDown={alTeclear}
                        style={{ top: pos.top, right: pos.right, transform: pos.arriba ? 'translateY(-100%)' : undefined }}>
                        {items.map(({ label: texto, icon: Icono, onClick, peligro, disabled }) => (
                            <button key={texto} type="button" role="menuitem" disabled={disabled}
                                className={peligro ? 'is-peligro' : undefined}
                                onClick={() => { cerrar(); onClick(); }}>
                                <Icono size={15} aria-hidden="true" /> {texto}
                            </button>
                        ))}
                    </div>
                </>,
                document.body,
            )}
        </>
    );
}
