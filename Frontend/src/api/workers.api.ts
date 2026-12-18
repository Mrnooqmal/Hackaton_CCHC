import { apiRequest } from './client';
import { personasApi } from './personas.api';
import type { Ds44OnboardingOverrides } from './types';
import type { SignData, Signature, SignatureResult } from './signatures.api';

export interface EnrollmentResult {
    message: string;
    personaId: string;
    habilitado: boolean;
    firma: {
        token: string;
        fecha: string;
        horario: string;
    };
}

export interface Worker {
    personaId: string;
    tenantId: string;
    rut: string;
    nombre: string;
    apellido?: string;
    email?: string;
    fotoPerfil?: string;
    cargo: string;
    fechaEnrolamiento: string;
    signatureToken: string;
    estado: 'activo' | 'inactivo';
    habilitado: boolean;
    pinHash?: string;
    pinCreatedAt?: string;
    firmaEnrolamiento?: {
        token: string;
        fecha: string;
        horario: string;
        timestamp: string;
    };
    onboardingDS44?: Ds44OnboardingOverrides;
    firmas?: Signature[];
    obraIds?: string[];
    asignaciones?: Array<{ obraId: string; cargos: string[]; supervisorPersonaId?: string | null; prevencionistaPersonaId?: string | null; fechaIngreso?: string | null; asignadaPor?: string | null; estado?: string }>;
    // Trazabilidad de cargo y rol, la escribe el servidor (ver Persona.historialCargoRol).
    historialCargoRol?: Array<{ en: string | null; cargo: string | null; rol: string | null; inicial?: boolean; cambios?: Array<'cargo' | 'rol'>; por?: { personaId: string; nombre: string | null } }>;
    historialAsignaciones?: Array<{ obraId: string; cargos: string[]; supervisorPersonaId?: string | null; fechaIngreso?: string | null; fechaEgreso?: string | null; asignadaPor?: string | null; finalizadaPor?: string | null; motivo?: string }>;
    evidencias?: Array<{ tipo: string; nombre?: string; emitidoEn?: string; venceEn?: string; origenObraId?: string; estado?: string }>;
    cursos?: Array<{ nombre: string; institucion?: string; fecha?: string; vencimiento?: string }>;
    createdAt: string;
    updatedAt: string;
}

export interface CreateWorkerData {
    rut: string;
    nombre: string;
    apellido?: string;
    email?: string;
    cargo: string;
    tenantId?: string;
    obraIds?: string[];
}

// Workers API (Legacy mapping to Personas)
export const workersApi = {
    list: async (params?: { empresaId?: string; obraId?: string }) => {
        const tenantId = params?.empresaId || localStorage.getItem('tenant_id');
        let query = `/personas?tenantId=${tenantId}`;
        if (params?.obraId) {
            query += `&obraId=${params.obraId}`;
        }
        const res = await apiRequest<{ total: number; bloqueadas?: number; personas: any[] }>(query);
        if (res.success && res.data) {
            // `bloqueadas`: cuántas personas quedaron fuera por una solicitud del
            // titular (sin decir quiénes). Ver H-13.
            return { success: true, data: res.data.personas as unknown as Worker[], bloqueadas: res.data.bloqueadas || 0 };
        }
        return res as any;
    },

    get: async (id: string) => {
        const res = await personasApi.get(id);
        if (res.success && res.data) {
            return { success: true, data: res.data as unknown as Worker };
        }
        return res as any;
    },

    getByRut: async (rut: string) => {
        const tenantId = localStorage.getItem('tenant_id') || '';
        const res = await personasApi.getByRut(tenantId, rut);
        if (res.success && res.data) {
            return { success: true, data: res.data as unknown as Worker };
        }
        return res as any;
    },

    create: (worker: CreateWorkerData) =>
        apiRequest<Worker>('/personas', {
            method: 'POST',
            body: JSON.stringify(worker),
        }),

    update: (id: string, data: Partial<Worker>) => {
        const tenantId = localStorage.getItem('tenant_id') || '';
        return personasApi.update(tenantId, id, data as any);
    },

    // Asigna al trabajador a una obra con sus cargos de terreno (multi-cargo) y,
    // opcionalmente, su supervisor (cuadrilla) en esa obra. Para supervisores,
    // prevencionistaPersonaId fija el prevencionista a cargo.
    setAsignacion: (id: string, obraId: string, cargos: string[], solicitanteId?: string, supervisorPersonaId?: string | null, prevencionistaPersonaId?: string | null) => {
        const tenantId = localStorage.getItem('tenant_id') || '';
        return personasApi.setAsignacion(tenantId, id, obraId, cargos, solicitanteId, supervisorPersonaId, prevencionistaPersonaId);
    },

    // Solo cuenta como ex quien viene con su `salida`: un backend sin el filtro
    // `exDeObra` lo ignora y devuelve el listado completo, y sin esta guarda todo
    // el equipo aparecía como ex trabajador.
    listExDeObra: async (obraId: string) => {
        const tenantId = localStorage.getItem('tenant_id') || '';
        const res = await personasApi.listExDeObra(tenantId, obraId);
        if (!res.success || !res.data) return res;
        const personas = (res.data.personas || []).filter((p) => p?.salida?.tipo === 'obra' || p?.salida?.tipo === 'empresa');
        return { ...res, data: { ...res.data, total: personas.length, personas } };
    },

    quitarAsignacion: (id: string, obraId: string, opts?: { solicitanteId?: string; motivo?: string }) => {
        const tenantId = localStorage.getItem('tenant_id') || '';
        return personasApi.quitarAsignacion(tenantId, id, obraId, opts);
    },

    // Transfiere al trabajador de una obra a otra (finaliza origen + onboarding destino).
    transferir: (id: string, data: { obraOrigen: string; obraDestino: string; cargos?: string[]; supervisorPersonaId?: string | null; solicitanteId?: string; motivo?: string }) => {
        const tenantId = localStorage.getItem('tenant_id') || '';
        return personasApi.transferir(tenantId, id, data);
    },

    // Historial de capacitaciones/actividades (cross-obra) de la persona.
    getCapacitaciones: (id: string) => {
        const tenantId = localStorage.getItem('tenant_id') || '';
        return personasApi.getCapacitaciones(tenantId, id);
    },

    addEvidencia: (id: string, evidencia: { tipo: string; fileKey?: string; nombre?: string; emitidoEn?: string; venceEn?: string; origenObraId?: string }) => {
        const tenantId = localStorage.getItem('tenant_id') || '';
        return personasApi.addEvidencia(tenantId, id, evidencia);
    },

    sign: (id: string, signData: SignData) =>
        apiRequest<SignatureResult>(`/signatures/worker/${id}`, {
            method: 'POST',
            body: JSON.stringify(signData),
        }),

    setPin: (id: string, pin: string, pinActual?: string) => {
        const tenantId = localStorage.getItem('tenant_id') || '';
        return personasApi.setPin(tenantId, id, pin, pinActual);
    },

    completeEnrollment: (id: string, pin: string) => {
        const tenantId = localStorage.getItem('tenant_id') || '';
        return personasApi.completarEnrolamiento(tenantId, id, pin);
    },
};