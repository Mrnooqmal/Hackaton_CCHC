import { useCallback, useEffect, useRef, useState } from 'react';
import { incidentsApi, type IncidenteEliminado } from '../../api/incidents.api';
import { papeleraApi, type ElementoEliminado } from '../../api/papelera.api';
import { mensajeDeError } from '../../api/client';
import type { PersonaResponse } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useObraContext } from '../../context/ObraContext';
import { PERMISSIONS } from '../../permissions';
import { ETIQUETA_TIPO } from '../../utils/etiquetaTipoCaso';
import { fechaCorta } from '../../utils/papeles';
import type { ElementoPapelera } from '../../utils/papelera';

export function usePapelera(personas: PersonaResponse[]) {
    const { hasPermission } = useAuth();
    const { obras } = useObraContext();
    const [casos, setCasos] = useState<IncidenteEliminado[]>([]);
    const [otros, setOtros] = useState<ElementoEliminado[]>([]);
    const [cargando, setCargando] = useState(true);
    const [errorDeCarga, setErrorDeCarga] = useState('');
    // El índice tarda en reflejar una restauración: lo ya restaurado no vuelve a mostrarse.
    const restaurados = useRef(new Set<string>());

    const conIncidentes = hasPermission(PERMISSIONS.INCIDENTES_ELIMINAR) && hasPermission(PERMISSIONS.INCIDENTES_HISTORIAL);
    const conOtros = [PERMISSIONS.REPOSITORIO_SUBIR, PERMISSIONS.OBRA_SUBIR_DOCUMENTOS, PERMISSIONS.ENCUESTAS_ELIMINAR].some((p) => hasPermission(p));

    const cargar = useCallback(async () => {
        const fallas: string[] = [];
        const pedir = async <T,>(peticion: () => Promise<{ success: boolean; data?: T; error?: string }>, guardar: (data: T) => void) => {
            try {
                const res = await peticion();
                if (res.success && res.data) guardar(res.data);
                else fallas.push(res.error || 'No se pudo cargar la papelera.');
            } catch (err) {
                fallas.push(mensajeDeError(err, 'No se pudo cargar la papelera.'));
            }
        };
        await Promise.all([
            conIncidentes ? pedir(incidentsApi.getPapelera, (d) => setCasos(d.incidents.filter((c) => !restaurados.current.has(c.incidentId)))) : null,
            conOtros ? pedir(papeleraApi.listar, (d) => setOtros(d.items.filter((o) => !restaurados.current.has(o.id)))) : null,
        ]);
        setErrorDeCarga(fallas[0] || '');
        setCargando(false);
    }, [conIncidentes, conOtros]);

    useEffect(() => { void (async () => { await cargar(); })(); }, [cargar]);

    const nombreDeObra = (id?: string | null) => (id ? obras.find((o) => o.obraId === id)?.nombre || 'Obra no disponible' : '');
    const nombreDe = (id: string) => {
        const p = personas.find((x) => x.personaId === id);
        return p ? [p.nombre, p.apellido].filter(Boolean).join(' ') : 'persona no identificada';
    };

    const elementos: ElementoPapelera[] = [
        ...casos.map((c): ElementoPapelera => ({
            tipo: 'incidente',
            id: c.incidentId,
            titulo: c.descripcion || 'Caso sin descripción',
            detalle: [ETIQUETA_TIPO[c.tipo as keyof typeof ETIQUETA_TIPO], c.fecha ? fechaCorta(c.fecha.slice(0, 10)) : ''].filter(Boolean).join(' del '),
            obra: nombreDeObra(c.obraId),
            eliminadoEn: c.eliminado.en,
            eliminadoPor: nombreDe(c.eliminado.por),
            motivo: c.motivoEliminacion,
            bloqueo: c.restriccion === 'reservado' ? 'Solo el administrador lo puede restaurar' : c.restriccion ? 'Anonimizado: no se restaura' : undefined,
        })),
        ...otros.map((o): ElementoPapelera => ({
            tipo: o.tipo,
            id: o.id,
            titulo: o.titulo,
            detalle: o.detalle && o.detalle !== o.titulo ? o.detalle : '',
            obra: nombreDeObra(o.obraId),
            eliminadoEn: o.eliminado.en,
            eliminadoPor: o.eliminado.porNombre || 'persona no identificada',
            tieneArchivo: o.tieneArchivo,
        })),
    ];

    const restaurar = async (e: ElementoPapelera): Promise<string> => {
        try {
            const res = e.tipo === 'incidente' ? await incidentsApi.restaurar(e.id) : await papeleraApi.restaurar(e.tipo, e.id);
            if (!res.success) return res.error || 'No se pudo restaurar.';
            restaurados.current.add(e.id);
            if (e.tipo === 'incidente') setCasos((l) => l.filter((c) => c.incidentId !== e.id));
            else setOtros((l) => l.filter((o) => o.id !== e.id));
            return '';
        } catch (err) {
            return mensajeDeError(err, 'No se pudo restaurar.');
        }
    };

    return { elementos, cargando, errorDeCarga, cargar, restaurar };
}
