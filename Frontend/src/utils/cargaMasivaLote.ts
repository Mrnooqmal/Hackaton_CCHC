import type { BulkPreviewRow, BulkCatalogos } from '../api/personas.api';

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

export function supervisoresDisponibles(rows: EditableRow[], cat: BulkCatalogos | null): Set<string> {
    const set = new Set((cat?.supervisores || []).filter((s) => s.enSistema).map((s) => rutKey(s.rut)));
    rows.forEach((r) => { if (r.incluir && rutKey(r.rut) && esRolSupervisor(r.rol, cat)) set.add(rutKey(r.rut)); });
    return set;
}

export function revalidar(rows: EditableRow[], cat: BulkCatalogos): EditableRow[] {
    const roleSet = new Set(cat.roles.map((r) => r.trim().toLowerCase()));
    const obraSet = new Set<string>();
    cat.obras.forEach((o) => {
        if (o.codigo) obraSet.add(o.codigo.toLowerCase());
        if (o.label) obraSet.add(o.label.toLowerCase());
        if (o.obraId) obraSet.add(o.obraId.toLowerCase());
    });
    const supSet = supervisoresDisponibles(rows, cat);
    const counts: Record<string, number> = {};
    rows.forEach((r) => { if (r.incluir) { const k = rutKey(r.rut); if (k) counts[k] = (counts[k] || 0) + 1; } });

    return rows.map((r) => {
        const errores: string[] = [];
        const advertencias: string[] = [];
        if (!r.rut) errores.push('Falta el RUT');
        else if (!rutValido(r.rut)) errores.push('RUT inválido');
        if (!r.nombre) errores.push('Falta el nombre');
        if (!r.rol) errores.push('Falta el rol');
        else if (roleSet.size && !roleSet.has(r.rol.trim().toLowerCase())) errores.push(`El rol "${r.rol}" no existe en la empresa`);
        if (r.incluir && rutKey(r.rut) && counts[rutKey(r.rut)] > 1) errores.push('RUT duplicado en el archivo');
        if (r._origTenantDup && rutKey(r.rut) === rutKey(r._origRut)) errores.push('Ya existe una persona con este RUT');

        if (r.obra) {
            const noRes = String(r.obra).split(',').map((t) => t.trim()).filter(Boolean).filter((t) => !obraSet.has(t.toLowerCase()));
            if (noRes.length) advertencias.push(`Obra no encontrada: ${noRes.join(', ')}`);
        }
        if (r.supervisor) {
            const sk = rutKey(r.supervisor);
            if (!supSet.has(sk)) {
                advertencias.push(rutValido(r.supervisor)
                    ? `El supervisor con RUT ${r.supervisor} no está en este archivo ni en la empresa`
                    : `«${r.supervisor}» no es un RUT: esta columna pide el RUT del supervisor, no su nombre`);
            } else {
                const tieneObra = String(r.obra || '').split(',').map((t) => t.trim()).filter(Boolean).some((t) => obraSet.has(t.toLowerCase()));
                if (!tieneObra) advertencias.push(AVISO_SUPERVISOR_SIN_OBRA);
            }
        }
        const estado: EditableRow['estado'] = errores.length ? 'error' : (advertencias.length ? 'advertencia' : 'ok');
        return { ...r, errores, advertencias, estado };
    });
}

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
    const marcadas = rows.map((r) => (filas.has(r.filaExcel) && (!incluir || r.estado !== 'error') ? { ...r, incluir } : r));
    return revalidar(marcadas, cat);
}
