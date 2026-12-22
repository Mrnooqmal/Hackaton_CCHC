import { apiRequest, apiBaseUrl } from './client';
import type { PersonaResponse } from './types';

// ── Tipos del wizard de carga masiva ────────────────────────────────────────
// Campos editables de una fila (los que el usuario puede corregir en la tabla).
export interface BulkRowInput {
    filaExcel: number;
    rut: string;
    nombre: string;
    apellidoPaterno?: string;
    apellidoMaterno?: string;
    fechaNacimiento?: string;
    email?: string;
    rol: string;
    cargo?: string;
    obra?: string;
    supervisor?: string;
    nivelEscolar?: string;
    contactoEmergenciaNombre?: string;
    contactoEmergenciaTelefono?: string;
    contactoEmergenciaRelacion?: string;
    cursos?: string;
}
// Fila del preview: los campos + el resultado de validación del backend.
export interface BulkPreviewRow extends BulkRowInput {
    estado: 'ok' | 'advertencia' | 'error' | 'omitida';
    errores: string[];
    advertencias: string[];
    omision?: string | null;
    yaExisteEnEmpresa?: boolean;
    obraIds: string[];
    supervisorRutKey: string | null;
}
export interface BulkCatalogos {
    roles: string[];
    rolesSupervisor?: string[];
    cargos: string[];
    /** Los mismos cargos con su código, para avisar de uno que no existe. */
    catalogoCargos?: Array<{ codigo: string; label: string }>;
    obras: Array<{ label: string; codigo: string | null; obraId: string }>;
    supervisores: Array<{ rut: string; nombre: string; enSistema: boolean }>;
}
export interface BulkResumen { total: number; ok: number; advertencias: number; errores: number; omitidas?: number }

// Capacitación/actividad a la que asistió la persona (historial cross-obra).
export interface Capacitacion {
    activityId: string;
    tipo: string;
    tipoDescripcion: string | null;
    subtipo: string | null;
    subtipoDescripcion: string | null;
    titulo: string;
    fecha: string | null;
    obraId: string | null;
    estado: string | null;
    firmaToken: string | null;
    firmadaEn: string | null;
}
export interface FilaEnReintento {
    fila: number;
    rut: string | null;
    intentos: number;
    maxIntentos: number;
    explicacion: string;
    detalle: string | null;
    reintentandoAhora: boolean;
    proximoIntentoEn: string | null;
}
/** Estado de una carga masiva en cola (D-24): el progreso vive en el servidor. */
export type EstadoCarga = 'en_proceso' | 'completada' | 'completada_con_errores' | 'encolado_incompleto';
export interface CargaEstado {
    cargaId: string;
    estado: EstadoCarga;
    creadaEn: string;
    terminadaEn: string | null;
    iniciadaPor?: { personaId: string; nombre: string | null };
    total: number;
    procesadas: number;
    creadas: number;
    fallidas: number;
    omitidas?: number;
    filasOmitidas?: Array<{ fila: number; rut: string | null; motivo: string }>;
    filasFallidas: Array<{ fila: number; rut: string | null; motivo: string; tipoFallo: 'duplicado' | 'error'; reintentable: boolean }>;
    filasEnReintento?: FilaEnReintento[];
    correosFallidos: Array<{ fila: number; rut: string | null; correo: 'fallido' | 'suprimido' }>;
    avisos: Array<{ fila: number; rut: string | null; aviso: string }>;
    supervisoresAsignados?: number;
    sinSupervisor?: Array<{ fila: number; motivo: 'sin_obra' | 'no_encontrado' }>;
}
export type CargaResumen = Pick<CargaEstado, 'cargaId' | 'estado' | 'creadaEn' | 'total' | 'procesadas' | 'creadas' | 'fallidas' | 'omitidas' | 'iniciadaPor'>;

// ========================================
// PERSONAS API (Multi-tenant)
// ========================================
export interface ResumenReactivacion {
    reactivadas: number;
    yaReactivadas: number;
    omitidas: { temporalVigente: number; sinPermiso: number; sinInicial: number; conflicto: number };
    restantes: number;
    vence: string;
}

/** Cómo salió una persona de una obra: 'obra' = la quitaron de ella; 'empresa' = la desvincularon. */
export interface SalidaDeObra { tipo: 'obra' | 'empresa'; fecha: string | null; motivo: string }

export const personasApi = {
    create: (tenantId: string, data: {
        rut: string;
        nombre: string;
        apellidoPaterno?: string;
        apellidoMaterno?: string;
        fechaNacimiento?: string;
        email?: string;
        rol: string;
        cargo?: string;
        tieneAccesoWeb?: boolean;
        obraIds?: string[];
        solicitanteId?: string;
        nivelEscolar?: string;
        contactoEmergencia?: { nombre?: string; telefono?: string; relacion?: string };
        cursos?: Array<{ nombre: string }>;
    }) =>
        apiRequest<{ message: string; persona: PersonaResponse; enlaceActivacion: 'enviado' | 'fallido' | 'suprimido' | 'sin-correo' }>(
            `/personas?tenantId=${tenantId}`, {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    list: (tenantId: string, filters?: { rol?: string; estado?: string; obraId?: string; incluirBloqueadas?: boolean; sinSalud?: boolean }) => {
        const params = new URLSearchParams({ tenantId });
        // Sin datos de salud: para pantallas que solo eligen o nombran personas.
        if (filters?.sinSalud) params.append('sinSalud', '1');
        // Solo lo respeta el backend para quien gestiona derechos de los titulares.
        if (filters?.incluirBloqueadas) params.append('incluirBloqueadas', '1');
        if (filters?.rol) params.append('rol', filters.rol);
        if (filters?.estado) params.append('estado', filters.estado);
        if (filters?.obraId) params.append('obraId', filters.obraId);
        return apiRequest<{ total: number; personas: PersonaResponse[] }>(`/personas?${params}`);
    },

    /** Quienes trabajaron en la obra y ya no están: quitadas de ella o
     *  desvinculadas de la empresa. Su ficha se conserva; `salida` dice cómo y cuándo. */
    listExDeObra: (tenantId: string, obraId: string) =>
        apiRequest<{ total: number; personas: Array<PersonaResponse & { salida: SalidaDeObra }> }>(
            `/personas?${new URLSearchParams({ tenantId, exDeObra: obraId })}`),

    get: (id: string) =>
        apiRequest<PersonaResponse>(`/personas/${id}`),

    // Desvincula (elimina) a la persona de la empresa. Requiere el permiso
    // persona.desvincular del solicitante; decrementa el conteo del tenant.
    remove: (tenantId: string, id: string, solicitanteId?: string) =>
        apiRequest<{ message: string; personaId: string }>(`/personas/${id}?tenantId=${tenantId}`, {
            method: 'DELETE',
            body: JSON.stringify({ solicitanteId }),
        }),

    // tenantId es opcional: sin él (ej. paso "admin" del onboarding de un tenant
    // que todavía no existe) el backend hace el chequeo global informativo. Con
    // tenantId valida solo dentro de esa empresa (una persona puede pertenecer a
    // varias empresas a la vez, así que no hay chequeo cross-tenant).
    validateRut: (rut: string, tenantId?: string) =>
        apiRequest<{ existe: boolean; valido: boolean; mensaje: string | null }>(
            `/personas/validate?rut=${encodeURIComponent(rut)}${tenantId ? `&tenantId=${tenantId}` : ''}`
        ),

    getByRut: (tenantId: string, rut: string) =>
        apiRequest<PersonaResponse>(`/personas/by-rut/${encodeURIComponent(rut)}?tenantId=${tenantId}`),

    update: (tenantId: string, id: string, data: Partial<PersonaResponse>) =>
        apiRequest<{ message: string; persona: PersonaResponse }>(`/personas/${id}?tenantId=${tenantId}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        }),

    // Asigna/actualiza los cargos del trabajador EN una obra (multi-cargo). El
    // cargo de terreno vive en la asignación (persona × obra), no en la persona.
    // Dispara el onboarding de esa obra si la asignación es nueva.
    setAsignacion: (tenantId: string, id: string, obraId: string, cargos: string[], solicitanteId?: string, supervisorPersonaId?: string | null, prevencionistaPersonaId?: string | null) =>
        apiRequest<{ message: string; persona: PersonaResponse }>(`/personas/${id}/asignaciones?tenantId=${tenantId}`, {
            method: 'POST',
            // supervisorPersonaId / prevencionistaPersonaId solo se envían cuando se
            // quiere fijar/cambiar el vínculo; si es undefined el backend conserva el
            // previo. supervisor = cuadrilla del trabajador; prevencionista = a cargo
            // del supervisor.
            body: JSON.stringify({
                obraId, cargos, solicitanteId,
                ...(supervisorPersonaId !== undefined ? { supervisorPersonaId } : {}),
                ...(prevencionistaPersonaId !== undefined ? { prevencionistaPersonaId } : {}),
            }),
        }),

    // Quita al trabajador de una obra (mueve la asignación al historial con auditoría;
    // conserva evidencias persona-level). opts.solicitanteId = quién lo saca.
    quitarAsignacion: (tenantId: string, id: string, obraId: string, opts?: { solicitanteId?: string; motivo?: string }) =>
        apiRequest<{ message: string; persona: PersonaResponse }>(`/personas/${id}/asignaciones/${obraId}?tenantId=${tenantId}`, {
            method: 'DELETE',
            ...(opts ? { body: JSON.stringify(opts) } : {}),
        }),

    // Transfiere a la persona de una obra a otra: finaliza el tramo en origen
    // (→ historial + archiva docs) y crea la asignación en destino (+ onboarding).
    transferir: (tenantId: string, id: string, data: { obraOrigen: string; obraDestino: string; cargos?: string[]; supervisorPersonaId?: string | null; solicitanteId?: string; motivo?: string }) =>
        apiRequest<{ message: string; persona: PersonaResponse }>(`/personas/${id}/transferir?tenantId=${tenantId}`, {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    // Historial de capacitaciones/actividades (cross-obra) donde la persona asistió.
    getCapacitaciones: (tenantId: string, id: string) =>
        apiRequest<{ capacitaciones: Capacitacion[] }>(`/personas/${id}/capacitaciones?tenantId=${tenantId}`),

    // Registra evidencia persona-level con vigencia (examen altura, SPDC…),
    // reutilizable entre obras mientras esté vigente.
    addEvidencia: (tenantId: string, id: string, evidencia: {
        tipo: string; fileKey?: string; nombre?: string; emitidoEn?: string; venceEn?: string; origenObraId?: string;
    }) =>
        apiRequest<{ message: string; persona: PersonaResponse }>(`/personas/${id}/evidencias?tenantId=${tenantId}`, {
            method: 'POST',
            body: JSON.stringify(evidencia),
        }),

    setPin: (tenantId: string, id: string, pin: string, pinActual?: string) =>
        apiRequest<{ message: string; pinCreatedAt: string }>(`/personas/${id}/set-pin?tenantId=${tenantId}`, {
            method: 'POST',
            body: JSON.stringify({ pin, pinActual }),
        }),

    verificarPin: (tenantId: string, id: string, pinActual: string) =>
        apiRequest<{ valido: boolean }>(`/personas/${id}/verificar-pin?tenantId=${tenantId}`, {
            method: 'POST',
            body: JSON.stringify({ pinActual }),
        }),

    // Borra el PIN para que la persona configure uno nuevo. Exige
    // persona.restablecer_pin y un motivo; la persona recibe aviso en su bandeja
    // (en la misma escritura) y por correo si tiene.
    activarAcceso: (tenantId: string, id: string) =>
        apiRequest<{ password: string; vence: string; sesionesCerradas: boolean }>(`/personas/${id}/activar-acceso?tenantId=${tenantId}`, {
            method: 'POST',
            body: '{}',
        }),

    enviarActivacion: (tenantId: string, id: string) =>
        apiRequest<{ correo: 'enviado' | 'fallido' | 'suprimido'; vence: string }>(`/personas/${id}/enviar-activacion?tenantId=${tenantId}`, {
            method: 'POST',
            body: '{}',
        }),

    reactivarInicial: (tenantId: string, id: string) =>
        apiRequest<{ vence: string }>(`/personas/${id}/reactivar-inicial?tenantId=${tenantId}`, {
            method: 'POST',
            body: '{}',
        }),

    reactivarInicialObra: (tenantId: string, obraId: string) =>
        apiRequest<ResumenReactivacion>(`/personas/reactivar-inicial?tenantId=${tenantId}`, {
            method: 'POST',
            body: JSON.stringify({ obraId }),
        }),

    restablecerPin: (tenantId: string, id: string, motivo: string) =>
        apiRequest<{
            message: string; restablecidoEn: string; avisoBandeja: boolean;
            avisoCorreo: 'enviado' | 'fallido' | 'sin-correo';
            valesAnulados: number; valesSinAnular: number | null;
        }>(`/personas/${id}/restablecer-pin?tenantId=${tenantId}`, {
            method: 'POST',
            body: JSON.stringify({ motivo }),
        }),

    completarEnrolamiento: (tenantId: string, id: string, pin: string) =>
        apiRequest<{ message: string; personaId: string; habilitado: boolean; firmaEnrolamiento: any }>(`/personas/${id}/enrolamiento?tenantId=${tenantId}`, {
            method: 'POST',
            body: JSON.stringify({ pin }),
        }),

    // Historial dinamico de entregas/reposiciones de EPP (Art. 13)
    getHistorialEpp: (tenantId: string, personaId: string) =>
        apiRequest<{ entregas: any[]; total: number }>(`/personas/${personaId}/historial-epp?tenantId=${tenantId}`),

    // Crear entrega/reposicion de EPP (solo instancia superior)
    crearEntregaEpp: (tenantId: string, personaId: string, data: {
        creadorId: string;
        obraId?: string | null;
        itemsEntregados: Array<{ descripcion: string; cantidad: number; talla?: string | null; fechaVencimiento?: string | null }>;
        esReposicion?: boolean;
        motivoReposicion?: string | null;
        capacitacion?: { completada: boolean; duracionRealMinutos?: number | null; relatorId?: string | null };
    }) =>
        apiRequest<{ message: string; entrega: any }>(`/personas/${personaId}/epp?tenantId=${tenantId}`, {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    // Validar una entrega de EPP (instancia superior)
    validarEntregaEpp: (tenantId: string, personaId: string, data: { entregaDocumentId: string; validadorId: string; observacion?: string | null }) =>
        apiRequest<{ message: string; entrega: any }>(`/personas/${personaId}/epp/validar?tenantId=${tenantId}`, {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    // Wizard paso 1: valida el Excel SIN crear nada. Devuelve filas con estado + catálogos.
    bulkValidate: (tenantId: string, data: { fileBase64: string; fileName: string }) =>
        apiRequest<{ filas: BulkPreviewRow[]; catalogos: BulkCatalogos; resumen: BulkResumen }>(`/personas/carga-masiva/validar?tenantId=${tenantId}`, {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    // Wizard paso 2: crea la CARGA y la encola (D-24). Las personas se crean en
    // segundo plano; el avance se consulta con cargaEstado.
    bulkConfirm: (tenantId: string, data: { filas: BulkRowInput[]; sendWelcomeEmail?: boolean }) =>
        apiRequest<{ cargaId: string; encoladoIncompleto: boolean }>(`/personas/carga-masiva/confirmar?tenantId=${tenantId}`, {
            method: 'POST',
            body: JSON.stringify(data),
        }),
    cargaEstado: (cargaId: string) => apiRequest<CargaEstado>(`/personas/cargas/${cargaId}`),
    cargasRecientes: () => apiRequest<{ cargas: CargaResumen[] }>('/personas/cargas'),
    reintentarCarga: (cargaId: string) =>
        apiRequest<{ reencoladas: number }>(`/personas/cargas/${cargaId}/reintentar`, { method: 'POST' }),

    parseExcel: (data: { fileBase64: string; fileName: string }) =>
        apiRequest<{
            trabajadores: Array<{
                rut: string; nombre: string; apellidoPaterno: string; apellidoMaterno: string;
                email: string; rol: string; cargo: string; tieneAccesoWeb: boolean; fechaNacimiento: string;
            }>;
            errores: Array<{ fila: number; error: string }>;
            total: number;
        }>('/personas/parse-excel', {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    downloadTemplate: () => {
        // Incluye el tenantId para que la plantilla traiga los desplegables de rol
        // y cargo con los valores reales de la empresa.
        const tenantId = localStorage.getItem('tenant_id') || '';
        const qs = tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : '';
        window.open(`${apiBaseUrl}/personas/plantilla${qs}`, '_blank');
    },
};
