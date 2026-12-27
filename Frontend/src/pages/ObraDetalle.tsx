import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { plural } from '../utils/plural';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { activitiesApi, documentsApi, incidentsApi, obrasApi, uploadsApi, workersApi, signatureRequestsApi, tenantsApi, surveysApi } from '../api/client';
import { CATEGORIA_EVIDENCIA_DS44 } from '../api/uploads.api';
import { abrirDocumentoFirmable as abrirDocumentoFirmableCompartido, resolverDocumentoFirmable } from '../utils/documentoFirmado';
import { publicarNuevaVersion, esVersionable, ENTIDADES_REVISION } from '../utils/versionarDocumento';
import { AVISO_REEMPLAZO_FIRMADO, copiaDePersona, tieneFirmas } from '../utils/documentoDePersona';
import { mensajeDeError } from '../api/client';
import { caducidadPorDefecto, tiempoRelativo, revisionVencida, MESES_VIGENCIA_DEFECTO } from '../utils/vigenciaDocumento';
import { estadoPtp, aprobadoPorRepresentanteLegal } from '../utils/ptp';
import { incidenteAbierto, incidenteCerrado } from '../utils/incidentes';
import { LuShieldAlert, LuClock, LuCircleCheck, LuDownload, LuHistory } from 'react-icons/lu';
import { FiUploadCloud, FiEye } from 'react-icons/fi';
import { Modal, SegmentedControl } from '../components/ui';
import { DS44_ACT_ACTUALIZACIONES, DS44_DO_REGISTROS_GESTION, DS44_DO_EVENTOS, type Ds44DoEvento, evalAplicabilidad, DS44_ONBOARDING_ITEMS, type Ds44DoContext } from '../utils/ds44';
import { computeOnboardingSummary } from '../utils/onboardingObra';

import { useCargoCatalog } from '../hooks/useCargoCatalog';
import { useObraContext } from '../context/ObraContext';
import EstructuraPreventivaPanel from '../components/EstructuraPreventivaPanel';
import { EventosSobrevinientes, RegistrosGestion } from '../components/obra/ModulosHacer';
import RegistroActividad from '../components/obra/RegistroActividad';
import { esRechazado } from '../utils/casos';
import OnboardingObra from '../components/obra/OnboardingObra';
import { ConsolidadoPeriodo, Investigaciones, type Consolidado } from '../components/obra/ModulosVerificar';
import { Actualizaciones, MedidasCorrectivas } from '../components/obra/ModulosActuar';
import ProgramarActividad, { type ActividadPorProgramar } from '../components/obra/ProgramarActividad';
import RegistrarEvento from '../components/obra/RegistrarEvento';
import { requisitosDeFase, resumenDeFase, type FaseDeming } from '../components/FufPorFase';
import ObraCabecera from '../components/obra/ObraCabecera';
import ObraDetalleSkeleton from '../components/obra/ObraDetalleSkeleton';
import SinConexion from '../components/SinConexion';
import { useAlVolverLaSenal } from '../hooks/useSenal';
import ObraResumen from '../components/obra/ObraResumen';
import Ds44Fases, { type ModuloFase } from '../components/obra/Ds44Fases';
import '../css/obra.css';
import { estructuraApi } from '../api/estructura.api';
import type { CompletitudAmbito } from '../utils/completitud';
import { AMBITO as AMBITO_ESTRUCTURA } from '../utils/estructuraPreventiva';
import DocumentPreviewModal from '../components/DocumentPreviewModal';
import type { SignatureRequest, DocumentVersion, Document as DocumentoApi, EntidadRevision } from '../api/client';

/** Una entrada del historial: las archivadas más la vigente, marcada como tal. */
type VersionHistorial = DocumentVersion & { actual: boolean };
import { PERMISSIONS } from '../permissions';

const labelEntidadRevision = (id: string) =>
  ENTIDADES_REVISION.find((e) => e.id === id)?.label || id;

const ESTADO_OBRA_LABEL: Record<string, string> = {
  activa: 'Activa',
  pausada: 'Pausada',
  finalizada: 'Finalizada',
};

interface Ds44Item {
  key: string;
  tipos: string[];
  titulo: string;
  estadoFirma?: string;
  documentId?: string;
  archivoSubido: boolean;
  document?: any;
  /** Todos los documentos que cubren el requisito. Uno solo, salvo en los
   *  requisitos `multiple` (los planes de emergencia). */
  documentos?: any[];
  multiple?: boolean;
  /** Documento que se gestiona EXCLUSIVAMENTE a nivel empresa (Onboarding):
   *  no se sube por obra, la obra solo refleja el estado corporativo. */
  tenantLevel?: boolean;
  /** El requisito está cubierto por el documento corporativo subido en Onboarding
   *  (1 documento para todas las obras). */
  fromEmpresa?: boolean;
  empresaPlantilla?: { fileKey: string; nombre?: string; subidoEn?: string };
}


// Extrae las plantillas corporativas (por tipo de documento) del catálogo de
// cargos del tenant. Estas plantillas son las que se suben en /cargos-onboarding.
const extractEmpresaDocs = (cargos: any[]): Record<string, { fileKey: string; nombre?: string; subidoEn?: string }> => {
  const out: Record<string, { fileKey: string; nombre?: string; subidoEn?: string }> = {};
  for (const c of cargos || []) {
    for (const it of (c?.kit || [])) {
      const fileKey = it?.plantilla?.fileKey;
      if (fileKey && it?.tipo && !out[it.tipo]) {
        out[it.tipo] = { fileKey, nombre: it.plantilla.nombre, subidoEn: it.plantilla.subidoEn };
      }
    }
  }
  return out;
};

// Tipos cuyo archivo, al reemplazarse, publica una nueva versión (ver
// TIPOS_VERSIONABLES en utils/versionarDocumento.ts, espejo del backend).
const esProcedimiento = esVersionable;

/**
 * ¿Reemplazar el archivo de este documento de la fase PLAN publica una versión?
 * Solo si el tipo es versionable y el documento YA existe con archivo: la primera
 * subida es una actualización normal (sigue en v1), no una v2 sin predecesora.
 * El tipo se lee del documento guardado, para que los alias históricos
 * (MATRIZ_MIPPER) se comporten igual que el actual.
 */
const ds44EsVersionable = (
  doc: { documentId?: string; tipos: string[] } | null,
  detalle: { tipo?: string; s3Key?: string; archivoUrl?: string } | null,
): boolean => {
  if (!doc?.documentId) return false;
  if (!detalle?.s3Key && !detalle?.archivoUrl) return false;
  return esProcedimiento(detalle?.tipo || doc.tipos[0]);
};




interface DoItem {
  key: string;
  tipos: string[];
  titulo: string;
  descripcion: string;
  articulo: string;
  estadoFirma: string;
  documentId?: string;
  archivoSubido: boolean;
  document?: any;
}

/**
 * Acciones secundarias de una fila. Cada documento tiene hasta cuatro acciones,
 * pero solo una es la habitual (ver o subir); el resto vive acá para que la lista
 * se lea como un checklist de cumplimiento y no como una botonera.
 */
/** Ancho del panel y alto aproximado de cada opción, para decidir si abre hacia abajo. */

/**
 * Requisito que se cumple con uno o varios documentos (los planes de emergencia).
 *
 * Sigue siendo UNA línea del checklist: lo que cambia es que el recuento hace de
 * disclosure y despliega los documentos dentro del requisito. Así la lista no se
 * alarga con una fila por plan y se mantiene legible la pregunta que importa:
 * ¿está cubierto este requisito?
 */

export default function ObraDetalle() {
  const { user, hasPermission } = useAuth();
  const { cargos: cargoCatalog, nombreCargo } = useCargoCatalog();
  // Cargos de terreno seleccionables al asignar (excluye legacy de texto libre).
  const cargoOptions = cargoCatalog.filter((c) => !c.legacy).map((c) => ({ value: c.codigo, label: c.label }));
  const canSubirDocumentos = hasPermission(PERMISSIONS.OBRA_SUBIR_DOCUMENTOS);
  const navigate = useNavigate();
  const { obraId } = useParams();
  // Personas y el repositorio leen la obra activa del contexto: se fija antes de
  // ir, o abren sin obra (Personas muestra todo el tenant en vez de las cuadrillas).
  const { setSelectedObraId } = useObraContext();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [obra, setObra] = useState<any | null>(null);
  // La obra no se pudo cargar por falta de señal: no es "Obra no encontrada".
  const [obraSinSenal, setObraSinSenal] = useState(false);
  useAlVolverLaSenal(() => setReloadTick((n) => n + 1), obraSinSenal);
  const [trabajadores, setTrabajadores] = useState<any[]>([]);
  const [allWorkers, setAllWorkers] = useState<any[]>([]);
  const [documentosPrevencion, setDocumentosPrevencion] = useState<any[]>([]);
  const [incidentes, setIncidentes] = useState<any[]>([]);
  const [planPorCaso, setPlanPorCaso] = useState<Record<string, boolean>>({});
  const [actividades, setActividades] = useState<any[]>([]);
  const [encuestas, setEncuestas] = useState<any[]>([]);
  const [obraSignatureRequests, setObraSignatureRequests] = useState<SignatureRequest[]>([]);

  /**
   * Evaluación DS 44 de la obra: la MISMA que alimenta el repositorio, el panel y
   * el export. Se carga una vez acá y la comparten el stepper y la lista de la
   * fase; antes cada uno contaba por su lado y la misma fase mostraba dos
   * porcentajes distintos en la misma pantalla.
   */
  const [completitudObra, setCompletitudObra] = useState<CompletitudAmbito | null>(null);

  const recargarCompletitud = useCallback(async () => {
    const tenantId = obra?.tenantId || localStorage.getItem('tenant_id') || '';
    if (!tenantId || !obraId) return;
    const res = await estructuraApi.completitud(tenantId, AMBITO_ESTRUCTURA.OBRA, obraId);
    if (res.success && res.data) setCompletitudObra(res.data);
  }, [obra?.tenantId, obraId]);

  useEffect(() => { void recargarCompletitud(); }, [recargarCompletitud]);

  const [empresaDocsByTipo, setEmpresaDocsByTipo] = useState<Record<string, { fileKey: string; nombre?: string; subidoEn?: string }>>({});
  const [obraDocs, setObraDocs] = useState<any[]>([]); // documentos clasificacion 'obra' (incluye procedimientos DO)
  const [tenantSize, setTenantSize] = useState<number | null>(null); // cantidadTrabajadores de la entidad (condicionales DO)
  const [representanteLegal, setRepresentanteLegal] = useState<{ personaId?: string; nombre?: string | null } | null>(null);
  // Desde los módulos de la fase: registrar un evento o programar una actividad.
  const [eventoPorRegistrar, setEventoPorRegistrar] = useState<Ds44DoEvento | null>(null);
  const [actividadPorProgramar, setActividadPorProgramar] = useState<ActividadPorProgramar | null>(null);
  const [reloadTick, setReloadTick] = useState(0); // bump para recargar datos de la obra
  const [obraToast, setObraToast] = useState<string | null>(null); // confirmacion breve de acciones inline
  const [checkConsolidado, setCheckConsolidado] = useState<Consolidado | null>(null);
  const [falloCheck, setFalloCheck] = useState(false);
  const [medidas, setMedidas] = useState<any | null>(null); // read-model medidas correctivas (ACT)
  const [loadingMedidas, setLoadingMedidas] = useState(false);
  // Cierre de investigacion Art. 71 (genera informe firmado)
  const [loadingCheck, setLoadingCheck] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [isDs44ModalOpen, setIsDs44ModalOpen] = useState(false);
  const [selectedDs44Doc, setSelectedDs44Doc] = useState<Ds44Item | null>(null);
  const [historialModal, setHistorialModal] = useState<{ titulo: string; versiones: VersionHistorial[] } | null>(null);
  const [docAEliminar, setDocAEliminar] = useState<{ documentId: string; titulo: string } | null>(null);
  const [ds44Titulo, setDs44Titulo] = useState('');
  // Motivo del cambio: obligatorio al reemplazar el archivo de un documento
  // versionable (hoy, la MIPER). Queda en el historial y en el aviso al mando.
  const [ds44Motivo, setDs44Motivo] = useState('');
  // FUF 51: participantes de la revisión que origina esta nueva versión.
  const [ds44Participantes, setDs44Participantes] = useState<EntidadRevision[]>([]);
  const [ds44ParticipantesDetalle, setDs44ParticipantesDetalle] = useState('');
  const [eliminandoDoc, setEliminandoDoc] = useState(false);
  const [docPreview, setDocPreview] = useState<{ url: string | null; name: string } | null>(null);
  const [selectedDs44Detail, setSelectedDs44Detail] = useState<any | null>(null);
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<string[]>([]);
  const [selectedExpiryDate, setSelectedExpiryDate] = useState('');
  const [expiryApplicable, setExpiryApplicable] = useState(true);
  const [ds44Loading] = useState(false);
  const [ds44Saving, setDs44Saving] = useState(false);
  const [ds44Previewing, setDs44Previewing] = useState(false);
  const [pendingDs44File, setPendingDs44File] = useState<File | null>(null);
  const [isSignatureModalOpen, setIsSignatureModalOpen] = useState(false);
  const [signatureModalDoc] = useState<{ titulo: string; asignaciones: any[] } | null>(null);
  const [editData, setEditData] = useState<any | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isWorkersModalOpen, setIsWorkersModalOpen] = useState(false);
  const [updatingWorkers, setUpdatingWorkers] = useState<string | null>(null);
  const [selectedUnassignedWorkerIds, setSelectedUnassignedWorkerIds] = useState<string[]>([]);
  // Cargos elegidos por trabajador al asignarlo a la obra (multi-cargo). El cargo
  // de terreno vive en la asignación persona×obra, no en la persona.
  const [assignCargos, setAssignCargos] = useState<Record<string, string[]>>({});

  // Fase 2 (DO/HACER) state — modal DO listo para conectar cuando se agregue lista de docs DO
  const [doDocs] = useState<DoItem[]>([]);
  const [activatingFaseDeming, setActivatingFaseDeming] = useState(false);
  const [selectedDoDoc] = useState<DoItem | null>(null);
  const [selectedDoDetail] = useState<any | null>(null);
  const [isDoModalOpen, setIsDoModalOpen] = useState(false);
  const [doLoading] = useState(false);
  const [doSaving, setDoSaving] = useState(false);
  const [pendingDoFile, setPendingDoFile] = useState<File | null>(null);
  const [doExpiryDate, setDoExpiryDate] = useState('');
  const [doExpiryNotApplicable, setDoExpiryNotApplicable] = useState(false);
  const [doWorkerIds, setDoWorkerIds] = useState<string[]>([]);
  const [doPreviewing, setDoPreviewing] = useState(false);
  const doFileInputRef = useRef<HTMLInputElement | null>(null);
  const autoAdvanceRef = useRef<string | null>(null); // fase desde la que ya se auto-avanzó
  const [planToast, setPlanToast] = useState(false);
  // Modal de onboarding post-asignación
  const [onboardingUploadModal, setOnboardingUploadModal] = useState<{ show: boolean; addedWorkers: any[] } | null>(null);
  const [bulkUploadingTipo, setBulkUploadingTipo] = useState<string | null>(null);
  const [bulkUploadDone, setBulkUploadDone] = useState<Record<string, boolean>>({});
  // Registro AT/EP export
  // Expediente consolidado (Art. 72 inc. 1 — puesta a disposición).

  const faseDeming = obra?.faseDeming || 'plan';
  const [selectedDemingPhase, setSelectedDemingPhase] = useState(faseDeming);
  const [activeTab, setActiveTab] = useState<'resumen' | 'ds44'>('ds44');
  const [obraImagenUrl, setObraImagenUrl] = useState<string | null>(null);
  /** La obra declara tener foto pero el enlace firmado todavía no llega. */
  const [obraImagenPendiente, setObraImagenPendiente] = useState(false);
  const [imagenSaving, setImagenSaving] = useState(false);
  const [imagenSuccess, setImagenSuccess] = useState(false);

  // El porcentaje de onboarding alimenta el resumen y el estado de fase. El
  // checklist accionable vive en Personas (ámbito obra), que calcula lo mismo
  // con la misma función.
  // `imagenKey` es una llave de S3, no una URL: hay que pedir el enlace firmado.
  useEffect(() => {
    const key = obra?.imagenKey;
    if (!key) { setObraImagenUrl(null); setObraImagenPendiente(false); return; }
    let alive = true;
    // Se marca pendiente ANTES de pedir el enlace: la cabecera necesita saber
    // que viene una foto para reservar su lugar en vez de mostrar el ícono de
    // "sin foto" y cambiarlo un segundo después.
    setObraImagenPendiente(true);
    uploadsApi.getBatchDownloadUrls([key])
      .then((res) => {
        if (!alive) return;
        const hit = res?.data?.urls?.find((u: any) => u.fileKey === key);
        if (hit?.downloadUrl) setObraImagenUrl(hit.downloadUrl);
        setObraImagenPendiente(false);
      })
      .catch(() => { if (alive) setObraImagenPendiente(false); });
    return () => { alive = false; };
  }, [obra?.imagenKey]);

  const handleImagenObra = async (file: File) => {
    if (!obraId || !obra) return;
    setImagenSaving(true);
    setImagenSuccess(false);
    try {
      const tenantId = obra.tenantId || localStorage.getItem('tenant_id') || '';
      const up = await uploadsApi.getUploadUrl({
        archivo: file, fileName: file.name, fileType: file.type, fileSize: file.size,
        categoria: 'obras', tenantId,
      });
      if (!up.success || !up.data) throw new Error('Sin URL de subida');
      const put = await fetch(up.data.uploadUrl, { method: 'PUT', body: file, headers: up.data.uploadHeaders });
      if (!put.ok) throw new Error('No se pudo subir la imagen');
      await uploadsApi.confirmUpload({ fileKey: up.data.fileKey, fileName: file.name, fileType: file.type, fileSize: file.size });
      const res = await obrasApi.update(obraId, { imagenKey: up.data.fileKey });
      if (res.success) {
        setImagenSuccess(true);
        setTimeout(() => setImagenSuccess(false), 2500);
        reloadObraData();
      }
    } catch (err) {
      console.error('Error actualizando la imagen de la obra:', err);
    } finally {
      setImagenSaving(false);
    }
  };

  const onboardingSummary = useMemo(() => computeOnboardingSummary({
    trabajadores,
    documentosPrevencion,
    obraSignatureRequests,
    actividades,
    encuestas,
    obraId,
    cargoCatalog,
    aplicabilidadKit: obra?.aplicabilidadKit,
  }), [documentosPrevencion, obraSignatureRequests, trabajadores, actividades, encuestas, obraId, cargoCatalog, obra]);


  // ── FASE DO (HACER) — elementos clasificados por naturaleza ───────────────────
  // El % de cumplimiento de la obra se calcula SOLO sobre procedimientos +
  // capacitaciones aplicables + registro maestro Art.72. NO sobre el onboarding
  // ni sobre eventos sobrevinientes. Gating por firma: un elemento con firmantes
  // asignados pendientes NO cuenta como completo hasta que todas las firmas esten.
  // Dotación que gobierna TODA la aplicabilidad por tramo de esta pantalla.
  // Una sola fuente evita que dos condicionales del mismo umbral miren números
  // distintos y el sistema declare "no te aplica" sobre un tramo equivocado.
  const dotacionEntidad = tenantSize ?? trabajadores.filter((w) => w.estado !== 'inactivo').length;

  const doContext = useMemo<Ds44DoContext>(() => ({
    tamanoEntidad: dotacionEntidad,
    faenaCompartida: obra?.faenaCompartida,
    tieneMaquinaria: obra?.tieneMaquinaria,
    agentesFQB: obra?.agentesFQB,
  }), [dotacionEntidad, obra]);







  const doRegistros = useMemo(() =>
    DS44_DO_REGISTROS_GESTION
      .map((el) => ({ el, aplicabilidad: evalAplicabilidad(el.condicion, doContext) }))
      .filter((r) => r.aplicabilidad !== 'no_aplica'), [doContext]);




  useEffect(() => {
    const loadData = async () => {
      if (!obraId) return;
      setLoading(true);
      try {
        // Fase 1 — crítico: obra + workers para mostrar la UI de inmediato
        const [obraRes, workersRes] = await Promise.all([
          obrasApi.getById(obraId),
          workersApi.list(),
        ]);

        const obraData = obraRes.success ? obraRes.data : null;
        setObra(obraData || null);
        setObraSinSenal(Boolean(obraRes.sinRed));

        const workers = workersRes.success && workersRes.data ? workersRes.data : [];
        setAllWorkers(workers);
        setTrabajadores(workers.filter((w: any) => Array.isArray(w.obraIds) && w.obraIds.includes(obraId)));

        setLoading(false); // UI visible aquí

        // Fase 2 — background paralelo: documentos, incidentes, actividades, firmas,
        // y catálogo de cargos (para heredar documentos corporativos de la obra).
        const tenantId = obraData?.tenantId || localStorage.getItem('tenant_id') || '';
        const [docsObraRes, docsPrevRes, docsEmpresaRes, incidentsRes, activitiesRes, sigRes, cargosRes, surveysRes] = await Promise.all([
          documentsApi.list({ obraId, clasificacion: 'obra' } as any),
          documentsApi.list({ obraId, clasificacion: 'diario' } as any),
          // Documentos de empresa (RI/Política) a nivel tenant: se cuentan en TODAS
          // las obras porque toda persona debe cumplirlos, aunque no sean por-obra.
          documentsApi.list({ clasificacion: 'empresa' } as any),
          incidentsApi.list(),
          activitiesApi.list(),
          signatureRequestsApi.list({ tenantId, obraId }),
          tenantsApi.getCargos(tenantId),
          surveysApi.list(),
        ]);

        const empresaDocs = extractEmpresaDocs(cargosRes.success && cargosRes.data ? cargosRes.data.cargos || [] : []);
        setEmpresaDocsByTipo(empresaDocs);

        const docsObra = docsObraRes.success && docsObraRes.data ? docsObraRes.data.documents || [] : [];
        setObraDocs(docsObra);

        // Qué tipos son "del DS 44" sale de los requisitos evaluados, que es la
        // única lista que declara qué documento acredita qué. Una lista propia acá
        // se desincronizaba en silencio con el formulario.
        const ds44Types = new Set<string>([
          ...DS44_ONBOARDING_ITEMS.map((i) => i.tipo),
          ...(completitudObra?.requisitos || []).flatMap((r) => r.tipos || []),
        ]);
        const empresaDocsList = docsEmpresaRes.success && docsEmpresaRes.data ? docsEmpresaRes.data.documents || [] : [];
        const candidatos = [
          ...(docsPrevRes.success && docsPrevRes.data ? docsPrevRes.data.documents || [] : [])
            .filter((d: any) => d.clasificacion === 'diario' || (!ds44Types.has(d.tipo) && d.clasificacion !== 'obra' && d.clasificacion !== 'trabajador')),
          // Documentos de empresa (tenant-level) — cuentan en la obra para cada persona.
          ...empresaDocsList,
        ];
        // Dedup por documentId (NO por tipo): cada persona tiene su propio documento
        // del mismo tipo; deduplicar por tipo perdía a todas las personas menos una.
        const uniqueDocsPrev: any[] = [];
        const seenIds = new Set();
        for (const doc of candidatos) {
          if (!seenIds.has(doc.documentId)) { seenIds.add(doc.documentId); uniqueDocsPrev.push(doc); }
        }
        setDocumentosPrevencion(uniqueDocsPrev);

        setIncidentes((incidentsRes.success && incidentsRes.data ? incidentsRes.data : []).filter((inc: any) => inc.obraId === obraId && !esRechazado(inc)));
        const faltaPlanPorMirar = (incidentsRes.data || []).some((inc: any) => inc.obraId === obraId && inc.estado !== 'cerrado'
          && (['grave', 'fatal'].includes(inc.gravedad) || inc.esFatal) && !(inc.medidasCorrectivas || []).length);
        if (faltaPlanPorMirar && hasPermission(PERMISSIONS.INCIDENTES_HISTORIAL)) incidentsApi.getCasosResumen(obraId as string).then((res) => {
          if (!res.success || !res.data) return;
          setPlanPorCaso(Object.fromEntries(res.data.flatMap((caso) => {
            const plan = caso.requeridos.find((r) => r.clave === 'plan_medidas');
            return plan ? [[caso.incidentId, plan.cumplido]] : [];
          })));
        }).catch(() => {});
        setActividades((activitiesRes.success && activitiesRes.data ? activitiesRes.data.activities || [] : []).filter((act: any) => act.obraId === obraId));
        setEncuestas(surveysRes.success && surveysRes.data ? surveysRes.data.surveys || [] : []);
        if (sigRes.success && sigRes.data) setObraSignatureRequests(sigRes.data.requests || []);

        // Fase 3 — fire-and-forget: tamaño tenant (condicionales DO) y
        // representante legal (aprobación del programa de trabajo, Art. 8).
        tenantsApi.get(tenantId).then(res => {
          if (res.success && res.data) {
            setTenantSize((res.data as any).cantidadTrabajadores ?? null);
            setRepresentanteLegal(res.data.reglas?.representanteLegal || null);
          }
        }).catch(() => {});

      } catch (error) {
        console.error('Error loading obra detail:', error);
        setLoading(false);
      }
    };

    loadData();
  }, [obraId, reloadTick]);

  useEffect(() => {
    setSelectedDemingPhase(faseDeming);
  }, [faseDeming]);

  useEffect(() => {
    if (!obraToast) return;
    const t = setTimeout(() => setObraToast(null), 3500);
    return () => clearTimeout(t);
  }, [obraToast]);

  // ── Programa de Trabajo Preventivo (Art. 8) ────────────────────────────────
  // El PTP es un documento más del repositorio: se sube y se firma como los otros
  // cinco de la fase PLAN. Lo único que el sistema deriva son los dos hechos que
  // sí puede verificar sin leer el PDF — el plazo y quién lo firmó.

  /** El de mayor versión con archivo, igual que hace el motor. */
  const vigenteDeTipo = useCallback((...tipos: string[]) =>
    obraDocs
      .filter((d: any) => tipos.includes(d.tipo) && (d.s3Key || d.archivoUrl))
      .sort((a: any, b: any) => (b.version || 0) - (a.version || 0))[0] || null,
  [obraDocs]);

  // El documento MIPER vigente: de él sale la fecha con la que se mide el plazo.
  const miperDoc = useMemo(() => vigenteDeTipo('MIPER', 'MATRIZ_MIPPER'), [vigenteDeTipo]);
  const ptpDoc = useMemo(() => vigenteDeTipo('PROGRAMA_TRABAJO_PREVENTIVO'), [vigenteDeTipo]);

  const ptpEstado = useMemo(() => estadoPtp(ptpDoc, miperDoc), [ptpDoc, miperDoc]);
  const ptpAprobado = useMemo(
    () => aprobadoPorRepresentanteLegal(ptpDoc, representanteLegal),
    [ptpDoc, representanteLegal],
  );

  // Estado real de cada actualización de la fase ACTUAR (FUF 8, 9 y 49).
  //
  // Esta sección era una lista estática de títulos con un botón: no decía si la
  // MIPER cambió, si el PTP quedó fuera de plazo ni hace cuánto no se revisa el
  // Reglamento — que es literalmente el reparo del FUF ("está en la fase ACTUAR
  // pero no lleva a nada"). Toda la lógica ya existía; solo no se consultaba acá.
  //
  // Sigue siendo repositorio: nada se genera. Se derivan hechos verificables sin
  // abrir el archivo — que el documento exista, su fecha, su versión y su firma.
  const actActualizaciones = useMemo(() =>
    DS44_ACT_ACTUALIZACIONES.map((act) => {
      const docs = obraDocs.filter((d: DocumentoApi) => d.tipo === act.tipoOrigen);
      const doc = docs[0] || null;
      const actualizadoEn = doc?.updatedAt || doc?.createdAt || null;

      // El PTP no se rige por un plazo de calendario sino por un hecho: que la
      // MIPER haya cambiado. Su estado ya lo deriva utils/ptp.ts.
      const esPtp = act.key === 'PTP';
      const vencidaPorPlazo = Boolean(act.revisionMeses && revisionVencida(actualizadoEn, act.revisionMeses));

      let estado: 'sin_documento' | 'vencida' | 'al_dia';
      if (!doc) estado = 'sin_documento';
      else if (esPtp) estado = ptpEstado.vencido ? 'vencida' : 'al_dia';
      else estado = vencidaPorPlazo ? 'vencida' : 'al_dia';

      return {
        act, doc, estado, actualizadoEn,
        // El Art. 8 exige que el PTP esté aprobado por el representante legal, y
        // esa aprobación es su firma real sobre el documento, no una casilla.
        aprobacionPendiente: esPtp && Boolean(doc) && !ptpAprobado,
        detalle: esPtp && ptpEstado.estado === 'desactualizado' ? 'La MIPER se revisó después de esta versión' : null,
      };
    }), [obraDocs, ptpEstado, ptpAprobado]);


  const reloadDocs = useCallback(async () => {
    if (!obraId) return;
    const tenantId = localStorage.getItem('tenant_id') || '';
    const [docsObraRes, sigRes] = await Promise.all([
      documentsApi.list({ obraId, clasificacion: 'obra' } as any),
      signatureRequestsApi.list({ tenantId, obraId }),
    ]);
    if (docsObraRes.success && docsObraRes.data) {
      const docsObra = docsObraRes.data.documents || [];
      setObraDocs(docsObra);
    }
    if (sigRes.success && sigRes.data) {
      setObraSignatureRequests(sigRes.data.requests || []);
    }
  }, [obraId, empresaDocsByTipo]);

  const reloadActividades = useCallback(async () => {
    const res = await activitiesApi.list();
    if (res.success && res.data) {
      setActividades((res.data.activities || []).filter((a: any) => a.obraId === obraId));
    }
  }, [obraId]);

  // Recarga completa de la obra (documentos, asignaciones, firmas, etc.).
  const reloadObraData = useCallback(() => setReloadTick((t) => t + 1), []);

  // Read-model de medidas correctivas (Art. 71) — insumo de la Fase ACT.
  const loadMedidas = useCallback(async () => {
    if (!obraId) return;
    setLoadingMedidas(true);
    try {
      const res = await obrasApi.getMedidasCorrectivas(obraId);
      if (res.success && res.data) setMedidas(res.data);
    } catch (err) {
      console.error('Error cargando medidas correctivas:', err);
    } finally {
      setLoadingMedidas(false);
    }
  }, [obraId]);

  // Cargar medidas al entrar a la fase ACT.
  useEffect(() => {
    if (selectedDemingPhase === 'actuar' && medidas === null) loadMedidas();
  }, [selectedDemingPhase, medidas, loadMedidas]);

  // Persiste un flag de la obra (faenaCompartida/tieneMaquinaria/agentesFQB) desde
  // la micro-pregunta de aplicabilidad. Resuelve la visibilidad sin volver a preguntar.
  const handleSetObraFlag = async (flag: 'faenaCompartida' | 'tieneMaquinaria' | 'agentesFQB', value: boolean) => {
    if (!obraId) return;
    try {
      const res = await obrasApi.update(obraId, { [flag]: value } as any);
      const updated = res.success ? (res.data?.obra || res.data) : null;
      setObra((prev: any) => ({ ...(prev || {}), ...(updated || {}), [flag]: value }));
      // La condición decide qué requisitos aplican: sin recalcular, la pestaña
      // DS 44 seguía mostrando el estado de antes de declararla.
      await recargarCompletitud();
    } catch (err) {
      console.error('Error guardando flag de obra:', err);
    }
  };

  const loadCheckConsolidado = useCallback(async () => {
    if (!obraId) return;
    setLoadingCheck(true);
    const year = new Date().getFullYear();
    try {
      const res = await obrasApi.getCheckConsolidado(obraId, { desde: `${year}-01-01`, hasta: `${year}-12-31` });
      if (res.success && res.data) setCheckConsolidado(res.data);
      setFalloCheck(!res.success);
    } catch {
      setFalloCheck(true);
    } finally {
      setLoadingCheck(false);
    }
  }, [obraId]);

  useEffect(() => {
    if (selectedDemingPhase === 'verificar' && checkConsolidado === null) void loadCheckConsolidado();
  }, [selectedDemingPhase, checkConsolidado, loadCheckConsolidado]);

  const handleActivarFaseHacer = useCallback(async () => {
    if (!obraId) return;
    setActivatingFaseDeming(true);
    try {
      const res = await obrasApi.avanzarFaseDeming(obraId);
      if (res.success && res.data?.obra) {
        setObra(res.data.obra);
        await reloadDocs();
        // Toast de 3s: PLAN completado
        setPlanToast(true);
        setTimeout(() => setPlanToast(false), 3000);
      }
    } catch (err) {
      console.error('Error activando fase HACER:', err);
    } finally {
      setActivatingFaseDeming(false);
    }
  }, [obraId, reloadDocs]);

  // Avance de HACER→VERIFICAR y VERIFICAR→ACTUAR. Lo dispara el mismo auto-avance
  // que PLAN→HACER (ver más abajo), no un botón.
  const handleAvanzarFaseDeming = useCallback(async () => {
    if (!obraId) return;
    setActivatingFaseDeming(true);
    try {
      const res = await obrasApi.avanzarFaseDeming(obraId);
      if (res.success && res.data?.obra) {
        setObra(res.data.obra);
        await reloadDocs();
        // La obra que responde ya trae la fase NUEVA.
        const nombre: Record<string, string> = { hacer: 'Hacer', verificar: 'Verificar', actuar: 'Actuar' };
        setObraToast(`Fase completada. La obra pasa a ${nombre[res.data.obra.faseDeming] || 'la siguiente fase'}.`);
      }
    } catch (err) {
      console.error('Error avanzando fase Deming:', err);
    } finally {
      setActivatingFaseDeming(false);
    }
  }, [obraId, reloadDocs]);


  const handleDoFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setPendingDoFile(file);
    if (event.target) event.target.value = '';
  };

  const handleSaveDoChanges = async () => {
    if (!selectedDoDoc || !obraId) return;
    if (!doExpiryNotApplicable && !doExpiryDate) {
      alert('Selecciona una fecha de vencimiento para el documento.');
      return;
    }
    if (!selectedDoDoc.documentId && !pendingDoFile) {
      alert('Debes seleccionar un archivo antes de guardar.');
      return;
    }

    const expiryValue = doExpiryNotApplicable ? null : doExpiryDate;
    setDoSaving(true);
    try {
      let fileKey = selectedDoDetail?.s3Key || selectedDoDetail?.archivoUrl || null;
      let fileName = selectedDoDetail?.archivoNombre || null;

      if (pendingDoFile) {
        const uploadUrlRes = await uploadsApi.getUploadUrl({
          archivo: pendingDoFile, fileName: pendingDoFile.name,
          fileType: pendingDoFile.type,
          fileSize: pendingDoFile.size,
          categoria: CATEGORIA_EVIDENCIA_DS44,
          empresaId: obra?.tenantId
        });
        if (!uploadUrlRes.success || !uploadUrlRes.data) throw new Error('Error al obtener URL de subida');
        const uploadResult = await fetch(uploadUrlRes.data.uploadUrl, {
          method: 'PUT',
          body: pendingDoFile,
          headers: uploadUrlRes.data.uploadHeaders
        });
        if (!uploadResult.ok) throw new Error('Error al subir archivo');
        fileKey = uploadUrlRes.data.fileKey;
        fileName = pendingDoFile.name;
        await uploadsApi.confirmUpload({ fileKey, fileName: pendingDoFile.name, fileType: pendingDoFile.type, fileSize: pendingDoFile.size });
      }

      let documentId = selectedDoDoc.documentId;
      if (documentId) {
        await documentsApi.update(documentId, {
          ...(pendingDoFile ? { s3Key: fileKey, archivoUrl: fileKey, archivoNombre: fileName } : {}),
          fechaCaducidad: expiryValue,
        } as any);
      } else {
        const createRes = await documentsApi.create({
          obraId,
          clasificacion: 'obra',
          fase: faseDeming,
          tipo: selectedDoDoc.tipos[0],
          obligatorio: true,
          titulo: selectedDoDoc.titulo,
          archivoUrl: fileKey,
          archivoNombre: fileName,
          fechaCaducidad: expiryValue,
          createdBy: user?.personaId,
          creatorName: user ? `${user.nombre} ${user.apellido || ''}`.trim() : undefined
        } as any);
        documentId = (createRes as any)?.data?.documentId || documentId;
      }

      if (documentId && doWorkerIds.length > 0) {
        await documentsApi.assign(documentId, {
          workerIds: doWorkerIds,
          personaIds: doWorkerIds,
          fechaLimite: expiryValue,
          notificar: true,
          replace: true,
          assignedBy: user?.personaId,
          assignerName: user ? `${user.nombre} ${user.apellido || ''}`.trim() : undefined
        } as any);
      }

      await reloadDocs();
      setPendingDoFile(null);
      setIsDoModalOpen(false);
    } catch (error) {
      console.error('Error guardando documento DO:', error);
    } finally {
      setDoSaving(false);
    }
  };

  // Abre el PDF de un documento: si ya tiene firmas, la versión con el anexo
  // de firmas estampado (única con validez legal); si no, el archivo
  // original. La pestaña se abre en el click (ver utils/documentoFirmado)
  // para que el navegador no la bloquee mientras se espera el estampado.
  const abrirDocumentoFirmable = (params: { documentId?: string | null; firmas?: any[]; fileKey?: string | null }) =>
    abrirDocumentoFirmableCompartido({
      ...params,
      onPreparando: () => setObraToast('Preparando documento firmado, esto puede tardar unos segundos...'),
      onError: (mensaje) => alert(mensaje),
    });

  const handlePreviewDoDocument = async () => {
    setDoPreviewing(true);
    try {
      await abrirDocumentoFirmable({
        documentId: selectedDoDetail?.documentId,
        firmas: selectedDoDetail?.firmas,
        fileKey: selectedDoDetail?.s3Key || selectedDoDetail?.archivoUrl,
      });
    } catch (error) {
      console.error('Error abriendo documento DO:', error);
    } finally {
      setDoPreviewing(false);
    }
  };

  const handleBulkOnboardingUpload = async (tipo: string, file: File, workers: any[]) => {
    if (!obraId || !obra) return;
    setBulkUploadingTipo(tipo);
    try {
      const subida = await uploadsApi.uploadFile(file, CATEGORIA_EVIDENCIA_DS44, obra.tenantId);
      if (!subida.success || !subida.data) throw new Error(subida.error || 'No se pudo subir el archivo.');
      const fileKey = subida.data.url;

      let firmados = 0;
      let sinDocumento = 0;
      let fallidos = 0;
      let guardados = 0;
      for (const worker of workers) {
        const workerId = worker.personaId;
        const docsRes = await documentsApi.list({ asignadoA: workerId } as any);
        const destino = docsRes.success && docsRes.data
          ? copiaDePersona<any>(docsRes.data.documents || [], { personaId: workerId, tipo, obraId })
          : undefined;
        if (!destino) { sinDocumento++; continue; }
        if (tieneFirmas(destino)) { firmados++; continue; }
        const guardado = await documentsApi.update(destino.documentId, {
          s3Key: fileKey,
          archivoUrl: fileKey,
          archivoNombre: file.name,
        } as any);
        if (guardado.success) guardados++;
        else fallidos++;
      }
      const omitidas = [
        firmados ? `${firmados} con documento ya firmado` : '',
        sinDocumento ? `${sinDocumento} sin documento propio` : '',
        fallidos ? `${fallidos} con error al guardar` : '',
      ].filter(Boolean).join(', ');
      if (omitidas) setObraToast(`Sin actualizar: ${omitidas}.`);
      if (guardados && !fallidos) setBulkUploadDone(prev => ({ ...prev, [tipo]: true }));
    } catch (err) {
      console.error('Error en carga masiva de onboarding:', err);
      setObraToast(mensajeDeError(err, 'No se pudo subir el archivo.'));
    } finally {
      setBulkUploadingTipo(null);
    }
  };

  const getDocExpiryDate = (doc: any) => {
    if (!doc) return null;
    if (doc.fechaCaducidad) return doc.fechaCaducidad;
    const fechas = (doc.asignaciones || [])
      .map((asignacion: any) => asignacion.fechaLimite)
      .filter(Boolean)
      .map((fecha: string) => new Date(fecha))
      .filter((fecha: Date) => !Number.isNaN(fecha.getTime()));
    if (fechas.length === 0) return null;
    const earliest = fechas.reduce((min: Date, current: Date) => (current < min ? current : min), fechas[0]);
    return earliest.toISOString();
  };

  const formatDate = (value?: string | null) => {
    if (!value) return 'No aplica';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString('es-CL');
  };

  const toDateInputValue = (value?: string | null) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
    }
    return date.toISOString().slice(0, 10);
  };


  const handleDs44FileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setPendingDs44File(file);
    if (event.target) {
      event.target.value = '';
    }
  };

  const handleSaveDs44Changes = async () => {
    if (!selectedDs44Doc || !obraId) return;

    // Sin fecha elegida, el documento caduca en un año: es la vigencia que el
    // DS 44 asume por defecto (Art. 7 inc. 9). Antes esto bloqueaba el guardado,
    // lo que empujaba a apagar la caducidad con tal de poder subir el archivo.
    const expiryValue = expiryApplicable ? (selectedExpiryDate || caducidadPorDefecto()) : null;
    const existingSignerIds = (selectedDs44Detail?.asignaciones || []).map((asignacion: any) => asignacion.personaId || asignacion.workerId);
    const targetSignerIds = selectedWorkerIds.length > 0 ? selectedWorkerIds : existingSignerIds;

    if (!selectedDs44Doc.documentId && !pendingDs44File) {
      alert('Debes seleccionar un archivo antes de guardar.');
      return;
    }

    // En un requisito con varios documentos, el nombre los distingue en la lista.
    if (selectedDs44Doc.multiple && !ds44Titulo.trim()) {
      alert('Escribe un nombre para identificar este plan.');
      return;
    }
    const tituloDocumento = selectedDs44Doc.multiple ? ds44Titulo.trim() : selectedDs44Doc.titulo;

    // Reemplazar el archivo de un documento versionable publica una versión nueva
    // en vez de sobrescribir: archiva la anterior, invalida las firmas y avisa a la
    // línea de mando (Art. 7 inc. 9 para la MIPER). La primera subida sobre un
    // documento sin archivo sigue siendo una actualización normal, no una v2.
    const esNuevaVersionPlan = ds44EsVersionable(selectedDs44Doc, selectedDs44Detail) && Boolean(pendingDs44File);
    if (esNuevaVersionPlan && !ds44Motivo.trim()) {
      alert('Indica el motivo del cambio para publicar la nueva versión.');
      return;
    }
    if (pendingDs44File && !esNuevaVersionPlan && selectedDs44Doc.documentId && tieneFirmas(selectedDs44Detail)
      && !window.confirm(AVISO_REEMPLAZO_FIRMADO)) return;

    setUploadingKey(selectedDs44Doc.key);
    setDs44Saving(true);

    try {
      let fileKey = selectedDs44Detail?.s3Key || selectedDs44Detail?.archivoUrl || null;
      let fileName = selectedDs44Detail?.archivoNombre || null;

      if (pendingDs44File) {
        const uploadUrlRes = await uploadsApi.getUploadUrl({
          archivo: pendingDs44File, fileName: pendingDs44File.name,
          fileType: pendingDs44File.type,
          fileSize: pendingDs44File.size,
          categoria: CATEGORIA_EVIDENCIA_DS44,
          empresaId: obra?.tenantId
        });

        if (!uploadUrlRes.success || !uploadUrlRes.data) {
          throw new Error(uploadUrlRes.error || 'Error al obtener URL de subida');
        }

        const uploadResult = await fetch(uploadUrlRes.data.uploadUrl, {
          method: 'PUT',
          body: pendingDs44File,
          headers: uploadUrlRes.data.uploadHeaders
        });

        if (!uploadResult.ok) {
          throw new Error('Error al subir archivo');
        }

        fileKey = uploadUrlRes.data.fileKey;
        fileName = pendingDs44File.name;
        await uploadsApi.confirmUpload({
          fileKey,
          fileName: pendingDs44File.name,
          fileType: pendingDs44File.type,
          fileSize: pendingDs44File.size
        });
      }

      let documentId = selectedDs44Doc.documentId;
      const autorNombreDs44 = user ? `${user.nombre} ${user.apellido || ''}`.trim() : undefined;

      if (documentId && esNuevaVersionPlan && fileKey) {
        // Dos llamadas: la publicación de la versión no acepta metadatos, y el
        // `update` posterior no vuelve a archivar porque no lleva `s3Key` nuevo.
        const publicacion = await publicarNuevaVersion({
          documentId,
          versionActual: selectedDs44Detail?.version || 1,
          s3Key: fileKey,
          archivoNombre: fileName || undefined,
          motivo: ds44Motivo,
          participantesRevision: ds44Participantes.length
            ? { entidades: ds44Participantes, detalle: ds44ParticipantesDetalle.trim() || undefined }
            : undefined,
          titulo: tituloDocumento,
          asignaciones: targetSignerIds.map((id: string) => ({ personaId: id })),
          autorId: user?.personaId,
          autorNombre: autorNombreDs44,
          tenantId: obra?.tenantId,
          obraId,
          fechaLimite: expiryValue,
          tamanoArchivo: pendingDs44File?.size,
        });
        if (!publicacion.ok) {
          alert(publicacion.error || 'No se pudo publicar la nueva versión.');
          return;
        }
        await documentsApi.update(documentId, {
          fechaCaducidad: expiryValue,
          titulo: tituloDocumento,
        } as any);
      } else if (documentId) {
        const guardado = await documentsApi.update(documentId, {
          ...(pendingDs44File ? { s3Key: fileKey, archivoUrl: fileKey, archivoNombre: fileName } : {}),
          fechaCaducidad: expiryValue,
          titulo: tituloDocumento,
          // Queda registrado en el historial como autor de esta versión.
          publicadaPor: user?.personaId,
          publicadaPorNombre: autorNombreDs44,
        } as any);
        if (!guardado.success) {
          alert(guardado.error || 'No se pudo guardar el documento.');
          return;
        }
      } else {
        const createRes = await documentsApi.create({
          obraId,
          clasificacion: 'obra',
          fase: 'plan',
          tipo: selectedDs44Doc.tipos[0],
          obligatorio: true,
          titulo: tituloDocumento,
          archivoUrl: fileKey,
          archivoNombre: fileName,
          fechaCaducidad: expiryValue,
          createdBy: user?.personaId,
          creatorName: user ? `${user.nombre} ${user.apellido || ''}`.trim() : undefined
        } as any);
        documentId = (createRes as any)?.data?.documentId || (createRes as any)?.data?.id || documentId;
      }

      if (documentId && targetSignerIds.length > 0) {
        await documentsApi.assign(documentId, {
          workerIds: targetSignerIds,
          personaIds: targetSignerIds,
          fechaLimite: expiryValue,
          notificar: true,
          replace: true,
          assignedBy: user?.personaId,
          assignerName: user ? `${user.nombre} ${user.apellido || ''}`.trim() : undefined
        } as any);

        // Also create a SignatureRequest so workers see it in "Mis Firmas".
        // Evita duplicados: solo crea si no existe ya una solicitud activa para este documento.
        // Al publicar una versión nueva la solicitud de re-firma ya la emitió
        // `publicarNuevaVersion` (con el número de versión en el título), así que
        // esta rama se salta: `obraSignatureRequests` es estado previo a la
        // publicación y no la vería, creando una segunda solicitud para lo mismo.
        try {
          const yaExiste = esNuevaVersionPlan || obraSignatureRequests.some(
            (r: any) => (r.referenciaId === documentId || r.documentId === documentId)
              && ['pendiente', 'en_proceso'].includes(r.estado)
          );
          if (!yaExiste) {
            const docTitle = selectedDs44Doc.titulo || 'Documento DS44';
            const docAttachments = fileKey ? [{
              nombre: fileName || docTitle,
              url: fileKey,
              tipo: 'application/pdf',
              tamaño: pendingDs44File?.size || 0
            }] : [];

            await signatureRequestsApi.create({
              tipo: 'DOCUMENTO',
              // El título es el nombre del documento; el backend ya antepone "Firma requerida:"
              // al notificar (evita el doble prefijo "Firma requerida: Firma requerida:").
              titulo: docTitle,
              descripcion: `Se requiere su firma para el documento DS44 "${docTitle}" de la obra.`,
              documentos: docAttachments,
              trabajadoresIds: targetSignerIds,
              solicitanteId: user?.personaId || '',
              fechaLimite: expiryValue || undefined,
              tenantId: obra?.tenantId,
              obraId,
              referenciaId: documentId,
              referenciaTipo: 'document',
              documentId,
            } as any);
          }
        } catch (sigReqError) {
          console.warn('No se pudo crear solicitud de firma (los trabajadores podrían no ver la firma pendiente):', sigReqError);
        }
      }

      await reloadDocs();

      if (documentId) {
        const updatedDoc = await documentsApi.get(documentId);
        if (updatedDoc.success && updatedDoc.data) {
          setSelectedDs44Detail(updatedDoc.data);
          setSelectedDs44Doc((prev) => prev ? { ...prev, documentId } : prev);
          const updatedExpiry = getDocExpiryDate(updatedDoc.data);
          setSelectedExpiryDate(toDateInputValue(updatedExpiry));
          setExpiryApplicable(Boolean(updatedExpiry));
        }
      }

      setPendingDs44File(null);
      setIsDs44ModalOpen(false);
    } catch (error) {
      console.error('Error updating documento DS44:', error);
    } finally {
      setUploadingKey(null);
      setDs44Saving(false);
    }
  };

  const toggleWorkerSelection = (workerId: string) => {
    setSelectedWorkerIds((prev) =>
      prev.includes(workerId) ? prev.filter((id) => id !== workerId) : [...prev, workerId]
    );
  };

  // Vista previa dentro de la misma página. Si el documento tiene firmas se
  // muestra la versión con el anexo estampado, que puede tardar en generarse:
  // el modal abre en carga y se completa cuando la URL está lista.
  // ── Acciones de la vista por fase ─────────────────────────────────────────
  //
  // La vista no sabe de documentos ni de módulos: recibe el requisito ya
  // evaluado y delega acá lo que hay que abrir. Así la lógica de navegación
  // sigue viviendo en la página y el componente solo pinta.

  /** Abre un documento del repositorio en el visor de la página. */
  const handlePreviewDoc = async (doc: DocumentoApi) => {
    setDocPreview({ url: null, name: doc.archivoNombre || doc.titulo || 'documento' });
    try {
      const resultado = await resolverDocumentoFirmable({
        documentId: doc.documentId,
        firmas: (doc as any).firmas,
        fileKey: (doc as any).s3Key || (doc as any).archivoUrl,
      });
      if ('url' in resultado) {
        setDocPreview((prev) => (prev ? { ...prev, url: resultado.url } : prev));
      } else {
        setDocPreview(null);
      }
    } catch (error) {
      console.error('Error opening document:', error);
      setDocPreview(null);
    }
  };

  /**
   * Agenda la capacitación que acredita un requisito.
   *
   * El criterio viene del motor —qué subtipo y qué título— para que la actividad
   * nazca vinculada al requisito. Agendarla y cargar el certificado de una
   * dictada fuera son dos vías válidas: ésta es la primera.
   */
  const abrirAgendaDesdeFuf = (criterio: { subtipo?: string; titulo?: string; tipos?: string[] }) => {
    setActividadPorProgramar({ tipo: 'CAPACITACION', titulo: criterio.titulo || 'Capacitación', subtipo: criterio.subtipo });
  };

  /** Lleva al módulo que resuelve un requisito que no se acredita con documento. */
  const irAModuloDs44 = (modulo: string) => {
    const destinos: Record<string, string> = {
      prescripciones: '/prescripciones',
      actividades: '/activities',
      // El representante legal se designa en Mi Empresa → Identidad.
      representante: '/mi-empresa',
    };
    const destino = destinos[modulo];
    if (destino) navigate(destino);
  };



  // "Ver documento" dentro del modal de edición: la vista previa se abre encima
  // y Escape solo cierra la de arriba, así que el formulario no se pierde.
  const handlePreviewDocument = async () => {
    setDs44Previewing(true);
    setDocPreview({ url: null, name: selectedDs44Detail?.archivoNombre || selectedDs44Doc?.titulo || 'documento' });
    try {
      const resultado = await resolverDocumentoFirmable({
        documentId: selectedDs44Doc?.documentId || selectedDs44Detail?.documentId,
        firmas: selectedDs44Detail?.firmas,
        fileKey: selectedDs44Detail?.s3Key || selectedDs44Detail?.archivoUrl,
      });
      if ('url' in resultado) {
        setDocPreview((prev) => (prev ? { ...prev, url: resultado.url } : prev));
      } else {
        setDocPreview(null);
      }
    } catch (error) {
      console.error('Error opening document:', error);
      setDocPreview(null);
    } finally {
      setDs44Previewing(false);
    }
  };


  const eliminarDocumento = async () => {
    if (!docAEliminar) return;
    setEliminandoDoc(true);
    try {
      const res = await documentsApi.remove(docAEliminar.documentId, user?.personaId);
      if (!res.success) {
        alert(res.error || 'No se pudo eliminar el documento.');
        return;
      }
      setObraDocs((prev) => prev.filter((d: DocumentoApi) => d.documentId !== docAEliminar.documentId));
      void recargarCompletitud();
      setDocAEliminar(null);
    } catch (err) {
      console.error('Error deleting document:', err);
      alert('Error de conexión al eliminar el documento.');
    } finally {
      setEliminandoDoc(false);
    }
  };




  // Abre una versión concreta dentro de la misma página (sin pestaña nueva).
  const verVersion = async (s3Key?: string | null, nombre?: string | null) => {
    if (!s3Key) return;
    setDocPreview({ url: null, name: nombre || 'documento' });
    try {
      const res = await uploadsApi.getDownloadUrl(s3Key);
      if (res.success && res.data?.downloadUrl) {
        setDocPreview((prev) => (prev ? { ...prev, url: res.data!.downloadUrl } : prev));
      } else {
        setDocPreview(null);
      }
    } catch (error) {
      console.error('Error opening version:', error);
      setDocPreview(null);
    }
  };


  const activeWorkers = trabajadores.filter((worker) => worker.estado !== 'inactivo');


  /**
   * Una fase está completa cuando sus requisitos exigibles están cumplidos.
   *
   * Las tres se miden igual y con el motor: antes cada una tenía su propia regla
   * —documentos firmados, un porcentaje propio, una lista de obligatorios— y el
   * círculo del stepper podía decir que la fase estaba lista mientras la lista de
   * abajo mostraba requisitos pendientes.
   */
  const faseCompleta = useCallback((fase: 'plan' | 'hacer' | 'verificar' | 'actuar') => {
    const rs = requisitosDeFase(completitudObra, fase);
    const r = resumenDeFase(rs);
    return r.exigibles > 0 && r.progreso === 100;
  }, [completitudObra]);

  const planCompleto = faseCompleta('plan');
  const doCompleto = faseCompleta('hacer');
  const checkCompleto = faseCompleta('verificar');

  const doPendientes = doDocs.filter((doc) => !doc.archivoSubido);
  const doTotal = doDocs.length;
  const doUploaded = doTotal - doPendientes.length;
  void doUploaded; // reservado para indicador de fase DO


  // Auto-avance del ciclo Deming: en cuanto una fase queda completa, pasa sola a
  // la siguiente (PLAN→HACER→VERIFICAR→ACTUAR). Se dispara una sola vez por fase
  // (autoAdvanceRef guarda la fase ya avanzada). ACTUAR no avanza (última fase).
  useEffect(() => {
    if (!obraId || activatingFaseDeming) return;
    const completo =
      faseDeming === 'plan' ? planCompleto
        : faseDeming === 'hacer' ? doCompleto
          : faseDeming === 'verificar' ? checkCompleto
            : false;
    if (!completo) return;
    if (autoAdvanceRef.current === faseDeming) return; // ya disparado para esta fase

    autoAdvanceRef.current = faseDeming;
    if (faseDeming === 'plan') handleActivarFaseHacer();
    else handleAvanzarFaseDeming();
  }, [obraId, faseDeming, planCompleto, doCompleto, checkCompleto, activatingFaseDeming, handleActivarFaseHacer, handleAvanzarFaseDeming]);

  if (loading) {
    return (
      <div className="page-content">
        <ObraDetalleSkeleton pestana={activeTab} />
      </div>
    );
  }

  if (!obra && obraSinSenal) {
    return (
      <div className="page-content">
        <div className="card">
          <SinConexion detalle="La obra se carga cuando vuelva la señal." />
        </div>
      </div>
    );
  }

  if (!obra) {
    return (
      <>
        <div className="page-content">
          <div className="card">
            <div className="empty-state">
              <div className="empty-state-icon">
                <LuShieldAlert size={48} className="text-danger-500" />
              </div>
              <h3 className="empty-state-title">Obra no encontrada</h3>
              <p className="empty-state-description">No pudimos cargar la informacion de la obra.</p>
            </div>
          </div>
        </div>
      </>
    );
  }

  const handleEditToggle = () => {
    setEditData({
      nombre: obra.nombre || '',
      fechaInicio: obra.fechaInicio || '',
      estado: obra.estado || 'activa',
      faenaCompartida: Boolean(obra.faenaCompartida),
      tieneMaquinaria: obra.tieneMaquinaria !== undefined ? Boolean(obra.tieneMaquinaria) : true,
      agentesFQB: Boolean(obra.agentesFQB)
    });
    setIsEditModalOpen(true);
  };

  const handleEditChange = (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = event.target as HTMLInputElement;
    const checked = (event.target as HTMLInputElement).checked;
    setEditData((prev: any) => ({ ...prev, [name]: type === 'checkbox' ? checked : value }));
  };

  const handleSaveObra = async () => {
    if (!obraId || !editData) return;
    const res = await obrasApi.update(obraId, {
      nombre: editData.nombre,
      ...(editData.fechaInicio ? { fechaInicio: editData.fechaInicio } : {}),
      estado: editData.estado,
      faenaCompartida: editData.faenaCompartida,
      tieneMaquinaria: editData.tieneMaquinaria,
      agentesFQB: editData.agentesFQB
    });
    if (res.success && res.data?.obra) {
      setObra(res.data.obra);
    } else if (res.success && res.data) {
      setObra(res.data);
    }
    setIsEditModalOpen(false);
    // El modal también cambia las condiciones de la faena.
    void recargarCompletitud();
  };

  // Cargos efectivos a asignar: los elegidos en el modal, o el cargo legacy del
  // trabajador como default (para no asignarlo "sin cargo" por accidente).
  const cargosParaAsignar = (worker: any): string[] => {
    const elegidos = assignCargos[worker.personaId];
    if (Array.isArray(elegidos) && elegidos.length) return elegidos;
    return worker.cargo ? [worker.cargo] : [];
  };

  // Cargos que el trabajador ya tiene en ESTA obra (para el editor de cargo).
  const cargosActualesEnObra = (worker: any): string[] => {
    const a = (worker.asignaciones || []).find((x: any) => x.obraId === obraId);
    if (a && Array.isArray(a.cargos) && a.cargos.length) return a.cargos;
    return worker.cargo ? [worker.cargo] : [];
  };

  // Editor de cargo para un trabajador YA asignado: actualiza los cargos de su
  // asignación. El checklist de onboarding se recalcula solo (lee la asignación).
  const handleUpdateCargos = async (worker: any) => {
    if (!obraId) return;
    setUpdatingWorkers(worker.personaId);
    try {
      const cargos = assignCargos[worker.personaId] ?? cargosActualesEnObra(worker);
      await workersApi.setAsignacion(worker.personaId, obraId, cargos, user?.personaId || user?.userId);
      const refreshed = await workersApi.list();
      if (refreshed.success && refreshed.data) {
        const workers = refreshed.data as any[];
        setAllWorkers(workers);
        setTrabajadores(workers.filter((w: any) => Array.isArray(w.obraIds) && w.obraIds.includes(obraId)));
      }
      setObraToast('Cargo actualizado');
    } catch (error) {
      console.error('Error updating cargo:', error);
    } finally {
      setUpdatingWorkers(null);
    }
  };

  const handleAddWorker = async (worker: any) => {
    if (!obraId) return;
    setUpdatingWorkers(worker.personaId);
    try {
      // El cargo se asigna EN la obra (asignación). Dispara el onboarding del kit.
      await workersApi.setAsignacion(worker.personaId, obraId, cargosParaAsignar(worker), user?.personaId || user?.userId);
      if (worker.estado === 'inactivo') await workersApi.update(worker.personaId, { estado: 'activo' } as any);
      const refreshed = await workersApi.list();
      if (refreshed.success && refreshed.data) {
        const workers = refreshed.data as any[];
        setAllWorkers(workers);
        setTrabajadores(workers.filter((w: any) => Array.isArray(w.obraIds) && w.obraIds.includes(obraId)));
      }
      // Abrir modal de onboarding post-asignación
      setBulkUploadDone({});
      setOnboardingUploadModal({ show: true, addedWorkers: [worker] });
    } catch (error) {
      console.error('Error adding worker to obra:', error);
    } finally {
      setUpdatingWorkers(null);
    }
  };

  const handleAddMultipleWorkers = async (workersToAdd: any[]) => {
    if (!obraId || workersToAdd.length === 0) return;
    setUpdatingWorkers('multiple');
    try {
      for (const worker of workersToAdd) {
        await workersApi.setAsignacion(worker.personaId, obraId, cargosParaAsignar(worker), user?.personaId || user?.userId);
        if (worker.estado === 'inactivo') await workersApi.update(worker.personaId, { estado: 'activo' } as any);
      }
      const refreshed = await workersApi.list();
      if (refreshed.success && refreshed.data) {
        const workers = refreshed.data as any[];
        setAllWorkers(workers);
        setTrabajadores(workers.filter((w: any) => Array.isArray(w.obraIds) && w.obraIds.includes(obraId)));
        setSelectedUnassignedWorkerIds([]);
      }
      // Abrir modal de onboarding post-asignación
      setIsWorkersModalOpen(false);
      setBulkUploadDone({});
      setOnboardingUploadModal({ show: true, addedWorkers: workersToAdd });
    } catch (error) {
      console.error('Error adding multiple workers to obra:', error);
    } finally {
      setUpdatingWorkers(null);
    }
  };

  const handleDeactivateWorker = async (worker: any) => {
    if (!obraId) return;
    // Pide confirmación (H-04): antes daba de baja al primer clic.
    const nombre = `${worker.nombre || ''} ${worker.apellido || ''}`.trim() || 'Esta persona';
    if (!window.confirm(`${nombre} quedará inactivo en la obra. Su historial se conserva y puedes reactivarlo después. ¿Dar de baja?`)) return;
    setUpdatingWorkers(worker.personaId);
    try {
      // Prevent deactivating administrators
      if (worker.rol === 'admin') {
        alert('No se puede dar de baja a un trabajador con rol de administrador.');
        return;
      }

      await workersApi.update(worker.personaId, {
        estado: 'inactivo'
      } as any);
      const refreshed = await workersApi.list();
      if (refreshed.success && refreshed.data) {
        const workers = refreshed.data as any[];
        setAllWorkers(workers);
        setTrabajadores(workers.filter((w: any) => Array.isArray(w.obraIds) && w.obraIds.includes(obraId)));
      }
    } catch (error) {
      console.error('Error deactivating worker:', error);
    } finally {
      setUpdatingWorkers(null);
    }
  };

  const handleReactivateWorker = async (worker: any) => {
    if (!obraId) return;
    setUpdatingWorkers(worker.personaId);
    try {
      // Reactivar: asegurar asignación a la obra (con sus cargos previos) + estado activo.
      const asig = (worker.asignaciones || []).find((a: any) => a.obraId === obraId);
      const cargos = (asig && Array.isArray(asig.cargos) && asig.cargos.length) ? asig.cargos : (worker.cargo ? [worker.cargo] : []);
      await workersApi.setAsignacion(worker.personaId, obraId, cargos, user?.personaId || user?.userId);
      await workersApi.update(worker.personaId, { estado: 'activo' } as any);
      const refreshed = await workersApi.list();
      if (refreshed.success && refreshed.data) {
        const workers = refreshed.data as any[];
        setAllWorkers(workers);
        setTrabajadores(workers.filter((w: any) => Array.isArray(w.obraIds) && w.obraIds.includes(obraId)));
      }
    } catch (error) {
      console.error('Error reactivating worker:', error);
    } finally {
      setUpdatingWorkers(null);
    }
  };

  // Tras cargar, versionar o pedir firmas cambian el cumplimiento Y los documentos
  // de la obra: la lista usa estos últimos para "Ver documento" y "Nueva versión".
  const recargarDs44 = async () => {
    await Promise.all([recargarCompletitud(), reloadDocs()]);
  };

  // ── Módulos de trabajo de cada fase ─────────────────────────────────────
  //
  // No son requisitos: son las herramientas donde se registra el día a día que
  // después acredita los requisitos. Antes vivían apilados debajo de la lista de
  // la fase, entre subtítulos, y quedaban ocultos al final. Ahora se listan al
  // lado, con una línea que dice para qué sirven, y se abren en un panel.
  const investigacionesPendientes = incidentes.filter((i: any) => (['grave', 'fatal'].includes(i.gravedad) || i.esFatal) && i.estado !== 'cerrado');
  const eventosRegistrados = obraDocs.filter((d: any) => DS44_DO_EVENTOS.some((ev) => ev.tipo === d.tipo)).length;
  const moduloEstructura: ModuloFase | null = obra?.tenantId && obraId ? {
    key: 'estructura',
    nombre: 'Estructura preventiva',
    que: 'Comité paritario o delegado de la obra: constitución, integrantes, reuniones y actas.',
    contenido: (
      <EstructuraPreventivaPanel
        tenantId={obra.tenantId}
        ambito={AMBITO_ESTRUCTURA.OBRA}
        obraId={obraId}
        onConstituir={(tipo) => navigate(`/estructura/constituir?ambito=obra&obraId=${obraId}&tipo=${tipo}`)}
        onVerOrgano={(id) => navigate(`/estructura/organos/${id}`)}
      />
    ),
  } : null;
  const porRevisar = actActualizaciones.filter((a) => a.estado !== 'al_dia' || a.aprobacionPendiente).length;

  const modulosDs44: Record<FaseDeming, ModuloFase[]> = {
    plan: moduloEstructura ? [moduloEstructura] : [],
    hacer: [
      {
        key: 'registro-72',
        nombre: 'Registro de actividad preventiva',
        que: 'Consolida capacitaciones, EPP, inducciones e incidentes del período (Art. 72).',
        estado: `${actividades.length} actividades · ${incidentes.length} incidentes`,
        contenido: (
          <RegistroActividad
            obraId={obraId || ''}
            tenantId={obra?.tenantId}
            obraNombre={obra?.nombre}
            incidentes={incidentes}
            actividades={actividades}
            documentos={obraDocs}
            onVerIncidentes={() => navigate(`/incidents?obraId=${obraId}`)}
            onFirmado={async () => { setObraToast('Registro firmado.'); await recargarDs44(); }}
          />
        ),
      },
      {
        key: 'onboarding',
        nombre: 'Onboarding de la obra',
        que: 'Qué documentos recibe cada cargo al ingresar a esta obra.',
        estado: onboardingSummary.total > 0 ? `Onboarding al ${onboardingSummary.progress}%` : null,
        contenido: (
          <OnboardingObra
            obraId={obraId || ''}
            tenantId={obra?.tenantId}
            cargos={cargoCatalog}
            plantillas={obra?.plantillasOnboarding}
            aplicabilidad={obra?.aplicabilidadKit}
            puedeEditar={canSubirDocumentos}
            onGuardado={(cambios) => setObra((prev: any) => (prev ? { ...prev, ...cambios } : prev))}
          />
        ),
      },
      ...(moduloEstructura ? [moduloEstructura] : []),
      {
        key: 'registros-gestion',
        nombre: 'Registros de gestión',
        que: 'Se nutren de los datos del sistema: incidentes, investigaciones, simulacros y vigilancia.',
        estado: `${doRegistros.length} registros`,
        contenido: (
          <RegistrosGestion
            registros={doRegistros.map(({ el }) => el)}
            incidentes={incidentes.length}
            investigacionesPendientes={investigacionesPendientes.length}
            enVigilancia={trabajadores.filter((w: any) => w.vigilanciaSalud?.enVigilancia).length}
            actividades={actividades}
            onAbrir={(destino) => navigate(destino === 'personas' ? '/personas' : `/incidents?obraId=${obraId}${destino === 'investigaciones' ? '&tab=investigaciones' : ''}`)}
            onReportar={() => navigate(`/incidents?obraId=${obraId}&nuevo=1`)}
            onProgramarSimulacro={() => setActividadPorProgramar({ tipo: 'SIMULACRO', titulo: 'Ensayo anual del plan de emergencias' })}
          />
        ),
      },
      {
        key: 'eventos',
        nombre: 'Eventos sobrevinientes',
        que: 'Registros que solo se crean cuando ocurre el hecho. No cuentan como faltante.',
        estado: eventosRegistrados > 0 ? plural(eventosRegistrados, 'registro', 'registros') : 'Sin eventos en el período',
        contenido: (
          <EventosSobrevinientes
            documentos={obraDocs}
            onRegistrar={setEventoPorRegistrar}
            onVerDocumento={handlePreviewDoc}
          />
        ),
      },
    ],
    verificar: [
      {
        key: 'consolidado',
        nombre: 'Consolidado del período',
        que: 'Siniestralidad, investigaciones, medidas y vigilancia del período (Arts. 14 y 22).',
        estado: checkConsolidado ? plural(checkConsolidado.indicadores?.numeroAccidentes ?? 0, 'accidente', 'accidentes') : null,
        contenido: <ConsolidadoPeriodo consolidado={checkConsolidado} cargando={loadingCheck} fallo={falloCheck} onActualizar={loadCheckConsolidado} />,
      },
      {
        key: 'investigaciones',
        nombre: 'Investigaciones AT/EP',
        que: 'Informes obligatorios de incidentes graves y fatales, con árbol de causas (Art. 71).',
        estado: investigacionesPendientes.length > 0 ? plural(investigacionesPendientes.length, 'pendiente', 'pendientes') : 'Sin investigaciones pendientes',
        contenido: (
          <Investigaciones
            obraId={obraId || ''}
            casos={investigacionesPendientes}
            planPorCaso={planPorCaso}
            puedeCerrar={hasPermission(PERMISSIONS.INCIDENTES_CALIFICAR_ACCIDENTE)}
            onVer={(id) => navigate(`/incidents/${id}`)}
            onCerrada={async (id) => {
              setObraToast('Investigación cerrada. El informe firmado está en los archivos del caso.');
              setIncidentes((prev) => prev.map((i: any) => (i.incidentId === id ? { ...i, estado: 'cerrado' } : i)));
              setCheckConsolidado(null);
              await recargarDs44();
            }}
          />
        ),
      },
    ],
    actuar: [
      {
        key: 'medidas',
        nombre: 'Medidas correctivas',
        que: 'Las medidas que salen de las investigaciones de accidentes (Art. 71).',
        estado: medidas?.resumen?.total ? `${medidas.resumen.verificadas} de ${medidas.resumen.total} verificadas` : 'Sin medidas registradas',
        contenido: (
          <MedidasCorrectivas
            medidas={medidas?.medidas ?? null}
            cargando={loadingMedidas}
            casoCerrado={(id) => incidentes.some((i: any) => i.incidentId === id && incidenteCerrado(i))}
            puedeAvanzar={hasPermission(PERMISSIONS.INCIDENTES_REPORTAR)}
            onVer={(id) => navigate(`/incidents/${id}`)}
            onRecargar={loadMedidas}
          />
        ),
      },
      {
        key: 'actualizaciones',
        nombre: 'Actualizaciones hacia Planificar',
        que: 'Documentos base que se revisan para cerrar el ciclo: MIPER, programa, reglamento.',
        estado: porRevisar > 0 ? `${porRevisar} por revisar` : 'Al día',
        contenido: <Actualizaciones filas={actActualizaciones} onVerDocumento={handlePreviewDoc} onIrAPlanificar={() => setSelectedDemingPhase('plan')} />,
      },
      {
        key: 'prescripciones',
        nombre: 'Prescripciones',
        que: 'Lo que ordenan la DT, el organismo administrador o el comité (Art. 70).',
        onAbrir: () => navigate('/prescripciones'),
      },
    ],
  };

  return (
    <>
      <div className="page-content">
        <ObraCabecera
          nombre={obra.nombre}
          estado={obra.estado}
          estadoLabel={ESTADO_OBRA_LABEL[obra.estado] ?? obra.estado ?? 'Sin estado'}
          imagenUrl={obraImagenUrl}
          imagenPendiente={obraImagenPendiente}
          pestana={activeTab}
          onPestana={setActiveTab}
          onVolver={() => navigate('/obras')}
          onEditar={handleEditToggle}
          onCambiarFoto={handleImagenObra}
          guardandoFoto={imagenSaving}
          fotoGuardada={imagenSuccess}
          onExportarFuf={obra?.tenantId && obraId ? () => estructuraApi.abrirExport(obra.tenantId, AMBITO_ESTRUCTURA.OBRA, obraId) : null}
        />

        {activeTab === 'resumen' && (
          <ObraResumen
            codigo={obra.codigo || obraId || ''}
            esIdInterno={!obra.codigo}
            mandante={obra.mandante}
            fechaInicio={obra.fechaInicio}
            registradaEn={obra.createdAt}
            direccion={obra.direccion}
            comuna={obra.comuna}
            region={obra.region}
            personasAsignadas={activeWorkers.length}
            dotacionDeclarada={obra.dotacionDeclarada}
            dotacionObservacion={obra.dotacionObservacion}
            faenaCompartida={obra.faenaCompartida}
            tieneMaquinaria={obra.tieneMaquinaria}
            agentesFQB={obra.agentesFQB}
            onDeclarar={handleSetObraFlag}
            incidentesAbiertos={incidentes.filter(incidenteAbierto).length}
            onVerEquipo={() => { setSelectedObraId(obraId || null); navigate('/personas'); }}
            onVerIncidentes={() => navigate(`/incidents?obraId=${obraId}`)}
            onVerDocumentos={() => { setSelectedObraId(obraId || null); navigate('/documents-repository'); }}
          />
        )}

        {/* Una sola evaluación —la del motor de completitud— alimenta el avance,
            las fases y la lista, igual que el repositorio y el export. */}
        {activeTab === 'ds44' && obra?.tenantId && obraId && (
          <Ds44Fases
            tenantId={obra.tenantId}
            obraId={obraId}
            completitud={completitudObra}
            documentos={obraDocs as any}
            fase={selectedDemingPhase as FaseDeming}
            faseActual={faseDeming as FaseDeming}
            onFase={setSelectedDemingPhase}
            modulos={modulosDs44}
            onRecargar={recargarDs44}
            onVerDocumento={(d) => handlePreviewDoc(d as any)}
            onAgendarActividad={abrirAgendaDesdeFuf}
            onIrAModulo={irAModuloDs44}
            onDeclarar={handleSetObraFlag}
          />
        )}

        {obraToast && (
          <div style={{
            position: 'fixed', top: '24px', right: '24px', zIndex: 9999,
            background: 'linear-gradient(135deg,#10b981,#059669)', color: 'white',
            padding: '14px 20px', borderRadius: '12px', boxShadow: '0 4px 24px rgba(16,185,129,0.4)',
            display: 'flex', alignItems: 'center', gap: '10px',
            animation: 'fadeInRight 0.3s ease',
            maxWidth: '340px', fontSize: '0.9rem', fontWeight: 500
          }}>
            <LuCircleCheck size={20} style={{ flexShrink: 0 }} />
            <div>{obraToast}</div>
          </div>
        )}
        {planToast && (
          <div style={{
            position: 'fixed', top: '24px', right: '24px', zIndex: 9999,
            background: 'linear-gradient(135deg,#10b981,#059669)', color: 'white',
            padding: '14px 20px', borderRadius: '12px', boxShadow: '0 4px 24px rgba(16,185,129,0.4)',
            display: 'flex', alignItems: 'center', gap: '10px',
            animation: 'fadeInRight 0.3s ease',
            maxWidth: '340px', fontSize: '0.9rem', fontWeight: 500
          }}>
            <LuCircleCheck size={20} style={{ flexShrink: 0 }} />
            <div>
              <div style={{ fontWeight: 700 }}>Planificar quedó completa</div>
              <div style={{ opacity: 0.9, fontSize: '0.82rem' }}>La obra pasa a la fase Hacer.</div>
            </div>
          </div>
        )}
      </div>

      <Modal
        isOpen={isDs44ModalOpen}
        onClose={() => {
          setIsDs44ModalOpen(false);
          setPendingDs44File(null);
          setDs44Motivo('');
          setDs44Participantes([]);
          setDs44ParticipantesDetalle('');
        }}
        title={selectedDs44Doc?.titulo ? `Documento DS44 - ${selectedDs44Doc.titulo}` : 'Documento DS44'}
        subtitle="Sube el archivo, selecciona firmantes y define caducidad"
        size="lg"
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setIsDs44ModalOpen(false)} disabled={ds44Saving || uploadingKey === selectedDs44Doc?.key}>
              Cerrar
            </button>
            <button className="btn btn-primary" onClick={handleSaveDs44Changes} disabled={ds44Saving || uploadingKey === selectedDs44Doc?.key}>
              Guardar cambios
            </button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 'var(--space-4)' }}>
          {/* Cuando el requisito admite varios documentos, el nombre es lo único
              que los distingue en la lista, así que se pide al subir. */}
          {selectedDs44Doc?.multiple && (
            <div className="form-group">
              <label className="form-label" htmlFor="ds44-titulo">Nombre del plan</label>
              <input
                id="ds44-titulo"
                className="form-input"
                value={ds44Titulo}
                maxLength={120}
                placeholder="Ej: Plan de evacuación — Torre A"
                onChange={(e) => setDs44Titulo(e.target.value)}
              />
              <span className="text-muted" style={{ fontSize: 'var(--text-xs)' }}>
                Distingue este plan de los demás de la obra.
              </span>
            </div>
          )}
          <div className="ds44-expiry-section">
            <div className="ds44-expiry-toggle">
              <label className="ds44-toggle-label" htmlFor="expiry-toggle">
                <div className="ds44-toggle-text">
                  <span className="ds44-toggle-title">Aplica caducidad</span>
                  <span className="ds44-toggle-hint">
                    {expiryApplicable
                      ? `Si no eliges una fecha, caduca en ${MESES_VIGENCIA_DEFECTO} meses`
                      : 'Sin fecha de vencimiento'}
                  </span>
                </div>
                <div className="ds44-switch-wrapper">
                  <input
                    type="checkbox"
                    id="expiry-toggle"
                    className="ds44-switch-input"
                    checked={expiryApplicable}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setExpiryApplicable(checked);
                      if (!checked) {
                        setSelectedExpiryDate('');
                      }
                    }}
                  />
                  <span className="ds44-switch-track">
                    <span className="ds44-switch-thumb" />
                  </span>
                </div>
              </label>
            </div>
            <div className={`ds44-date-picker-container ${expiryApplicable ? 'ds44-date-visible' : ''}`}>
              <label className="form-label" style={{ marginBottom: 'var(--space-2)' }}>Fecha de caducidad</label>
              <div className="ds44-date-presets">
                {[
                  { label: '3 meses', months: 3 },
                  { label: '6 meses', months: 6 },
                  { label: '1 año', months: 12 },
                  { label: '2 años', months: 24 },
                ].map((preset) => {
                  const presetDate = new Date();
                  presetDate.setMonth(presetDate.getMonth() + preset.months);
                  const presetValue = presetDate.toISOString().split('T')[0];
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className={`ds44-date-preset-btn ${selectedExpiryDate === presetValue ? 'active' : ''}`}
                      onClick={() => setSelectedExpiryDate(presetValue)}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <div className="ds44-date-input-wrapper">
                <input
                  className="form-input ds44-date-input"
                  type="date"
                  value={selectedExpiryDate}
                  min={new Date().toISOString().split('T')[0]}
                  onChange={(event) => setSelectedExpiryDate(event.target.value)}
                />
                {selectedExpiryDate && (
                  <div className="ds44-date-display">
                    Caduca el {new Date(selectedExpiryDate + 'T12:00:00').toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' })}
                  </div>
                )}
              </div>
            </div>
          </div>
          <div
            style={{
              border: '1px dashed var(--surface-border)',
              borderRadius: 'var(--radius-lg)',
              padding: 'var(--space-4)',
              background: 'var(--surface-elevated)',
              display: 'grid',
              gap: 'var(--space-3)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
              <div className="avatar" style={{ background: 'var(--surface-hover)', color: 'var(--primary-500)' }}>
                <FiUploadCloud size={20} />
              </div>
              <div>
                <div className="font-medium">Subir documento</div>
                <div className="text-muted">
                  {pendingDs44File?.name || selectedDs44Detail?.archivoNombre || 'PDF requerido para completar el DS44'}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
              {canSubirDocumentos && (
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingKey === selectedDs44Doc?.key || ds44Loading}
                >
                  {pendingDs44File ? 'Cambiar archivo' : selectedDs44Detail?.archivoUrl ? 'Actualizar archivo' : 'Seleccionar archivo'}
                </button>
              )}
              <button
                className="btn btn-secondary"
                type="button"
                onClick={handlePreviewDocument}
                disabled={!selectedDs44Detail?.archivoUrl && !selectedDs44Detail?.s3Key || ds44Previewing}
              >
                <FiEye /> Ver documento
              </button>
            </div>
          </div>

          {/* Reemplazar el archivo de un documento versionable (MIPER) no lo
              sobrescribe: publica una versión y obliga a re-firmar. Se avisa antes
              de guardar, porque invalida firmas ya recogidas. */}
          {ds44EsVersionable(selectedDs44Doc, selectedDs44Detail) && pendingDs44File && (
            <div className="form-group">
              <label className="form-label" htmlFor="ds44-motivo">
                Motivo de la revisión
              </label>
              <textarea
                id="ds44-motivo"
                className="form-input"
                rows={2}
                maxLength={300}
                value={ds44Motivo}
                placeholder="Ej: se incorporó el riesgo de sílice tras el cambio de faena"
                onChange={(e) => setDs44Motivo(e.target.value)}
              />
              <span className="text-muted" style={{ fontSize: 'var(--text-xs)' }}>
                Se publica la <strong>v{(selectedDs44Detail?.version || 1) + 1}</strong>. La versión
                anterior queda en el historial, se avisa a la línea de mando y las
                {' '}{selectedWorkerIds.length > 0 ? `${selectedWorkerIds.length} firmas` : 'firmas'} recogidas
                dejan de ser válidas: el personal debe firmar de nuevo.
              </span>

              {/* FUF 51 / Art. 57 inc. 5: participantes de la revisión. */}
              <div style={{ marginTop: 'var(--space-3)', display: 'grid', gap: 'var(--space-2)' }}>
                <label className="form-label">Participantes de la revisión</label>
                <span className="text-muted" style={{ fontSize: 'var(--text-xs)', marginTop: 'calc(-1 * var(--space-1))' }}>
                  Marca quiénes participaron en la revisión (Art. 57 inc. 5). Queda en el registro de control de cambios.
                </span>
                <div style={{ display: 'grid', gap: 'var(--space-1)' }}>
                  {ENTIDADES_REVISION.map((ent) => (
                    <label key={ent.id} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={ds44Participantes.includes(ent.id)}
                        onChange={(e) => setDs44Participantes((prev) =>
                          e.target.checked ? [...prev, ent.id] : prev.filter((x) => x !== ent.id),
                        )}
                      />
                      <span style={{ fontSize: 'var(--text-sm)' }}>{ent.label}</span>
                    </label>
                  ))}
                </div>
                <textarea
                  className="form-input"
                  rows={2}
                  maxLength={300}
                  value={ds44ParticipantesDetalle}
                  placeholder="Nombres de los participantes o referencia al acta de la reunión (opcional)"
                  onChange={(e) => setDs44ParticipantesDetalle(e.target.value)}
                />
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
            <div className="font-medium">Firmantes requeridos</div>
            {trabajadores.length === 0 ? (
              <div className="text-muted">No hay trabajadores asignados a esta obra.</div>
            ) : (
              <div style={{ maxHeight: '220px', overflowY: 'auto', border: '1px solid var(--surface-border)', borderRadius: 'var(--radius-md)' }}>
                {trabajadores.map((worker, index) => (
                  <label
                    key={worker.personaId}
                    className="checkbox-row"
                    style={{
                      padding: 'var(--space-2) var(--space-3)',
                      cursor: 'pointer',
                      borderBottom: index === trabajadores.length - 1 ? 'none' : '1px solid var(--surface-border)'
                    }}
                  >
                    <input
                      type="checkbox"
                      className="checkbox-input custom-checkbox"
                      checked={selectedWorkerIds.includes(worker.personaId)}
                      onChange={() => toggleWorkerSelection(worker.personaId)}
                    />
                    <span>{worker.nombre} {worker.apellido || ''}</span>
                    <span className="text-muted">({worker.rut})</span>
                  </label>
                ))}
              </div>
            )}
          </div>

        </div>
      </Modal>

      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf"
        onChange={handleDs44FileChange}
        style={{ display: 'none' }}
      />

      {eventoPorRegistrar && obra?.tenantId && obraId && (
        <RegistrarEvento
          evento={eventoPorRegistrar}
          tenantId={obra.tenantId}
          obraId={obraId}
          onCerrar={() => setEventoPorRegistrar(null)}
          onListo={async () => { setObraToast('Evento registrado.'); await recargarDs44(); }}
        />
      )}

      {actividadPorProgramar && obra?.tenantId && obraId && (
        <ProgramarActividad
          actividad={actividadPorProgramar}
          tenantId={obra.tenantId}
          obraId={obraId}
          personas={activeWorkers}
          nombreCargo={nombreCargo}
          onCerrar={() => setActividadPorProgramar(null)}
          onListo={async () => {
            setObraToast(actividadPorProgramar.tipo === 'SIMULACRO' ? 'Simulacro programado.' : 'Capacitación programada. Queda pendiente de firmas de asistencia.');
            await Promise.all([reloadActividades(), recargarCompletitud()]);
          }}
        />
      )}

      {/* ── Modal: Documentos de onboarding generados post-asignación ── */}
      <Modal
        isOpen={!!onboardingUploadModal?.show}
        onClose={() => setOnboardingUploadModal(null)}
        title="Documentos de onboarding generados"
        subtitle={`${plural(onboardingUploadModal?.addedWorkers.length ?? 0, 'trabajador asignado', 'trabajadores asignados')}. Puedes subir los archivos ahora o desde el perfil de cada trabajador.`}
        size="lg" 
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
            <button className="btn btn-primary" onClick={() => setOnboardingUploadModal(null)}>
              Listo
            </button>
          </div>
        }
      >
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          {DS44_ONBOARDING_ITEMS.map((item) => {
            const isDone = bulkUploadDone[item.tipo];
            const isUploading = bulkUploadingTipo === item.tipo;
            return (
              <div key={item.key} className="ds44-doc-row">
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-2)', minWidth: 0 }}>
                  {isDone
                    ? <LuClock size={16} style={{ color: 'var(--text-muted)', marginTop: '2px', flexShrink: 0 }} />
                    : item.kind === 'document'
                      ? <LuDownload size={16} style={{ color: 'var(--text-muted)', marginTop: '2px', flexShrink: 0 }} />
                      : <LuClock size={16} style={{ color: 'var(--text-muted)', marginTop: '2px', flexShrink: 0 }} />
                  }
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 500, fontSize: '0.9rem' }}>{item.label}</div>
                    <div className="text-muted" style={{ fontSize: '0.78rem' }}>{item.articulo}</div>
                  </div>
                </div>

                <div style={{ flexShrink: 0 }}>
                  {item.kind === 'document' && !isDone && (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '5px 14px', borderRadius: '8px', border: '1px solid var(--surface-border)', fontSize: '0.82rem', cursor: isUploading ? 'wait' : 'pointer', background: 'var(--surface-elevated)', color: 'var(--text-primary)' }}>
                      {isUploading ? <><LuClock size={13} /> Subiendo...</> : <><LuDownload size={13} /> Subir archivo</>}
                      <input type="file" accept=".pdf,.doc,.docx" style={{ display: 'none' }}
                        disabled={!!bulkUploadingTipo}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f && onboardingUploadModal) handleBulkOnboardingUpload(item.tipo, f, onboardingUploadModal.addedWorkers);
                          if (e.target) e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                  {item.kind === 'document' && isDone && (
                    <span className="badge badge-secondary" style={{ fontSize: '0.78rem' }}
                      title="Cada persona lo firma con su PIN o con un vale. Subir el archivo no es firmarlo.">
                      Archivo subido · pendiente de firma
                    </span>
                  )}
                  {item.kind === 'signature' && (
                    <span className="badge badge-secondary" style={{ fontSize: '0.78rem' }}>Solicitud creada</span>
                  )}
                  {item.kind === 'actividad' && (
                    <span className="badge badge-secondary" style={{ fontSize: '0.78rem' }}>Via actividades</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Modal>

      <Modal
        isOpen={isWorkersModalOpen}
        onClose={() => setIsWorkersModalOpen(false)}
        title="Gestionar trabajadores"
        subtitle="Agrega o da de baja trabajadores asociados a la obra."
        size="lg"
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
            <div>
              {selectedUnassignedWorkerIds.length > 0 && (
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    const workersToAdd = allWorkers.filter(w => selectedUnassignedWorkerIds.includes(w.personaId));
                    handleAddMultipleWorkers(workersToAdd);
                  }}
                  disabled={updatingWorkers === 'multiple'}
                >
                  Agregar seleccionados ({selectedUnassignedWorkerIds.length})
                </button>
              )}
            </div>
            <button className="btn btn-secondary" onClick={() => setIsWorkersModalOpen(false)}>
              Cerrar
            </button>
          </div>
        }
      >
        <div className="modal-body">
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-3)' }}>
            <div className="text-muted">
              Selecciona trabajadores para agregarlos a la obra.
            </div>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => {
                const unassigned = allWorkers.filter(w => !(Array.isArray(w.obraIds) && w.obraIds.includes(obraId)));
                const unassignedIds = unassigned.map(w => w.personaId);
                if (selectedUnassignedWorkerIds.length === unassignedIds.length && unassignedIds.length > 0) {
                  setSelectedUnassignedWorkerIds([]);
                } else {
                  setSelectedUnassignedWorkerIds(unassignedIds);
                }
              }}
            >
              {(() => {
                const unassignedCount = allWorkers.filter(w => !(Array.isArray(w.obraIds) && w.obraIds.includes(obraId))).length;
                if (unassignedCount === 0) return 'Todos agregados';
                return selectedUnassignedWorkerIds.length === unassignedCount ? 'Deseleccionar todos' : 'Seleccionar todos los disponibles';
              })()}
            </button>
          </div>
          <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
            {allWorkers.map((worker) => {
              const workerId = worker.personaId;
              const isAssigned = Array.isArray(worker.obraIds) && worker.obraIds.includes(obraId);
              const isInactive = worker.estado === 'inactivo';
              const isSelected = selectedUnassignedWorkerIds.includes(workerId);

              return (
                <div key={workerId} className="card" style={{ padding: 'var(--space-3)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                      {!isAssigned && (
                        <input
                          type="checkbox"
                          className="checkbox-input custom-checkbox"
                          checked={isSelected}
                          onChange={() => {
                            setSelectedUnassignedWorkerIds(prev =>
                              prev.includes(workerId) ? prev.filter(id => id !== workerId) : [...prev, workerId]
                            );
                          }}
                          disabled={updatingWorkers === workerId || updatingWorkers === 'multiple'}
                        />
                      )}
                      <div>
                        <div className="font-medium">{worker.nombre} {worker.apellido || ''}</div>
                        <div className="text-muted">{nombreCargo(worker.cargo) || 'Trabajador'} · {worker.rut}</div>
                      </div>
                    </div>
                    {isAssigned ? (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                        {/* Editor de cargo: cambia el/los cargo(s) del trabajador en la obra. */}
                        {!isInactive && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, justifyContent: 'flex-end', maxWidth: 360 }}>
                            {cargoOptions.map((opt) => {
                              const actuales = assignCargos[workerId] ?? cargosActualesEnObra(worker);
                              const sel = actuales.includes(opt.value);
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  className={`badge ${sel ? 'badge-success' : ''}`}
                                  style={{ cursor: 'pointer', border: '1px solid var(--surface-border)', background: sel ? undefined : 'transparent' }}
                                  onClick={() => setAssignCargos((prev) => {
                                    const base = prev[workerId] ?? cargosActualesEnObra(worker);
                                    const next = base.includes(opt.value) ? base.filter((c) => c !== opt.value) : [...base, opt.value];
                                    return { ...prev, [workerId]: next };
                                  })}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
                          <span className={`badge ${isInactive ? 'badge-warning' : 'badge-success'}`}>
                            {isInactive ? 'Baja' : 'Activo'}
                          </span>
                          {!isInactive && assignCargos[workerId] && (
                            <button
                              className="btn btn-primary btn-sm"
                              onClick={() => handleUpdateCargos(worker)}
                              disabled={updatingWorkers === workerId}
                              title="Guardar los cargos del trabajador en esta obra"
                            >
                              Guardar cargo
                            </button>
                          )}
                          {!isInactive ? (
                            <button
                              className="btn btn-secondary btn-sm"
                              onClick={() => handleDeactivateWorker(worker)}
                              disabled={updatingWorkers === workerId || worker.rol === 'admin'}
                              title={worker.rol === 'admin' ? 'No se puede dar de baja a administradores' : undefined}
                            >
                              Dar de baja
                            </button>
                          ) : (
                            <button
                              className="btn btn-primary btn-sm"
                              onClick={() => handleReactivateWorker(worker)}
                              disabled={updatingWorkers === workerId}
                            >
                              Reactivar
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                        {/* Cargo(s) de terreno EN esta obra (multi-cargo). Define el kit. */}
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, justifyContent: 'flex-end', maxWidth: 360 }}>
                          {cargoOptions.map((opt) => {
                            const sel = (assignCargos[workerId] || (worker.cargo ? [worker.cargo] : [])).includes(opt.value);
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                className={`badge ${sel ? 'badge-success' : ''}`}
                                style={{ cursor: 'pointer', border: '1px solid var(--surface-border)', background: sel ? undefined : 'transparent' }}
                                onClick={() => setAssignCargos((prev) => {
                                  const base = prev[workerId] || (worker.cargo ? [worker.cargo] : []);
                                  const next = base.includes(opt.value) ? base.filter((c) => c !== opt.value) : [...base, opt.value];
                                  return { ...prev, [workerId]: next };
                                })}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => handleAddWorker(worker)}
                          disabled={updatingWorkers === workerId || updatingWorkers === 'multiple'}
                          title="Asigna al trabajador a la obra con los cargos marcados"
                        >
                          Agregar a obra
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={!!docAEliminar}
        onClose={() => !eliminandoDoc && setDocAEliminar(null)}
        preventClose={eliminandoDoc}
        title="Eliminar documento"
        subtitle={docAEliminar?.titulo}
        footer={
          <>
            <button className="btn btn-secondary" disabled={eliminandoDoc} onClick={() => setDocAEliminar(null)}>Cancelar</button>
            <button className="btn btn-danger" disabled={eliminandoDoc} onClick={eliminarDocumento}>
              {eliminandoDoc ? 'Eliminando…' : 'Eliminar'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', lineHeight: 1.6, margin: 0 }}>
          Se quita de la obra y va a la papelera de Mi Empresa, con su historial de
          versiones, desde donde se puede restaurar. Los documentos ya firmados no se
          pueden eliminar.
        </p>
      </Modal>

      {/* Historial de versiones: la vigente arriba, las archivadas debajo */}
      <Modal
        isOpen={!!historialModal}
        onClose={() => setHistorialModal(null)}
        title="Historial de cambios"
        subtitle={historialModal?.titulo}
        icon={<LuHistory size={20} />}
        size="lg"
        footer={
          <button className="btn btn-secondary" onClick={() => setHistorialModal(null)}>Cerrar</button>
        }
      >
        <ol className="ver-lista">
          {(historialModal?.versiones || []).map((v) => (
            <li key={v.version} className={`ver-item${v.actual ? ' actual' : ''}`}>
              <span className="ver-marca">v{v.version}</span>
              <div className="ver-datos">
                <div className="ver-linea">
                  {v.actual && <span className="ver-chip">Versión vigente</span>}
                  <span className="ver-fecha">
                    {v.publicadaEn ? formatDate(v.publicadaEn) : 'Sin fecha'}
                    {tiempoRelativo(v.publicadaEn) && ` · ${tiempoRelativo(v.publicadaEn)}`}
                  </span>
                </div>
                <div className="ver-archivo">{v.archivoNombre || 'Archivo sin nombre'}</div>
                {/* Quién la subió y por qué. En la v1 no hay motivo: nadie la
                    "cambió", es la carga inicial del documento. */}
                <div className="ver-sub">
                  {v.publicadaPorNombre
                    ? `Subido por ${v.publicadaPorNombre}`
                    : 'Autor no registrado'}
                  {v.motivo && ` · ${v.motivo}`}
                </div>
                {/* FUF 51: participantes de la revisión que originó esta versión. */}
                {v.participantes && (v.participantes.entidades?.length || v.participantes.detalle) && (
                  <div className="ver-sub" style={{ marginTop: 2 }}>
                    <strong>Revisión con participación de:</strong>{' '}
                    {(v.participantes.entidades || []).map(labelEntidadRevision).join(', ')}
                    {v.participantes.detalle && ` — ${v.participantes.detalle}`}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!v.s3Key}
                title={v.s3Key ? `Ver la versión ${v.version}` : 'Esta versión no tiene archivo'}
                onClick={() => verVersion(v.s3Key, v.archivoNombre)}
              >
                <FiEye size={13} /> Ver
              </button>
            </li>
          ))}
        </ol>
      </Modal>

      <DocumentPreviewModal
        isOpen={!!docPreview}
        onClose={() => setDocPreview(null)}
        url={docPreview?.url ?? null}
        fileName={docPreview?.name}
      />

      <Modal
        isOpen={isSignatureModalOpen}
        onClose={() => setIsSignatureModalOpen(false)}
        title={signatureModalDoc?.titulo ? `Firmas - ${signatureModalDoc.titulo}` : 'Firmas'}
        subtitle="Detalle de firmas solicitadas"
        size="lg"
        footer={
          <button className="btn btn-secondary" onClick={() => setIsSignatureModalOpen(false)}>
            Cerrar
          </button>
        }
      >
        <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
          {!signatureModalDoc?.asignaciones?.length ? (
            <div className="text-muted">No hay firmantes asignados.</div>
          ) : (
            signatureModalDoc.asignaciones.map((asignacion: any) => {
              // El estado de firma puede venir de dos formas: document.asignaciones
              // usa `estado: 'firmado'`; request.trabajadores usa `firmado: boolean`.
              const haFirmado = asignacion.estado === 'firmado' || asignacion.firmado === true || Boolean(asignacion.fechaFirma);
              return (
              <div
                key={asignacion.personaId || asignacion.workerId}
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <div>
                  <div className="font-medium">{asignacion.nombre || 'Trabajador'}</div>
                  <div className="text-muted">{asignacion.rut || ''}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className={`badge ${haFirmado ? 'badge-success' : 'badge-warning'}`}>
                    {haFirmado ? 'Firmado' : 'Pendiente'}
                  </div>
                  {asignacion.fechaFirma && (
                    <div className="text-muted" style={{ marginTop: 'var(--space-1)' }}>
                      {formatDate(asignacion.fechaFirma)}
                    </div>
                  )}
                </div>
              </div>
              );
            })
          )}
        </div>
      </Modal>

      {/* Modal subida documentos Fase HACER (DO) */}
      <Modal
        isOpen={isDoModalOpen}
        onClose={() => { setIsDoModalOpen(false); setPendingDoFile(null); }}
        title={selectedDoDoc?.titulo ? `Fase DO — ${selectedDoDoc.titulo}` : 'Documento Fase HACER'}
        subtitle={selectedDoDoc ? `${selectedDoDoc.articulo} · ${selectedDoDoc.descripcion}` : 'Sube el archivo, selecciona firmantes y define vencimiento'}
        size="lg"
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setIsDoModalOpen(false)} disabled={doSaving}>
              Cerrar
            </button>
            <button className="btn btn-primary" onClick={handleSaveDoChanges} disabled={doSaving}>
              Guardar cambios
            </button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 'var(--space-4)' }}>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Vencimiento</label>
            <label className="checkbox-row" style={{ marginTop: 'var(--space-2)' }}>
              <input
                type="checkbox"
                className="checkbox-input custom-checkbox"
                checked={doExpiryNotApplicable}
                onChange={(e) => { setDoExpiryNotApplicable(e.target.checked); if (e.target.checked) setDoExpiryDate(''); }}
              />
              <span>No aplica</span>
            </label>
            {!doExpiryNotApplicable && (
              <input
                className="form-input"
                type="date"
                value={doExpiryDate}
                onChange={(e) => setDoExpiryDate(e.target.value)}
              />
            )}
          </div>
          <div style={{ border: '1px dashed var(--surface-border)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-4)', background: 'var(--surface-elevated)', display: 'grid', gap: 'var(--space-3)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
              <div className="avatar" style={{ background: 'var(--surface-hover)', color: 'var(--primary-500)' }}>
                <FiUploadCloud size={20} />
              </div>
              <div>
                <div className="font-medium">Subir documento</div>
                <div className="text-muted">{pendingDoFile?.name || selectedDoDetail?.archivoNombre || 'PDF requerido'}</div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
              {canSubirDocumentos && (
                <button className="btn btn-primary" type="button" onClick={() => doFileInputRef.current?.click()} disabled={doLoading}>
                  {pendingDoFile ? 'Cambiar archivo' : selectedDoDetail?.archivoUrl ? 'Actualizar archivo' : 'Seleccionar archivo'}
                </button>
              )}
              <button className="btn btn-secondary" type="button" onClick={handlePreviewDoDocument} disabled={(!selectedDoDetail?.archivoUrl && !selectedDoDetail?.s3Key) || doPreviewing}>
                <FiEye /> Ver documento
              </button>
            </div>
          </div>
          <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
            <div className="font-medium">Firmantes requeridos</div>
            {trabajadores.length === 0 ? (
              <div className="text-muted">No hay trabajadores asignados a esta obra.</div>
            ) : (
              <div style={{ maxHeight: '220px', overflowY: 'auto', border: '1px solid var(--surface-border)', borderRadius: 'var(--radius-md)' }}>
                {trabajadores.map((worker, index) => (
                  <label key={worker.personaId} className="checkbox-row" style={{ padding: 'var(--space-2) var(--space-3)', cursor: 'pointer', borderBottom: index === trabajadores.length - 1 ? 'none' : '1px solid var(--surface-border)' }}>
                    <input
                      type="checkbox"
                      className="checkbox-input custom-checkbox"
                      checked={doWorkerIds.includes(worker.personaId)}
                      onChange={() => {
                        const id = worker.personaId;
                        setDoWorkerIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
                      }}
                    />
                    <span>{worker.nombre} {worker.apellido || ''}</span>
                    <span className="text-muted">({worker.rut})</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      </Modal>

      <input ref={doFileInputRef} type="file" accept="application/pdf" onChange={handleDoFileChange} style={{ display: 'none' }} />

      <Modal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        title="Editar obra"
        subtitle="Solo puedes editar nombre, etapa y estado"
        size="md"
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setIsEditModalOpen(false)}>
              Cancelar
            </button>
            <button className="btn btn-primary" onClick={handleSaveObra}>
              Guardar cambios
            </button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
          <div className="form-group">
            <label className="form-label">Nombre</label>
            <input className="form-input" name="nombre" value={editData?.nombre || ''} onChange={handleEditChange} />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="obra-editar-fecha-inicio">Fecha de inicio de la obra</label>
            <input id="obra-editar-fecha-inicio" className="form-input" type="date" name="fechaInicio" min="1990-01-01" value={editData?.fechaInicio || ''} onChange={handleEditChange} />
          </div>
          <div className="form-group">
            <label className="form-label">Estado</label>
            <SegmentedControl
              ariaLabel="Estado de la obra"
              value={editData?.estado || 'activa'}
              onChange={(v) => setEditData((prev: any) => ({ ...prev, estado: v }))}
              options={[
                { value: 'activa', label: 'Activa' },
                { value: 'pausada', label: 'Pausada' },
                { value: 'finalizada', label: 'Finalizada' },
              ]}
            />
          </div>
          <div className="form-group">
            <label className="form-label">Características DO (definen qué elementos aplican)</label>
            <label className="checkbox-row" style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 0' }}>
              <input type="checkbox" name="faenaCompartida" checked={Boolean(editData?.faenaCompartida)} onChange={handleEditChange} />
              <span>Faena compartida con otras entidades — Art. 20</span>
            </label>
            <label className="checkbox-row" style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 0' }}>
              <input type="checkbox" name="tieneMaquinaria" checked={Boolean(editData?.tieneMaquinaria)} onChange={handleEditChange} />
              <span>Hay máquinas/herramientas motrices — Art. 10</span>
            </label>
            <label className="checkbox-row" style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 0' }}>
              <input type="checkbox" name="agentesFQB" checked={Boolean(editData?.agentesFQB)} onChange={handleEditChange} />
              <span>Existen agentes físicos/químicos/biológicos — Art. 2 N°14 c</span>
            </label>
          </div>
        </div>
      </Modal>
      <style>{`
        .od-tab-nav {
          display: flex;
          gap: 0;
          border-bottom: 2px solid var(--surface-border);
          margin-bottom: var(--space-5);
        }
        .od-tab {
          flex: 1;
          text-align: center;
          background: none;
          border: none;
          border-bottom: 3px solid transparent;
          margin-bottom: -2px;
          padding: 10px 16px;
          font-size: 0.9rem;
          font-weight: 500;
          color: var(--text-secondary);
          cursor: pointer;
          transition: color 0.15s, border-color 0.15s;
          white-space: nowrap;
        }
        .od-tab:hover { color: var(--text-primary); }
        .od-tab--active {
          color: #006edc;
          border-bottom-color: #006edc;
          font-weight: 600;
        }

        /* ── DS44 Panel ── */
        .ds44-panel {
          border: 1px solid var(--surface-border);
          border-radius: var(--radius-lg);
          background: var(--surface-card);
          overflow: hidden;
        }
        .ds44-stepper {
          display: flex;
          align-items: center;
          padding: var(--space-5) var(--space-6);
          border-bottom: 1px solid var(--surface-border);
          background: var(--surface-base);
          gap: 0;
        }
        .ds44-phase-btn {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
          background: none;
          border: none;
          cursor: pointer;
          padding: 6px 12px;
          border-radius: var(--radius-md);
          transition: background 0.15s;
          flex-shrink: 0;
        }
        .ds44-phase-btn:hover { background: var(--surface-elevated); }
        .ds44-phase-btn--selected { background: var(--surface-elevated); }
        .ds44-phase-circle {
          width: 36px;
          height: 36px;
          border-radius: 50%;
          border: 2px solid;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 0.85rem;
          font-weight: 700;
          transition: all 0.2s;
        }
        .ds44-phase-label {
          font-size: 0.7rem;
          text-transform: uppercase;
          letter-spacing: 0.07em;
          transition: color 0.15s;
        }
        .ds44-phase-connector {
          flex: 1;
          height: 2px;
          margin: 0 2px;
          margin-bottom: 28px;
          border-radius: 1px;
          transition: background 0.2s;
          min-width: 12px;
        }
        .ds44-progress-bar {
          padding: var(--space-4) var(--space-6);
          border-bottom: 1px solid var(--surface-border);
        }
        .ds44-progress-track {
          height: 8px;
          border-radius: 999px;
          overflow: hidden;
          background: var(--surface-elevated);
          border: 1px solid var(--surface-border);
        }
        .ds44-progress-fill {
          height: 100%;
          border-radius: 999px;
          transition: width 0.3s ease;
        }
        .ds44-content-section {
          padding: var(--space-5) var(--space-6);
        }
        .ds44-content-header {
          margin-bottom: var(--space-4);
          padding-bottom: var(--space-3);
          border-bottom: 1px solid var(--surface-border);
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: var(--space-3);
        }
        .ds44-content-title {
          font-size: 1rem;
          font-weight: 700;
          color: var(--text-primary);
        }

        /* ── DS44 content items ── */
        .ds44-doc-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: var(--space-3);
          flex-wrap: wrap;
          padding: var(--space-3) 0;
          border-bottom: 1px solid var(--surface-border);
        }
        .ds44-doc-row:last-child { border-bottom: none; }

        /* Meta separada por puntos: los datos del documento viven acá como texto,
           no como controles, para que la fila conserve una sola acción visible. */
        .ds44-doc-meta {
          display: flex; flex-wrap: wrap; align-items: center; gap: 0 6px;
          font-size: 0.78rem; margin-top: 2px;
        }
        .ds44-doc-meta > span + span::before { content: '·'; margin-right: 6px; }
        .ds44-doc-ver { font-family: var(--font-mono); font-size: 0.74rem; }
        .ds44-doc-actions { display: flex; gap: var(--space-2); align-items: center; flex-shrink: 0; }

        /* Requisito con varios documentos: sigue siendo una línea del checklist,
           y el recuento despliega los documentos dentro. */
        .ds44-multi { padding: var(--space-3) 0; border-bottom: 1px solid var(--surface-border); }
        .ds44-multi:last-child { border-bottom: none; }
        .ds44-multi-head {
          display: flex; align-items: center; justify-content: space-between;
          gap: var(--space-3); flex-wrap: wrap;
        }
        .ds44-multi-toggle {
          display: inline-flex; align-items: center; gap: 5px;
          padding: 3px 9px 3px 7px; border-radius: var(--radius-full);
          border: 1px solid var(--surface-border); background: var(--surface-card);
          font-family: inherit; font-size: 11px; font-weight: 600; color: var(--text-secondary);
          cursor: pointer; transition: all var(--transition-fast);
        }
        .ds44-multi-toggle:hover { border-color: var(--primary-400); color: var(--accent-text); }
        .ds44-multi-toggle:focus-visible { outline: 2px solid var(--primary-400); outline-offset: 2px; }
        .ds44-multi-toggle svg { transition: transform var(--transition-fast); }
        .ds44-multi-toggle[aria-expanded="true"] svg { transform: rotate(180deg); }

        .ds44-multi-lista {
          list-style: none; margin: 10px 0 2px; padding: 0 0 0 var(--space-3);
          border-left: 2px solid var(--surface-border);
          display: flex; flex-direction: column;
        }
        .ds44-multi-item { display: flex; align-items: center; gap: var(--space-2); padding: 7px 0; }
        .ds44-multi-item + .ds44-multi-item { border-top: 1px solid var(--surface-border); }
        .ds44-multi-nombre { flex: 1; min-width: 0; }
        .ds44-multi-titulo {
          font-size: 0.84rem; font-weight: 500; color: var(--text-primary);
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .ds44-multi-sub { font-size: 0.73rem; color: var(--text-muted); }
        @media (max-width: 640px) {
          .ds44-multi-item { flex-wrap: wrap; }
          .ds44-multi-nombre { flex-basis: 100%; }
        }

        /* Menú de acciones secundarias */
        .ds44-menu { position: relative; display: inline-flex; }
        .ds44-menu-trigger {
          display: flex; align-items: center; justify-content: center;
          width: 30px; height: 30px; border-radius: var(--radius-md);
          border: 1px solid var(--surface-border); background: var(--surface-card);
          color: var(--text-muted); cursor: pointer; transition: all var(--transition-fast);
        }
        .ds44-menu-trigger:hover { color: var(--text-primary); border-color: var(--primary-400); }
        .ds44-menu-trigger:focus-visible { outline: 2px solid var(--primary-400); outline-offset: 2px; }
        .ds44-menu-scrim { position: fixed; inset: 0; z-index: 999; }
        /* Fijo al viewport, con top/left calculados en JS: dentro del contenedor
           con overflow del listado, un panel absoluto quedaba recortado. */
        .ds44-menu-panel {
          position: fixed; z-index: 1000;
          width: 208px; overflow: hidden;
          background: var(--surface-card); border: 1px solid var(--surface-border);
          border-radius: var(--radius-md); box-shadow: var(--shadow-lg);
        }
        .ds44-menu-panel button {
          display: block; width: 100%; text-align: left; padding: 9px 14px;
          border: none; background: none; cursor: pointer; font-family: inherit;
          font-size: 0.84rem; color: var(--text-primary);
        }
        .ds44-menu-panel button:hover { background: var(--surface-hover); }
        .ds44-menu-panel button:focus-visible { outline: 2px solid var(--primary-400); outline-offset: -2px; }

        /* Historial: es una secuencia real, así que la versión numera y ordena. */
        .ver-lista { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
        .ver-item {
          display: flex; align-items: center; gap: var(--space-3);
          padding: 12px 0; border-bottom: 1px solid var(--surface-border);
        }
        .ver-item:last-child { border-bottom: none; }
        .ver-marca {
          flex-shrink: 0; width: 42px; text-align: center;
          font-family: var(--font-mono); font-size: 0.8rem; font-weight: 600;
          color: var(--text-muted);
        }
        .ver-item.actual .ver-marca { color: var(--accent-text); }
        .ver-datos { flex: 1; min-width: 0; }
        .ver-linea { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .ver-chip {
          font-size: 10px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase;
          color: var(--accent-text); background: var(--accent-tint);
          padding: 2px 7px; border-radius: var(--radius-full);
        }
        .ver-fecha { font-size: 0.82rem; font-weight: 600; color: var(--text-primary); }
        .ver-archivo {
          font-size: 0.8rem; color: var(--text-secondary); margin-top: 2px;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .ver-sub { font-size: 0.75rem; color: var(--text-muted); margin-top: 1px; }
        .ds44-section-label {
          font-size: 0.75rem;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.07em;
          color: var(--text-muted);
          padding: var(--space-4) 0 var(--space-2);
          border-top: 1px solid var(--surface-border);
          margin-top: var(--space-2);
        }
        .ds44-section-label:first-of-type { border-top: none; padding-top: var(--space-2); margin-top: 0; }
        .ds44-alerts {
          display: flex;
          flex-direction: column;
          gap: var(--space-2);
          margin-bottom: var(--space-4);
        }
        .ds44-alert {
          display: flex;
          align-items: flex-start;
          gap: var(--space-2);
          padding: var(--space-2) var(--space-3);
          border-radius: var(--radius-sm);
          font-size: 0.8rem;
          line-height: 1.5;
        }
        .ds44-alert-warning { background: rgba(245,158,11,0.08); border: 1px solid rgba(245,158,11,0.25); color: #92400e; }
        .ds44-alert-danger  { background: rgba(239,68,68,0.08);  border: 1px solid rgba(239,68,68,0.25);  color: #991b1b; }
        .ds44-alert-icon { flex-shrink: 0; margin-top: 2px; }
      `}</style>
    </>
  );
}
