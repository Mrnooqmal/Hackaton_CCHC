import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { workersApi, type Worker } from '../api/client';
import { useObraContext } from '../context/ObraContext';
import {
    gruposPorCargo, gruposPorCuadrilla, gruposPorRol, idsElegidos, SIN_SELECCION,
    type GrupoDestino, type ModoSeleccion, type SeleccionGrupos, type TipoGrupo,
} from '../utils/gruposPersonas';
import { useCargoCatalog } from './useCargoCatalog';

const VACIA: Record<TipoGrupo, SeleccionGrupos> = { rol: SIN_SELECCION, cargo: SIN_SELECCION, cuadrilla: SIN_SELECCION };

const NADIE: string[] = [];

export type CargaPersonas = 'cargando' | 'lista' | 'fallo';

export interface ListaPersonas { workers: Worker[]; carga: CargaPersonas; reintentar: () => void }

/**
 * Elegir a un grupo de personas: carga a las de la obra elegida (mirando la
 * empresa, a todas) y guarda la selección que muestra `SelectorPersonas`. El
 * resultado es `ids`; quien necesite guardar los grupos tiene `modo` y `seleccion`.
 */
export function useSeleccionPersonas({ activo = true, obraId: obraPropia, soloActivas = false, lista, sinPersonas = NADIE, alCargar }: {
    /** `false` mientras la pantalla no lo muestra (un modal cerrado): no pide nada. */
    activo?: boolean;
    /** La obra de la pantalla, si no es la elegida en la cabecera; `null` es toda la empresa. */
    obraId?: string | null;
    /** Sin las personas inactivas. */
    soloActivas?: boolean;
    /** Las personas que la pantalla ya cargó por su cuenta: no se vuelven a pedir. */
    lista?: ListaPersonas;
    /** Quienes no se pueden elegir (el relator de una actividad). Su cuadrilla sí se ofrece. */
    sinPersonas?: string[];
    /** Con las personas recién cargadas, por ejemplo para dejar a una ya elegida. */
    alCargar?: (workers: Worker[]) => void;
} = {}) {
    const { obras, selectedObraId } = useObraContext();
    const obraId = obraPropia === undefined ? selectedObraId : obraPropia;
    const { nombreCargo } = useCargoCatalog();
    const [cargados, setCargados] = useState<Worker[]>([]);
    const [cargaPropia, setCarga] = useState<CargaPersonas>('cargando');
    const [modo, setModo] = useState<ModoSeleccion | null>(null);
    const [seleccion, setSeleccion] = useState(VACIA);
    const [elegidas, setPersonas] = useState<string[]>([]);

    const avisar = useRef(alCargar);
    useEffect(() => { avisar.current = alCargar; });
    const pedir = useCallback(() => {
        // Al cerrar o cambiar de obra, la respuesta que siga en camino ya no vale.
        let vigente = true;
        workersApi.list({ obraId: obraId ?? undefined }).then((res: { success: boolean; data?: Worker[] }) => {
            if (!vigente) return;
            if (!res.success || !res.data) { setCarga('fallo'); return; }
            const recibidos = soloActivas ? res.data.filter((w) => w.estado !== 'inactivo') : res.data;
            setCargados(recibidos);
            setCarga('lista');
            avisar.current?.(recibidos);
        }).catch(() => { if (vigente) setCarga('fallo'); });
        return () => { vigente = false; };
    }, [obraId, soloActivas]);
    const pide = activo && !lista;
    useEffect(() => (pide ? pedir() : undefined), [pide, pedir]);
    const reintentar = lista?.reintentar ?? (() => { setCarga('cargando'); pedir(); });
    const carga = lista?.carga ?? cargaPropia;

    const ajenos = lista?.workers;
    const todos = useMemo(
        () => (ajenos ? (soloActivas ? ajenos.filter((w) => w.estado !== 'inactivo') : ajenos) : cargados),
        [ajenos, cargados, soloActivas],
    );
    // Por contenido: la pantalla suele armar la lista en cada render.
    const claveFuera = sinPersonas.join(' ');
    const fuera = useMemo(() => new Set(claveFuera ? claveFuera.split(' ') : []), [claveFuera]);
    const workers = useMemo(() => todos.filter((w) => !fuera.has(w.personaId)), [todos, fuera]);

    const grupos = useMemo(() => {
        const sinEllas = (gs: GrupoDestino[]) => (fuera.size > 0
            ? gs.map((g) => ({ ...g, personas: g.personas.filter((w) => !fuera.has(w.personaId)) })).filter((g) => g.personas.length > 0)
            : gs);
        return {
            rol: sinEllas(gruposPorRol(todos)),
            cargo: sinEllas(gruposPorCargo(todos, nombreCargo)),
            // Con una obra elegida, sus cuadrillas; mirando la empresa, las de todas.
            cuadrilla: sinEllas(gruposPorCuadrilla(todos, obraId ? obras.filter((o) => o.obraId === obraId) : obras)),
        };
    }, [todos, fuera, nombreCargo, obras, obraId]);

    const personas = useMemo(() => elegidas.filter((id) => !fuera.has(id)), [elegidas, fuera]);
    const ids = useMemo(() => idsElegidos(modo, workers, grupos, seleccion, personas), [modo, workers, grupos, seleccion, personas]);

    const reiniciar = () => { setModo(null); setSeleccion(VACIA); setPersonas([]); };

    return {
        workers, carga, reintentar, nombreCargo,
        /** Nombre de la obra de la que son `workers`; null mirando la empresa. */
        obra: obraId ? obras.find((o) => o.obraId === obraId)?.nombre || 'esta obra' : null,
        obraId,
        modo, setModo,
        grupos, seleccion,
        setGrupos: (tipo: TipoGrupo, s: SeleccionGrupos) => setSeleccion((prev) => ({ ...prev, [tipo]: s })),
        personas, setPersonas,
        /** personaIds de quienes quedaron elegidos, sin repetir. */
        ids,
        reiniciar,
    };
}

export type SeleccionPersonas = ReturnType<typeof useSeleccionPersonas>;
