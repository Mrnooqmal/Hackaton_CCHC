import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import SoporteModal from '../components/soporte/SoporteModal';

// Abre el formulario de ayuda sin salir de la pantalla actual, para que capture
// cuál era: docs/soporte-tickets.md §5.

interface SoporteContextValor {
    /** Abre el formulario encima de la pantalla actual. */
    abrirSoporte: () => void;
    /** Sube de uno con cada ticket enviado; la lista lo observa para recargarse. */
    ticketsEnviados: number;
}

const SoporteContext = createContext<SoporteContextValor | undefined>(undefined);

export function SoporteProvider({ children }: { children: ReactNode }) {
    const [abierto, setAbierto] = useState(false);
    const [ticketsEnviados, setTicketsEnviados] = useState(0);
    const abrirSoporte = useCallback(() => setAbierto(true), []);
    const valor = useMemo(() => ({ abrirSoporte, ticketsEnviados }), [abrirSoporte, ticketsEnviados]);

    return (
        <SoporteContext.Provider value={valor}>
            {children}
            <SoporteModal
                abierto={abierto}
                onCerrar={() => setAbierto(false)}
                onEnviado={() => setTicketsEnviados((n) => n + 1)}
            />
        </SoporteContext.Provider>
    );
}

export function useSoporte(): SoporteContextValor {
    const ctx = useContext(SoporteContext);
    // Sin proveedor, pedir ayuda no puede romper la pantalla: el botón queda inerte.
    if (!ctx) return { abrirSoporte: () => console.warn('SoporteProvider no está montado'), ticketsEnviados: 0 };
    return ctx;
}
