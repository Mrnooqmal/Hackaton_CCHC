import { useEffect, useState } from 'react';
import { papeleraApi, type ContenidoEliminado } from '../../api/papelera.api';
import { mensajeDeError } from '../../api/client';

type Pregunta = NonNullable<ContenidoEliminado['preguntas']>[number];

/** Lo respondido a una pregunta: texto libre tal cual; lo demás, contado. */
function Resultados({ pregunta, valores }: { pregunta: Pregunta; valores: (string | number)[] }) {
    if (!valores.length) return <p className="me-field-hint">Sin respuestas.</p>;
    if (pregunta.tipo === 'abierta') {
        return <ul className="pa-respuestas">{valores.map((v, i) => <li key={i}>{String(v)}</li>)}</ul>;
    }
    const conteo = new Map<string, number>(pregunta.opciones.map((o) => [o, 0]));
    for (const v of valores) conteo.set(String(v), (conteo.get(String(v)) || 0) + 1);
    return (
        <ul className="pa-respuestas">
            {[...conteo].map(([opcion, n]) => <li key={opcion}>{opcion}: <strong>{n}</strong></li>)}
        </ul>
    );
}

/** Contenido de un documento o encuesta eliminados, en solo lectura. */
export default function ContenidoPapelera({ tipo, id }: { tipo: 'documento' | 'encuesta'; id: string }) {
    const [datos, setDatos] = useState<ContenidoEliminado | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        let vigente = true;
        void (async () => {
            const res = await papeleraApi.ver(tipo, id).catch((err) => ({ success: false as const, data: undefined, error: mensajeDeError(err, 'No se pudo cargar el contenido.') }));
            if (!vigente) return;
            if (res.success && res.data) setDatos(res.data);
            else setError(res.error || 'No se pudo cargar el contenido.');
        })();
        return () => { vigente = false; };
    }, [tipo, id]);

    if (error) return <p className="me-field-hint" role="alert">{error}</p>;
    if (!datos) return <p className="me-field-hint">Cargando contenido…</p>;

    return (
        <section className="pa-contenido" aria-label="Contenido">
            {datos.descripcion && <p>{datos.descripcion}</p>}
            {datos.contenido && <p>{datos.contenido}</p>}
            {tipo === 'documento' && !datos.descripcion && !datos.contenido && !datos.tieneArchivo && (
                <p className="me-field-hint">Este documento no tiene texto ni archivo adjunto.</p>
            )}
            {datos.archivoNombre && <p className="me-field-hint">Archivo: {datos.archivoNombre}</p>}
            {datos.preguntas && (
                <>
                    <ol className="pa-preguntas">
                        {datos.preguntas.map((p) => (
                            <li key={p.questionId}>
                                <strong>{p.titulo}</strong>
                                {datos.respuestas
                                    ? <Resultados pregunta={p} valores={datos.respuestas[p.questionId] || []} />
                                    : p.opciones.length > 0 && <ul className="pa-respuestas">{p.opciones.map((o) => <li key={o}>{o}</li>)}</ul>}
                            </li>
                        ))}
                    </ol>
                    {!datos.respuestas && <p className="me-field-hint">Las respuestas no se muestran con tus permisos o por ser datos de salud.</p>}
                </>
            )}
        </section>
    );
}
