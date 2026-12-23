import { useRef, useState } from 'react';
import { LuPaperclip, LuUpload } from 'react-icons/lu';

// El mismo tope que aplica el backend (handlers/uploads): mejor avisarlo antes de subir.
const MAX_BYTES = 10 * 1024 * 1024;
const ACEPTA = 'application/pdf,image/jpeg,image/png,image/gif,image/webp,.doc,.docx,.xls,.xlsx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const peso = (bytes: number) => (bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toLocaleString('es-CL', { maximumFractionDigits: 1 })} MB`);

/** El archivo de un documento: se elige o se arrastra, también encima del ya elegido. */
export function CampoArchivo({ archivo, onArchivo, onError }: {
    archivo: File | null;
    onArchivo: (archivo: File) => void;
    onError: (mensaje: string | null) => void;
}) {
    const input = useRef<HTMLInputElement | null>(null);
    const [arrastrando, setArrastrando] = useState(false);

    const elegir = (f: File | null | undefined) => {
        if (!f) return;
        if (f.size > MAX_BYTES) { onError('El archivo pesa más de 10 MB.'); return; }
        onError(null);
        onArchivo(f);
    };

    return (
        <section
            aria-label="Archivo"
            onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setArrastrando(false); }}
            onDrop={(e) => { e.preventDefault(); setArrastrando(false); elegir(e.dataTransfer.files?.[0]); }}
        >
            <input
                ref={input} type="file" accept={ACEPTA} style={{ display: 'none' }}
                onChange={(e) => { elegir(e.target.files?.[0]); e.target.value = ''; }}
            />
            {archivo ? (
                <div className={`ce-archivo${arrastrando ? ' ce-archivo--activo' : ''}`}>
                    <LuPaperclip size={20} aria-hidden="true" />
                    <span className="ce-archivo__texto">
                        <span className="ce-archivo__nombre" title={archivo.name}>{archivo.name}</span>
                        <span className="ce-archivo__peso">{peso(archivo.size)}</span>
                    </span>
                    <button type="button" className="sp-enlace" aria-label="Cambiar el archivo" onClick={() => input.current?.click()}>Cambiar</button>
                </div>
            ) : (
                <button type="button" className={`ce-zona${arrastrando ? ' ce-zona--activa' : ''}`} onClick={() => input.current?.click()}>
                    <LuUpload size={20} aria-hidden="true" />
                    <span className="ce-zona__titulo">Selecciona o arrastra el archivo</span>
                    <span className="ce-zona__nota">PDF, imagen, Word o Excel, hasta 10 MB</span>
                </button>
            )}
        </section>
    );
}

/** Si el documento caduca y, en ese caso, cuándo. */
export function CampoCaducidad({ activa, onActiva, fecha, onFecha, min }: {
    activa: boolean;
    onActiva: (activa: boolean) => void;
    fecha: string;
    onFecha: (fecha: string) => void;
    min: string;
}) {
    return (
        <div className="ce-renglon">
            <label className="ce-renglon__texto">
                <span className="ce-renglon__titulo">
                    <strong>Caduca</strong>
                    <span className="sf-interruptor">
                        <input type="checkbox" role="switch" aria-label="El documento caduca" checked={activa} onChange={(e) => onActiva(e.target.checked)} />
                    </span>
                </span>
                <small>{activa ? 'Hasta cuándo es válido.' : 'No tiene fecha de vencimiento.'}</small>
            </label>
            {activa && (
                <input type="date" className="form-input ce-fecha" min={min} value={fecha}
                    onChange={(e) => onFecha(e.target.value)} aria-label="Fecha de caducidad" />
            )}
        </div>
    );
}
