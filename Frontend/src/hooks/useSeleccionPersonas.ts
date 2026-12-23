import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { workersApi, type Worker } from '../api/client';
import { useObraContext } from '../context/ObraContext';
import {
    gruposPorCargo, gruposPorCuadrilla, gruposPorRol, idsElegidos, SIN_SELECCION,
    type ModoSeleccion, type SeleccionGrupos, type TipoGrupo,
} from '../utils/gruposPersonas';
import { useCargoCatalog } from './useCargoCatalog';

const VACIA: Record<TipoGrupo, SeleccionGrupos> = { rol: SIN_SELECCION, cargo: SIN_SELECCION, cuadrilla: SIN_SELECCION };

/**
 * Elegir a un grupo de personas: carga a las de la obra elegida (mirando la
 * empresa, a todas) y guarda la selección que muestra `SelectorPersonas`. El
 * resultado es `ids`; quien necesite guardar los grupos tiene `modo` y `seleccion`.
 */
export function useSeleccionPersonas({ activo = true, obraId: obraPropia, soloActivas = false, alCargar }: {
    /** `false` mientras la pantalla no lo muestra (un modal cerrado): no pide nada. */
    activo?: boolean;
    /** La obra de la pantalla, si no es la elegida en la cabecera; `null` es toda la empresa. */
    obraId?: string | null;
    /** Sin las personas inactivas. */
    soloActivas?: boolean;
    /** Con las personas recién cargadas, por ejemplo para dejar a una ya elegida. */
    alCargar?: (workers: Worker[]) => void;
} = {}) {
    const { obras, selectedObraId } = useObraContext();
    const obraId = obraPropia === undefined ? selectedObraId : obraPropia;
    const { nombreCargo } = useCargoCatalog();
    const [workers, setWorkers] = useState<Worker[]>([]);
    const [carga, setCarga] = useState<'cargando' | 'lista' | 'fallo'>('cargando');
    const [modo, setModo] = useState<ModoSeleccion | null>(null);
    const [seleccion, setSeleccion] = useState(VACIA);
    const [personas, setPersonas] = useState<string[]>([]);

    const avisar = useRef(alCargar);
    useEffect(() => { avisar.current = alCargar; });
    const pedir = useCallback(() => {
        // Al cerrar o cambiar de obra, la respuesta que siga en camino ya no vale.
        let vigente = true;
        workersApi.list({ obraId: obraId ?? undefined }).then((res: { success: boolean; data?: Worker[] }) => {
            if (!vigente) return;
            if (!res.success || !res.data) { setCarga('fallo'); return; }
            const lista = soloActivas ? res.data.filter((w) => w.estado !== 'inactivo') : res.data;
            setWorkers(lista);
            setCarga('lista');
            avisar.current?.(lista);
        }).catch(() => { if (vigente) setCarga('fallo'); });
        return () => { vigente = false; };
    }, [obraId, soloActivas]);
    useEffect(() => (activo ? pedir() : undefined), [activo, pedir]);
    const reintentar = () => { setCarga('cargando'); pedir(); };

    const grupos = useMemo(() => ({
        rol: gruposPorRol(workers),
        cargo: gruposPorCargo(workers, nombreCargo),
        // Con una obra elegida, sus cuadrillas; mirando la empresa, las de todas.
        cuadrilla: gruposPorCuadrilla(workers, obraId ? obras.filter((o) => o.obraId === obraId) : obras),
    }), [workers, nombreCargo, obras, obraId]);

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
