import { validarRecorridos, type Contexto } from '../../../Frontend/src/ayuda/validacion.ts';
import type { DefinicionRecorrido } from '../../../Frontend/src/ayuda/tipos.ts';

export interface PaginaManual {
    readonly pagina: string;
    readonly pendienteNormativa: boolean;
}

export interface Catalogo {
    readonly pantallas: Readonly<Record<string, { readonly ruta: string | null; readonly descripcion: string; readonly manual?: string; readonly requiereObra?: boolean }>>;
    readonly anclas: Readonly<Record<string, Readonly<Record<string, string>>>>;
    readonly permisos: readonly string[];
    readonly manual: readonly PaginaManual[];
    readonly recorridos: readonly DefinicionRecorrido[];
    readonly huellas: Readonly<Record<string, { readonly version: number; readonly borrador?: boolean }>>;
    readonly vistaPrevia: Readonly<Record<string, string>>;
}

export interface PasoForm {
    ancla: string;
    soloSiNoSeVe: string;
    accion: string;
    posicion: string;
    titulo: string;
    descripcion: string;
    manual: string;
}

export interface Formulario {
    id: string;
    tipo: string;
    pantalla: string;
    todos: string[];
    alguno: string[];
    ninguno: string[];
    ambito: string;
    version: number;
    reiniciarAlPublicar: boolean;
    vigenciaDesde: string;
    vigenciaHasta: string;
    estado: string;
    titulo: string;
    manual: string;
    pasos: PasoForm[];
}

export const pasoVacio = (): PasoForm => ({
    ancla: '', soloSiNoSeVe: '', accion: '', posicion: '', titulo: '', descripcion: '', manual: '',
});

export const formularioNuevo = (): Formulario => ({
    id: '',
    tipo: 'opcional',
    pantalla: '',
    todos: [],
    alguno: [],
    ninguno: [],
    ambito: 'cualquiera',
    version: 1,
    reiniciarAlPublicar: false,
    vigenciaDesde: '',
    vigenciaHasta: '',
    estado: 'borrador',
    titulo: '',
    manual: '',
    pasos: [pasoVacio()],
});

export function deDefinicion(def: DefinicionRecorrido): Formulario {
    return {
        id: def.id,
        tipo: def.tipo,
        pantalla: def.pantalla,
        todos: [...(def.visibleSi.todos ?? [])],
        alguno: [...(def.visibleSi.alguno ?? [])],
        ninguno: [...(def.visibleSi.ninguno ?? [])],
        ambito: def.ambito,
        version: def.version,
        reiniciarAlPublicar: def.reiniciarAlPublicar,
        vigenciaDesde: def.vigenciaDesde ?? '',
        vigenciaHasta: def.vigenciaHasta ?? '',
        estado: def.estado,
        titulo: def.titulo.es,
        manual: def.manual ?? '',
        pasos: def.pasos.map((p) => ({
            ancla: p.ancla ?? '',
            soloSiNoSeVe: p.soloSiNoSeVe ?? '',
            accion: p.accion ?? '',
            posicion: p.posicion ?? '',
            titulo: p.titulo.es,
            descripcion: p.descripcion.es,
            manual: p.manual ?? '',
        })),
    };
}

const opcional = <K extends string>(k: K, v: string) => (v ? { [k]: v } : {}) as Partial<Record<K, string>>;
const permisos = <K extends string>(k: K, v: string[]) => (v.length ? { [k]: v } : {}) as Partial<Record<K, string[]>>;

export function aDefinicion(f: Formulario): DefinicionRecorrido {
    return {
        id: f.id,
        tipo: f.tipo,
        pantalla: f.pantalla,
        visibleSi: { ...permisos('todos', f.todos), ...permisos('alguno', f.alguno), ...permisos('ninguno', f.ninguno) },
        ambito: f.ambito,
        version: f.version,
        reiniciarAlPublicar: f.reiniciarAlPublicar,
        ...opcional('vigenciaDesde', f.vigenciaDesde),
        ...opcional('vigenciaHasta', f.vigenciaHasta),
        estado: f.estado,
        titulo: { es: f.titulo },
        ...opcional('manual', f.manual),
        pasos: f.pasos.map((p) => ({
            ...opcional('ancla', p.ancla),
            ...opcional('soloSiNoSeVe', p.soloSiNoSeVe),
            ...opcional('accion', p.accion),
            ...opcional('posicion', p.posicion),
            titulo: { es: p.titulo },
            descripcion: { es: p.descripcion },
            ...opcional('manual', p.manual),
        })),
    } as unknown as DefinicionRecorrido;
}

export const paginasPublicadas = (c: Catalogo) => c.manual.filter((m) => !m.pendienteNormativa).map((m) => m.pagina);

export const todasLasAnclas = (c: Catalogo) =>
    Object.entries(c.anclas).flatMap(([p, as]) => Object.keys(as).map((a) => `${p}.${a}`));

export function contexto(c: Catalogo): Contexto {
    return {
        pantallas: c.pantallas,
        anclas: new Set(todasLasAnclas(c)),
        permisos: new Set(c.permisos),
        manual: new Set(paginasPublicadas(c)),
    };
}

const canonico = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canonico).join(',')}]`
    : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico((v as Record<string, unknown>)[k])}`).join(',')}}`
        : JSON.stringify(v));

const sinVersion = (d: DefinicionRecorrido) => {
    const { version: _version, ...resto } = d;
    return canonico(resto);
};

export const cambioElContenido = (a: DefinicionRecorrido, b: DefinicionRecorrido) => sinVersion(a) !== sinVersion(b);

export interface RevisionVersion {
    readonly error: string | null;
    readonly sugerida: number | null;
}

export function revisarVersion(def: DefinicionRecorrido, originalId: string | null, c: Catalogo): RevisionVersion {
    if (!originalId) return { error: null, sugerida: null };
    const original = c.recorridos.find((r) => r.id === originalId);
    const guardada = c.huellas[originalId];
    if (!original || !guardada) return { error: null, sugerida: null };
    if (def.version < guardada.version) {
        return { error: `La versión bajó de ${guardada.version} a ${def.version}.`, sugerida: guardada.version };
    }
    if (def.version === guardada.version && !guardada.borrador && cambioElContenido(def, original)) {
        return { error: `El recorrido ya está publicado y cambió su contenido: sube la versión a ${guardada.version + 1}.`, sugerida: guardada.version + 1 };
    }
    return { error: null, sugerida: null };
}

export interface Revision {
    readonly errores: string[];
    readonly avisos: string[];
}

export function validar(f: Formulario, originalId: string | null, c: Catalogo): Revision {
    const ctx = contexto(c);
    const otros = c.recorridos.filter((r) => r.id !== originalId);
    const base = new Set(validarRecorridos(otros, ctx));
    const def = aDefinicion(f);
    const errores = validarRecorridos([...otros, def], ctx).filter((e) => !base.has(e));
    const version = revisarVersion(def, originalId, c);
    if (version.error) errores.push(version.error);

    const avisos: string[] = [];
    if (originalId && f.id !== originalId) {
        avisos.push(`Cambiaste el id de "${originalId}" a "${f.id}". El avance de cada persona se guarda con el id: quien ya lo vio lo verá como nuevo, y el bloque reemplaza al de "${originalId}".`);
    }
    if (!originalId && f.estado === 'publicado') {
        avisos.push('Un recorrido nuevo empieza en borrador: se revisa en dev con la vista previa y se publica después.');
    }
    return { errores, avisos };
}

const cadena = (s: string) => `'${s
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')}'`;

const lista = (xs: readonly string[]) => `[${xs.map(cadena).join(', ')}]`;

function visible(v: DefinicionRecorrido['visibleSi']) {
    const partes = (['todos', 'alguno', 'ninguno'] as const)
        .filter((k) => v[k] !== undefined)
        .map((k) => `${k}: ${lista(v[k] ?? [])}`);
    return partes.length ? `{ ${partes.join(', ')} }` : '{}';
}

export function aTexto(def: DefinicionRecorrido): string {
    const l: string[] = [];
    const sangria = (n: number, s: string) => l.push(`${' '.repeat(n * 4)}${s}`);
    sangria(1, '{');
    sangria(2, `id: ${cadena(def.id)},`);
    sangria(2, `tipo: ${cadena(def.tipo)},`);
    sangria(2, `pantalla: ${cadena(def.pantalla)},`);
    sangria(2, `visibleSi: ${visible(def.visibleSi)},`);
    sangria(2, `ambito: ${cadena(def.ambito)},`);
    sangria(2, `version: ${def.version},`);
    sangria(2, `reiniciarAlPublicar: ${def.reiniciarAlPublicar},`);
    if (def.vigenciaDesde !== undefined) sangria(2, `vigenciaDesde: ${cadena(def.vigenciaDesde)},`);
    if (def.vigenciaHasta !== undefined) sangria(2, `vigenciaHasta: ${cadena(def.vigenciaHasta)},`);
    sangria(2, `estado: ${cadena(def.estado)},`);
    sangria(2, `titulo: t(${cadena(def.titulo.es)}),`);
    if (def.manual !== undefined) sangria(2, `manual: ${cadena(def.manual)},`);
    sangria(2, 'pasos: [');
    for (const p of def.pasos) {
        sangria(3, '{');
        if (p.ancla !== undefined) sangria(4, `ancla: ${cadena(p.ancla)},`);
        if (p.soloSiNoSeVe !== undefined) sangria(4, `soloSiNoSeVe: ${cadena(p.soloSiNoSeVe)},`);
        if (p.accion !== undefined) sangria(4, `accion: ${cadena(p.accion)},`);
        if (p.posicion !== undefined) sangria(4, `posicion: ${cadena(p.posicion)},`);
        sangria(4, `titulo: t(${cadena(p.titulo.es)}),`);
        sangria(4, `descripcion: t(${cadena(p.descripcion.es)}),`);
        if (p.manual !== undefined) sangria(4, `manual: ${cadena(p.manual)},`);
        sangria(3, '},');
    }
    sangria(2, '],');
    sangria(1, '},');
    return `${l.join('\n')}\n`;
}

export const rutaVistaPrevia = (def: DefinicionRecorrido, c: Catalogo) =>
    c.vistaPrevia[def.pantalla]?.replace('{id}', def.id) ?? null;

export const nombreArchivo = (def: DefinicionRecorrido) => `recorrido-${def.id || 'nuevo'}.ts`;
