/** Anchos que no se repiten fila a fila: un bloque parejo se lee como tabla. */
const ANCHOS = [190, 210, 200, 220, 180];

/** `renglon`: el alto de línea del texto que reemplaza, para que nada se corra al cargar. */
const Linea = ({ ancho, alto, renglon }: { ancho: number | string; alto: number; renglon: number }) => (
    <span style={{ display: 'flex', alignItems: 'center', height: renglon }}>
        <span className="ui-skel ui-skel--linea" style={{ width: ancho, maxWidth: '100%', height: alto }} />
    </span>
);

/** Las carpetas mientras cargan los documentos, con las clases de las reales. */
export default function RepositorioSkeleton({ conFormulario }: { conFormulario: boolean }) {
    return (
        <div aria-hidden="true">
            {conFormulario && (
                <div className="repo-fuf repo-fuf--skel">
                    <span className="ui-skel ui-skel--circulo" style={{ width: 26, height: 26 }} />
                    <span className="repo-carpeta-texto">
                        <Linea ancho={210} alto={17} renglon={28} />
                        <span className="repo-carpeta-detalle"><Linea ancho={440} alto={12} renglon={21} /></span>
                    </span>
                    <span className="repo-fuf-avance">
                        <Linea ancho="100%" alto={14} renglon={26} />
                        <span className="repo-fuf-barra" />
                    </span>
                    <span className="repo-carpeta-flecha" style={{ width: 18 }} />
                </div>
            )}
            <ul className="repo-carpetas">
                {ANCHOS.map((ancho) => (
                    <li key={ancho}>
                        <div className="repo-carpeta repo-carpeta--skel">
                            <span className="repo-carpeta-icono"><span className="ui-skel ui-skel--circulo" style={{ display: 'block', width: 22, height: 22 }} /></span>
                            <span className="repo-carpeta-texto">
                                <Linea ancho={ancho} alto={15} renglon={28} />
                                <span className="repo-carpeta-detalle"><Linea ancho={ancho * 1.7} alto={12} renglon={21} /></span>
                            </span>
                            <span className="repo-carpeta-cuenta"><Linea ancho={88} alto={12} renglon={21} /></span>
                            <span className="repo-carpeta-flecha" style={{ width: 18 }} />
                        </div>
                    </li>
                ))}
            </ul>
        </div>
    );
}
