import { useState } from 'react';
import { mensajeDeError } from '../../api/client';
import { documentsApi, type Document } from '../../api/documents.api';
import { CATEGORIA_EVIDENCIA_DS44, uploadsApi } from '../../api/uploads.api';
import { useAuth } from '../../context/AuthContext';
import type { Ds44DoEvento } from '../../utils/ds44';
import { hoyISO } from '../../utils/seguimientoActividad';
import { Drawer } from '../ui';
import { CampoArchivo } from './CamposDocumento';

const EJEMPLO: Record<string, string> = {
    REGISTRO_RIESGO_GRAVE: 'Qué riesgo se detectó, dónde y qué medidas se tomaron',
    TRASLADO_PUESTO: 'De qué puesto a cuál, y desde cuándo',
};

/** Registro de un evento sobreviniente: la fecha es la del hecho y el archivo es opcional. */
export default function RegistrarEvento({ evento, tenantId, obraId, onCerrar, onListo }: {
    evento: Ds44DoEvento;
    tenantId: string;
    obraId: string;
    onCerrar: () => void;
    onListo: () => void | Promise<void>;
}) {
    const { user } = useAuth();
    const [fecha, setFecha] = useState(hoyISO());
    const [titulo, setTitulo] = useState(evento.titulo);
    const [descripcion, setDescripcion] = useState('');
    const [archivo, setArchivo] = useState<File | null>(null);
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const guardar = async () => {
        setError(null);
        if (!fecha) { setError('Indica cuándo ocurrió.'); return; }
        if (!titulo.trim()) { setError('Escribe un título.'); return; }
        setGuardando(true);
        try {
            let subido: { s3Key?: string; archivoUrl?: string; archivoNombre?: string } = {};
            if (archivo) {
                const subida = await uploadsApi.uploadFile(archivo, CATEGORIA_EVIDENCIA_DS44, tenantId, tenantId);
                if (!subida.success || !subida.data) throw new Error(subida.error || 'No se pudo subir el archivo.');
                subido = { s3Key: subida.data.url, archivoUrl: subida.data.url, archivoNombre: archivo.name };
            }
            const res = await documentsApi.create({
                obraId, tenantId, tipo: evento.tipo, titulo: titulo.trim(), descripcion: descripcion.trim(),
                clasificacion: 'obra', fase: 'hacer', fecha, ...subido,
                createdBy: user?.personaId, creatorName: user ? `${user.nombre} ${user.apellido || ''}`.trim() : undefined,
            } as Partial<Document> as Parameters<typeof documentsApi.create>[0]);
            if (!res.success) throw new Error(res.error || 'No se pudo registrar el evento.');
        } catch (e) {
            setError(mensajeDeError(e, 'No se pudo registrar el evento.'));
            setGuardando(false);
            return;
        }
        // Ya quedó registrado: que falle refrescar la lista no es motivo para reintentar.
        try { await onListo(); } catch (e) { console.warn('No se pudo actualizar la lista:', e); }
        onCerrar();
    };

    return (
        <Drawer
            isOpen
            onClose={guardando ? () => undefined : onCerrar}
            title="Registrar evento"
            subtitle={`${evento.titulo} · ${evento.articulo}`}
            width={560}
            footer={(
                <>
                    <p className={`sf-pie ce-pie${error ? ' is-error' : ''}`} role={error ? 'alert' : undefined}>{error}</p>
                    <button type="button" className="btn btn-ghost" onClick={onCerrar} disabled={guardando}>Cancelar</button>
                    <button type="button" className="btn btn-primary" onClick={guardar} disabled={guardando}>{guardando ? 'Registrando…' : 'Registrar'}</button>
                </>
            )}
        >
            <div className="ce-form">
                <div className="ce-renglones ce-renglones--primero">
                    <label className="ce-renglon">
                        <span className="ce-renglon__texto">
                            <strong>Fecha del hecho</strong>
                            <small>Cuándo ocurrió, no cuándo lo registras.</small>
                        </span>
                        <input type="date" className="form-input ce-fecha" aria-label="Fecha del hecho" max={hoyISO()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
                    </label>
                    <label className="ce-renglon ce-renglon--alto">
                        <span className="ce-renglon__texto"><strong>Título</strong></span>
                        <input className="form-input" value={titulo} onChange={(e) => setTitulo(e.target.value)} />
                    </label>
                    <label className="ce-renglon ce-renglon--alto">
                        <span className="ce-renglon__texto"><strong>Qué ocurrió</strong></span>
                        <textarea className="form-input" rows={3} placeholder={EJEMPLO[evento.tipo]} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} />
                    </label>
                    <div className="ce-renglon ce-renglon--alto">
                        <span className="ce-renglon__titulo ce-renglon__texto"><strong>Respaldo</strong><span className="ce-opcional">Opcional</span></span>
                        <CampoArchivo archivo={archivo} onArchivo={setArchivo} onError={setError} />
                    </div>
                </div>
            </div>
        </Drawer>
    );
}
