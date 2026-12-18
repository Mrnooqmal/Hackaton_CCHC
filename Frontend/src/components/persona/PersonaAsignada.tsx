import type { ReactNode } from 'react';
import { getCargoLabel } from '../../utils/ds44';
import '../../css/asignar.css';

// Franja superior de los modales "Asignar contenido" de la ficha: a quién se
// le asigna (no se elige: es la persona de la ficha) y, a la derecha, lo que
// el modal permita decidir sobre su participación.
export default function PersonaAsignada({ persona, nota, children }: {
    persona: { nombre: string; apellido?: string; cargo?: string; fotoPerfil?: string | null; habilitado?: boolean };
    nota: ReactNode;
    children?: ReactNode;
}) {
    const nombre = `${persona.nombre} ${persona.apellido || ''}`.trim();
    const iniciales = `${persona.nombre?.[0] ?? ''}${persona.apellido?.[0] ?? ''}`.toUpperCase() || '?';
    const cargo = persona.cargo ? getCargoLabel(persona.cargo) || persona.cargo : null;
    return (
        <div className="asg-persona">
            <span className="asg-avatar" aria-hidden="true">
                {persona.fotoPerfil ? <img src={persona.fotoPerfil} alt="" /> : iniciales}
            </span>
            <span className="asg-persona-texto">
                <span className="asg-persona-nombre">{nombre}{cargo && <span className="asg-persona-cargo"> · {cargo}</span>}</span>
                <span className="asg-persona-nota">{nota}</span>
            </span>
            {children && <span className="asg-persona-accion">{children}</span>}
        </div>
    );
}
