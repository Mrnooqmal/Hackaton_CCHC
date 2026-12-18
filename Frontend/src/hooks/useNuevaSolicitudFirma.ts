import { useState } from 'react';
import { signatureRequestsApi, uploadsApi, type DocumentoAdjunto, type SignatureRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { REQUEST_TYPES, conTipoMime } from '../utils/solicitudFirma';

// Crear una solicitud de firma: el estado del formulario, la subida de
// archivos y el envío. Lo usan el módulo de solicitudes (elige firmantes) y la
// ficha de una persona (la persona ya es la firmante), para que ambos pidan y
// validen exactamente lo mismo.

const FORM_INICIAL = { tipo: 'CHARLA_5MIN', titulo: '', descripcion: '', fechaLimite: '', ubicacion: '' };

export function useNuevaSolicitudFirma() {
    const { user } = useAuth();
    const [form, setForm] = useState(FORM_INICIAL);
    const [documentos, setDocumentos] = useState<DocumentoAdjunto[]>([]);
    const [subiendo, setSubiendo] = useState(false);
    const [enviando, setEnviando] = useState(false);

    const tipo = REQUEST_TYPES[form.tipo] || REQUEST_TYPES.OTRO;
    const faltaArchivo = Boolean(tipo.requiresDoc) && documentos.length === 0;

    /** Sube los archivos uno por uno; devuelve los errores (vacío si todo salió bien). */
    const subirArchivos = async (files: FileList | File[]): Promise<string[]> => {
        const errores: string[] = [];
        setSubiendo(true);
        try {
            for (const file of Array.from(files)) {
                const result = await uploadsApi.uploadFile(conTipoMime(file), 'solicitudes');
                if (result.success && result.data) setDocumentos((prev) => [...prev, result.data!]);
                else errores.push(`No se pudo subir ${file.name}: ${result.error || 'error desconocido'}`);
            }
        } finally {
            setSubiendo(false);
        }
        return errores;
    };

    const quitarDocumento = (index: number) => setDocumentos((prev) => prev.filter((_, i) => i !== index));

    const reset = () => { setForm(FORM_INICIAL); setDocumentos([]); };

    /** Crea la solicitud. Devuelve la solicitud creada o un mensaje de error. */
    const crear = async ({ trabajadoresIds, obraId }: { trabajadoresIds: string[]; obraId?: string | null }):
        Promise<{ ok: true; solicitud: SignatureRequest } | { ok: false; error: string }> => {
        if (trabajadoresIds.length === 0) return { ok: false, error: 'Selecciona al menos un firmante.' };
        if (faltaArchivo) return { ok: false, error: `Adjunta el documento: ${tipo.label} se firma sobre un archivo.` };
        const solicitanteId = user?.personaId || user?.userId;
        if (!solicitanteId) return { ok: false, error: 'No hay una sesión activa. Vuelve a iniciar sesión.' };
        setEnviando(true);
        try {
            const res = await signatureRequestsApi.create({
                tipo: form.tipo,
                titulo: form.titulo.trim() || tipo.label,
                descripcion: form.descripcion,
                documentos,
                trabajadoresIds,
                solicitanteId,
                fechaLimite: form.fechaLimite || undefined,
                ubicacion: form.ubicacion || undefined,
                ...(obraId ? { obraId } : {}),
            });
            if (res.success && res.data) return { ok: true, solicitud: res.data };
            return { ok: false, error: res.error || 'No se pudo crear la solicitud.' };
        } catch {
            return { ok: false, error: 'Error de conexión. Intenta nuevamente.' };
        } finally {
            setEnviando(false);
        }
    };

    return { form, setForm, tipo, documentos, subiendo, enviando, faltaArchivo, subirArchivos, quitarDocumento, reset, crear };
}
