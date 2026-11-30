import { useCallback, useEffect, useState } from 'react';
import { incidentsApi, type CasoResumen } from '../api/client';
import { ordenarResumenes } from '../utils/casosDelRepositorio';
import { useAlVolverLaSenal } from './useSenal';

const SIN_CASOS: CasoResumen[] = [];

export interface CasosDeLaObraCargados {
    casos: CasoResumen[];
    cargando: boolean;
    error: string;
    recargar: () => void;
}

export function useCasosDeLaObra(obraId: string | null | undefined, habilitado: boolean): CasosDeLaObraCargados {
    const [recarga, setRecarga] = useState(0);
    const [cargado, setCargado] = useState<{ clave: string; casos: CasoResumen[]; error: string } | null>(null);
    const activo = habilitado && Boolean(obraId);
    const clave = `${obraId}:${recarga}`;

    useEffect(() => {
        if (!activo || !obraId) return undefined;
        let cancelado = false;
        incidentsApi.getCasosResumen(obraId).then((res) => {
            if (cancelado) return;
            if (res.success && res.data) setCargado({ clave, casos: ordenarResumenes(res.data), error: '' });
            else setCargado({ clave, casos: [], error: res.error || 'No se pudieron cargar los casos de la obra.' });
        }).catch(() => {
            if (!cancelado) setCargado({ clave, casos: [], error: 'Error de conexión al cargar los casos de la obra.' });
        });
        return () => { cancelado = true; };
    }, [activo, obraId, clave]);

    const recargar = useCallback(() => setRecarga((n) => n + 1), []);
    const actual = activo && cargado?.clave === clave ? cargado : null;
    useAlVolverLaSenal(recargar, Boolean(actual?.error));

    return {
        casos: actual?.casos ?? SIN_CASOS,
        cargando: activo && !actual,
        error: actual?.error ?? '',
        recargar,
    };
}
