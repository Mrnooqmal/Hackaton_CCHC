import { useMemo, useState } from 'react';
import datos from '../generado/catalogo-recorridos.json';
import {
    ACCIONES_PASO, AMBITOS, ESTADOS_RECORRIDO, LIMITES, POSICIONES, TIPOS_RECORRIDO,
} from '../../../Frontend/src/ayuda/tipos.ts';
import { TEXTOS } from '../../../Frontend/src/ayuda/textos.ts';
import {
    aDefinicion, aTexto, deDefinicion, formularioNuevo, nombreArchivo, paginasPublicadas, pasoVacio,
    revisarVersion, rutaVistaPrevia, validar,
    type Catalogo, type Formulario, type PasoForm,
} from '../recorridos/modelo';
import { Chip } from '../ui';

const CATALOGO = datos as unknown as Catalogo;

const AYUDA_TIPO: Record<string, string> = {
    obligatorio: 'Se lanza solo la primera vez en su pantalla.',
    opcional: 'Solo se abre desde el menú de ayuda.',
    anuncio: 'Aviso de novedad, centrado, sin resaltar nada. Necesita vigencia hasta.',
};

const AYUDA_ESTADO: Record<string, string> = {
    borrador: 'Solo existe en dev, para revisarlo con la vista previa. El build de prod lo quita.',
    publicado: 'Lo ven las personas que cumplen la visibilidad, dentro de su vigencia.',
    inactivo: 'Sirve para retirar un recorrido sin borrarlo: nadie lo ve, y se conservan su definición y el avance de cada persona.',
};

const AYUDA_AMBITO: Record<string, string> = {
    obra: 'Dentro de una obra.',
    empresa: 'En la vista de empresa.',
    cualquiera: 'En ambas.',
};

const TONO_ESTADO: Record<string, 'bien' | 'aviso' | 'nose'> = { publicado: 'bien', borrador: 'aviso', inactivo: 'nose' };

const VISIBILIDAD = [
    { clave: 'todos', texto: 'Tiene todos estos permisos' },
    { clave: 'alguno', texto: 'Tiene al menos uno' },
    { clave: 'ninguno', texto: 'No tiene ninguno' },
] as const;

const pantallasConRuta = Object.entries(CATALOGO.pantallas).filter(([, p]) => p.ruta !== null);
const descripcionAncla = (clave: string) => {
    const i = clave.indexOf('.');
    return CATALOGO.anclas[clave.slice(0, i)]?.[clave.slice(i + 1)] ?? null;
};

function Contador({ texto, max }: { texto: string; max: number }) {
    const n = texto.trim().length;
    return <small className={`cs-rec-contador${n > max ? ' excede' : ''}`}>{n}/{max}</small>;
}

function Lista({ alEditar }: { alEditar: (id: string | null) => void }) {
    return (
        <>
            <div className="cs-rec-encabezado">
                <div>
                    <h1 className="cs-titulo">Recorridos guiados</h1>
                    <p className="cs-sub">
                        El editor no guarda nada: genera el bloque de la definición para agregarlo a
                        Frontend/src/ayuda/recorridos.ts en un PR. Pantallas, anclas y permisos salen del registro real del frontend.
                    </p>
                </div>
                <button type="button" className="cs-boton" onClick={() => alEditar(null)}>Nuevo recorrido</button>
            </div>
            <div className="cs-tarjeta">
                <table>
                    <thead>
                        <tr><th>Recorrido</th><th>Pantalla</th><th>Tipo</th><th>Estado</th><th>Versión</th><th>Pasos</th><th /></tr>
                    </thead>
                    <tbody>
                        {CATALOGO.recorridos.map((r) => (
                            <tr key={r.id}>
                                <td><b>{r.titulo.es}</b><br /><code>{r.id}</code></td>
                                <td>{CATALOGO.pantallas[r.pantalla]?.descripcion ?? r.pantalla}</td>
                                <td>{r.tipo}</td>
                                <td><Chip estado={TONO_ESTADO[r.estado] ?? 'nose'} texto={r.estado} /></td>
                                <td>{r.version}</td>
                                <td>{r.pasos.length}</td>
                                <td><button type="button" className="cs-enlace" onClick={() => alEditar(r.id)}>Editar</button></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </>
    );
}

function Permisos({ valor, alCambiar }: { valor: string[]; alCambiar: (v: string[]) => void }) {
    return (
        <div className="cs-rec-permisos">
            {valor.map((p) => (
                <span key={p} className="cs-rec-ficha">
                    {p}
                    <button type="button" aria-label={`Quitar ${p}`} onClick={() => alCambiar(valor.filter((x) => x !== p))}>×</button>
                </span>
            ))}
            <select value="" onChange={(e) => e.target.value && alCambiar([...valor, e.target.value])} aria-label="Agregar permiso">
                <option value="">Agregar permiso…</option>
                {CATALOGO.permisos.filter((p) => !valor.includes(p)).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
        </div>
    );
}

function OpcionesAncla({ pantalla, accion }: { pantalla: string; accion: string }) {
    const grupos = accion === 'abrir_ayuda' ? ['menu-ayuda'] : [pantalla, 'global'];
    return (
        <>
            {grupos.filter((g) => CATALOGO.anclas[g]).map((g) => (
                <optgroup key={g} label={CATALOGO.pantallas[g]?.descripcion ?? g}>
                    {Object.entries(CATALOGO.anclas[g]).map(([a, d]) => (
                        <option key={a} value={`${g}.${a}`}>{`${g}.${a}: ${d}`}</option>
                    ))}
                </optgroup>
            ))}
        </>
    );
}

function EditorPaso({ paso, i, total, f, alCambiar, alMover, alQuitar }: {
    paso: PasoForm; i: number; total: number; f: Formulario;
    alCambiar: (p: PasoForm) => void; alMover: (d: -1 | 1) => void; alQuitar: () => void;
}) {
    const set = <K extends keyof PasoForm>(k: K, v: PasoForm[K]) => alCambiar({ ...paso, [k]: v });
    const anuncio = f.tipo === 'anuncio';
    return (
        <fieldset className="cs-rec-paso">
            <legend>Paso {i + 1}</legend>
            <div className="cs-rec-paso-acciones">
                <button type="button" className="cs-enlace" disabled={i === 0} onClick={() => alMover(-1)}>Subir</button>
                <button type="button" className="cs-enlace" disabled={i === total - 1} onClick={() => alMover(1)}>Bajar</button>
                <button type="button" className="cs-enlace" disabled={total === 1} onClick={alQuitar}>Quitar</button>
            </div>
            <div className="cs-rec-campos">
                <label>
                    Ancla
                    <select value={paso.ancla} onChange={(e) => set('ancla', e.target.value)}>
                        <option value="">Sin ancla: el globo va centrado</option>
                        <OpcionesAncla pantalla={f.pantalla} accion={paso.accion} />
                    </select>
                    {anuncio && <small>Un anuncio no resalta elementos: deja el paso sin ancla.</small>}
                </label>
                <label>
                    Posición del globo
                    <select value={paso.posicion} onChange={(e) => set('posicion', e.target.value)}>
                        <option value="">Sin indicar (auto)</option>
                        {POSICIONES.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                </label>
                <label>
                    Acción antes de resaltar
                    <select value={paso.accion} onChange={(e) => set('accion', e.target.value)}>
                        <option value="">Ninguna</option>
                        {ACCIONES_PASO.map((a) => <option key={a} value={a}>{a}</option>)}
                    </select>
                    <small>abrir_ayuda abre el menú de ayuda y usa sus anclas.</small>
                </label>
                <label>
                    Solo si no se ve
                    <select value={paso.soloSiNoSeVe} onChange={(e) => set('soloSiNoSeVe', e.target.value)}>
                        <option value="">Siempre</option>
                        <OpcionesAncla pantalla={f.pantalla} accion="" />
                    </select>
                    <small>Para pasos que solo hacen falta en el teléfono.</small>
                </label>
                <label className="ancho">
                    <span className="cs-rec-rotulo">Título <Contador texto={paso.titulo} max={LIMITES.LARGO_TITULO} /></span>
                    <input value={paso.titulo} onChange={(e) => set('titulo', e.target.value)} />
                </label>
                <label className="ancho">
                    <span className="cs-rec-rotulo">Texto <Contador texto={paso.descripcion} max={LIMITES.LARGO_DESCRIPCION} /></span>
                    <textarea rows={3} value={paso.descripcion} onChange={(e) => set('descripcion', e.target.value)} />
                </label>
                <label className="ancho">
                    Leer más en el manual
                    <select value={paso.manual} onChange={(e) => set('manual', e.target.value)}>
                        <option value="">Sin enlace</option>
                        {paginasPublicadas(CATALOGO).map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                </label>
            </div>
        </fieldset>
    );
}

function VistaPrevia({ f }: { f: Formulario }) {
    const [i, setI] = useState(0);
    const total = f.pasos.length;
    const n = Math.min(i, total - 1);
    const paso = f.pasos[n];
    const esFinal = n === total - 1;
    const esAnuncio = f.tipo === 'anuncio';
    const ancla = paso.ancla ? descripcionAncla(paso.ancla) : null;
    return (
        <section className="cs-tarjeta cs-rec-previa">
            <h2>Vista previa</h2>
            <p className="cs-rec-objetivo">
                {paso.ancla
                    ? <>Resalta <code>{paso.ancla}</code>{ancla ? `: ${ancla}` : ''}. Globo {paso.posicion || 'auto'}.</>
                    : <>Sin ancla: globo centrado.</>}
                {paso.soloSiNoSeVe && <> Se muestra solo si <code>{paso.soloSiNoSeVe}</code> no está a la vista.</>}
                {paso.accion === 'abrir_ayuda' && <> Antes abre el menú de ayuda.</>}
            </p>
            <div className="cs-rec-globo" role="group" aria-label="Globo del paso">
                <div className="cs-rec-globo-cabecera">
                    <h3>{paso.titulo || 'Sin título'}</h3>
                    <span aria-hidden="true">×</span>
                </div>
                <p>{paso.descripcion || 'Sin texto'}</p>
                {paso.manual && <span className="cs-rec-globo-manual">{TEXTOS.leerMas}</span>}
                <div className="cs-rec-globo-pie">
                    {total > 1 ? <small>{TEXTOS.paso(n + 1, total)}</small> : <span />}
                    <div>
                        {!esAnuncio && !esFinal && <button type="button" className="fantasma" onClick={() => setI(total - 1)}>{TEXTOS.omitir}</button>}
                        {n > 0 && <button type="button" className="secundario" onClick={() => setI(n - 1)}>{TEXTOS.anterior}</button>}
                        <button type="button" onClick={() => setI(esFinal ? 0 : n + 1)}>
                            {esFinal ? (esAnuncio ? TEXTOS.entendido : TEXTOS.finalizar) : TEXTOS.siguiente}
                        </button>
                    </div>
                </div>
            </div>
            <ol className="cs-rec-indice">
                {f.pasos.map((p, j) => (
                    <li key={j}>
                        <button type="button" aria-current={j === n ? 'step' : undefined} onClick={() => setI(j)}>
                            {p.titulo || `Paso ${j + 1}`}
                        </button>
                    </li>
                ))}
            </ol>
        </section>
    );
}

function Salida({ f, originalId, errores }: { f: Formulario; originalId: string | null; errores: number }) {
    const def = aDefinicion(f);
    const texto = aTexto(def);
    const [copiado, setCopiado] = useState(false);
    const previa = rutaVistaPrevia(def, CATALOGO);
    const copiar = async () => {
        await navigator.clipboard.writeText(texto);
        setCopiado(true);
        setTimeout(() => setCopiado(false), 2000);
    };
    const descargar = () => {
        const url = URL.createObjectURL(new Blob([texto], { type: 'text/plain;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = nombreArchivo(def);
        a.click();
        URL.revokeObjectURL(url);
    };
    return (
        <section className="cs-tarjeta cs-rec-salida">
            <h2>Salida</h2>
            {errores > 0 && <p className="cs-rec-alerta">Tiene {errores} error(es): el build del frontend rechazaría este bloque.</p>}
            <pre><code>{texto}</code></pre>
            <div className="cs-acciones">
                <button type="button" className="cs-boton" onClick={copiar}>{copiado ? 'Copiado' : 'Copiar'}</button>
                <button type="button" className="cs-boton" onClick={descargar}>Descargar</button>
            </div>
            <ol className="cs-rec-pasos-pr">
                <li>
                    En una rama nueva desde pruebas, abre <code>Frontend/src/ayuda/recorridos.ts</code> y{' '}
                    {originalId
                        ? <>reemplaza el bloque con <code>id: '{originalId}'</code> por este.</>
                        : <>pega el bloque dentro de <code>RECORRIDOS</code>, en la sección de su tipo.</>}
                </li>
                <li>
                    En <code>Frontend</code>, actualiza las huellas y valida:
                    <pre><code>{'npm run recorridos:huellas\nnpm run recorridos:verificar\nnpm test\nnpm run build'}</code></pre>
                </li>
                <li>
                    Revisa en dev con la vista previa{previa ? <>: <code>{previa}</code></> : '.'}
                    {previa?.includes('/:') && ' Reemplaza los parámetros por una obra o registro de la empresa de prueba.'}
                </li>
                <li>Si una página del manual explica esta tarea, enlázala con <code>[Ver recorrido](recorrido:{def.id || 'id'})</code>.</li>
                <li>Abre el PR contra pruebas.</li>
            </ol>
        </section>
    );
}

function Editor({ originalId, alVolver }: { originalId: string | null; alVolver: () => void }) {
    const original = originalId ? CATALOGO.recorridos.find((r) => r.id === originalId) ?? null : null;
    const [f, setF] = useState<Formulario>(() => (original ? deDefinicion(original) : formularioNuevo()));
    const set = <K extends keyof Formulario>(k: K, v: Formulario[K]) => setF((x) => ({ ...x, [k]: v }));
    const revision = useMemo(() => validar(f, originalId, CATALOGO), [f, originalId]);
    const version = useMemo(() => revisarVersion(aDefinicion(f), originalId, CATALOGO), [f, originalId]);
    const pantalla = CATALOGO.pantallas[f.pantalla];

    const cambiarPaso = (i: number, p: PasoForm) => set('pasos', f.pasos.map((x, j) => (j === i ? p : x)));
    const moverPaso = (i: number, d: -1 | 1) => {
        const pasos = [...f.pasos];
        [pasos[i], pasos[i + d]] = [pasos[i + d], pasos[i]];
        set('pasos', pasos);
    };

    return (
        <>
            <div className="cs-rec-encabezado">
                <div>
                    <button type="button" className="cs-enlace" onClick={alVolver}>Volver a la lista</button>
                    <h1 className="cs-titulo">{original ? `Editar: ${original.titulo.es}` : 'Nuevo recorrido'}</h1>
                </div>
            </div>
            <div className="cs-rec-editor">
                <div className="cs-rec-formulario">
                    <section className="cs-tarjeta">
                        <h2>Recorrido</h2>
                        <div className="cs-rec-campos">
                            <label>
                                Id
                                <input value={f.id} onChange={(e) => set('id', e.target.value)} placeholder="mis-firmas-intro" />
                                <small>Minúsculas, dígitos y guiones. El avance de cada persona se guarda con él.</small>
                            </label>
                            <label>
                                Pantalla
                                <select value={f.pantalla} onChange={(e) => set('pantalla', e.target.value)}>
                                    <option value="">Elige una pantalla</option>
                                    {pantallasConRuta.map(([k, p]) => <option key={k} value={k}>{`${p.descripcion} (${p.ruta})`}</option>)}
                                </select>
                                {pantalla?.requiereObra && <small>Esta pantalla solo muestra su contenido dentro de una obra.</small>}
                            </label>
                            <label>
                                Tipo
                                <select value={f.tipo} onChange={(e) => set('tipo', e.target.value)}>
                                    {TIPOS_RECORRIDO.map((t) => <option key={t} value={t}>{t}</option>)}
                                </select>
                                <small>{AYUDA_TIPO[f.tipo]}</small>
                            </label>
                            <label>
                                Estado
                                <select value={f.estado} onChange={(e) => set('estado', e.target.value)}>
                                    {ESTADOS_RECORRIDO.map((t) => <option key={t} value={t}>{t}</option>)}
                                </select>
                                <small>{AYUDA_ESTADO[f.estado]}</small>
                            </label>
                            <label className="ancho">
                                <span className="cs-rec-rotulo">Título <Contador texto={f.titulo} max={LIMITES.LARGO_TITULO} /></span>
                                <input value={f.titulo} onChange={(e) => set('titulo', e.target.value)} />
                            </label>
                            <label>
                                Página del manual
                                <select value={f.manual} onChange={(e) => set('manual', e.target.value)}>
                                    <option value="">Sin página</option>
                                    {paginasPublicadas(CATALOGO).map((m) => <option key={m} value={m}>{m}</option>)}
                                </select>
                            </label>
                            <label>
                                Versión
                                <input type="number" min={1} max={LIMITES.VERSION_MAX} value={f.version} onChange={(e) => set('version', Number(e.target.value))} />
                                {version.sugerida !== null && version.sugerida !== f.version && (
                                    <button type="button" className="cs-enlace" onClick={() => set('version', version.sugerida ?? f.version)}>
                                        Usar la versión {version.sugerida}
                                    </button>
                                )}
                            </label>
                            <label className="cs-rec-check ancho">
                                <input type="checkbox" checked={f.reiniciarAlPublicar} onChange={(e) => set('reiniciarAlPublicar', e.target.checked)} />
                                Al subir la versión, volver a mostrarlo a quien ya lo vio
                            </label>
                        </div>
                    </section>

                    <section className="cs-tarjeta">
                        <h2>Quién lo ve</h2>
                        <p className="cs-sub">Por permiso, nunca por rol: cada empresa crea sus roles. Sin permisos, lo ven todos.</p>
                        <div className="cs-rec-campos">
                            {VISIBILIDAD.map((v) => (
                                <div key={v.clave} className="ancho">
                                    <span className="cs-rec-etiqueta">{v.texto}</span>
                                    <Permisos valor={f[v.clave]} alCambiar={(x) => set(v.clave, x)} />
                                </div>
                            ))}
                            <label>
                                Ámbito
                                <select value={f.ambito} onChange={(e) => set('ambito', e.target.value)}>
                                    {AMBITOS.map((a) => <option key={a} value={a}>{a}</option>)}
                                </select>
                                <small>{AYUDA_AMBITO[f.ambito]}</small>
                            </label>
                            <div />
                            <label>
                                Vigente desde
                                <input type="date" value={f.vigenciaDesde} onChange={(e) => set('vigenciaDesde', e.target.value)} />
                            </label>
                            <label>
                                Vigente hasta
                                <input type="date" value={f.vigenciaHasta} onChange={(e) => set('vigenciaHasta', e.target.value)} />
                                <small>Hora de Chile, ambas inclusivas.</small>
                            </label>
                        </div>
                    </section>

                    <section className="cs-tarjeta">
                        <h2>Pasos <small>{f.pasos.length}/{LIMITES.PASOS_MAX}</small></h2>
                        {f.pasos.map((p, i) => (
                            <EditorPaso
                                key={i}
                                paso={p}
                                i={i}
                                total={f.pasos.length}
                                f={f}
                                alCambiar={(x) => cambiarPaso(i, x)}
                                alMover={(d) => moverPaso(i, d)}
                                alQuitar={() => set('pasos', f.pasos.filter((_, j) => j !== i))}
                            />
                        ))}
                        <button
                            type="button"
                            className="cs-boton"
                            disabled={f.pasos.length >= LIMITES.PASOS_MAX}
                            onClick={() => set('pasos', [...f.pasos, pasoVacio()])}
                        >
                            Agregar paso
                        </button>
                    </section>
                </div>

                <aside className="cs-rec-lateral">
                    <section className={`cs-tarjeta cs-rec-revision ${revision.errores.length ? 'mal' : 'bien'}`} aria-live="polite">
                        <h2>{revision.errores.length ? `${revision.errores.length} error(es)` : 'Sin errores'}</h2>
                        <p className="cs-sub">Las mismas reglas que valida el build del frontend.</p>
                        {revision.errores.length > 0 && <ul>{revision.errores.map((e) => <li key={e}>{e}</li>)}</ul>}
                        {revision.avisos.length > 0 && <ul className="avisos">{revision.avisos.map((a) => <li key={a}>{a}</li>)}</ul>}
                    </section>
                    <VistaPrevia f={f} />
                    <Salida f={f} originalId={originalId} errores={revision.errores.length} />
                </aside>
            </div>
        </>
    );
}

export default function Recorridos() {
    const [editando, setEditando] = useState<{ id: string | null } | null>(null);
    if (!editando) return <Lista alEditar={(id) => setEditando({ id })} />;
    return <Editor key={editando.id ?? 'nuevo'} originalId={editando.id} alVolver={() => setEditando(null)} />;
}
