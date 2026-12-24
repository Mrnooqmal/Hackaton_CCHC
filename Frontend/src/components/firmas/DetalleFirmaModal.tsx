import { FiAlertCircle, FiCheck, FiClock, FiDownload, FiEye, FiFileText } from 'react-icons/fi';
import { Modal } from '../ui';
import {
    estadoDeFirma, etiquetaVer, fechaLargaDeFirma, horaDeFirma, tipoPreciso, tituloDeFirma,
    type FirmaDelHistorial, type LoFirmado,
} from '../../utils/loFirmado';

const ICONO = { ok: FiCheck, alerta: FiAlertCircle, neutro: FiClock };

interface DetalleFirmaModalProps {
    /** null = cerrado. */
    item: FirmaDelHistorial | null;
    firmado: LoFirmado[];
    /** Nombre de la sesión, si la firma no trae el del firmante. */
    firmanteRespaldo: string;
    onClose: () => void;
    onVer: (firmado: LoFirmado, item: FirmaDelHistorial) => void;
    onComprobante: (item: FirmaDelHistorial) => void;
}

/**
 * El detalle de una firma, como el pie de un papel firmado: el nombre sobre la
 * línea y, debajo, quién es y cuándo firmó. Lo demás son sus datos de respaldo.
 */
export default function DetalleFirmaModal({ item, firmado, firmanteRespaldo, onClose, onVer, onComprobante }: DetalleFirmaModalProps) {
    if (!item) return null;
    const { firma, solicitud } = item;
    const titulo = tituloDeFirma(item);
    const tipo = tipoPreciso(firma);
    const estado = estadoDeFirma(firma);
    const Icono = ICONO[estado.tono];
    const convocados = solicitud?.trabajadores || [];
    const disputa = firma.disputaInfo;

    const datos: [string, string][] = [
        ['Solicitada por', firma.solicitanteNombre || solicitud?.solicitanteNombre || ''],
        ['Validada con', [firma.metodoValidacion || 'PIN', firma.ipAddress && `IP ${firma.ipAddress}`].filter(Boolean).join(' · ')],
        ['Firmas reunidas', convocados.length > 1 ? `${convocados.filter((t) => t.firmado).length} de ${convocados.length}` : ''],
    ];

    return (
        <Modal
            isOpen
            onClose={onClose}
            title={titulo}
            subtitle={tipo !== titulo ? tipo : undefined}
            size="md"
            className="df-modal"
            footer={(
                <>
                    <button type="button" className="btn btn-secondary" onClick={() => onComprobante(item)}>
                        <FiDownload size={16} /> Descargar comprobante
                    </button>
                    {firmado.length === 1 && (
                        <button type="button" className="btn btn-primary" onClick={() => onVer(firmado[0], item)}>
                            <FiEye size={16} /> {etiquetaVer(firmado[0])}
                        </button>
                    )}
                </>
            )}
        >
            <figure className="df-firma">
                <p className="df-nombre">{firma.workerNombre || firmanteRespaldo || '—'}</p>
                <figcaption>
                    {firma.workerRut && <span>RUT {firma.workerRut}</span>}
                    <time dateTime={firma.timestamp}>{fechaLargaDeFirma(firma)}, {horaDeFirma(firma)}</time>
                </figcaption>
            </figure>

            <p className={`df-estado is-${estado.tono}`}><Icono size={16} aria-hidden="true" /> {estado.largo}</p>
            {firma.estado === 'superada' && (
                <p className="df-nota">
                    El documento cambió después de tu firma. {firmado.length > 0
                        ? 'Aquí ves la versión que firmaste.'
                        : 'El archivo de la versión que firmaste no está disponible.'}
                </p>
            )}
            {disputa?.motivo && <p className="df-nota">Motivo: {disputa.motivo}</p>}
            {disputa?.resolucion && <p className="df-nota">Resolución: {disputa.resolucion}</p>}

            {/* Sin nada que abrir (una charla, por ejemplo), lo firmado es lo que decía la solicitud. */}
            {firmado.length === 0 && solicitud?.descripcion && (
                <section className="df-seccion">
                    <h3>Lo que firmaste</h3>
                    <p className="df-descripcion">{solicitud.descripcion}</p>
                </section>
            )}
            {firmado.length > 1 && (
                <section className="df-seccion">
                    <h3>Lo que firmaste</h3>
                    <ul className="df-archivos">
                        {firmado.map((f, i) => (
                            <li key={i}>
                                <button type="button" onClick={() => onVer(f, item)}>
                                    <FiFileText size={16} aria-hidden="true" />
                                    <span>{f.clase === 'archivo' ? f.archivo.nombre : titulo}</span>
                                    <FiEye size={16} aria-label="Ver" />
                                </button>
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            <dl className="df-datos">
                {datos.filter(([, valor]) => valor).map(([rotulo, valor]) => (
                    <div key={rotulo}><dt>{rotulo}</dt><dd>{valor}</dd></div>
                ))}
                <div><dt>Token de verificación</dt><dd className="df-token">{firma.token}</dd></div>
            </dl>
        </Modal>
    );
}
