/**
 * Elegir a un grupo de personas: los grupos que se ofrecen (roles, cargos,
 * cuadrillas) y las personas que resultan. Es el mismo criterio con que el
 * backend arma los destinatarios de una encuesta (`handlers/surveys`).
 */
import type { SurveyCrew, Worker } from '../api/client';
import { coincide } from './buscarPersonas.ts';

/** Las formas de elegir por grupos. */
export type TipoGrupo = 'rol' | 'cargo' | 'cuadrilla';

/** Todas las formas de elegir: 'obra' y 'todos' son todas las personas; 'personalizado', una por una. */
export type ModoSeleccion = 'todos' | 'obra' | TipoGrupo | 'personalizado';

export const esGrupo = (modo: ModoSeleccion | null): modo is TipoGrupo => modo === 'rol' || modo === 'cargo' || modo === 'cuadrilla';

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

/**
 * Un grupo por rol de sistema, con el nombre que le da la empresa. El `id` es el
 * código del rol; una ficha antigua puede traer el nombre, y el backend lo resuelve.
 * Sin el permiso de ver personas el listado no trae el rol y no hay grupos.
 */
export const gruposPorRol = (workers: Worker[]): GrupoDestino[] => {
    const grupos = new Map<string, GrupoDestino>();
    workers.forEach((w) => {
        if (!w.rol) return;
        const nombre = w.rolNombre || w.rol;
        const clave = w.rolTipo || nombre.toLowerCase();
        const grupo = grupos.get(clave) || { id: w.rolTipo || w.rol, nombre, personas: [] };
        grupo.personas.push(w);
        grupos.set(clave, grupo);
    });
    grupos.forEach((g) => g.personas.sort(porNombre));
    return ordenar([...grupos.values()]);
};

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

/**
 * A quiénes dirige una persona en la obra: un supervisor, a su cuadrilla; un
 * prevencionista, a sus supervisores y las cuadrillas de ellos. Vacío si no
 * tiene a nadie vinculado.
 */
export const equipoDe = (workers: Worker[], obraId: string | null | undefined, personaId: string): Worker[] => {
    if (!personaId) return [];
    const enObra = (w: Worker) => (w.asignaciones || []).find((a) => a.obraId === obraId);
    const supervisores = new Set(workers.filter((w) => enObra(w)?.prevencionistaPersonaId === personaId).map((w) => w.personaId));
    return workers.filter((w) => {
        const a = enObra(w);
        if (!a || w.personaId === personaId) return false;
        return a.supervisorPersonaId === personaId || supervisores.has(w.personaId)
            || (!!a.supervisorPersonaId && supervisores.has(a.supervisorPersonaId));
    });
};

/** Las personas distintas de los grupos elegidos, sin las que se quitaron. */
export const personasElegidas = (grupos: GrupoDestino[], elegidos: string[], excluidos: string[]): string[] => {
    const ids = new Set(grupos.filter((g) => elegidos.includes(g.id)).flatMap((g) => g.personas.map((w) => w.personaId)));
    excluidos.forEach((id) => ids.delete(id));
    return [...ids];
};

export interface SeleccionGrupos { elegidos: string[]; excluidos: string[] }

export const SIN_SELECCION: SeleccionGrupos = { elegidos: [], excluidos: [] };

/** A quiénes alcanza la selección, según cómo se esté eligiendo. */
export const idsElegidos = (
    modo: ModoSeleccion | null, workers: Worker[], grupos: Record<TipoGrupo, GrupoDestino[]>,
    seleccion: Record<TipoGrupo, SeleccionGrupos>, personas: string[],
): string[] => {
    if (modo === 'todos' || modo === 'obra') return workers.map((w) => w.personaId);
    if (esGrupo(modo)) return personasElegidas(grupos[modo], seleccion[modo].elegidos, seleccion[modo].excluidos);
    return modo === 'personalizado' ? personas : [];
};

const FALTA: Record<TipoGrupo, string> = { rol: 'Elige al menos un rol.', cargo: 'Elige al menos un cargo.', cuadrilla: 'Elige al menos una cuadrilla.' };

/** Qué decir cuando ya se eligió la forma pero todavía no hay nadie. */
export const faltaElegir = (modo: ModoSeleccion | null): string => (esGrupo(modo) ? FALTA[modo] : 'Elige al menos a una persona.');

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

/**
 * Marca o desmarca a una persona dentro de `grupo`. Marcar a alguien de un grupo
 * sin elegir lo elige solo con esa persona: el resto queda fuera, salvo quienes
 * ya la reciben por otro grupo. Un grupo que se queda sin nadie se desmarca.
 */
export const alternarPersona = (grupos: GrupoDestino[], sel: SeleccionGrupos, personaId: string, grupo: GrupoDestino): SeleccionGrupos => {
    if (sel.excluidos.includes(personaId)) {
        return { elegidos: sel.elegidos, excluidos: sel.excluidos.filter((id) => id !== personaId) };
    }
    const reciben = new Set(personasElegidas(grupos, sel.elegidos, sel.excluidos));
    if (!reciben.has(personaId)) {
        const resto = grupo.personas.map((w) => w.personaId)
            .filter((id) => id !== personaId && !reciben.has(id) && !sel.excluidos.includes(id));
        return { elegidos: [...sel.elegidos, grupo.id], excluidos: [...sel.excluidos, ...resto] };
    }
    const excluidos = [...sel.excluidos, personaId];
    const elegidos = sel.elegidos.filter((id) =>
        grupos.find((g) => g.id === id)?.personas.some((w) => !excluidos.includes(w.personaId)));
    return { elegidos, excluidos: limpiarExcluidos(grupos, elegidos, excluidos) };
};

const limpiarExcluidos = (grupos: GrupoDestino[], elegidos: string[], excluidos: string[]): string[] => {
    const quedan = new Set(personasElegidas(grupos, elegidos, []));
    return excluidos.filter((id) => quedan.has(id));
};

/** "Antonio Soto", "Antonio Soto y Beto Díaz", "Antonio Soto y 3 personas más". */
export const nombrar = (personas: Worker[]): string => {
    const [primera, segunda] = personas.map(nombrePersona);
    if (personas.length <= 1) return primera || '';
    return personas.length === 2 ? `${primera} y ${segunda}` : `${primera} y ${personas.length - 1} personas más`;
};

/**
 * Cómo quedó un grupo elegido a medias, por el lado más corto: "Sin Antonio Soto"
 * si falta la minoría, "Solo Beto Díaz" si está la minoría.
 */
export const resumenParcial = (dentro: Worker[], fuera: Worker[]): string => {
    if (dentro.length === 0 || fuera.length === 0) return '';
    return fuera.length <= dentro.length ? `Sin ${nombrar(fuera)}` : `Solo ${nombrar(dentro)}`;
};

export interface GrupoEncontrado {
    grupo: GrupoDestino;
    /** A quiénes nombra la búsqueda. Vacío si lo que coincide es el grupo entero. */
    coinciden: Worker[];
}

/**
 * Los grupos que muestra una búsqueda: por su propio nombre o por la gente que
 * tienen dentro. `sueltas` son las personas que coinciden y no están en ninguno.
 */
export const buscarEnGrupos = (
    grupos: GrupoDestino[], workers: Worker[], palabras: string[], nombreCargo: (codigo?: string | null) => string,
): { encontrados: GrupoEncontrado[]; sueltas: Worker[] } => {
    if (palabras.length === 0) return { encontrados: grupos.map((grupo) => ({ grupo, coinciden: [] })), sueltas: [] };
    const calza = (w: Worker) => coincide(palabras, [nombrePersona(w), w.rut, nombreCargo(w.cargo)]);
    const encontrados = grupos.flatMap((grupo) => {
        const elGrupo = coincide(palabras, [grupo.nombre, grupo.detalle]);
        // Si lo buscado es el cargo del grupo, todos lo tienen: no se nombra a nadie.
        const coinciden = grupo.personas.filter((w) => coincide(palabras, [nombrePersona(w), w.rut]) || (!elGrupo && calza(w)));
        return elGrupo || coinciden.length > 0 ? [{ grupo, coinciden }] : [];
    });
    const agrupadas = new Set(grupos.flatMap((g) => g.personas.map((w) => w.personaId)));
    return { encontrados, sueltas: workers.filter((w) => !agrupadas.has(w.personaId) && calza(w)).sort(porNombre) };
};
