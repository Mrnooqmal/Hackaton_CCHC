import { useCallback, useEffect, useState } from 'react';
import { incidentsApi, type PapelDelCaso } from '../api/client';

interface PapelesCargados {
    clave: string;
    archivos: PapelDelCaso[];
    fotos?: { url: string | null }[];
    error: string;
    informeNoDisponible?: boolean;
}

export function usePapelesDelCaso(incidentId: string) {
    const [recarga, setRecarga] = useState(0);
    const [cargado, setCargado] = useState<PapelesCargados | null>(null);
    const clave = `${incidentId}:${recarga}`;

    useEffect(() => {
        let cancelado = false;
        incidentsApi.getDocuments(incidentId).then((res) => {
            if (cancelado) return;
            if (res.success && res.data) {
                const { archivos, fotos, informeNoDisponible } = res.data;
                setCargado({ clave, archivos, fotos, error: '', informeNoDisponible });
            } else setCargado({ clave, archivos: [], error: res.error || 'No se pudieron cargar los papeles del caso.' });
        }).catch(() => {
            if (!cancelado) setCargado({ clave, archivos: [], error: 'Error de conexión al cargar los papeles del caso.' });
        });
        return () => { cancelado = true; };
    }, [incidentId, clave]);

    const recargar = useCallback(() => setRecarga((n) => n + 1), []);

    return { actual: cargado && cargado.clave === clave ? cargado : null, recargar };
}
