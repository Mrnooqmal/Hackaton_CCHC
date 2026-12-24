import { useRef, useState } from 'react';
import { uploadsApi } from '../api/client';
import DocumentPreviewModal from '../components/DocumentPreviewModal';

/** Abre en el visor un archivo guardado, por su clave de S3, sobre la ventana que esté abierta. */
export function useVerArchivo(onError: (mensaje: string) => void) {
    const [vista, setVista] = useState<{ nombre: string; titulo?: string; fileKey: string; url: string | null } | null>(null);
    // Cerrar el visor, o abrir otro archivo, descarta la respuesta que venía en camino.
    const turno = useRef(0);

    const ver = async (fileKey: string, nombre: string, titulo?: string) => {
        const mio = ++turno.current;
        setVista({ nombre, titulo, fileKey, url: null });
        const res = await uploadsApi.getDownloadUrl(fileKey).catch(() => null);
        if (mio !== turno.current) return;
        if (res?.success && res.data?.downloadUrl) {
            setVista({ nombre, titulo, fileKey, url: res.data.downloadUrl });
        } else {
            setVista(null);
            onError(res?.error || 'No se pudo abrir el documento. Inténtalo de nuevo.');
        }
    };

    const visor = (
        <DocumentPreviewModal
            isOpen={!!vista}
            onClose={() => { turno.current += 1; setVista(null); }}
            url={vista?.url ?? null}
            fileName={vista?.nombre}
            titulo={vista?.titulo}
            fileKey={vista?.fileKey ?? null}
        />
    );

    return { ver, visor };
}
