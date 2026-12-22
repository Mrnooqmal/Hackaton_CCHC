/**
 * Obra Model
 * 
 * Representa un proyecto de construcción gestionado por un tenant.
 * Contiene las fases y documentos obligatorios por fase (DS 44).
 */

// ─────────────────────────────────────────────────────────────────────────────
// Dos dimensiones independientes (ver Plan DS44 Fase B):
//
//   1. Eje NORMATIVO — ciclo Deming. UNICA fuente de verdad del cumplimiento DS44.
//   2. Eje FISICO — etapa constructiva. Atributo INFORMATIVO; NO altera el
//      cumplimiento DS44 de una fase Deming.
// ─────────────────────────────────────────────────────────────────────────────

// Eje normativo (ciclo Deming) — define el cumplimiento DS44
const FASES_DEMING = ['plan', 'hacer', 'verificar', 'actuar'];

// Eje fisico (avance de obra) — atributo paralelo, informativo
const ETAPAS_CONSTRUCTIVAS = ['excavacion', 'obra_gruesa', 'terminaciones', 'entrega'];

// Documentos obligatorios DS44 - Fase PLAN (subconjunto del eje Deming)
const DOCS_OBLIGATORIOS_PLAN = [
    'POLITICA_SSO',
    'DIAGNOSTICO_LEGAL',
    'MIPER',
    'MAPA_RIESGOS',
    'REGLAMENTO_INTERNO'
];

// Documentos obligatorios POR FASE DEMING — UNICA fuente de verdad del
// cumplimiento DS44. 'hacer' se completa con los subprocesos operativos
// (Fase E1), 'verificar'/'actuar' con CHECK/ACT (Fases E2/E3).
const DOCS_OBLIGATORIOS_DEMING = {
    plan: DOCS_OBLIGATORIOS_PLAN,
    hacer: [],      // subprocesos operativos DO — ver DS44_DO_SUBPROCESOS (frontend) / Fase E1
    verificar: [],  // informe anual condicional + evaluacion desempeño — Fase E2
    actuar: []      // actualizaciones / plan de mejora — Fase E3
};

// DEPRECATED como fuente de cumplimiento: mapa de la etapa constructiva.
// Se conserva SOLO como filtro informativo secundario (que documentos
// operativos aplican segun avance fisico), NUNCA como llave de cumplimiento DS44.
const DOCS_OBLIGATORIOS_POR_FASE = {
    excavacion: ['IRL', 'POLITICA_SSO', 'REGLAMENTO_INTERNO', 'MAPA_RIESGOS'],
    obra_gruesa: ['PROCEDIMIENTO_TRABAJO', 'ENTREGA_EPP', 'CAPACITACION'],
    terminaciones: ['PROCEDIMIENTO_TRABAJO', 'ENTREGA_EPP'],
    entrega: ['IRL', 'CAPACITACION']
};

// Orden del eje constructivo (informativo). Alias historico: FASES_ORDEN.
const FASES_ORDEN = ETAPAS_CONSTRUCTIVAS;

const FORMATO_FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;
const ANIO_MINIMO_INICIO = 1990;
const ANIOS_MAXIMOS_A_FUTURO = 5;

function validarFechaInicio(valor, ahora = new Date()) {
    const m = typeof valor === 'string' ? FORMATO_FECHA.exec(valor.trim()) : null;
    if (!m) return { valida: false, error: 'La fecha de inicio de la obra debe tener el formato AAAA-MM-DD.' };
    const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const fecha = new Date(Date.UTC(anio, mes - 1, dia));
    const existe = fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
    if (!existe) return { valida: false, error: 'La fecha de inicio de la obra no existe en el calendario.' };
    if (anio < ANIO_MINIMO_INICIO || anio > ahora.getUTCFullYear() + ANIOS_MAXIMOS_A_FUTURO) {
        return { valida: false, error: `La fecha de inicio de la obra debe estar entre ${ANIO_MINIMO_INICIO} y ${ahora.getUTCFullYear() + ANIOS_MAXIMOS_A_FUTURO}.` };
    }
    return { valida: true, fecha: valor.trim() };
}

class Obra {
    constructor(data) {
        this.obraId = data.obraId;
        this.tenantId = data.tenantId;
        this.nombre = data.nombre;
        this.codigo = data.codigo || '';
        this.direccion = data.direccion || '';
        this.comuna = data.comuna || '';
        this.region = data.region || '';
        // Eje fisico (informativo). Ya NO se captura en la creacion de obra (cambia
        // constantemente y nadie lo mantiene). Se conserva el campo solo por
        // compatibilidad con datos previos; null cuando no aplica.
        this.etapaConstructivaActual = data.etapaConstructivaActual || data.etapaActual || null;
        this.etapaActual = this.etapaConstructivaActual; // alias de lectura
        this.mandante = data.mandante || '';
        this.fechaInicio = data.fechaInicio || null;
        this.estado = data.estado || 'activa';
        this.imagenKey = data.imagenKey || '';
        // Flags que condicionan que elementos del DO aplican a esta obra (DS44 Excel).
        this.faenaCompartida = data.faenaCompartida || false;   // Art. 20 (faena compartida)
        this.tieneMaquinaria = data.tieneMaquinaria !== undefined ? data.tieneMaquinaria : true; // Art. 10 (construccion: true por defecto)
        this.agentesFQB = data.agentesFQB; // Art. 2 N°14 c — sin default: undefined => "verificar aplicabilidad"

        // Dotación declarada de la faena (DS 44 Art. 23: el conteo es por empresa,
        // faena, sucursal o agencia, cada una por separado). Es un OVERRIDE: por
        // defecto la dotación se deriva de las personas asignadas a la obra, y este
        // campo solo manda cuando la entidad empleadora declara otra cifra, en cuyo
        // caso se exige la observación que la justifique.
        // No se guarda histórico: basta el valor vigente más `updatedAt`.
        this.dotacionDeclarada = data.dotacionDeclarada ?? null;
        this.dotacionObservacion = data.dotacionObservacion || null;

        // Tracking cumplimiento DS44 (PLAN/DO/CHECK)
        this.cumplimientoDS44 = data.cumplimientoDS44 || {
            plan: {
                documentosRequeridos: DOCS_OBLIGATORIOS_PLAN,
                documentosSubidos: [],
                completado: false
            },
            do: {
                activo: true,
                registrosMaestros: []
            },
            check: {
                ultimaEvaluacion: null,
                resultados: null
            }
        };

        // Configuración de fases con documentos obligatorios
        this.fasesConfig = data.fasesConfig || Obra.generarFasesConfig(
            data.fasesObligatorias || FASES_ORDEN
        );

        // Fase del ciclo Deming para el SGSST (DS44)
        this.faseDeming = data.faseDeming || 'plan'; // 'plan' | 'hacer' | 'verificar' | 'actuar'

        // Plantillas de onboarding a nivel obra (alcance 'obra': IRL/Plan derivados
        // del MIPER). Estructura: { [cargoCodigo]: { [kitItemKey]: {fileKey,nombre,tipo} } }.
        this.plantillasOnboarding = data.plantillasOnboarding || {};

        // Aplicabilidad MIPER (manual) del kit por cargo en ESTA obra: permite excluir
        // ítems que no aplican según la MIPER (ej. Jornal de aseo sin trabajo en altura
        // excluye PR-PO-08/23/41). Estructura: { [cargo]: { [kitItemKey]: 'aplica'|'no_aplica'|'verificar' } }.
        this.aplicabilidadKit = data.aplicabilidadKit || {};

        this.createdAt = data.createdAt || new Date().toISOString();
        this.updatedAt = data.updatedAt || new Date().toISOString();
    }

    /**
     * Genera configuración de fases con documentos obligatorios
     */
    static generarFasesConfig(fases) {
        const config = {};
        fases.forEach(fase => {
            config[fase] = {
                documentosObligatorios: DOCS_OBLIGATORIOS_POR_FASE[fase] || [],
                completada: false
            };
        });
        return config;
    }

    /**
     * Obtiene documentos obligatorios de una fase
     */
    getDocumentosObligatorios(fase) {
        return this.fasesConfig[fase]?.documentosObligatorios || [];
    }

    /**
     * Obtiene la fase siguiente a la actual
     */
    getFaseSiguiente() {
        const idx = FASES_ORDEN.indexOf(this.etapaActual);
        if (idx === -1 || idx >= FASES_ORDEN.length - 1) return null;
        return FASES_ORDEN[idx + 1];
    }

    /**
     * Genera PK y SK para DynamoDB
     */
    toDynamoKeys() {
        return {
            PK: `TENANT#${this.tenantId}`,
            SK: `OBRA#${this.obraId}`
        };
    }

    /**
     * Convierte a item de DynamoDB
     */
    toDynamoItem() {
        return {
            ...this.toDynamoKeys(),
            obraId: this.obraId,
            tenantId: this.tenantId,
            nombre: this.nombre,
            codigo: this.codigo,
            direccion: this.direccion,
            comuna: this.comuna,
            region: this.region,
            etapaConstructivaActual: this.etapaConstructivaActual,
            etapaActual: this.etapaConstructivaActual, // alias legacy
            mandante: this.mandante,
            fechaInicio: this.fechaInicio,
            estado: this.estado,
            imagenKey: this.imagenKey,
            faenaCompartida: this.faenaCompartida,
            tieneMaquinaria: this.tieneMaquinaria,
            dotacionDeclarada: this.dotacionDeclarada,
            dotacionObservacion: this.dotacionObservacion,
            agentesFQB: this.agentesFQB,
            fasesConfig: this.fasesConfig,
            faseDeming: this.faseDeming,
            cumplimientoDS44: this.cumplimientoDS44,
            plantillasOnboarding: this.plantillasOnboarding,
            aplicabilidadKit: this.aplicabilidadKit,
            createdAt: this.createdAt,
            updatedAt: this.updatedAt
        };
    }

    /**
     * Crea instancia desde item de DynamoDB
     */
    static fromDynamoItem(item) {
        if (!item) return null;
        return new Obra(item);
    }

    toSafeFormat() {
        return {
            obraId: this.obraId,
            tenantId: this.tenantId,
            nombre: this.nombre,
            codigo: this.codigo,
            direccion: this.direccion,
            comuna: this.comuna,
            region: this.region,
            // Eje fisico (informativo) — expuesto al frontend; antes faltaba (bug).
            etapaConstructivaActual: this.etapaConstructivaActual,
            etapaActual: this.etapaConstructivaActual, // alias legacy
            mandante: this.mandante,
            fechaInicio: this.fechaInicio,
            estado: this.estado,
            imagenKey: this.imagenKey,
            faenaCompartida: this.faenaCompartida,
            tieneMaquinaria: this.tieneMaquinaria,
            dotacionDeclarada: this.dotacionDeclarada,
            dotacionObservacion: this.dotacionObservacion,
            agentesFQB: this.agentesFQB,
            fasesConfig: this.fasesConfig,
            // Eje normativo (cumplimiento DS44)
            faseDeming: this.faseDeming,
            cumplimientoDS44: this.cumplimientoDS44,
            plantillasOnboarding: this.plantillasOnboarding,
            aplicabilidadKit: this.aplicabilidadKit,
            createdAt: this.createdAt,
            updatedAt: this.updatedAt
        };
    }
}

module.exports = {
    Obra,
    validarFechaInicio,
    DOCS_OBLIGATORIOS_DEMING,
    DOCS_OBLIGATORIOS_POR_FASE,
    DOCS_OBLIGATORIOS_PLAN,
    FASES_DEMING,
    ETAPAS_CONSTRUCTIVAS,
    FASES_ORDEN
};
