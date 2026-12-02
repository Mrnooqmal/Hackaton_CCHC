import { useState } from 'react';
import Salud from './pantallas/Salud';
import Empresas from './pantallas/Empresas';
import Uso from './pantallas/Uso';

/**
 * Consola de administración.
 *
 * Tres pantallas y ningún enrutador: con tres destinos, una librería de rutas
 * sería más código que el que ahorra. Si crece, se agrega.
 *
 * Salud va primera a propósito: es la que se mira todos los días, y las otras
 * dos no significan nada si el sistema que las produce está caído.
 */
const PANTALLAS = [
    { id: 'salud', texto: 'Salud', Componente: Salud },
    { id: 'empresas', texto: 'Empresas', Componente: Empresas },
    { id: 'uso', texto: 'Uso', Componente: Uso },
] as const;

export default function App() {
    const [actual, setActual] = useState<string>(PANTALLAS[0].id);
    const Componente = (PANTALLAS.find((p) => p.id === actual) ?? PANTALLAS[0]).Componente;

    return (
        <>
            <header className="cs-cabecera">
                <div className="cs-marca">
                    <b>Build</b> <i>&amp; Serve</i> <span>Consola</span>
                </div>
                <nav className="cs-nav">
                    {PANTALLAS.map((p) => (
                        <button
                            key={p.id}
                            type="button"
                            onClick={() => setActual(p.id)}
                            aria-current={actual === p.id ? 'page' : undefined}
                        >
                            {p.texto}
                        </button>
                    ))}
                </nav>
            </header>
            <main className="cs-cuerpo">
                <Componente />
            </main>
        </>
    );
}
