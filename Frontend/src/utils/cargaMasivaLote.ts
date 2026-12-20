import type { BulkPreviewRow, BulkCatalogos } from '../api/personas.api';
import { avisoCargoDesconocido } from './ds44';
import { normalizarFechaNacimiento } from './fechaNacimiento';

export type EditableRow = BulkPreviewRow & { incluir: boolean; _origRut: string; _origTenantDup: boolean };

export type CampoLote = 'obra' | 'supervisor' | 'cargo' | 'rol';

export const rutValido = (rut: string): boolean => {
    const clean = (rut || '').replace(/[.\s-]/g, '').toUpperCase();
    if (clean.length < 2) return false;
    const body = clean.slice(0, -1);
    const dv = clean.slice(-1);
    if (!/^\d+$/.test(body)) return false;
    let sum = 0, mul = 2;
    for (let i = body.length - 1; i >= 0; i -= 1) {
        sum += parseInt(body[i], 10) * mul;
        mul = mul === 7 ? 2 : mul + 1;
    }
    const res = 11 - (sum % 11);
    const dvCalc = res === 11 ? '0' : res === 10 ? 'K' : String(res);
    return dv === dvCalc;
};

export const rutKey = (r?: string) => (r || '').replace(/[.-]/g, '').toLowerCase();

const normal = (v?: string) => (v || '').trim().toLowerCase();

export const AVISO_SUPERVISOR_SIN_OBRA = 'Sin obra no se puede armar la cuadrilla: quedará sin supervisor';
export const OMISION_YA_EXISTE = 'Ya existe en la empresa: se omite';
export const omisionRepetida = (fila: number) => `RUT repetido en la planilla (fila ${fila}): se omite`;

export function esRolSupervisor(rol: string | undefined, cat: Pick<BulkCatalogos, 'rolesSupervisor'> | null): boolean {
    const r = normal(rol);
    if (!r) return false;
    const declarados = cat?.rolesSupervisor;
    return declarados ? declarados.some((x) => normal(x) === r) : r === 'supervisor';
}

export const seCarga = (r: Pick<EditableRow, 'incluir' | 'estado'>): boolean => r.incluir && r.estado !== 'error' && r.estado !== 'omitida';

export const seEnvia = (r: Pick<EditableRow, 'incluir' | 'estado'>): boolean => seCarga(r) || r.estado === 'omitida';

export type ResumenRevision = { seCargan: number; conError: number; yaExisten: number; repetidas: number; excluidas: number };

export function resumenRevision(rows: EditableRow[]): ResumenRevision {
    const omitidas = rows.filter((r) => r.estado === 'omitida');
    return {
        seCargan: rows.filter(seCarga).length,
        conError: rows.filter((r) => r.estado === 'error').length,
        yaExisten: omitidas.filter((r) => r.omision === OMISION_YA_EXISTE).length,
        repetidas: omitidas.filter((r) => r.omision !== OMISION_YA_EXISTE).length,
        excluidas: rows.filter((r) => !r.incluir && r.estado !== 'error' && r.estado !== 'omitida').length,
    };
}

const enumerar = (partes: string[]): string =>
    partes.length > 1 ? `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}` : partes.join('');

export const pieDeRevision = ({ conError, yaExisten, repetidas, excluidas }: Omit<ResumenRevision, 'seCargan'>): string => {
    const partes: string[] = [];
    if (conError) partes.push(`${conError} por corregir`);
    if (yaExisten) partes.push(yaExisten === 1 ? '1 que ya existe en la empresa' : `${yaExisten} que ya existen en la empresa`);
    if (repetidas) partes.push(repetidas === 1 ? '1 repetida en la planilla' : `${repetidas} repetidas en la planilla`);
    if (excluidas) partes.push(excluidas === 1 ? '1 excluida por ti' : `${excluidas} excluidas por ti`);
    const fuera = conError + yaExisten + repetidas + excluidas;
    if (!fuera) return 'Ninguna fila queda fuera.';
    return `${fuera === 1 ? 'Queda fuera 1 fila' : `Quedan fuera ${fuera} filas`}: ${enumerar(partes)}.`;
};

export function observacion(r: EditableRow): string {
    if (r.estado === 'omitida') return r.omision || OMISION_YA_EXISTE;
    const partes: string[] = [];
    if (!r.incluir) partes.push('No se carga porque la excluiste de la carga.');
    if (r.estado === 'error') partes.push(`No se carga hasta corregir: ${r.errores.join(' · ')}`);
    partes.push(...r.advertencias);
    return partes.join(' · ') || '—';
}

export function supervisoresDisponibles(rows: EditableRow[], cat: BulkCatalogos | null): Set<string> {
    const set = new Set((cat?.supervisores || []).filter((s) => s.enSistema).map((s) => rutKey(s.rut)));
    rows.forEach((r) => { if (seCarga(r) && rutKey(r.rut) && esRolSupervisor(r.rol, cat)) set.add(rutKey(r.rut)); });
    return set;
}

export type MotivoSinSupervisor = 'fila_excluida' | 'fila_con_error' | 'fila_omitida' | 'otro_rol' | 'no_esta' | 'no_es_rut';

export type SinSupervisor = { fila: number; nombre: string; supervisor: string; motivo: MotivoSinSupervisor; filaSupervisor?: number; rolSupervisor?: string };

export function porQueSinSupervisor(r: EditableRow, rows: EditableRow[], supSet: Set<string>): SinSupervisor | null {
    const supervisor = String(r.supervisor || '').trim();
    if (!supervisor) return null;
    const sk = rutKey(supervisor);
    if (supSet.has(sk)) return null;
    const base = { fila: r.filaExcel, nombre: [r.nombre, r.apellidoPaterno].filter(Boolean).join(' '), supervisor };
    if (!rutValido(supervisor)) return { ...base, motivo: 'no_es_rut' };
    const suFila = rows.find((x) => x !== r && rutKey(x.rut) === sk);
    if (!suFila) return { ...base, motivo: 'no_esta' };
    const extra = { filaSupervisor: suFila.filaExcel, rolSupervisor: suFila.rol || '' };
    if (suFila.estado === 'error') return { ...base, ...extra, motivo: 'fila_con_error' };
    if (suFila.estado === 'omitida') return { ...base, ...extra, motivo: 'fila_omitida' };
    if (!suFila.incluir) return { ...base, ...extra, motivo: 'fila_excluida' };
    return { ...base, ...extra, motivo: 'otro_rol' };
}

export function textoSinSupervisor(p: SinSupervisor): string {
    switch (p.motivo) {
        case 'fila_excluida':
            return `El supervisor ${p.supervisor} está en la fila ${p.filaSupervisor}, pero esa fila está excluida de la carga. Inclúyela para que se arme la cuadrilla.`;
        case 'fila_con_error':
            return `El supervisor ${p.supervisor} está en la fila ${p.filaSupervisor}, pero esa fila tiene un error y no se cargará. Corrígela para que se arme la cuadrilla.`;
        case 'fila_omitida':
            return `El supervisor ${p.supervisor} está en la fila ${p.filaSupervisor}, que se omite porque esa persona ya existe en la empresa y allí no es supervisor. Pon el RUT de otro supervisor.`;
        case 'otro_rol':
            return `El RUT ${p.supervisor} está en la fila ${p.filaSupervisor}, pero con rol «${p.rolSupervisor || 'sin rol'}». Cámbialo a un rol de supervisor o pon el RUT de otro supervisor.`;
        case 'no_es_rut':
            return `«${p.supervisor}» no es un RUT: esta columna pide el RUT del supervisor, no su nombre.`;
        default:
            return `El supervisor con RUT ${p.supervisor} no está en este archivo ni en la empresa. Agrega su fila con rol de supervisor o corrige el RUT.`;
    }
}

function erroresDe(r: EditableRow, roleSet: Set<string>): string[] {
    const errores: string[] = [];
    if (!r.rut) errores.push('Falta el RUT');
    else if (!rutValido(r.rut)) errores.push('RUT inválido');
    if (!r.nombre) errores.push('Falta el nombre');
    const nacimiento = normalizarFechaNacimiento(r.fechaNacimiento);
    if (nacimiento.error) errores.push(nacimiento.error);
    if (!r.rol) errores.push('Falta el rol');
    else if (roleSet.size && !roleSet.has(r.rol.trim().toLowerCase())) errores.push(`El rol "${r.rol}" no existe en la empresa`);
    return errores;
}

const yaExisteEnEmpresa = (r: EditableRow): boolean => r._origTenantDup && rutKey(r.rut) === rutKey(r._origRut);

function omisionDe(r: EditableRow, primeraFila: Map<string, number>): string | null {
    if (!r.incluir) return null;
    if (yaExisteEnEmpresa(r)) return OMISION_YA_EXISTE;
    const primera = primeraFila.get(rutKey(r.rut));
    return primera !== undefined && primera !== r.filaExcel ? omisionRepetida(primera) : null;
}

export function revalidar(rows: EditableRow[], cat: BulkCatalogos): EditableRow[] {
    const roleSet = new Set(cat.roles.map((r) => r.trim().toLowerCase()));
    const obraSet = new Set<string>();
    cat.obras.forEach((o) => {
        if (o.codigo) obraSet.add(o.codigo.toLowerCase());
        if (o.label) obraSet.add(o.label.toLowerCase());
        if (o.obraId) obraSet.add(o.obraId.toLowerCase());
    });
    const primeraFila = new Map<string, number>();
    rows.forEach((r) => { const k = rutKey(r.rut); if (r.incluir && k && !primeraFila.has(k)) primeraFila.set(k, r.filaExcel); });

    const conErrores = rows.map((r) => {
        const omision = omisionDe(r, primeraFila);
        if (omision) return { ...r, omision, errores: [], estado: 'omitida' as EditableRow['estado'] };
        const errores = erroresDe(r, roleSet);
        return { ...r, omision: null, errores, estado: (errores.length ? 'error' : 'ok') as EditableRow['estado'] };
    });
    const supSet = supervisoresDisponibles(conErrores, cat);

    return conErrores.map((r) => {
        if (r.estado === 'omitida') return { ...r, advertencias: [] };
        const advertencias: string[] = [];
        if (r.obra) {
            const noRes = String(r.obra).split(',').map((t) => t.trim()).filter(Boolean).filter((t) => !obraSet.has(t.toLowerCase()));
            if (noRes.length) advertencias.push(`Obra no encontrada: ${noRes.join(', ')}`);
        }
        if (r.supervisor) {
            const problema = porQueSinSupervisor(r, conErrores, supSet);
            if (problema) advertencias.push(textoSinSupervisor(problema));
            else {
                const tieneObra = String(r.obra || '').split(',').map((t) => t.trim()).filter(Boolean).some((t) => obraSet.has(t.toLowerCase()));
                if (!tieneObra) advertencias.push(AVISO_SUPERVISOR_SIN_OBRA);
            }
        }
        const avisoCargo = cat.catalogoCargos?.length ? avisoCargoDesconocido(r.cargo, cat.catalogoCargos) : null;
        if (avisoCargo) advertencias.push(avisoCargo);
        const estado: EditableRow['estado'] = r.errores.length ? 'error' : (advertencias.length ? 'advertencia' : 'ok');
        return { ...r, advertencias, estado };
    });
}

export function sinSupervisor(rows: EditableRow[], cat: BulkCatalogos | null): SinSupervisor[] {
    const supSet = supervisoresDisponibles(rows, cat);
    return rows.filter(seCarga).map((r) => porQueSinSupervisor(r, rows, supSet)).filter((x): x is SinSupervisor => Boolean(x));
}

export const editablesDesdeValidacion = (filas: BulkPreviewRow[]): EditableRow[] => filas.map((f) => ({
    ...f,
    incluir: true,
    _origRut: f.rut,
    _origTenantDup: Boolean(f.yaExisteEnEmpresa),
}));

export const valorObra = (o: BulkCatalogos['obras'][number]): string =>
    o.codigo || (o.label && !o.label.includes(',') ? o.label : o.obraId);

export const valorObras = (obraIds: string[], cat: BulkCatalogos): string =>
    cat.obras.filter((o) => obraIds.includes(o.obraId)).map(valorObra).join(', ');

export const filasConProblemas = (rows: EditableRow[]): number[] =>
    rows.filter((r) => r.estado !== 'ok').map((r) => r.filaExcel);

export function aplicarEnLote(
    rows: EditableRow[],
    filas: Set<number> | 'todas',
    cambios: Partial<Record<CampoLote, string>>,
    cat: BulkCatalogos,
): EditableRow[] {
    const afecta = (r: EditableRow) => filas === 'todas' || filas.has(r.filaExcel);
    const antes = new Map(rows.map((r) => [r.filaExcel, r.estado]));
    const editadas = rows.map((r) => (afecta(r) ? { ...r, ...cambios } : r));
    const incluidas = revalidar(editadas, cat).map((r) =>
        afecta(r) && antes.get(r.filaExcel) === 'error' && r.estado !== 'error' ? { ...r, incluir: true } : r,
    );
    return revalidar(incluidas, cat);
}

export function marcarIncluidas(
    rows: EditableRow[],
    filas: Set<number>,
    incluir: boolean,
    cat: BulkCatalogos,
): EditableRow[] {
    const marcadas = rows.map((r) => (filas.has(r.filaExcel) ? { ...r, incluir } : r));
    return revalidar(marcadas, cat);
}
