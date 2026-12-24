import { useEffect, useState } from 'react';
import { estructuraApi } from '../api/estructura.api';
import type { ResumenCompletitud } from '../utils/completitud';
import { AMBITO } from '../utils/estructuraPreventiva';

/**
 * El avance del formulario DS 44, del mismo motor que la carpeta: el número de
 * afuera es el de adentro. Se vuelve a pedir cada vez que se activa, porque en
 * la carpeta pudo cambiar.
 *
 * `undefined` mientras carga; `null` si no se pudo obtener: no se muestra un cero.
 */
export function useAvanceFuf(tenantId: string, obraId: string | null | undefined, activo: boolean) {
    const clave = `${tenantId}:${obraId || ''}`;
    const [cargado, setCargado] = useState<{ clave: string; resumen: ResumenCompletitud | null } | null>(null);

    useEffect(() => {
        if (!activo || !tenantId) return undefined;
        let cancelado = false;
        const guardar = (resumen: ResumenCompletitud | null) => { if (!cancelado) setCargado({ clave, resumen }); };
        estructuraApi.completitud(tenantId, obraId ? AMBITO.OBRA : AMBITO.EMPRESA, obraId)
            .then((res) => guardar(res.data?.resumen ?? null))
            .catch(() => guardar(null));
        return () => { cancelado = true; };
    }, [activo, tenantId, obraId, clave]);

    if (!tenantId) return null;
    return cargado?.clave === clave ? cargado.resumen : undefined;
}
