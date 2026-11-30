import { useState } from 'react';
import { incidentsApi, type PapelDelCaso } from '../api/client';
import { useToast } from '../context/ToastContext';
import FilaPapel from './FilaPapel';
import { plural } from '../utils/plural';

interface Props {
    incidentId: string;
    archivos: PapelDelCaso[];
    informeNoDisponible?: boolean;
    titulo: string;
    vacio: string;
    puedeAnular?: boolean;
    onCambio: () => void;
}

export default function ListaPapeles({ incidentId, archivos, informeNoDisponible, titulo, vacio, puedeAnular = false, onCambio }: Props) {
    const { toast } = useToast();
    const [descargando, setDescargando] = useState<string | null>(null);

    const handleDescargar = async (p: PapelDelCaso) => {
        if (descargando) return;
        setDescargando(p.papelId);
        try {
            const res = await incidentsApi.getEnlacePapel(incidentId, p.papelId);
            if (!res.success || !res.data?.url) { toast.error(res.error || 'No se pudo preparar la descarga.'); return; }
            const enlace = document.createElement('a');
            enlace.href = res.data.url;
            enlace.rel = 'noopener noreferrer';
            enlace.click();
        } catch {
            toast.error('Error de conexión al preparar la descarga.');
        } finally {
            setDescargando(null);
        }
    };

    return (
        <div>
            {informeNoDisponible && (
                <div className="alert alert-warning" role="alert"><div>No pudimos consultar el informe firmado desde la obra. Vuelve a abrir el caso.</div></div>
            )}
            <div className="inc-ficha-label">
                {titulo}{archivos.length > 0 ? ` · ${plural(archivos.length, 'archivo', 'archivos')}` : ''}
            </div>
            {archivos.length === 0 ? (
                <p className="inc-ficha-texto inc-ficha-vacio">{vacio}</p>
            ) : (
                <ul className="inc-papeles-lista">
                    {archivos.map((p) => (
                        <FilaPapel
                            key={p.papelId}
                            incidentId={incidentId}
                            papel={p}
                            puedeAnular={puedeAnular}
                            descargando={descargando}
                            onDescargar={handleDescargar}
                            onAnulado={onCambio}
                            onDesactualizado={onCambio}
                        />
                    ))}
                </ul>
            )}
        </div>
    );
}
