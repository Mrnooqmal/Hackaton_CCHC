/**
 * A quién le llega una encuesta: los grupos que se pueden elegir (cargos,
 * cuadrillas) y las personas que resultan. Es el mismo criterio con que el
 * backend arma los destinatarios (`handlers/surveys`).
 */
import type { SurveyCrew, Worker } from '../api/client';

export interface GrupoDestino {
    id: string;
    nombre: string;
    /** Lo que distingue a dos grupos con el mismo nombre (la obra de la cuadrilla). */
    detalle?: string;
    personas: Worker[];
    /** Quién dirige la cuadrilla. */
    supervisorId?: string;
    cuadrilla?: SurveyCrew;
}

export const nombrePersona = (w: Worker): string => `${w.nombre} ${w.apellido || ''}`.trim();

const porNombre = (a: Worker, b: Worker) => nombrePersona(a).localeCompare(nombrePersona(b), 'es');
const ordenar = (grupos: GrupoDestino[]) =>
    grupos.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || (a.detalle || '').localeCompare(b.detalle || '', 'es'));

/** Un grupo por cargo. El `id` es el código: es lo que guarda cada persona. */
export const gruposPorCargo = (workers: Worker[], nombreCargo: (codigo?: string | null) => string): GrupoDestino[] => {
    const grupos = new Map<string, GrupoDestino>();
    workers.forEach((w) => {
        if (!w.cargo) return;
        const clave = w.cargo.toLowerCase();
        const grupo = grupos.get(clave) || { id: w.cargo, nombre: nombreCargo(w.cargo), personas: [] };
        grupo.personas.push(w);
        grupos.set(clave, grupo);
    });
    grupos.forEach((g) => g.personas.sort(porNombre));
    return ordenar([...grupos.values()]);
};

/**
 * Un grupo por supervisor y obra, con el supervisor primero. El vínculo es por
 * obra; si el supervisor ya no está en ella no hay cuadrilla, igual que en
 * Equipo.
 */
export const gruposPorCuadrilla = (workers: Worker[], obras: { obraId: string; nombre: string }[]): GrupoDestino[] => {
    const grupos: GrupoDestino[] = [];
    obras.forEach((obra) => {
        const enObra = (w: Worker) => (w.asignaciones || []).find((a) => a.obraId === obra.obraId);
        const gente = new Map<string, Worker[]>();
        workers.forEach((w) => {
            const supervisorId = enObra(w)?.supervisorPersonaId;
            if (supervisorId) gente.set(supervisorId, [...(gente.get(supervisorId) || []), w]);
        });
        gente.forEach((suyos, supervisorId) => {
            const supervisor = workers.find((w) => w.personaId === supervisorId);
            if (!supervisor || !enObra(supervisor)) return;
            grupos.push({
                id: `${obra.obraId}/${supervisorId}`,
                nombre: `Cuadrilla de ${nombrePersona(supervisor)}`,
                detalle: obras.length > 1 ? obra.nombre : undefined,
                personas: [supervisor, ...suyos.filter((w) => w !== supervisor).sort(porNombre)],
                supervisorId,
                cuadrilla: { obraId: obra.obraId, supervisorPersonaId: supervisorId },
            });
        });
    });
    return ordenar(grupos);
};

/** Las personas distintas de los grupos elegidos, sin las que se quitaron. */
export const personasElegidas = (grupos: GrupoDestino[], elegidos: string[], excluidos: string[]): string[] => {
    const ids = new Set(grupos.filter((g) => elegidos.includes(g.id)).flatMap((g) => g.personas.map((w) => w.personaId)));
    excluidos.forEach((id) => ids.delete(id));
    return [...ids];
};

export interface SeleccionGrupos { elegidos: string[]; excluidos: string[] }

/**
 * Marca o desmarca un grupo. Marcar uno al que le falta gente la devuelve toda;
 * desmarcarlo olvida a quienes se habían quitado de él, salvo que sigan en otro
 * grupo elegido.
 */
export const alternarGrupo = (grupos: GrupoDestino[], sel: SeleccionGrupos, grupo: GrupoDestino): SeleccionGrupos => {
    const suyos = new Set(grupo.personas.map((w) => w.personaId));
    const completo = sel.elegidos.includes(grupo.id) && !sel.excluidos.some((id) => suyos.has(id));
    const parcial = sel.elegidos.includes(grupo.id) && !completo;
    if (!completo) {
        return {
            elegidos: parcial ? sel.elegidos : [...sel.elegidos, grupo.id],
            excluidos: sel.excluidos.filter((id) => !suyos.has(id)),
        };
    }
    return { elegidos: sel.elegidos.filter((id) => id !== grupo.id), excluidos: limpiarExcluidos(grupos, sel.elegidos.filter((id) => id !== grupo.id), sel.excluidos) };
};

/** Quita o devuelve a una persona. Un grupo que se queda sin nadie se desmarca. */
export const alternarPersona = (grupos: GrupoDestino[], sel: SeleccionGrupos, personaId: string): SeleccionGrupos => {
    const excluidos = sel.excluidos.includes(personaId)
        ? sel.excluidos.filter((id) => id !== personaId)
        : [...sel.excluidos, personaId];
    const elegidos = sel.elegidos.filter((id) =>
        grupos.find((g) => g.id === id)?.personas.some((w) => !excluidos.includes(w.personaId)));
    return { elegidos, excluidos: limpiarExcluidos(grupos, elegidos, excluidos) };
};

const limpiarExcluidos = (grupos: GrupoDestino[], elegidos: string[], excluidos: string[]): string[] => {
    const quedan = new Set(personasElegidas(grupos, elegidos, []));
    return excluidos.filter((id) => quedan.has(id));
};

/** "Sin Antonio Soto", "Sin Antonio Soto y Beto Díaz", "Sin Antonio Soto y 3 personas más". */
export const resumenExcluidos = (personas: Worker[]): string => {
    if (personas.length === 0) return '';
    const [primera, segunda] = personas.map(nombrePersona);
    if (personas.length === 1) return `Sin ${primera}`;
    return personas.length === 2 ? `Sin ${primera} y ${segunda}` : `Sin ${primera} y ${personas.length - 1} personas más`;
};
