import { useState } from 'react';
import { FiImage } from 'react-icons/fi';
import { usePapelesDelCaso } from '../../hooks/usePapelesDelCaso';
import ListaPapeles from '../ListaPapeles';
import VisorDeFotos from '../VisorDeFotos';
import { LoadingSpinner } from '../ui';
import { plural } from '../../utils/plural';

export default function DocumentosDelCaso({ incidentId }: { incidentId: string }) {
    const { actual, recargar } = usePapelesDelCaso(incidentId);
    const [indice, setIndice] = useState<number | null>(null);

    if (!actual) return <LoadingSpinner label="Cargando documentos…" />;

    if (actual.error) {
        return (
            <div className="alert alert-danger" role="alert">
                <div>{actual.error}</div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={recargar}>Reintentar</button>
            </div>
        );
    }

    const fotos = actual.fotos?.map((foto, i) => ({ url: foto.url, title: `Foto ${i + 1} del caso` }));
    const visibles = (fotos ?? []).flatMap((f) => (f.url ? [{ url: f.url, title: f.title }] : []));

    return (
        <>
            <ListaPapeles
                incidentId={incidentId}
                archivos={actual.archivos}
                informeNoDisponible={actual.informeNoDisponible}
                titulo="Papeles e informe firmado"
                vacio="Este caso no tiene papeles subidos ni informe firmado."
                onCambio={recargar}
            />

            {fotos && (
                <div>
                    <div className="inc-ficha-label">
                        Fotos de evidencia{fotos.length > 0 ? ` · ${plural(fotos.length, 'foto', 'fotos')}` : ''}
                    </div>
                    {fotos.length === 0 ? (
                        <p className="inc-ficha-texto inc-ficha-vacio">Sin fotos adjuntas.</p>
                    ) : (
                        <div className="inc-ficha-fotos">
                            {fotos.map((foto) => (
                                foto.url ? (
                                    <button
                                        key={foto.title}
                                        type="button"
                                        className="inc-ficha-foto repo-caso-foto"
                                        onClick={() => setIndice(visibles.findIndex((v) => v.url === foto.url))}
                                        aria-label={`Ver ${foto.title.toLowerCase()}`}
                                    >
                                        <img src={foto.url} alt={foto.title} loading="lazy" />
                                    </button>
                                ) : (
                                    <div key={foto.title} className="inc-ficha-foto" title="Foto no disponible">
                                        <FiImage size={22} />
                                    </div>
                                )
                            ))}
                        </div>
                    )}
                    <VisorDeFotos fotos={visibles} indice={indice} onIndice={setIndice} conEnlace />
                </div>
            )}
        </>
    );
}
