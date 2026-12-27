import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { FiAlertCircle, FiArrowRight, FiCheckCircle, FiCircle, FiClock, FiImage } from 'react-icons/fi';
import { incidentsApi, type Incident } from '../api/client';
import { useObraContext } from '../context/ObraContext';
import { useAuth } from '../context/AuthContext';
import { useCargoCatalog } from '../hooks/useCargoCatalog';
import { PERMISSIONS } from '../permissions';
import { PageHeader, AlertBanner, LoadingSpinner } from '../components/ui';
import PapelesDelCaso from '../components/PapelesDelCaso';
import ClasificacionDelCaso from '../components/ClasificacionDelCaso';
import MedidasAnteriores from '../components/MedidasAnteriores';
import CierreDelCaso from '../components/CierreDelCaso';
import ReclasificarComoHallazgo from '../components/ReclasificarComoHallazgo';
import RechazarHallazgo from '../components/RechazarHallazgo';
import EliminarCaso from '../components/EliminarCaso';
import { ETIQUETA_TIPO } from '../utils/etiquetaTipoCaso';
import AgregarFotosAlCaso from '../components/AgregarFotosAlCaso';
import {
    PERMISO_CLASIFICAR, PERMISO_GESTIONAR, esHallazgo, esRechazado, tieneHistoriaDeIncidente, estaCerrado, siguientePaso as calcularSiguientePaso, type PasoDelCaso,
} from '../utils/casos';
import { plural } from '../utils/plural';

interface EstadoNavegacion {
    recienReportado?: boolean;
    fotosSinAdjuntar?: number;
}


type Etapa = 'recibido' | 'en_curso' | 'cerrado';

const etapaDe = (inc: Incident): Etapa => {
    if (estaCerrado(inc)) return 'cerrado';
    if (esHallazgo(inc)) return inc.gobernanza?.estadoCierre === 'en_proceso' ? 'en_curso' : 'recibido';
    return inc.estado === 'en_investigacion' ? 'en_curso' : 'recibido';
};

const ETIQUETA_ETAPA: Record<'hallazgo' | 'incidente', Record<Etapa, string>> = {
    hallazgo: { recibido: 'Abierto', en_curso: 'En proceso', cerrado: 'Cerrado' },
    incidente: { recibido: 'Reportado', en_curso: 'En investigación', cerrado: 'Cerrado' },
};

const QUE_SIGUE: Record<'hallazgo' | 'incidente', Record<PasoDelCaso, string>> = {
    hallazgo: {
        clasificar: 'Tu reporte está siendo revisado por prevención de riesgos.',
        papeles: 'Prevención de riesgos está reuniendo lo necesario para resolverlo.',
        cerrar: 'Falta que prevención de riesgos verifique la corrección y cierre el caso.',
        cerrado: 'Lo que reportaste fue corregido y revisado. Gracias por avisar.',
    },
    incidente: {
        clasificar: 'Tu reporte está siendo revisado por prevención de riesgos.',
        papeles: 'Prevención de riesgos está reuniendo los documentos del caso, incluido el plan de medidas correctivas cuando corresponde.',
        cerrar: 'Ya está todo listo. Falta que prevención de riesgos cierre el caso.',
        cerrado: 'La investigación terminó y el caso está cerrado.',
    },
};

const QUIEN_HACE: Record<string, string> = {
    [PERMISO_CLASIFICAR]: 'prevención de riesgos',
    [PERMISO_GESTIONAR]: 'quien gestiona el caso',
};

const IconoEtapa = ({ etapa }: { etapa: Etapa }) => {
    if (etapa === 'cerrado') return <FiCheckCircle size={11} />;
    if (etapa === 'en_curso') return <FiClock size={11} />;
    return <FiCircle size={10} />;
};

const plazoLegible = (iso?: string | null) => {
    const [a, m, d] = String(iso || '').slice(0, 10).split('-').map(Number);
    return a && m && d ? new Date(a, m - 1, d).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
};

const fechaHora = (inc: Incident) => {
    const [a, m, d] = String(inc.fecha || '').split('-').map(Number);
    const dia = a && m && d
        ? new Date(a, m - 1, d).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' })
        : inc.fecha;
    const hora = inc.hora ? String(inc.hora).slice(0, 5) : '';
    return hora ? `${dia}, ${hora}` : dia;
};

export default function IncidentDetalle() {
    const { id = '' } = useParams();
    const location = useLocation();
    const navegacion = (location.state || {}) as EstadoNavegacion;
    const { obras } = useObraContext();
    const { user, hasPermission } = useAuth();
    const { nombreCargo } = useCargoCatalog();
    const verPapeles = hasPermission(PERMISSIONS.INCIDENTES_HISTORIAL);
    const puedeSubirPapeles = hasPermission(PERMISSIONS.INCIDENTES_REPORTAR);
    const puedeClasificar = hasPermission(PERMISSIONS.INCIDENTES_CALIFICAR_ACCIDENTE);

    const [cargado, setCargado] = useState<{ id: string; incidente: Incident | null; error: string } | null>(null);
    const [avisoFotos, setAvisoFotos] = useState((navegacion.fotosSinAdjuntar ?? 0) > 0);
    const [recarga, setRecarga] = useState(0);
    const recargar = () => setRecarga((n) => n + 1);

    useEffect(() => {
        let cancelado = false;
        incidentsApi.get(id).then((res) => {
            if (cancelado) return;
            if (res.success && res.data) setCargado({ id, incidente: res.data, error: '' });
            else setCargado({ id, incidente: null, error: res.error || 'No encontramos este reporte.' });
        }).catch(() => {
            if (!cancelado) setCargado({ id, incidente: null, error: 'Error de conexión al cargar el reporte.' });
        });
        return () => { cancelado = true; };
    }, [id, recarga]);

    const actual = cargado && cargado.id === id ? cargado : null;
    const loading = actual === null;
    const incidente = actual?.incidente ?? null;
    const error = actual?.error ?? '';
    const eliminado = incidente?.eliminado;
    const breadcrumb = eliminado
        ? [{ label: 'Papelera', to: '/mi-empresa?tab=papelera' }]
        : [{ label: 'Incidentes', to: '/incidents' }];

    if (loading) {
        return (
            <div className="page-content">
                <PageHeader banner title="Reporte" breadcrumb={breadcrumb} />
                <LoadingSpinner label="Cargando reporte…" />
            </div>
        );
    }

    if (!incidente) {
        return (
            <div className="page-content">
                <PageHeader banner title="Reporte" breadcrumb={breadcrumb} />
                <div className="alert alert-danger">
                    <FiAlertCircle size={20} />
                    <div>{error}</div>
                </div>
            </div>
        );
    }

    const clase = esHallazgo(incidente) ? 'hallazgo' : 'incidente';
    const nombreDelCaso = clase === 'hallazgo' ? 'Hallazgo' : incidente.tipo === 'accidente' ? 'Accidente' : 'Incidente';
    const etapa = etapaDe(incidente);
    const obra = obras.find((o) => o.obraId === incidente.obraId);
    const fotos = incidente.evidencePreviews?.length
        ? incidente.evidencePreviews
        : (incidente.evidencias || []).map((key) => ({ key, url: undefined as string | undefined }));
    const comentarioCierre = clase === 'hallazgo' && etapa === 'cerrado' ? incidente.gobernanza?.comentarioCierre : null;
    const siguiente = incidente.siguientePaso ?? calcularSiguientePaso(incidente);
    const cerrado = siguiente.paso === 'cerrado';
    const rechazado = esRechazado(incidente);
    const puedeAgregarFotos = !eliminado && !cerrado && (incidente.reportadoPor === user?.personaId || puedeSubirPapeles);
    const anonimizado = Boolean(incidente.anonimizadoEl);
    const afectado = incidente.trabajador?.nombre || incidente.trabajadorNombre || '';
    const cargoAfectado = nombreCargo(incidente.trabajador?.cargo);
    const mostrarAfectado = verPapeles && !anonimizado && clase === 'incidente' && (incidente.tipo === 'accidente' || Boolean(afectado));
    const soloLectura = Boolean(eliminado) || anonimizado;
    const meToca = Boolean(siguiente.permiso) && verPapeles && hasPermission(siguiente.permiso as string);

    return (
        <div className="page-content">
            <PageHeader
                banner
                breadcrumb={breadcrumb}
                title={navegacion.recienReportado ? `${nombreDelCaso} reportado` : `Detalle del ${nombreDelCaso.toLowerCase()}`}
                actions={eliminado ? undefined :
                    <Link to="/incidents/reportar" state={{ clasificacion: clase }} className="btn btn-secondary">
                        Reportar otro
                    </Link>
                }
            />

            <div className="inc-ficha">
                {avisoFotos && (
                    <AlertBanner
                        variant="warning"
                        autoDismissMs={0}
                        onDismiss={() => setAvisoFotos(false)}
                        message={`Tu reporte quedó creado, pero ${plural(navegacion.fotosSinAdjuntar ?? 0, 'foto no se adjuntó', 'fotos no se adjuntaron')}. Avisa a prevención de riesgos si son importantes para el caso.`}
                    />
                )}

                {eliminado && (
                    <div className="alert alert-warning" role="status">
                        <div>
                            Este caso está en la papelera desde el {new Date(eliminado.en).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: 'numeric', month: 'long', year: 'numeric' })} y es de solo lectura.
                            {incidente.motivoEliminacion ? ` Motivo: ${incidente.motivoEliminacion}` : ''}
                        </div>
                    </div>
                )}

                {!eliminado && <section className="inc-ficha-sigue" aria-label="Qué sigue">
                    <span className="inc-ficha-sigue-icono"><FiArrowRight size={16} /></span>
                    <div>
                        <div className="inc-ficha-label">Qué sigue</div>
                        <p>{anonimizado ? siguiente.detalle : rechazado ? 'Se revisó el reporte y se determinó que no corresponde.' : QUE_SIGUE[clase][siguiente.paso]}</p>
                        {clase === 'hallazgo' && siguiente.paso === 'cerrar' && plazoLegible(incidente.gobernanza?.plazoRespuestaISO) && (
                            <p className="inc-ficha-sigue-nota">Plazo para corregirlo: {plazoLegible(incidente.gobernanza?.plazoRespuestaISO)}.</p>
                        )}
                        {siguiente.permiso && (meToca
                            ? <p className="inc-ficha-sigue-turno">Te toca: {siguiente.titulo}. {siguiente.detalle}</p>
                            : verPapeles && <p className="inc-ficha-sigue-nota">Le toca a {QUIEN_HACE[siguiente.permiso] ?? 'otra persona'}: {siguiente.titulo.charAt(0).toLowerCase()}{siguiente.titulo.slice(1)}.</p>)}
                        {comentarioCierre && <p className="inc-ficha-sigue-nota">{rechazado ? 'Motivo del rechazo' : 'Comentario de cierre'}: {comentarioCierre}</p>}
                    </div>
                </section>}

                <section className="inc-ficha-card">
                    <div className="inc-ficha-cabecera">
                        <span className={`badge ${etapa === 'cerrado' ? 'badge-neutral' : etapa === 'en_curso' ? 'badge-secondary' : 'badge-accent'}`}>
                            <IconoEtapa etapa={etapa} /> {rechazado ? 'Rechazado' : ETIQUETA_ETAPA[clase][etapa]}
                        </span>
                        <span className="badge badge-neutral">{ETIQUETA_TIPO[incidente.tipo] || incidente.tipo}</span>
                        {incidente.reclasificacion && (
                            <span className="badge badge-neutral">
                                Reclasificado desde {((ETIQUETA_TIPO as Record<string, string>)[incidente.reclasificacion.tipoOriginal] || incidente.reclasificacion.tipoOriginal).toLowerCase()}
                            </span>
                        )}
                        {clase === 'incidente' && incidente.gravedad && incidente.gravedad !== 'leve' && (
                            <span className={`badge ${incidente.gravedad === 'fatal' ? 'inc-ficha-badge-critico' : 'inc-ficha-badge-alerta'}`}>
                                {incidente.gravedad === 'fatal' ? 'Fatal' : 'Grave'}
                            </span>
                        )}
                    </div>

                    <dl className="inc-ficha-datos">
                        <div>
                            <dt className="inc-ficha-label">Fecha y hora</dt>
                            <dd>{fechaHora(incidente)}</dd>
                        </div>
                        <div>
                            <dt className="inc-ficha-label">Obra</dt>
                            <dd>{obra?.nombre || 'Sin obra'}</dd>
                        </div>
                        {incidente.etapaConstructiva && (
                            <div>
                                <dt className="inc-ficha-label">Etapa constructiva</dt>
                                <dd>{incidente.etapaConstructiva}</dd>
                            </div>
                        )}
                        {mostrarAfectado && (
                            <div>
                                <dt className="inc-ficha-label">Trabajador afectado</dt>
                                <dd>{afectado ? `${afectado}${cargoAfectado ? ` · ${cargoAfectado}` : ''}` : 'Sin registrar'}</dd>
                            </div>
                        )}
                    </dl>

                    <div>
                        <div className="inc-ficha-label">Descripción</div>
                        <p className="inc-ficha-texto">{incidente.descripcion || 'Sin descripción registrada.'}</p>
                    </div>

                    {eliminado && (incidente.cierre?.comentario || comentarioCierre) && (
                        <div>
                            <div className="inc-ficha-label">
                                {rechazado ? 'Rechazo' : 'Cierre'}{incidente.cierre?.cerradoEn ? ` · ${new Date(incidente.cierre.cerradoEn).toLocaleDateString('es-CL', { timeZone: 'America/Santiago' })}` : ''}
                            </div>
                            <p className="inc-ficha-texto">{incidente.cierre?.comentario || comentarioCierre}</p>
                        </div>
                    )}

                    <div>
                        <div className="inc-ficha-label">Medidas inmediatas</div>
                        {incidente.medidasInmediatas
                            ? <p className="inc-ficha-texto">{incidente.medidasInmediatas}</p>
                            : <p className="inc-ficha-texto inc-ficha-vacio">No se registraron medidas inmediatas.</p>}
                    </div>

                    <div>
                        <div className="inc-ficha-label">
                            Fotos{fotos.length > 0 ? ` · ${plural(fotos.length, 'archivo', 'archivos')}` : ''}
                        </div>
                        {fotos.length === 0 ? (
                            <p className="inc-ficha-texto inc-ficha-vacio">Sin fotos adjuntas.</p>
                        ) : (
                            <div className="inc-ficha-fotos">
                                {fotos.map((foto, i) => (
                                    foto.url ? (
                                        <a key={foto.key} href={foto.url} target="_blank" rel="noopener noreferrer" className="inc-ficha-foto" title="Ver foto">
                                            <img src={foto.url} alt={`Foto ${i + 1} del reporte`} loading="lazy" />
                                        </a>
                                    ) : (
                                        <div key={foto.key} className="inc-ficha-foto inc-ficha-foto-vacia" title="Foto no disponible">
                                            <FiImage size={22} />
                                        </div>
                                    )
                                ))}
                            </div>
                        )}
                        {puedeAgregarFotos && <AgregarFotosAlCaso incidente={incidente} onCambio={recargar} />}
                    </div>
                </section>

                {verPapeles && puedeClasificar && !cerrado && !soloLectura && (
                    <ClasificacionDelCaso key={`clasificacion-${incidente.updatedAt}`} incidente={incidente} onCambio={recargar} />
                )}

                {verPapeles && !anonimizado && <PapelesDelCaso incidente={incidente} puedeSubir={puedeSubirPapeles && !eliminado} onCambio={recargar} />}

                {verPapeles && <MedidasAnteriores incidente={incidente} />}

                {verPapeles && !soloLectura && puedeClasificar && (cerrado || siguiente.paso !== 'clasificar') && (
                    <CierreDelCaso key={`cierre-${incidente.updatedAt}`} incidente={incidente} cerrado={cerrado} onCambio={recargar} />
                )}

                {verPapeles && !soloLectura && puedeClasificar && !cerrado && clase === 'hallazgo' && !tieneHistoriaDeIncidente(incidente) && (
                    <RechazarHallazgo key={`rechazar-${incidente.updatedAt}`} avisa={incidente.reportadoPor !== user?.personaId} incidente={incidente} onCambio={recargar} />
                )}

                {verPapeles && !soloLectura && puedeClasificar && !cerrado && clase === 'incidente' && (
                    <ReclasificarComoHallazgo key={`reclasificar-${incidente.updatedAt}`} incidente={incidente} onCambio={recargar} />
                )}

                {verPapeles && !soloLectura && hasPermission(PERMISSIONS.INCIDENTES_ELIMINAR) && <EliminarCaso incidente={incidente} />}
            </div>
        </div>
    );
}
