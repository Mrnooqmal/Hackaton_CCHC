import { useEffect, useMemo, useRef, useState } from 'react';
import { mensajeDeError } from '../../api/client';
import { plural } from '../../utils/plural';
import { Drawer } from '../ui';
import { CampoArchivo, CampoCaducidad } from './CamposDocumento';
import SelectorPersonas from '../SelectorPersonas';
import { useSeleccionPersonas } from '../../hooks/useSeleccionPersonas';
import { esGrupo, faltaElegir } from '../../utils/gruposPersonas';
import { documentsApi, type Document, type DocumentAssignment, type EntidadRevision } from '../../api/documents.api';
import { uploadsApi } from '../../api/uploads.api';
import type { Worker } from '../../api/workers.api';
import { useAuth } from '../../context/AuthContext';
import { publicarNuevaVersion, ENTIDADES_REVISION } from '../../utils/versionarDocumento';
import { caducidadPorDefecto } from '../../utils/vigenciaDocumento';
import { hoyISO } from '../../utils/seguimientoActividad';

export interface NuevaVersionProps {
    tenantId: string;
    obraId?: string | null;
    /** Documento vigente que se revisa. Debe ser de un tipo versionable. */
    documento: Document;
    onCerrar: () => void;
    onListo: () => void | Promise<void>;
}

const idDe = (x: { personaId?: string; workerId?: string }) => x.personaId || x.workerId || '';
const firmo = (a: DocumentAssignment) => a.estado === 'firmado' || Boolean(a.fechaFirma);

/**
 * Publicación de una versión nueva de un documento versionable (MIPER,
 * Reglamento Interno, procedimientos).
 *
 * Es lo que renueva la revisión anual de los ítems 6 y 51: el motor mide la
 * antigüedad desde la última versión y, en el 51, exige los órganos que
 * participaron. La versión anterior queda en el historial y se avisa a la línea
 * de mando.
 *
 * Los firmantes se revisan acá, en el mismo paso: vienen elegidos los de la
 * vigente, con quién la firmó y quién no. Se puede quitar a alguien (lo que firmó
 * queda en el historial) o agregar a cualquier persona de la empresa.
 */
export default function NuevaVersion({ tenantId, obraId = null, documento, onCerrar, onListo }: NuevaVersionProps) {
    const { user } = useAuth();
    // El listado puede venir sin `versiones` ni la versión al día: se relee el
    // documento para que `versionEsperada` calce y el backend no responda 409.
    const [doc, setDoc] = useState<Document>(documento);
    const [releido, setReleido] = useState(false);
    const [archivo, setArchivo] = useState<File | null>(null);
    const [motivo, setMotivo] = useState('');
    const [fechaRevision, setFechaRevision] = useState(hoyISO());
    const [participantes, setParticipantes] = useState<EntidadRevision[]>([]);
    const [detalle, setDetalle] = useState('');
    const [conCaducidad, setConCaducidad] = useState(true);
    const [caducidad, setCaducidad] = useState(caducidadPorDefecto());
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // Ya se publicó y falló un paso posterior: reintentar no puede publicarla otra vez.
    const publicada = useRef(false);

    useEffect(() => {
        let vivo = true;
        documentsApi.get(documento.documentId)
            .then((res) => { if (vivo && res.success && res.data) setDoc(res.data); })
            .catch(() => undefined)
            .finally(() => { if (vivo) setReleido(true); });
        return () => { vivo = false; };
    }, [documento.documentId]);

    const version = doc.version || 1;
    const asignaciones = useMemo(() => doc.asignaciones || [], [doc.asignaciones]);
    /** Los firmantes de la vigente: por persona, su nombre y si la firmó. */
    const anteriores = useMemo(() => new Map(asignaciones.filter(idDe)
        .map((a) => [idDe(a), { nombre: a.nombre || 'Persona sin nombre', firmo: firmo(a) }])), [asignaciones]);

    // Quien firma puede no estar en la obra (el prevencionista de la empresa, un
    // jefe de otra faena): se parte por la obra y se puede abrir a toda la empresa.
    const [todaLaEmpresa, setTodaLaEmpresa] = useState(!obraId);
    const [preelegidos, setPreelegidos] = useState(false);
    const [inactivos, setInactivos] = useState<string[]>([]);
    const alCargar = (workers: Worker[]) => {
        const porId = new Map(workers.map((w) => [w.personaId, w]));
        if (preelegidos) {
            // Al volver a "solo la obra", quien no es de ella deja de estar elegido.
            setPersonas((ids) => ids.filter((id) => porId.has(id)));
            return;
        }
        const ids = [...anteriores.keys()];
        const faltan = ids.filter((id) => !porId.has(id));
        // Falta alguien de la versión anterior: es de otra obra o ya no está activo.
        if (!todaLaEmpresa && faltan.length > 0) { setTodaLaEmpresa(true); return; }
        const siguen = ids.filter((id) => porId.has(id));
        setInactivos(faltan.map((id) => anteriores.get(id)?.nombre || ''));
        if (siguen.length > 0) { setModo('personalizado'); setPersonas(siguen); }
        if (obraId && todaLaEmpresa && siguen.every((id) => porId.get(id)?.obraIds?.includes(obraId))) setTodaLaEmpresa(false);
        setPreelegidos(true);
    };
    const seleccion = useSeleccionPersonas({ activo: releido, obraId: todaLaEmpresa ? null : obraId, soloActivas: true, alCargar });
    const { setModo, setPersonas } = seleccion;
    // Mientras las personas no cargan (o si no se pudo), firman las mismas de antes.
    const firmantes = preelegidos ? seleccion.ids : [...anteriores.keys()];

    // "Toda la obra" o un cargo abarcarían de golpe a gente de otras obras: quienes
    // ya estaban elegidos quedan uno por uno, y desde ahí se agrega a los demás.
    const cambiarAlcance = (empresa: boolean) => {
        if (seleccion.ids.length > 0 || (seleccion.modo && !esGrupo(seleccion.modo))) {
            setPersonas(seleccion.ids);
            setModo('personalizado');
        }
        setTodaLaEmpresa(empresa);
    };

    const alternar = (id: EntidadRevision) => setParticipantes((prev) =>
        (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

    const terminar = async () => {
        // Lo publicado ya está publicado: que falle refrescar la lista no es motivo para reintentar.
        try { await onListo(); } catch (e) { console.warn('No se pudo actualizar la lista:', e); }
        onCerrar();
    };

    const publicar = async () => {
        setError(null);
        if (!archivo) { setError('Selecciona el archivo.'); return; }
        if (!motivo.trim()) { setError('Escribe el motivo de la revisión.'); return; }
        if (firmantes.length === 0 && esGrupo(seleccion.modo)) { setError(faltaElegir(seleccion.modo)); return; }
        setGuardando(true);
        try {
            const fechaLimite = conCaducidad ? caducidad : null;
            if (!publicada.current) {
                const subida = await uploadsApi.uploadFile(archivo, 'documentos', tenantId, tenantId);
                if (!subida.success || !subida.data) throw new Error(subida.error || 'No se pudo subir el archivo.');
                const r = await publicarNuevaVersion({
                    documentId: doc.documentId,
                    versionActual: version,
                    s3Key: subida.data.url,
                    archivoNombre: archivo.name,
                    motivo,
                    participantesRevision: participantes.length
                        ? { entidades: participantes, detalle: detalle.trim() || undefined, fechaRevision }
                        : undefined,
                    titulo: doc.titulo,
                    asignaciones,
                    firmantes,
                    autorId: user?.personaId,
                    autorNombre: user ? `${user.nombre} ${user.apellido || ''}`.trim() : undefined,
                    tenantId,
                    obraId: obraId || undefined,
                    fechaLimite,
                    tamanoArchivo: archivo.size,
                });
                if (!r.ok) throw new Error(r.error || 'No se pudo publicar la nueva versión.');
                publicada.current = true;
            }

            // La vigencia de la versión nueva corre desde hoy, no desde la anterior.
            const res = await documentsApi.update(doc.documentId, { fechaCaducidad: fechaLimite } as Partial<Document>)
                .catch(() => null);
            if (!res?.success) throw new Error(`La v${version + 1} se publicó, pero no se guardó su caducidad. Reintenta.`);
            await terminar();
        } catch (e) {
            setError(mensajeDeError(e, 'No se pudo publicar la nueva versión.'));
        } finally {
            setGuardando(false);
        }
    };

    const cerrar = () => (publicada.current ? terminar() : onCerrar());
    const firmaron = [...anteriores.values()].filter((a) => a.firmo).length;

    return (
        <Drawer
            isOpen
            onClose={guardando ? () => undefined : cerrar}
            title="Publicar nueva versión"
            subtitle={doc.titulo}
            width={560}
            footer={(
                <>
                    {error
                        ? <p className="sf-pie ce-pie is-error" role="alert">{error}</p>
                        : (
                            <p className="sf-pie ce-pie" aria-live="polite">
                                {firmantes.length > 0
                                    ? <>{firmantes.length === 1 ? 'La firma' : 'La firman'} <strong>{plural(firmantes.length, 'persona', 'personas')}</strong></>
                                    : `Nadie firma la v${version + 1}`}
                            </p>
                        )}
                    <button type="button" className="btn btn-ghost" onClick={cerrar} disabled={guardando}>Cancelar</button>
                    <button type="button" className="btn btn-primary" onClick={publicar} disabled={guardando}>
                        {guardando ? 'Publicando…' : `Publicar v${version + 1}`}
                    </button>
                </>
            )}
        >
            <div className="ce-form">
                <p className="ce-falta">
                    Reemplaza a la v{version}, que queda en el historial con sus firmas. Se avisa a la línea de mando.
                </p>

                <CampoArchivo archivo={archivo} onArchivo={setArchivo} onError={setError} />

                <div className="ce-renglones">
                    <label className="ce-renglon ce-renglon--alto">
                        <span className="ce-renglon__texto"><strong>Motivo de la revisión</strong></span>
                        <textarea className="form-input" rows={2} maxLength={300} value={motivo}
                            placeholder="Ej.: revisión anual, o se incorporó el riesgo de sílice"
                            onChange={(e) => { setMotivo(e.target.value); setError(null); }} />
                    </label>

                    <CampoCaducidad activa={conCaducidad} onActiva={setConCaducidad} fecha={caducidad} onFecha={setCaducidad} min={hoyISO()} />

                    <section className="ce-renglon ce-renglon--alto" aria-label="Participantes de la revisión">
                        <span className="ce-renglon__texto">
                            <strong>Participantes de la revisión</strong>
                            <small>{doc.tipo === 'REGLAMENTO_INTERNO' ? 'Sin participantes, la revisión del Reglamento queda incompleta (FUF 51).' : 'Quiénes la revisaron, si corresponde (Art. 57).'}</small>
                        </span>
                        <div className="ce-casillas">
                            {ENTIDADES_REVISION.map((ent) => (
                                <label key={ent.id}>
                                    <input type="checkbox" className="checkbox-input custom-checkbox" checked={participantes.includes(ent.id)} onChange={() => alternar(ent.id)} />
                                    <span>{ent.label}</span>
                                </label>
                            ))}
                        </div>
                        {/* La fecha y el detalle se guardan con los participantes: sin ellos no se piden. */}
                        {participantes.length > 0 && (
                            <>
                                <label className="ce-renglon ce-renglon--dentro">
                                    <span className="ce-renglon__texto"><strong>Fecha de la revisión</strong></span>
                                    <input type="date" className="form-input ce-fecha" aria-label="Fecha de la revisión" max={hoyISO()} value={fechaRevision} onChange={(e) => setFechaRevision(e.target.value)} />
                                </label>
                                <textarea className="form-input" rows={2} maxLength={300} value={detalle} aria-label="Nombres o acta de la reunión"
                                    placeholder="Nombres o acta de la reunión (opcional)"
                                    onChange={(e) => setDetalle(e.target.value)} />
                            </>
                        )}
                    </section>
                </div>

                <section className="ce-firman" aria-label="Firmantes">
                    <div className="ce-renglon">
                        <span className="ce-renglon__texto">
                            <strong>Firmantes</strong>
                            <small>
                                {anteriores.size > 0
                                    ? `Vienen elegidos los de la v${version}, que ${firmaron === 1 ? 'firmó' : 'firmaron'} ${firmaron} de ${anteriores.size}. Quita o agrega a quien corresponda.`
                                    : `La v${version} no tiene firmantes. Elige a quienes deben firmar la v${version + 1}.`}
                            </small>
                            {inactivos.length > 0 && (
                                <small>{inactivos.join(', ')} ya no {inactivos.length === 1 ? 'está' : 'están'} en la empresa y no {inactivos.length === 1 ? 'firma' : 'firman'} la v{version + 1}.</small>
                            )}
                        </span>
                    </div>
                    {obraId && (
                        <label className="ce-otras">
                            <span className="sf-interruptor">
                                <input type="checkbox" role="switch" checked={todaLaEmpresa} onChange={(e) => cambiarAlcance(e.target.checked)} />
                            </span>
                            Incluir personas de otras obras
                        </label>
                    )}
                    <SelectorPersonas
                        seleccion={seleccion}
                        pregunta={`¿Quiénes firman la v${version + 1}?`}
                        preguntaOculta
                        resumenTodas={(quienes, total) => `${total === 1 ? 'Firma' : 'Firman'} ${quienes}.`}
                        onCambio={() => setError(null)}
                        notaPersona={(w) => {
                            const antes = anteriores.get(w.personaId);
                            return [antes && `${antes.firmo ? 'Firmó' : 'No firmó'} la v${version}`, w.habilitado === false && 'Sin enrolar'].filter(Boolean).join(' · ');
                        }}
                    />
                </section>
            </div>
        </Drawer>
    );
}
