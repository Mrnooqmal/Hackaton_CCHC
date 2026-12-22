import type { AtributoAncla } from '../../ayuda/registro';
export interface FormPageProps {
  header?: React.ReactNode;
  stepper?: React.ReactNode;
  children: React.ReactNode;
  actions: React.ReactNode;
  onSubmit?: (e: React.FormEvent) => void;
  /** Max width of the form inner container. Default 760. Use 960 for wider forms, 'none' for the full page. */
  maxWidth?: number | 'none';
  /** Clases extra en el <form>, para estilos propios de una página. */
  className?: string;
}

export default function FormPage({ header, stepper, children, actions, onSubmit, maxWidth = 760, className = '' }: FormPageProps) {
  return (
    // El <form> envuelve también las acciones: si el botón submit queda fuera
    // del form, el click no dispara onSubmit (el submit no se asocia a ningún form).
    <form className={`ui-form-page${className ? ` ${className}` : ''}`} onSubmit={onSubmit} noValidate>
      <div className="ui-form-page-inner" style={{ maxWidth }}>
        <div className="ui-form-page-header">{header}</div>
        {stepper && <div className="ui-form-page-stepper">{stepper}</div>}
        <div className="ui-form-page-body">
          {children}
        </div>
      </div>
      <PageActions maxWidth={maxWidth}>{actions}</PageActions>
      <style>{`
        .ui-form-page {
          display: flex;
          flex-direction: column;
          min-height: calc(100vh - var(--header-height, 94px));
        }
        .ui-form-page-inner {
          flex: 1;
          width: 100%;
          margin: 0 auto;
          padding: var(--space-6);
        }
        .ui-form-page-stepper {
          margin-bottom: var(--space-6);
        }
        .ui-form-page-body {
          display: flex;
          flex-direction: column;
          gap: var(--space-8);
        }
        @media (max-width: 640px) {
          .ui-form-page-inner { padding: var(--space-4); }
        }
      `}</style>
    </form>
  );
}

export interface PageActionsProps {
  children: React.ReactNode;
  maxWidth?: number | 'none';
  className?: string;
}

/** La repisa de acciones, siempre visible abajo. Va fuera de `.page-content`, como su hermana siguiente. */
export function PageActions({ children, maxWidth = 'none', className = '' }: PageActionsProps) {
  return (
    <div className={`ui-form-page-actions${className ? ` ${className}` : ''}`}>
      <div className="ui-form-page-actions-inner" style={{ maxWidth }}>{children}</div>
      <style>{`
        /* La repisa sangra el padding lateral de .main-content para llegar a los
           mismos bordes que el banner del título y el footer (mismo recurso que
           usa .ft-root). El padding horizontal vive en el hijo, para que los
           botones queden alineados con los campos del formulario. */
        .ui-form-page-actions {
          position: sticky;
          bottom: 0;
          margin-left: calc(-1 * var(--space-6));
          margin-right: calc(-1 * var(--space-6));
          width: calc(100% + 2 * var(--space-6));
          background: var(--surface-card);
          border-top: 1px solid var(--surface-border);
          padding: var(--space-4) 0;
          z-index: 10;
        }
        .ui-form-page-actions-inner {
          width: 100%;
          margin: 0 auto;
          padding: 0 var(--space-6);
          display: flex;
          align-items: center;
          justify-content: flex-end;
          gap: var(--space-2);
        }
        /* La repisa cierra la página: el footer queda pegado a ella, sin los
           40px con que se separa del contenido normal. */
        .main-content:has(.ui-form-page-actions) .ft-root { margin-top: 0; }

        /* El sangrado debe seguir el padding real de .main-content en cada
           breakpoint (24px → 16px ≤1024px → 12px ≤480px). */
        @media (max-width: 1024px) {
          .ui-form-page-actions {
            margin-left: calc(-1 * var(--space-4));
            margin-right: calc(-1 * var(--space-4));
            width: calc(100% + 2 * var(--space-4));
          }
        }
        @media (max-width: 640px) {
          .ui-form-page-actions { padding: var(--space-3) 0; }
          .ui-form-page-actions-inner { padding: 0 var(--space-4); }
        }
        @media (max-width: 480px) {
          .ui-form-page-actions {
            margin-left: calc(-1 * var(--space-3));
            margin-right: calc(-1 * var(--space-3));
            width: calc(100% + 2 * var(--space-3));
          }
        }
      `}</style>
    </div>
  );
}

export interface FieldSectionProps {
  title: string;
  description?: string;
  children: React.ReactNode;
  /** Cols in the grid body. Default 2. */
  cols?: 2 | 3;
  /** Accent variant for the section header. Default 'none'. */
  accent?: 'blue' | 'none';
  /**
   * Rótulo con regla: título y descripción en la MISMA línea, en cuerpo pequeño.
   * El bloque deja de ser una tarjeta con encabezado y pasa a ser un rótulo del
   * que cuelgan los campos, igual que una cuadrilla en la vista de obra.
   */
  inline?: boolean;
  /** Ancla de recorrido guiado (ver src/ayuda/registro.ts). */
  ancla?: AtributoAncla;
}

export function FieldSection({ title, description, children, cols = 2, accent = 'none', inline = false, ancla }: FieldSectionProps) {
  return (
    <section className="ui-field-section" {...ancla}>
      <div className={`ui-field-section-header${accent === 'blue' ? ' ui-field-section-header--blue' : ''}${inline ? ' ui-field-section-header--inline' : ''}`}>
        <h2 className="ui-field-section-title">{title}</h2>
        {description && <p className="ui-field-section-description">{description}</p>}
      </div>
      <div className={`ui-field-section-body ui-field-section-body--cols-${cols}`}>{children}</div>
      <style>{`
        .ui-field-section {
          display: flex;
          flex-direction: column;
          gap: var(--space-4);
        }
        .ui-field-section-header {
          padding-bottom: var(--space-3);
          border-bottom: 1px solid var(--surface-border);
        }
        .ui-field-section-header--inline {
          display: flex;
          align-items: baseline;
          gap: var(--space-3);
          flex-wrap: wrap;
          padding-bottom: 9px;
        }
        .ui-field-section-header--inline .ui-field-section-title {
          font-size: var(--text-sm);
          font-weight: 600;
        }
        .ui-field-section-header--inline .ui-field-section-description {
          margin: 0;
          font-size: 11.5px;
        }
        .ui-field-section-header--blue {
          border-bottom-color: var(--primary-400, #006edc);
          padding-left: var(--space-3);
          border-left: 3px solid var(--primary-500, #006edc);
        }
        .ui-field-section-title {
          font-size: var(--text-lg);
          font-weight: 600;
          color: var(--text-primary);
          margin: 0;
        }
        .ui-field-section-description {
          font-size: var(--text-sm);
          color: var(--text-secondary);
          margin: var(--space-1) 0 0;
          line-height: 1.5;
        }
        .ui-field-section-body {
          display: grid;
          gap: var(--space-4);
        }
        .ui-field-section-body--cols-2 { grid-template-columns: repeat(2, 1fr); }
        .ui-field-section-body--cols-3 { grid-template-columns: repeat(3, 1fr); }
        .ui-field-section-body > * { min-width: 0; }
        .ui-field-section-body .form-group.full-width,
        .ui-field-section-body > .full-width { grid-column: 1 / -1; }
        @media (max-width: 768px) {
          .ui-field-section-body--cols-3 { grid-template-columns: repeat(2, 1fr); }
        }
        @media (max-width: 640px) {
          .ui-field-section-body--cols-2,
          .ui-field-section-body--cols-3 { grid-template-columns: 1fr; }
        }
      `}</style>
    </section>
  );
}
