import { useState } from 'react';
import { documentsApi, mensajeDeError, type Document } from '../../api/client';
import { useSeleccionPersonas } from '../../hooks/useSeleccionPersonas';
import { FOLDERS, type CarpetaConSubida } from '../../utils/carpetasDelRepositorio';
import { avisarFirmasCambiaron } from '../../utils/firmasPendientes';
import { faltaElegir } from '../../utils/gruposPersonas';
import { subirDocumento } from '../../utils/subirDocumento';
import { CampoArchivo } from '../obra/CamposDocumento';
import SeccionFirmantes, { PieFirmantes } from '../obra/SeccionFirmantes';
import { Drawer, Select } from '../ui';
import '../../css/obra.css';

/** "Plan_de_emergencias.pdf" → "Plan de emergencias". */
const tituloDe = (archivo: File) => archivo.name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim();

export interface SubirDocumentoProps {
    carpeta: CarpetaConSubida;
    tenantId: string;
    obraId: string;
    /** Nombre de cada tipo de documento, por su código. */
    tipos: Record<string, string>;
    onCerrar: () => void;
    onSubido: (documento: Document) => void;
}

/**
 * Subir un archivo a la carpeta abierta y, si hace falta, pedir que lo firmen.
 * Hermano de «Cargar documento»: mismo panel, mismo campo de archivo y misma
 * forma de elegir firmantes, pero sin un requisito que acreditar no hay fechas.
 * El título parte con el nombre del archivo.
 */
export default function SubirDocumento({ carpeta, tenantId, obraId, tipos, onCerrar, onSubido }: SubirDocumentoProps) {
    const [archivo, setArchivo] = useState<File | null>(null);
    const [titulo, setTitulo] = useState('');
    const [tipo, setTipo] = useState('');
    const [descripcion, setDescripcion] = useState('');
    const firmantes = useSeleccionPersonas({ obraId, soloActivas: true });
    const [subiendo, setSubiendo] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // Ya se subió, pero falló pedir las firmas: solo queda eso por reintentar.
    // Subirlo otra vez lo dejaría duplicado.
    const [subido, setSubido] = useState<Document | null>(null);
    const sinError = () => setError(null);

    const elegirArchivo = (nuevo: File) => {
        // Solo se propone: lo que la persona ya escribió no se pisa.
        if (!titulo.trim() || (archivo && titulo === tituloDe(archivo))) setTitulo(tituloDe(nuevo));
        setArchivo(nuevo);
    };

    const subir = async (e: React.FormEvent) => {
        e.preventDefault();
        const { ids, modo } = firmantes;
        if (!subido) {
            if (!archivo) { setError('Selecciona el archivo.'); return; }
            if (!titulo.trim()) { setError('Escribe el título.'); return; }
            if (!tipo) { setError('Elige el tipo de documento.'); return; }
        }
        // Los firmantes son opcionales; pero si se partió eligiendo, falta terminar.
        if (ids.length === 0 && (subido || modo)) { setError(faltaElegir(modo)); return; }
        setError(null);
        setSubiendo(true);
        let doc = subido;
        try {
            doc ??= await subirDocumento({
                file: archivo!, tipo, titulo: titulo.trim(), descripcion: descripcion.trim(), tenantId, obraId, clasificacion: carpeta,
            });
            if (ids.length > 0) {
                const res = await documentsApi.assign(doc.documentId, { workerIds: ids, personaIds: ids, notificar: true });
                if (!res.success) throw new Error(res.error || 'No se pudieron pedir las firmas.');
                doc = { ...doc, asignaciones: [...(doc.asignaciones || []), ...(res.data?.asignaciones || [])] };
                // Quien sube puede haberse elegido: su indicador del menú se recuenta.
                avisarFirmasCambiaron();
            }
            onSubido(doc);
        } catch (err) {
            setSubido(doc);
            setError(mensajeDeError(err, doc ? 'No se pudieron pedir las firmas.' : 'No se pudo subir el documento.'));
            setSubiendo(false);
        }
    };
    // Lo que ya se subió queda en la carpeta aunque se cierre sin pedir las firmas.
    const cerrar = () => (subido ? onSubido(subido) : onCerrar());

    return (
        <Drawer
            isOpen
            onClose={subiendo ? () => undefined : cerrar}
            title="Subir documento"
            subtitle={FOLDERS[carpeta].label}
            width={560}
            footer={(
                <>
                    <PieFirmantes error={error} total={firmantes.ids.length} />
                    <button type="button" className="btn btn-ghost" onClick={cerrar} disabled={subiendo}>{subido ? 'Cerrar' : 'Cancelar'}</button>
                    <button type="submit" form="subir-documento" className="btn btn-primary" disabled={subiendo}>
                        {subido ? (subiendo ? 'Pidiendo firmas…' : 'Pedir firmas') : subiendo ? 'Subiendo…' : 'Subir documento'}
                    </button>
                </>
            )}
        >
            <form id="subir-documento" className="ce-form ce-campos" onSubmit={subir} noValidate>
                {subido ? (
                    <p className="ce-falta" role="status">«{subido.titulo}» quedó subido, pero sin sus firmantes. Vuelve a pedir las firmas, o cierra para dejarlo sin ellas.</p>
                ) : (
                    <>
                        <CampoArchivo archivo={archivo} onArchivo={elegirArchivo} onError={setError} />
                        <label className="ce-campo">
                            <span>Título</span>
                            <input className="form-input" value={titulo} maxLength={200} onChange={(e) => { setTitulo(e.target.value); sinError(); }} />
                        </label>
                        <div className="ce-campo">
                            <span>Tipo de documento</span>
                            <Select
                                ariaLabel="Tipo de documento"
                                placeholder="Elige el tipo"
                                searchable
                                value={tipo}
                                onChange={(v) => { setTipo(v); sinError(); }}
                                options={Object.entries(tipos).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'es'))}
                            />
                        </div>
                        <label className="ce-campo">
                            <span>Descripción<span className="ce-opcional">Opcional</span></span>
                            <textarea className="form-input" rows={2} maxLength={500} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} />
                        </label>
                    </>
                )}
                <SeccionFirmantes firmantes={firmantes} opcional={!subido} onCambio={sinError} />
            </form>
        </Drawer>
    );
}
