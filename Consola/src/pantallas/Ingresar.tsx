import { useState, type FormEvent } from 'react';
import { ingresar, type Sesion } from '../sesion';

/**
 * La pantalla de ingreso.
 *
 * No dice qué parte falló —usuario o clave— porque el servidor tampoco lo dice:
 * con dos usuarios, confirmar cuál existe es media contraseña regalada.
 */
export default function Ingresar({ onEntra }: { onEntra: (s: Sesion) => void }) {
    const [usuario, setUsuario] = useState('');
    const [clave, setClave] = useState('');
    const [enviando, setEnviando] = useState(false);
    const [fallo, setFallo] = useState<string | null>(null);

    async function enviar(e: FormEvent) {
        e.preventDefault();
        if (enviando) return;
        setFallo(null);
        setEnviando(true);
        try {
            onEntra(await ingresar(usuario.trim(), clave));
        } catch (err) {
            setFallo(err instanceof Error ? err.message : 'No se pudo ingresar.');
            setClave('');
        } finally {
            setEnviando(false);
        }
    }

    return (
        <main className="cs-ingreso">
            <form className="cs-ingreso-caja" onSubmit={(e) => void enviar(e)}>
                <div className="cs-marca">
                    <b>Build</b> <i>&amp; Serve</i> <span>Consola</span>
                </div>
                <p className="cs-ingreso-sub">
                    Administración interna. Si trabajás en una constructora, tu acceso
                    es <a href="https://buildandserve.cl">buildandserve.cl</a>.
                </p>

                {fallo && <p className="cs-ingreso-error" role="alert">{fallo}</p>}

                <label htmlFor="usuario">Usuario</label>
                <input
                    id="usuario"
                    name="username"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    value={usuario}
                    onChange={(e) => setUsuario(e.target.value)}
                    disabled={enviando}
                />

                <label htmlFor="clave">Clave</label>
                <input
                    id="clave"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={clave}
                    onChange={(e) => setClave(e.target.value)}
                    disabled={enviando}
                />

                <button type="submit" className="cs-ingreso-boton" disabled={enviando || !usuario || !clave}>
                    {enviando ? 'Entrando…' : 'Entrar'}
                </button>

                <p className="cs-ingreso-pie">
                    La sesión dura 8 horas y se cierra al cerrar la pestaña.
                </p>
            </form>
        </main>
    );
}
