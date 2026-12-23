import { useRef, useState } from 'react';
import { mensajeDeError } from '../../api/client';
import { plural } from '../../utils/plural';
import { Drawer } from '../ui';
import { CampoArchivo, CampoCaducidad } from './CamposDocumento';
import SelectorPersonas from '../SelectorPersonas';
import { useSeleccionPersonas } from '../../hooks/useSeleccionPersonas';
import { faltaElegir } from '../../utils/gruposPersonas';
import { documentsApi } from '../../api/documents.api';
import { subirComoDocumento } from '../../utils/subirDocumento';
import { caducidadPorDefecto } from '../../utils/vigenciaDocumento';
// El día en hora de Chile: en UTC salta a mañana desde las ~20:00.
import { hoyISO as hoy } from '../../utils/seguimientoActividad';

export interface CargaEvidenciaProps {
    /** `cargar`: sube el archivo y, si se eligen, asigna firmantes.
     *  `firmantes`: el documento ya está; solo se eligen quiénes lo firman. */
    modo: 'cargar' | 'firmantes';
    tenantId: string;
    /** Obra del requisito, y de quienes pueden firmarlo; sin ella, toda la empresa. */
    obraId?: string | null;
    /** Nombre del requisito: va de título del documento y del panel. */
    titulo: string;
    /** Qué se está cargando, en palabras del motor. */
    que?: string | null;
    /** Tipo del documento a crear (modo `cargar`). */
    tipo?: string;
    /** Documento existente (modo `firmantes`). */
    documentId?: string;
    onCerrar: () => void;
    onListo: () => void | Promise<void>;
}

/**
 * Carga de evidencia de un requisito del DS 44, con sus firmantes.
 *
 * Existía en la obra hasta el 10 de septiembre (commit d559ef3), cuando la lista
 * de la fase pasó al motor FUF y el modal dejó de abrirse: desde entonces subir
 * no pedía quiénes firman, ni la fecha del hecho, ni la caducidad. Sin firmantes
 * un registro de capacitación no deja constancia de QUIÉNES asistieron (Art. 13
 * inc. 4), y el requisito no se podía cerrar.
 */
export default function CargaEvidencia({
    modo, tenantId, obraId = null, titulo, que, tipo, documentId, onCerrar, onListo,
}: CargaEvidenciaProps) {
    const [archivo, setArchivo] = useState<File | null>(null);
    const [fecha, setFecha] = useState(hoy());
    const [conCaducidad, setConCaducidad] = useState(true);
    const [caducidad, setCaducidad] = useState(caducidadPorDefecto());
    const firmantes = useSeleccionPersonas({ obraId, soloActivas: true });
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // El documento ya se creó pero falló asignar a sus firmantes: solo queda eso
    // por reintentar. Repetir la carga lo dejaría duplicado.
    const [idCargado, setIdCargado] = useState<string | null>(null);
    const cargando = modo === 'cargar' && !idCargado;

    // En una capacitación los firmantes son los asistentes: es lo que el
    // registro tiene que acreditar.
    const esCapacitacion = Boolean(tipo?.startsWith('CAPACITACION') || /capacitaci/i.test(titulo));
    const rotuloFirmantes = esCapacitacion ? 'Asistentes' : 'Firmantes';
    const seccionFirmantes = useRef<HTMLElement | null>(null);
    const quitarFirmantes = () => {
        firmantes.reiniciar();
        setError(null);
        // El botón desaparece: el foco sigue en las formas de elegir.
        seccionFirmantes.current?.querySelector<HTMLInputElement>('input[type=radio]')?.focus();
    };

    const terminar = async () => {
        // Lo guardado ya está guardado: que falle refrescar la lista no es motivo para reintentar.
        try { await onListo(); } catch (e) { console.warn('No se pudo actualizar la lista:', e); }
        onCerrar();
    };

    const guardar = async () => {
        setError(null);
        const { ids } = firmantes;
        if (cargando && !archivo) { setError('Selecciona el archivo.'); return; }
        // Al cargar, los firmantes son opcionales; pero si se partió eligiendo, falta terminar.
        if (ids.length === 0 && (!cargando || firmantes.modo)) { setError(faltaElegir(firmantes.modo)); return; }
        setGuardando(true);
        let id = documentId || idCargado;
        try {
            if (cargando) {
                if (!tipo || !archivo) return;
                id = await subirComoDocumento({
                    file: archivo, tipo, titulo, tenantId, obraId,
                    fecha, fechaCaducidad: conCaducidad ? caducidad : null,
                });
            }
            if (id && ids.length > 0) {
                const res = await documentsApi.assign(id, { workerIds: ids, personaIds: ids, notificar: true });
                if (!res.success) throw new Error(res.error || 'No se pudieron asignar los firmantes.');
            }
            await terminar();
        } catch (e) {
            if (cargando && id) setIdCargado(id);
            setError(mensajeDeError(e, 'No se pudo guardar.'));
        } finally {
            setGuardando(false);
        }
    };

    return (
        <Drawer
            isOpen
            onClose={guardando ? () => undefined : idCargado ? terminar : onCerrar}
            title={modo === 'cargar' ? 'Cargar documento' : 'Elegir firmantes'}
            subtitle={titulo}
            width={560}
            footer={(
                <>
                    {error
                        ? <p className="sf-pie ce-pie is-error" role="alert">{error}</p>
                        : <p className="sf-pie ce-pie" aria-live="polite">{firmantes.ids.length > 0 && <>{firmantes.ids.length === 1 ? 'Lo firma' : 'Lo firman'} <strong>{plural(firmantes.ids.length, 'persona', 'personas')}</strong></>}</p>}
                    <button type="button" className="btn btn-ghost" onClick={idCargado ? terminar : onCerrar} disabled={guardando}>{idCargado ? 'Cerrar' : 'Cancelar'}</button>
                    <button type="button" className="btn btn-primary" onClick={guardar} disabled={guardando}>
                        {guardando ? 'Guardando…' : cargando ? 'Cargar documento' : 'Asignar firmantes'}
                    </button>
                </>
            )}
        >
            <div className="ce-form">
                {idCargado
                    ? <p className="ce-falta" role="status">El documento quedó cargado, pero sin sus {rotuloFirmantes.toLowerCase()}. Vuelve a asignarlos, o cierra y hazlo después.</p>
                    : que && <p className="ce-falta">Falta {que}.</p>}

                {cargando && (
                    <>
                        <CampoArchivo archivo={archivo} onArchivo={setArchivo} onError={setError} />

                        <div className="ce-renglones">
                            <label className="ce-renglon">
                                <span className="ce-renglon__texto">
                                    <strong>Fecha del hecho</strong>
                                    <small>Cuándo ocurrió lo que acredita, no cuándo lo subes.</small>
                                </span>
                                <input type="date" className="form-input ce-fecha" aria-label="Fecha del hecho" max={hoy()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
                            </label>

                            <CampoCaducidad activa={conCaducidad} onActiva={setConCaducidad} fecha={caducidad} onFecha={setCaducidad} min={fecha} />
                        </div>
                    </>
                )}

                <section className="ce-firman" aria-label={rotuloFirmantes} ref={seccionFirmantes}>
                    <div className="ce-renglon">
                        <span className="ce-renglon__texto">
                            <span className="ce-renglon__titulo">
                                <strong>{rotuloFirmantes}</strong>
                                {cargando && <span className="ce-opcional">Opcional</span>}
                            </span>
                            <small>Cada persona lo recibe en Mis firmas y lo firma con su PIN.</small>
                        </span>
                        {cargando && firmantes.modo && (
                            <button type="button" className="sp-enlace ce-quitar" aria-label={`Quitar a los ${rotuloFirmantes.toLowerCase()}`} onClick={quitarFirmantes}>Quitar</button>
                        )}
                    </div>
                    <SelectorPersonas
                        seleccion={firmantes}
                        pregunta={esCapacitacion ? '¿Quiénes asistieron?' : '¿Quiénes deben firmarlo?'}
                        preguntaOculta
                        resumenTodas={(quienes, total) => `${total === 1 ? 'Firma' : 'Firman'} ${quienes}.`}
                        onCambio={() => setError(null)}
                        notaPersona={(w) => w.habilitado === false && 'Sin enrolar'}
                    />
                </section>
            </div>
        </Drawer>
    );
}
