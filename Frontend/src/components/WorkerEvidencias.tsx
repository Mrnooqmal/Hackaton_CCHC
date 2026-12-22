import { useState } from 'react';
import { workersApi, uploadsApi } from '../api/client';
import { LuCircleCheck, LuClock, LuTriangleAlert, LuCircleAlert, LuPlus, LuPaperclip, LuEye } from 'react-icons/lu';
import { Select } from './ui';

// Evidencias persona-level con vigencia (examen de altura, SPDC, certificados,
// ingreso a vigilancia). Viven en la persona y se REUTILIZAN entre obras mientras
// estén vigentes: el onboarding de una obra no las vuelve a pedir si hay una vigente.
// El `tipo` debe coincidir con el del ítem del kit para que se reutilice
// (EXAMEN_ALTURA, VIGILANCIA_PREXOR, CERT_MOLDAJES, …).
type Evidencia = { tipo: string; nombre?: string; fileKey?: string; emitidoEn?: string; venceEn?: string; origenObraId?: string };

// Tipos conocidos, con el nombre que reconoce quien los registra. El código
// es el que cruza con el kit de la obra; la persona nunca lo escribe.
const TIPOS: { value: string; label: string }[] = [
  { value: 'EXAMEN_ALTURA', label: 'Examen de altura física' },
  { value: 'CERT_MOLDAJES', label: 'Certificación en moldajes' },
  { value: 'CAP_ALZAHOMBRE', label: 'Capacitación en alzahombre' },
  { value: 'VIGILANCIA_PREXOR', label: 'Vigilancia de ruido (PREXOR)' },
  { value: 'VIGILANCIA_TMERT', label: 'Vigilancia de extremidades superiores (TMERT)' },
  { value: 'VIGILANCIA_MMC', label: 'Vigilancia de manejo manual de carga' },
  { value: 'VIGILANCIA_RUV', label: 'Vigilancia de radiación UV' },
  { value: 'VIGILANCIA_SILICE', label: 'Vigilancia de sílice (PLANESI)' },
  // Art. 68: la autorizacion a asistir a los examenes de control del Organismo
  // Administrador es por persona y el tiempo se cuenta como trabajado. Va aca y
  // no en la obra porque acompaña al trabajador cuando lo transfieren.
  { value: 'AUTORIZACION_EXAMENES', label: 'Autorización para exámenes de control' },
];
const OTRO = '__otro__';
const tipoLabel = (tipo: string) => TIPOS.find((t) => t.value === tipo)?.label
  || tipo.charAt(0) + tipo.slice(1).toLowerCase().replace(/_/g, ' ');

const DIA = 24 * 60 * 60 * 1000;
const POR_VENCER_DIAS = 30;

type Estado = 'vencida' | 'por-vencer' | 'vigente' | 'sin-vencimiento';
const estadoDe = (e: Evidencia): { estado: Estado; dias: number } => {
  if (!e.venceEn) return { estado: 'sin-vencimiento', dias: Infinity };
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(e.venceEn) ? `${e.venceEn}T23:59:59` : e.venceEn).getTime();
  const dias = Math.ceil((d - Date.now()) / DIA);
  if (dias < 0) return { estado: 'vencida', dias };
  if (dias <= POR_VENCER_DIAS) return { estado: 'por-vencer', dias };
  return { estado: 'vigente', dias };
};
const ORDEN: Record<Estado, number> = { vencida: 0, 'por-vencer': 1, vigente: 2, 'sin-vencimiento': 3 };

const fecha = (v: string) => {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00` : v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' });
};

interface Props {
  personaId: string;
  tenantId?: string;
  initial?: Evidencia[];
  canEdit: boolean;
}

const FORM_VACIO = { tipo: '', nombre: '', venceEn: '' };

export default function WorkerEvidencias({ personaId, tenantId, initial, canEdit }: Props) {
  const [evidencias, setEvidencias] = useState<Evidencia[]>(initial || []);
  const [form, setForm] = useState(FORM_VACIO);
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);

  const esOtro = form.tipo === OTRO;

  const cerrarForm = () => { setAdding(false); setError(''); setForm(FORM_VACIO); setFile(null); };

  const guardar = async () => {
    if (!form.tipo) { setError('Elige qué evidencia vas a registrar.'); return; }
    if (esOtro && !form.nombre.trim()) { setError('Escribe el nombre de la evidencia.'); return; }
    setSaving(true); setError('');
    try {
      let fileKey: string | undefined;
      let nombre = form.nombre.trim() || undefined;
      if (file) {
        const up = await uploadsApi.uploadFile(file, 'evidencia', personaId, tenantId);
        if (up.success && up.data) { fileKey = up.data.url; }
        else { setError(up.error || 'No se pudo subir el archivo. Intenta de nuevo o guarda sin archivo.'); setSaving(false); return; }
      }
      // "Otro": el código sale del nombre, igual que antes cuando se escribía a mano.
      const tipo = esOtro
        ? form.nombre.trim().toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '')
        : form.tipo;
      if (!esOtro && nombre === tipoLabel(tipo)) nombre = undefined;
      const evidencia: Evidencia = { tipo, nombre, venceEn: form.venceEn || undefined, fileKey };
      const res = await workersApi.addEvidencia(personaId, evidencia);
      if (res.success && res.data?.persona) {
        setEvidencias((res.data.persona as { evidencias?: Evidencia[] }).evidencias || []);
        cerrarForm();
      } else {
        setError(res.error || 'No se pudo registrar la evidencia.');
      }
    } catch { setError('Error de conexión con el servidor.'); }
    finally { setSaving(false); }
  };

  const preview = async (fileKey: string) => {
    try {
      const res = await uploadsApi.getDownloadUrl(fileKey);
      if (res.success && res.data?.downloadUrl) window.open(res.data.downloadUrl, '_blank');
    } catch { /* noop */ }
  };

  const filas = evidencias
    .map((e, i) => ({ e, i, ...estadoDe(e) }))
    .sort((a, b) => ORDEN[a.estado] - ORDEN[b.estado] || a.dias - b.dias);
  const vencidas = filas.filter((f) => f.estado === 'vencida').length;
  const porVencer = filas.filter((f) => f.estado === 'por-vencer').length;
  const resumen = evidencias.length === 0
    ? 'Se reutilizan en todas sus obras mientras estén vigentes'
    : [
      `${evidencias.length} ${evidencias.length === 1 ? 'registrada' : 'registradas'}`,
      vencidas ? `${vencidas} ${vencidas === 1 ? 'vencida' : 'vencidas'}` : null,
      porVencer ? `${porVencer} por vencer` : null,
    ].filter(Boolean).join(' · ');

  return (
    <section className="pd-seccion wev" aria-labelledby="wev-titulo">
      <div className="pd-head">
        <h2 className="pd-titulo" id="wev-titulo">Evidencias con vigencia</h2>
        <span className="pd-hint">{resumen}</span>
        {canEdit && !adding && (
          <span className="pd-head-accion">
            <button className="btn btn-primary btn-sm" type="button" onClick={() => setAdding(true)}><LuPlus size={14} /> Registrar evidencia</button>
          </span>
        )}
      </div>

      {adding && (
        <div className="wev-form" role="group" aria-label="Registrar evidencia">
          {error && <div className="pd-alerta wev-form-ancho" role="alert"><LuCircleAlert size={15} aria-hidden="true" /><span>{error}</span></div>}
          <div className="pd-input wev-form-ancho">
            <span className="pd-label">Evidencia</span>
            <Select
              ariaLabel="Evidencia"
              placeholder="Elige qué vas a registrar"
              searchable
              value={form.tipo}
              onChange={(v) => setForm({ ...form, tipo: v })}
              options={[...TIPOS, { value: OTRO, label: 'Otra evidencia…', description: 'Escribe su nombre' }]}
            />
          </div>
          {esOtro && (
            <label className="pd-input">
              <span className="pd-label">Nombre</span>
              <input className="form-input" autoFocus placeholder="Ej: Licencia de operador de grúa" value={form.nombre}
                onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
            </label>
          )}
          <label className="pd-input">
            <span className="pd-label">Vence el</span>
            <input type="date" className="form-input" value={form.venceEn} onChange={(e) => setForm({ ...form, venceEn: e.target.value })} />
            <span className="pd-ayuda">Déjalo vacío si no vence</span>
          </label>
          <div className="pd-input">
            <span className="pd-label">Respaldo</span>
            <label className="btn btn-secondary btn-sm wev-archivo">
              <LuPaperclip size={14} aria-hidden="true" />
              <span className="wev-archivo-nombre">{file ? file.name : 'Adjuntar archivo'}</span>
              <input type="file" hidden onChange={(e) => setFile(e.target.files?.[0] || null)} />
            </label>
            <span className="pd-ayuda">Opcional · certificado o resultado del examen</span>
          </div>
          <div className="wev-acciones wev-form-ancho">
            <button className="btn btn-secondary btn-sm" type="button" disabled={saving} onClick={cerrarForm}>Cancelar</button>
            <button className="btn btn-primary btn-sm" type="button" disabled={saving} onClick={guardar}>{saving ? 'Guardando…' : 'Guardar evidencia'}</button>
          </div>
        </div>
      )}

      {evidencias.length === 0 ? (
        !adding && (
          <div className="pd-vacio-bloque">
            <p className="pd-fila-titulo">Aún no hay evidencias registradas.</p>
            <p className="pd-fila-meta">Registra aquí exámenes y certificados con fecha de vencimiento, como el examen de altura física. Una vigente no se vuelve a pedir al pasar a otra obra.</p>
          </div>
        )
      ) : (
        <div className="pd-lista">
          {filas.map(({ e, i, estado, dias }) => {
            const titulo = e.nombre || tipoLabel(e.tipo);
            const alerta = estado === 'vencida' || estado === 'por-vencer';
            const vence = estado === 'sin-vencimiento' ? 'Sin vencimiento'
              : estado === 'vencida' ? `Venció el ${fecha(e.venceEn!)}`
                : estado === 'por-vencer' ? `Vence ${dias === 0 ? 'hoy' : dias === 1 ? 'mañana' : `en ${dias} días`}`
                  : `Vigente hasta el ${fecha(e.venceEn!)}`;
            return (
              <div key={`${e.tipo}-${i}`} className="pd-fila-lista">
                {estado === 'vencida'
                  ? <LuTriangleAlert size={16} className="wev-alerta" aria-label="Vencida" />
                  : estado === 'por-vencer'
                    ? <LuClock size={16} className="wev-alerta" aria-label="Por vencer" />
                    : <LuCircleCheck size={16} className="pd-icono-ok" aria-label="Vigente" />}
                <span className="pd-fila-texto">
                  <span className="pd-fila-titulo">{titulo}</span>
                  {e.nombre && TIPOS.some((t) => t.value === e.tipo) && <span className="pd-fila-meta">{tipoLabel(e.tipo)}</span>}
                </span>
                <span className={`wev-vence${alerta ? ' pd-texto-alerta' : ''}`}>{vence}</span>
                {e.fileKey ? (
                  <button className="btn btn-ghost btn-sm wev-ver" type="button" onClick={() => preview(e.fileKey!)} aria-label={`Ver el archivo de ${titulo}`}>
                    <LuEye size={14} aria-hidden="true" /> Ver
                  </button>
                ) : <span className="wev-ver" aria-hidden="true" />}
              </div>
            );
          })}
        </div>
      )}
      <style>{`
        .wev-form {
          display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 20px; margin-bottom: 18px;
          padding: 16px 18px; border: 1px solid var(--surface-border); border-radius: 12px;
        }
        .wev-form .pd-alerta { margin-bottom: 4px; }
        .wev-form-ancho { grid-column: 1 / -1; }
        .wev-archivo { align-self: flex-start; max-width: 100%; cursor: pointer; }
        .wev-archivo-nombre { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .wev-acciones { display: flex; justify-content: flex-end; gap: 8px; padding-top: 10px; }
        .wev-alerta { flex-shrink: 0; color: var(--danger-alerta); }
        .wev-vence { flex-shrink: 0; font-size: 12.5px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
        .wev .pd-fila-lista { min-height: 56px; }
        .wev-ver { flex-shrink: 0; width: 64px; justify-content: center; }
        @media (max-width: 720px) {
          .wev-form { grid-template-columns: minmax(0, 1fr); }
          .wev .pd-fila-lista { flex-wrap: wrap; }
          .wev-vence { order: 3; width: 100%; padding-left: 28px; }
        }
      `}</style>
    </section>
  );
}
