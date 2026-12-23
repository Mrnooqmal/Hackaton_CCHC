import { useMemo, useState } from 'react';
import { mensajeDeError, obrasApi, uploadsApi } from '../../api/client';
import type { TenantCargo } from '../../api/tenants.api';
import type { Ds44KitItem } from '../../utils/ds44';
import { plural } from '../../utils/plural';
import { Ver } from './Renglon';

// Las dos se guardan completas en la obra. El servidor adjunta la plantilla a quien
// tenga el cargo y no genera lo marcado 'no_aplica'.
type Plantilla = { fileKey: string; nombre: string; tipo?: string; subidoEn?: string };
export type PlantillasObra = Record<string, Record<string, Plantilla>>;
export type AplicabilidadObra = Record<string, Record<string, string>>;
type Cambios = { plantillasOnboarding?: PlantillasObra; aplicabilidadKit?: AplicabilidadObra };

const deLaObra = (item: Ds44KitItem) => item.alcancePlantilla === 'obra';

/** Qué recibe cada cargo al entrar a esta obra: lo que no aplica se desmarca y lo propio de la obra se sube. */
export default function OnboardingObra({ obraId, tenantId, cargos, plantillas = {}, aplicabilidad = {}, puedeEditar, onGuardado }: {
    obraId: string;
    tenantId?: string;
    cargos: TenantCargo[];
    plantillas?: PlantillasObra;
    aplicabilidad?: AplicabilidadObra;
    puedeEditar: boolean;
    onGuardado: (cambios: Cambios) => void;
}) {
    const [elegido, setElegido] = useState<string | null>(null);
    const [ocupado, setOcupado] = useState<string | null>(null);
    const [error, setError] = useState('');

    const aplica = (cargo: string, key: string) => aplicabilidad[cargo]?.[key] !== 'no_aplica';
    const sinSubir = (c: TenantCargo) => c.kit.filter((it) => deLaObra(it) && aplica(c.codigo, it.key) && !plantillas[c.codigo]?.[it.key]).length;

    // Los cargos heredados solo entran si piden algo propio de la obra. Eso va primero.
    const filas = useMemo(() => cargos
        .map((c) => ({ ...c, kit: (c.kit || []).filter((it) => !c.legacy || deLaObra(it)) }))
        .filter((c) => c.kit.length > 0)
        .map((c) => ({ ...c, kit: [...c.kit].sort((a, b) => Number(deLaObra(b)) - Number(deLaObra(a))) })), [cargos]);

    const cargo = filas.find((c) => c.codigo === elegido) || filas.find((c) => sinSubir(c) > 0) || filas[0];
    if (!cargo) return <p className="pm-aviso">Ningún cargo tiene documentos definidos. Se definen en Onboarding por cargo.</p>;

    const guardar = async (id: string, armar: () => Promise<Cambios>) => {
        setElegido(cargo.codigo);
        setOcupado(id);
        setError('');
        try {
            const cambios = await armar();
            const res = await obrasApi.update(obraId, cambios);
            if (!res.success) throw new Error(res.error || 'No se pudo guardar el cambio.');
            onGuardado(cambios);
            const asignacion = res.data?.asignacion;
            if (asignacion?.error || asignacion?.pendientes) {
                setError('La plantilla se guardó, pero no se pudo asignar a todas las personas. Vuelve a subirla para reintentar.');
            }
        } catch (e) {
            setError(mensajeDeError(e, 'No se pudo guardar el cambio. Revisa tu conexión e inténtalo de nuevo.'));
        } finally {
            setOcupado(null);
        }
    };

    const alternar = (item: Ds44KitItem) => guardar(item.key, async () => ({
        aplicabilidadKit: { ...aplicabilidad, [cargo.codigo]: { ...aplicabilidad[cargo.codigo], [item.key]: aplica(cargo.codigo, item.key) ? 'no_aplica' : 'aplica' } },
    }));

    const subir = (item: Ds44KitItem, archivo: File) => guardar(`subir:${item.key}`, async () => {
        const res = await uploadsApi.uploadFile(archivo, 'plantilla-obra', obraId, tenantId);
        if (!res.success || !res.data) throw new Error(res.error || 'No se pudo subir la plantilla.');
        const { url, nombre, tipo, subidoEn } = res.data;
        const nueva: Plantilla = { fileKey: url, nombre, tipo, subidoEn: subidoEn || new Date().toISOString() };
        return { plantillasOnboarding: { ...plantillas, [cargo.codigo]: { ...plantillas[cargo.codigo], [item.key]: nueva } } };
    });

    const quitar = (item: Ds44KitItem) => {
        if (!window.confirm(`¿Quitar la plantilla de «${item.titulo}»? Quien entre a la obra con este cargo dejará de recibirla.`)) return;
        void guardar(item.key, async () => {
            const resto = { ...plantillas[cargo.codigo] };
            delete resto[item.key];
            return { plantillasOnboarding: { ...plantillas, [cargo.codigo]: resto } };
        });
    };

    const ver = async (fileKey: string) => {
        setError('');
        try {
            const res = await uploadsApi.getDownloadUrl(fileKey);
            if (!res.success || !res.data?.downloadUrl) throw new Error(res.error);
            window.open(res.data.downloadUrl, '_blank');
        } catch { setError('No se pudo abrir la plantilla. Inténtalo de nuevo.'); }
    };

    const reciben = cargo.kit.filter((it) => aplica(cargo.codigo, it.key)).length;
    const faltan = sinSubir(cargo);

    return (
        <>
            <div className="ob-filtros" role="group" aria-label="Cargo">
                {filas.map((c) => {
                    const n = sinSubir(c);
                    return (
                        <button key={c.codigo} type="button" className="ob-filtro" aria-pressed={c.codigo === cargo.codigo}
                            onClick={() => { setElegido(c.codigo); setError(''); }}>
                            {c.label}{n > 0 && <span className="ob-filtro__n pm-falta" title={plural(n, 'plantilla por subir', 'plantillas por subir')}>{n}</span>}
                        </button>
                    );
                })}
            </div>
            <div className="pm-resumen pm-resumen--cargo">
                <p>
                    Recibe {reciben} de {plural(cargo.kit.length, 'documento', 'documentos')}
                    {faltan > 0 && <>. <span className="pm-falta">{faltan === 1 ? 'Falta subir 1 plantilla' : `Falta subir ${faltan} plantillas`}</span></>}
                </p>
                {puedeEditar && !cargo.legacy && <small>Desmarca lo que no aplica en esta obra según la MIPER. Rige para quienes se asignen desde ahora.</small>}
                {error && <small className="pm-falta" role="alert">{error}</small>}
            </div>
            <ul className="pm-lista pm-kit">
                {cargo.kit.map((item) => {
                    const va = aplica(cargo.codigo, item.key);
                    const actual = plantillas[cargo.codigo]?.[item.key];
                    const propia = deLaObra(item) && va;
                    const referencia = [item.codigoEbco, item.articulo].filter(Boolean).join(' · ');
                    const id = `kit-${cargo.codigo}-${item.key}`;
                    return (
                        <li key={item.key} className={`pm-fila pm-fila--compacta${va ? '' : ' pm-fila--fuera'}`}>
                            <input id={id} type="checkbox" className="checkbox-input" checked={va} disabled={!puedeEditar || cargo.legacy || !!ocupado} onChange={() => alternar(item)} />
                            <div className="pm-texto">
                                <label htmlFor={id} className="pm-titulo">{item.titulo}</label>
                                <span className="pm-dato">
                                    {!va ? 'No aplica en esta obra' : (
                                        <>
                                            {propia && <><span className={actual ? undefined : 'pm-falta'}>{actual ? actual.nombre : 'Falta la plantilla de esta obra'}</span>{referencia && ' · '}</>}
                                            {referencia}
                                            {item.bloqueante && `${referencia || propia ? ' · ' : ''}Necesario para entrar a terreno`}
                                        </>
                                    )}
                                </span>
                            </div>
                            {propia && (
                                <div className="pm-acciones">
                                    {actual && <Ver que={`plantilla de ${item.titulo}`} onClick={() => ver(actual.fileKey)} />}
                                    {puedeEditar && actual && (
                                        <button type="button" className="pm-ver pm-ver--quieto" aria-label={`Quitar plantilla de ${item.titulo}`} disabled={!!ocupado} onClick={() => quitar(item)}>Quitar</button>
                                    )}
                                    {puedeEditar && (
                                        <label className="ob-btn pm-subir">
                                            {ocupado === `subir:${item.key}` ? 'Subiendo…' : actual ? 'Reemplazar' : 'Subir'}
                                            <input type="file" aria-label={`${actual ? 'Reemplazar' : 'Subir'} plantilla de ${item.titulo}`} disabled={!!ocupado}
                                                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void subir(item, f); }} />
                                        </label>
                                    )}
                                </div>
                            )}
                        </li>
                    );
                })}
            </ul>
        </>
    );
}
