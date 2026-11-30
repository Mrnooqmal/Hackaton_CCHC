import { useEffect, useState } from 'react';
import { FiUpload, FiX } from 'react-icons/fi';
import { MAX_BYTES_FOTO, MIME_FOTOS } from '../utils/casos';
import { plural } from '../utils/plural';

export const AYUDA_FOTOS = 'JPG, PNG, WebP o HEIC';

interface ZonaCargaProps {
    id: string;
    onElegir: (archivos: File[]) => void;
    accept: string[];
    titulo: string;
    ayuda: string;
    multiple?: boolean;
    disabled?: boolean;
    tituloCambiar?: string;
}

export function ZonaCarga({ id, onElegir, accept, titulo, ayuda, multiple = false, disabled = false, tituloCambiar }: ZonaCargaProps) {
    const alElegir = (e: React.ChangeEvent<HTMLInputElement>) => {
        const archivos = Array.from(e.target.files ?? []);
        e.target.value = '';
        onElegir(archivos);
    };

    return (
        <div className={`upload-zone inc-upload-zone${disabled ? ' inc-upload-zone--off' : ''}`} style={{ flex: 1 }}>
            <input
                type="file"
                id={id}
                className="inc-file-input"
                multiple={multiple}
                accept={accept.join(',')}
                disabled={disabled}
                onChange={alElegir}
            />
            <label htmlFor={id} className="upload-label">
                <FiUpload size={22} className="text-muted mb-1" />
                <p className="font-semibold" style={{ fontSize: 'var(--text-sm)' }}>{tituloCambiar ?? titulo}</p>
                <p className="text-xs text-muted">{ayuda}</p>
            </label>
        </div>
    );
}

interface ZonaProps {
    id: string;
    onElegir: (archivos: File[], descartados: number) => void;
    disabled?: boolean;
}

export function ZonaCargaFotos({ id, onElegir, disabled = false }: ZonaProps) {
    const alElegir = (archivos: File[]) => {
        const fotos = archivos.filter((f) => MIME_FOTOS.includes(f.type) && f.size <= MAX_BYTES_FOTO);
        onElegir(fotos, archivos.length - fotos.length);
    };

    return (
        <ZonaCarga
            id={id}
            onElegir={alElegir}
            accept={MIME_FOTOS}
            titulo="Seleccionar fotos"
            ayuda={AYUDA_FOTOS}
            multiple
            disabled={disabled}
        />
    );
}

interface MiniaturasProps {
    archivos: File[];
    onQuitar: (indice: number) => void;
    disabled?: boolean;
}

export function MiniaturasFotos({ archivos, onQuitar, disabled = false }: MiniaturasProps) {
    const [vistas, setVistas] = useState<string[]>([]);
    useEffect(() => {
        const nuevas = archivos.map((f) => URL.createObjectURL(f));
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setVistas(nuevas);
        return () => nuevas.forEach((u) => URL.revokeObjectURL(u));
    }, [archivos]);

    if (archivos.length === 0) return null;

    return (
        <div>
            <div className="inc-evidence-grid">
                {archivos.map((file, index) => (
                    <div key={`${file.name}-${file.lastModified}-${index}`} className="inc-evidence-thumb">
                        <img src={vistas.length === archivos.length ? vistas[index] : undefined} alt={file.name} />
                        <button
                            type="button"
                            className="inc-evidence-remove"
                            onClick={() => onQuitar(index)}
                            disabled={disabled}
                            aria-label={`Quitar ${file.name}`}
                        >
                            <FiX size={13} />
                        </button>
                    </div>
                ))}
            </div>
            <p className="text-sm font-semibold inc-evidence-count">
                {plural(archivos.length, 'foto seleccionada', 'fotos seleccionadas')}
            </p>
        </div>
    );
}
