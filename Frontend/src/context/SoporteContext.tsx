import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import SoporteModal from '../components/soporte/SoporteModal';

/**
 * Abre el formulario de ayuda SIN salir de la pantalla en la que se está.
 *
 * El contexto existe por una razón concreta: el formulario captura la pantalla
 * donde ocurrió el problema (`window.location.pathname`), y si para pedir ayuda
 * hubiera que navegar a una página de soporte, lo primero que se perdería es
 * justo ese dato. Así, el modal se monta una sola vez sobre el layout y
 * cualquier pantalla puede abrirlo quedándose donde está.
 */

interface SoporteContextValor {
    /** Abre el formulario encima de la pantalla actual. */
    abrirSoporte: () => void;
    /**
     * Sube de uno cada vez que se envía un ticket. La lista de reportes la
     * observa para recargarse: como el formulario vive sobre el layout y no
     * dentro de la página, no puede avisarle de otra forma.
     */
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
    // Sin proveedor, pedir ayuda no puede romper la pantalla: se avisa en la
    // consola y el botón queda inerte.
    if (!ctx) return { abrirSoporte: () => console.warn('SoporteProvider no está montado'), ticketsEnviados: 0 };
    return ctx;
}
