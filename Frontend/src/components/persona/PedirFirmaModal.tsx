import { useEffect, useMemo, useRef, useState } from 'react';
import { LuFilePen, LuUpload, LuCircleCheck, LuX } from 'react-icons/lu';
import { Modal, Select } from '../ui';
import { documentsApi, type Document } from '../../api/documents.api';
import { uploadsApi } from '../../api/uploads.api';
import { mensajeDeError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import PersonaAsignada from './PersonaAsignada';

// Documento para firmar, desde la ficha de una persona. Es un documento del
// Repositorio (los tipos del DS 44: IRL, Reglamento Interno, Procedimiento de
// Trabajo Seguro…), con los mismos campos que "Subir documento" allí, que
// además queda asignado a esta persona para que lo firme. Se registra en la
// obra de la ficha: ahí lo encuentra el repositorio y cuenta en su onboarding.

const MAX_BYTES = 10 * 1024 * 1024;

interface Props {
    isOpen: boolean;
    onClose: () => void;
    persona: { personaId: string; nombre: string; apellido?: string; cargo?: string; fotoPerfil?: string | null; habilitado?: boolean };
    obraId?: string | null;
    obraNombre?: string | null;
    onCreada: (documento: Document) => void;
}

const formInicial = { tipo: '', titulo: '', descripcion: '', fechaLimite: '' };

export default function PedirFirmaModal({ isOpen, onClose, persona, obraId, obraNombre, onCreada }: Props) {
    const { user } = useAuth();
    const [tipos, setTipos] = useState<Record<string, string>>({});
    const [cargandoTipos, setCargandoTipos] = useState(false);
    const [form, setForm] = useState(formInicial);
    // El título sigue al tipo mientras la persona no lo escriba ella.
    const [tituloTocado, setTituloTocado] = useState(false);
    const [archivo, setArchivo] = useState<File | null>(null);
    const [enviando, setEnviando] = useState(false);
    const [error, setError] = useState('');
    const [arrastrando, setArrastrando] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    // Cada apertura parte de cero. Los tipos los define el backend y vienen en
    // el listado de documentos, igual que en el Repositorio.
    useEffect(() => {
        if (!isOpen) return;
        setForm(formInicial); setTituloTocado(false); setArchivo(null); setError('');
        if (Object.keys(tipos).length) return;
        let vigente = true;
        setCargandoTipos(true);
        documentsApi.list({ asignadoA: persona.personaId })
            .then((r) => {
                if (!vigente) return;
                if (r.success && r.data?.types) setTipos(r.data.types);
                else setError(r.error || 'No se pudieron cargar los tipos de documento.');
            })
            .catch(() => vigente && setError('No se pudieron cargar los tipos de documento.'))
            .finally(() => vigente && setCargandoTipos(false));
        return () => { vigente = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    const opcionesTipo = useMemo(
        () => Object.entries(tipos)
            .map(([value, label]) => ({ value, label }))
            .sort((a, b) => a.label.localeCompare(b.label, 'es')),
        [tipos],
    );

    const elegirTipo = (tipo: string) => {
        setForm((f) => ({ ...f, tipo, titulo: tituloTocado ? f.titulo : (tipos[tipo] || '') }));
    };

    const tomarArchivo = (files: FileList | null) => {
        const file = files?.[0];
        if (inputRef.current) inputRef.current.value = '';
        if (!file) return;
        if (file.size > MAX_BYTES) { setError(`«${file.name}» supera los 10 MB.`); return; }
        setError('');
        setArchivo(file);
    };

    const falta = !form.tipo ? 'Elige el tipo de documento.'
        : !form.titulo.trim() ? 'Escribe un título.'
        : !archivo ? 'Adjunta el archivo que va a firmar.'
        : '';

    const enviar = async () => {
        if (falta || !archivo) { setError(falta); return; }
        setError('');
        setEnviando(true);
        try {
            const subida = await uploadsApi.uploadFile(archivo, 'documentos');
            if (!subida.success || !subida.data) throw new Error(subida.error || 'No se pudo subir el archivo.');

            const creador = [user?.nombre, user?.apellido].filter(Boolean).join(' ') || undefined;
            const creado = await documentsApi.create({
                tipo: form.tipo,
                titulo: form.titulo.trim(),
                descripcion: form.descripcion.trim() || undefined,
                archivoUrl: subida.data.url,
                archivoNombre: archivo.name,
                obraId: obraId || undefined,
                clasificacion: obraId ? 'repositorio' : 'empresa',
                createdBy: user?.personaId || user?.userId,
                creatorName: creador,
            });
            if (!creado.success || !creado.data?.documentId) throw new Error(creado.error || 'No se pudo registrar el documento.');

            const asignado = await documentsApi.assign(creado.data.documentId, {
                workerIds: [persona.personaId],
                personaIds: [persona.personaId],
                fechaLimite: form.fechaLimite || undefined,
                notificar: true,
                assignedBy: user?.personaId || user?.userId,
                assignerName: creador,
            });
            if (!asignado.success) {
                throw new Error(`El documento quedó en el repositorio, pero no se pudo asignar a ${persona.nombre}: ${asignado.error || 'inténtalo desde el repositorio.'}`);
            }
            onCreada(creado.data);
        } catch (e) {
            setError(mensajeDeError(e, 'No se pudo crear el documento.'));
        } finally {
            setEnviando(false);
        }
    };

    const estado = error
        ? <span className="asg-pie-estado asg-pie-estado--error" role="alert">{error}</span>
        : <span className="asg-pie-estado">{falta || `${persona.nombre} recibirá el aviso para firmar.`}</span>;

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Documento para firmar"
            subtitle={obraNombre ? `Se guarda en el repositorio de ${obraNombre}` : 'Se guarda en los documentos de la empresa'}
            icon={<LuFilePen size={18} />}
            size="lg"
            preventClose={enviando}
            footer={
                <div className="asg-pie">
                    {estado}
                    <button type="button" className="btn btn-secondary" onClick={onClose} disabled={enviando}>Cancelar</button>
                    <button type="button" className="btn btn-primary" onClick={enviar} disabled={enviando || !!falta}>
                        {enviando ? 'Enviando…' : 'Asignar documento'}
                    </button>
                </div>
            }
        >
            <div className="asg-modal">
                <PersonaAsignada
                    persona={persona}
                    nota={persona.habilitado === false
                        ? 'Firmante · aún no se enrola: recibirá el documento, pero podrá firmarlo cuando complete su enrolamiento.'
                        : 'Firmante · lo recibe en su bandeja y lo firma con su PIN.'}
                />

                <section className="asg-seccion" aria-label="Documento">
                    <div className="asg-seccion-cabeza"><h3>Documento</h3></div>
                    <div className="asg-rejilla">
                        <div className="asg-campo asg-ancho">
                            <span className="form-label">Tipo de documento <span className="asg-requerido">*</span></span>
                            <Select
                                ariaLabel="Tipo de documento"
                                searchable
                                value={form.tipo}
                                onChange={elegirTipo}
                                placeholder={cargandoTipos ? 'Cargando tipos…' : 'Selecciona un tipo'}
                                disabled={cargandoTipos}
                                options={opcionesTipo}
                            />
                        </div>
                        <label className="asg-campo">
                            <span className="form-label">Título <span className="asg-requerido">*</span></span>
                            <input className="form-input" value={form.titulo}
                                placeholder="Ej: Procedimiento de trabajo en altura"
                                onChange={(e) => { setTituloTocado(true); setForm({ ...form, titulo: e.target.value }); }} />
                        </label>
                        <label className="asg-campo">
                            <span className="form-label">Firmar antes del <span className="asg-opcional">· opcional</span></span>
                            <input type="date" className="form-input" value={form.fechaLimite}
                                onChange={(e) => setForm({ ...form, fechaLimite: e.target.value })} />
                        </label>
                        <label className="asg-campo asg-ancho">
                            <span className="form-label">Descripción <span className="asg-opcional">· opcional</span></span>
                            <textarea className="form-input" rows={2} style={{ resize: 'vertical' }}
                                placeholder={`Contexto para ${persona.nombre} antes de firmar`}
                                value={form.descripcion}
                                onChange={(e) => setForm({ ...form, descripcion: e.target.value })} />
                        </label>
                    </div>
                </section>

                <section className="asg-seccion" aria-label="Archivo">
                    <div className="asg-seccion-cabeza">
                        <h3>Archivo <span className="asg-requerido">*</span></h3>
                        <span>Un archivo, hasta 10 MB</span>
                    </div>
                    <input ref={inputRef} type="file" hidden
                        accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png"
                        onChange={(e) => tomarArchivo(e.target.files)} />
                    {archivo ? (
                        <div className="asg-archivos">
                            <div className="asg-archivo">
                                <LuCircleCheck size={15} aria-hidden="true" />
                                <span className="asg-archivo-nombre">{archivo.name}</span>
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setArchivo(null)}
                                    aria-label={`Quitar ${archivo.name}`} disabled={enviando}>
                                    <LuX size={14} />
                                </button>
                            </div>
                        </div>
                    ) : (
                        <button
                            type="button"
                            className={`asg-zona${arrastrando ? ' asg-zona--arrastrando' : ''}`}
                            onClick={() => inputRef.current?.click()}
                            onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }}
                            onDragLeave={() => setArrastrando(false)}
                            onDrop={(e) => { e.preventDefault(); setArrastrando(false); tomarArchivo(e.dataTransfer.files); }}
                            disabled={enviando}
                        >
                            <span className="asg-zona-icono" aria-hidden="true"><LuUpload size={17} /></span>
                            <span className="asg-zona-texto">
                                <span className="asg-zona-titulo">Adjuntar archivo</span>
                                <span className="asg-zona-sub">Arrástralo aquí o haz clic · PDF, Word, Excel o imagen</span>
                            </span>
                        </button>
                    )}
                </section>
            </div>
        </Modal>
    );
}
