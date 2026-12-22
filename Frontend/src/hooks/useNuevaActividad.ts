import { useEffect, useState } from 'react';
import {
    activitiesApi, tenantsApi, workersApi,
    type CatalogosActividad, type PermisosTrabajoDef, type PermisoTrabajo,
    type PlanificacionActividad, type Worker,
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import { hoyISO } from '../utils/seguimientoActividad';

// Crear una actividad: estado del formulario, catálogos, trabajadores de la
// obra y el envío con sus validaciones. Lo usan la página "Nueva actividad" y
// el modal de la ficha de una persona, para que ambos creen lo mismo.

export const formActividadInicial = () => ({
    tipo: 'CHARLA_5MIN',
    subtipo: '',
    titulo: '',
    descripcion: '',
    relatorId: '',
    fecha: hoyISO(),
    horaInicio: new Date().toTimeString().slice(0, 5),
    horaFin: '',
    ubicacion: '',
    asistentesRequeridos: [] as string[],
    // Periodicidad: 'unica' (sin repetición) o repetir hasta una fecha.
    frecuencia: 'unica' as 'unica' | 'diaria' | 'semanal' | 'mensual',
    repetirHasta: '',
    // Vínculo con un ítem de onboarding (si se agendó desde el Equipo).
    kitItemKey: '' as string,
    // Evaluación de aprendizaje (solo CAPACITACION). El kit del cargo exige
    // 70% general y 90% en altura/SPDC: son las dos únicas notas admitidas.
    evaluacionExigida: false,
    evaluacionNotaMinima: 70 as 70 | 90,
    planificacion: { observaciones: '' } as PlanificacionActividad,
    permisosTrabajo: [] as PermisoTrabajo[],
});
export type FormActividad = ReturnType<typeof formActividadInicial>;

/** Tipos que llevan la planificación del día (DS 44). */
export const TIPOS_CON_PLANIFICACION = ['CHARLA_5MIN', 'ART', 'REUNION_COMITE'];
/** Tipos que admiten permisos de trabajo especiales. */
export const TIPOS_CON_PERMISOS = ['CHARLA_5MIN', 'ART'];

export function useNuevaActividad(obraId: string | null | undefined, { onErrorCatalogos }: { onErrorCatalogos?: () => void } = {}) {
    const { user } = useAuth();
    const [workers, setWorkers] = useState<Worker[]>([]);
    const [cargandoWorkers, setCargandoWorkers] = useState(false);
    const [catalogos, setCatalogos] = useState<CatalogosActividad | null>(null);
    const [permisosDef, setPermisosDef] = useState<PermisosTrabajoDef>({});
    const [form, setForm] = useState<FormActividad>(formActividadInicial);
    const [enviando, setEnviando] = useState(false);

    useEffect(() => {
        if (!obraId) { setWorkers([]); return; }
        let vivo = true;
        setCargandoWorkers(true);
        workersApi.list({ obraId }).then((res) => {
            if (vivo && res.success && res.data) setWorkers(res.data);
        }).catch(() => {}).finally(() => { if (vivo) setCargandoWorkers(false); });
        return () => { vivo = false; };
    }, [obraId]);

    useEffect(() => {
        if (!user?.tenantId) return;
        tenantsApi.getCatalogosActividad(user.tenantId).then((res) => {
            if (res.success && res.data) {
                setCatalogos(res.data.catalogos);
                setPermisosDef(res.data.permisosTrabajoDef);
            }
        }).catch(() => onErrorCatalogos?.());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.tenantId]);

    // Trabajadores visibles para un relator: si es supervisor, su cuadrilla; si
    // es prevencionista, los supervisores a su cargo y las cuadrillas de ellos.
    // Si el relator está por encima de la cadena o no hay vínculos cargados,
    // se muestra toda la obra.
    const grupoDelRelator = (relatorId: string): { list: Worker[]; scoped: boolean } => {
        if (!relatorId) return { list: workers, scoped: false };
        const asigOf = (w: Worker) => (w.asignaciones || []).find((a) => a.obraId === obraId);
        const supsDelPrev = new Set(
            workers.filter((w) => asigOf(w)?.prevencionistaPersonaId === relatorId).map((w) => w.personaId)
        );
        const list = workers.filter((w) => {
            const a = asigOf(w);
            if (!a) return false;
            if (a.supervisorPersonaId === relatorId) return true;
            if (supsDelPrev.has(w.personaId)) return true;
            if (a.supervisorPersonaId && supsDelPrev.has(a.supervisorPersonaId)) return true;
            return false;
        });
        return list.length ? { list, scoped: true } : { list: workers, scoped: false };
    };

    const alternarAsistente = (personaId: string) => {
        setForm((prev) => ({
            ...prev,
            asistentesRequeridos: prev.asistentesRequeridos.includes(personaId)
                ? prev.asistentesRequeridos.filter((id) => id !== personaId)
                : [...prev.asistentesRequeridos, personaId],
        }));
    };

    /** Valida y crea. Devuelve los datos creados (una o una serie) o un mensaje de error. */
    const crear = async (): Promise<{ ok: true; serie: boolean; count: number } | { ok: false; error: string }> => {
        if (!obraId) return { ok: false, error: 'Selecciona una obra antes de crear una actividad.' };
        if (!form.titulo.trim()) return { ok: false, error: 'El título es obligatorio.' };
        if (!form.relatorId) return { ok: false, error: 'Debes asignar un relator.' };
        if (form.tipo === 'CAPACITACION' && !form.subtipo) return { ok: false, error: 'Elige el tipo de capacitación (DS44).' };
        if (TIPOS_CON_PERMISOS.includes(form.tipo) && !catalogos) {
            return { ok: false, error: 'No se pudieron cargar los catálogos de actividades. Recarga la página para crear charlas o ART.' };
        }
        const payload: any = { ...form, obraId };
        // El subtipo solo aplica a capacitaciones.
        if (payload.tipo !== 'CAPACITACION') delete payload.subtipo;
        // La evaluación viaja como bloque; los flags del form no son del API.
        delete payload.evaluacionExigida;
        delete payload.evaluacionNotaMinima;
        if (payload.tipo === 'CAPACITACION' && form.evaluacionExigida) {
            payload.evaluacion = { exigida: true, notaMinima: form.evaluacionNotaMinima };
        }
        if (!payload.horaFin) delete payload.horaFin;
        if (!payload.ubicacion) delete payload.ubicacion;
        if (!payload.kitItemKey) delete payload.kitItemKey;
        // Periodicidad: validar que la repetición tenga fecha de término.
        if (payload.frecuencia === 'unica') {
            delete payload.frecuencia;
            delete payload.repetirHasta;
        } else if (!payload.repetirHasta) {
            return { ok: false, error: 'Indica hasta qué fecha se debe repetir la actividad.' };
        } else if (payload.repetirHasta < payload.fecha) {
            return { ok: false, error: 'La fecha de término debe ser posterior a la fecha de inicio.' };
        }
        // La planificación completa solo aplica a charlas/ART; para el resto
        // solo viajan las observaciones (si las hay).
        if (!TIPOS_CON_PERMISOS.includes(payload.tipo)) {
            const obs = payload.planificacion?.observaciones?.trim();
            payload.planificacion = obs ? { observaciones: obs } : undefined;
            payload.permisosTrabajo = undefined;
        }
        setEnviando(true);
        try {
            const res = await activitiesApi.create(payload);
            if (res.success && res.data) {
                const data = res.data as any;
                return { ok: true, serie: Boolean(data?.serie), count: data?.count || 1 };
            }
            return { ok: false, error: res.error || 'Error al crear la actividad.' };
        } catch {
            return { ok: false, error: 'Error de conexión. Intenta nuevamente.' };
        } finally {
            setEnviando(false);
        }
    };

    return { form, setForm, workers, cargandoWorkers, catalogos, permisosDef, enviando, grupoDelRelator, alternarAsistente, crear };
}
