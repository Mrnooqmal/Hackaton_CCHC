import type { BulkPreviewRow, BulkCatalogos } from '../api/personas.api';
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

export function esRolSupervisor(rol: string | undefined, cat: Pick<BulkCatalogos, 'rolesSupervisor'> | null): boolean {
    const r = normal(rol);
    if (!r) return false;
    const declarados = cat?.rolesSupervisor;
    return declarados ? declarados.some((x) => normal(x) === r) : r === 'supervisor';
}

export const seCarga = (r: Pick<EditableRow, 'incluir' | 'estado'>): boolean => r.incluir && r.estado !== 'error';

export type ResumenRevision = { seCargan: number; conError: number; excluidas: number };

export function resumenRevision(rows: EditableRow[]): ResumenRevision {
    return {
        seCargan: rows.filter(seCarga).length,
        conError: rows.filter((r) => r.estado === 'error').length,
        excluidas: rows.filter((r) => !r.incluir && r.estado !== 'error').length,
    };
}

export const pieDeRevision = (conError: number, excluidas: number): string => {
    const partes: string[] = [];
    if (conError) partes.push(conError === 1 ? '1 con error (corrígela aquí mismo)' : `${conError} con error (corrígelas aquí mismo)`);
    if (excluidas) partes.push(excluidas === 1 ? '1 excluida por ti' : `${excluidas} excluidas por ti`);
    const fuera = conError + excluidas;
    if (!fuera) return 'Ninguna fila queda fuera.';
    return `${fuera === 1 ? 'Queda fuera 1 fila' : `Quedan fuera ${fuera} filas`}: ${partes.join(' y ')}.`;
};

export function supervisoresDisponibles(rows: EditableRow[], cat: BulkCatalogos | null): Set<string> {
    const set = new Set((cat?.supervisores || []).filter((s) => s.enSistema).map((s) => rutKey(s.rut)));
    rows.forEach((r) => { if (seCarga(r) && rutKey(r.rut) && esRolSupervisor(r.rol, cat)) set.add(rutKey(r.rut)); });
    return set;
}

export type MotivoSinSupervisor = 'fila_excluida' | 'fila_con_error' | 'otro_rol' | 'no_esta' | 'no_es_rut';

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
    if (!suFila.incluir) return { ...base, ...extra, motivo: 'fila_excluida' };
    return { ...base, ...extra, motivo: 'otro_rol' };
}

export function textoSinSupervisor(p: SinSupervisor): string {
    switch (p.motivo) {
        case 'fila_excluida':
            return `El supervisor ${p.supervisor} está en la fila ${p.filaSupervisor}, pero esa fila está excluida de la carga. Inclúyela para que se arme la cuadrilla.`;
        case 'fila_con_error':
            return `El supervisor ${p.supervisor} está en la fila ${p.filaSupervisor}, pero esa fila tiene un error y no se cargará. Corrígela para que se arme la cuadrilla.`;
        case 'otro_rol':
            return `El RUT ${p.supervisor} está en la fila ${p.filaSupervisor}, pero con rol «${p.rolSupervisor || 'sin rol'}». Cámbialo a un rol de supervisor o pon el RUT de otro supervisor.`;
        case 'no_es_rut':
            return `«${p.supervisor}» no es un RUT: esta columna pide el RUT del supervisor, no su nombre.`;
        default:
            return `El supervisor con RUT ${p.supervisor} no está en este archivo ni en la empresa. Agrega su fila con rol de supervisor o corrige el RUT.`;
    }
}

function erroresDe(r: EditableRow, roleSet: Set<string>, counts: Record<string, number>): string[] {
    const errores: string[] = [];
    if (!r.rut) errores.push('Falta el RUT');
    else if (!rutValido(r.rut)) errores.push('RUT inválido');
    if (!r.nombre) errores.push('Falta el nombre');
    const nacimiento = normalizarFechaNacimiento(r.fechaNacimiento);
    if (nacimiento.error) errores.push(nacimiento.error);
    if (!r.rol) errores.push('Falta el rol');
    else if (roleSet.size && !roleSet.has(r.rol.trim().toLowerCase())) errores.push(`El rol "${r.rol}" no existe en la empresa`);
    if (r.incluir && rutKey(r.rut) && counts[rutKey(r.rut)] > 1) errores.push('RUT duplicado en el archivo');
    if (r._origTenantDup && rutKey(r.rut) === rutKey(r._origRut)) errores.push('Ya existe una persona con este RUT');
    return errores;
}

export function revalidar(rows: EditableRow[], cat: BulkCatalogos): EditableRow[] {
    const roleSet = new Set(cat.roles.map((r) => r.trim().toLowerCase()));
    const obraSet = new Set<string>();
    cat.obras.forEach((o) => {
        if (o.codigo) obraSet.add(o.codigo.toLowerCase());
        if (o.label) obraSet.add(o.label.toLowerCase());
        if (o.obraId) obraSet.add(o.obraId.toLowerCase());
    });
    const counts: Record<string, number> = {};
    rows.forEach((r) => { if (r.incluir) { const k = rutKey(r.rut); if (k) counts[k] = (counts[k] || 0) + 1; } });

    const conErrores = rows.map((r) => {
        const errores = erroresDe(r, roleSet, counts);
        return { ...r, errores, estado: (errores.length ? 'error' : 'ok') as EditableRow['estado'] };
    });
    const supSet = supervisoresDisponibles(conErrores, cat);

    return conErrores.map((r) => {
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
    _origTenantDup: (f.errores || []).some((x) => x.includes('Ya existe')),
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
