import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { tenantsApi, type TenantCargo } from '../api/tenants.api';
import { DS44_CARGOS, DS44_CARGO_KITS, DS44_KIT_GENERICO, getCargoLabel } from '../utils/ds44';

// Semilla local (fallback) mientras carga / si falla el fetch. Igual a la que
// el backend siembra, para que la UI nunca quede sin cargos.
const SEED_CATALOG: TenantCargo[] = DS44_CARGOS.map((c) => ({
    codigo: c.codigo,
    label: c.label,
    legacy: c.legacy,
    seed: true,
    kit: DS44_CARGO_KITS[c.codigo] || DS44_KIT_GENERICO,
}));

// Copia profunda de la semilla, para que el constructor de cargos la edite sin
// mutar el catálogo compartido. Fallback cuando el tenant aún no tiene catálogo.
export const buildSeedCargoCatalog = (): TenantCargo[] =>
    SEED_CATALOG.map((c) => ({ ...c, kit: c.kit.map((i) => ({ ...i })) }));

/** `eliminados`: con qué nombre se recuerda cada cargo que la empresa quitó, por código. */
type Catalogo = { cargos: TenantCargo[]; eliminados: Record<string, string> };
const SEMILLA: Catalogo = { cargos: SEED_CATALOG, eliminados: {} };

let cache: (Catalogo & { tenantId: string }) | null = null;
// Petición en curso: varios selectores en la misma pantalla comparten una sola.
let pedido: { tenantId: string; respuesta: ReturnType<typeof tenantsApi.getCargos> } | null = null;

const enCache = (tenantId?: string) => (cache && cache.tenantId === tenantId ? cache : null);

function pedirCargos(tenantId: string) {
    if (pedido?.tenantId === tenantId) return pedido.respuesta;
    const respuesta = tenantsApi.getCargos(tenantId);
    const actual = { tenantId, respuesta };
    pedido = actual;
    respuesta
        .then((res) => {
            const list = res?.data?.cargos;
            // Si se invalidó mientras viajaba, esta respuesta ya es vieja.
            if (pedido === actual && Array.isArray(list) && list.length) cache = { tenantId, cargos: list, eliminados: res.data?.eliminados || {} };
        })
        .catch(() => { /* quien la pidió mantiene la semilla */ })
        .finally(() => { if (pedido === actual) pedido = null; });
    return respuesta;
}

/**
 * Catálogo de cargos del tenant (constructor). Carga una vez y cachea en módulo.
 * Devuelve los cargos editables + opciones {value,label} listas para <Select>.
 * Fallback a la semilla EBCO mientras carga o si no hay tenant.
 */
export function useCargoCatalog() {
    const { user } = useAuth();
    const tenantId = (user as any)?.tenantId as string | undefined;
    const [{ cargos, eliminados }, setCatalogo] = useState<Catalogo>(enCache(tenantId) || SEMILLA);
    const [loading, setLoading] = useState(!enCache(tenantId));

    useEffect(() => {
        const guardados = enCache(tenantId);
        if (guardados) setCatalogo(guardados);
        if (!tenantId || guardados) { setLoading(false); return; }
        let alive = true;
        setLoading(true);
        pedirCargos(tenantId)
            .then((res) => {
                if (!alive) return;
                const list = res?.data?.cargos;
                if (Array.isArray(list) && list.length) setCatalogo({ cargos: list, eliminados: res.data?.eliminados || {} });
            })
            .catch(() => { /* mantiene semilla */ })
            .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
    }, [tenantId]);

    const options = cargos.map((c) => ({ value: c.codigo, label: c.label }));

    // Las personas guardan el CÓDIGO del cargo; su nombre es el del catálogo de la
    // empresa, o el que tenía al eliminarlo. Si no hay ninguno, el código se deja legible.
    const nombreCargo = useCallback((codigo?: string | null): string => {
        if (!codigo) return '';
        const buscado = codigo.toLowerCase();
        const nombre = cargos.find((c) => c.codigo.toLowerCase() === buscado)?.label || eliminados[codigo] || getCargoLabel(codigo);
        if (nombre !== codigo || !/^[A-Z0-9]+(_[A-Z0-9]+)*$/.test(codigo)) return nombre;
        const texto = codigo.replace(/_/g, ' ').toLowerCase();
        return texto.charAt(0).toUpperCase() + texto.slice(1);
    }, [cargos, eliminados]);

    return { cargos, options, loading, nombreCargo };
}

// Invalida el cache tras guardar en el constructor.
export function invalidateCargoCatalog() { cache = null; pedido = null; }
