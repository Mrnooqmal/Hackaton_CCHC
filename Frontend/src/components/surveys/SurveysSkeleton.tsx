/**
 * Esqueletos de la pantalla de Encuestas.
 *
 * El encabezado, las pestañas, los filtros y el buscador no dependen de
 * `surveys`, así que Surveys.tsx los dibuja reales desde el primer render. Solo
 * las filas se reemplazan por estas piezas mientras carga, con la misma forma
 * que el contenido real, para que no haya un salto al llegar la respuesta.
 */

/** Anchos que no se repiten fila a fila: un bloque parejo se lee como tabla. */
const ANCHOS = ['62%', '78%', '54%', '70%', '84%'];

const Linea = ({ ancho, alto }: { ancho: number | string; alto: number }) => (
    <span className="ui-skel ui-skel--linea" style={{ display: 'block', width: ancho, height: alto }} />
);

const AvanceSkeleton = () => (
    <span className="survey-row-avance">
        <span className="survey-avance-cifras"><Linea ancho={40} alto={14} /><Linea ancho={56} alto={12} /></span>
        <span className="survey-avance-barra" />
    </span>
);

/** `avance`: las filas de "Encuestas creadas"; sin él, las asignadas, con su botón. */
export function SurveyRowsSkeleton({ rows = 5, avance = false }: { rows?: number; avance?: boolean }) {
    return (
        <div className={`survey-tramo ${avance ? '' : 'survey-tramo--estado'}`} aria-hidden="true">
            <div className="survey-tramo-skel"><Linea ancho={84} alto={14} /></div>
            <ul className="survey-row-list">
                {Array.from({ length: rows }, (_, i) => (
                    <li key={i}>
                        <div className="survey-row survey-row--skel">
                            <span className="survey-row-fecha"><Linea ancho={20} alto={14} /></span>
                            <div className="survey-row-main">
                                <Linea ancho={`calc(${ANCHOS[i % ANCHOS.length]} * 0.6)`} alto={17} />
                                <div style={{ marginTop: 11 }}><Linea ancho={ANCHOS[(i + 2) % ANCHOS.length]} alto={12} /></div>
                            </div>
                            {avance
                                ? <><AvanceSkeleton /><span className="survey-row-chevron" style={{ width: 16 }} /></>
                                : <span className="survey-row-pendiente"><Linea ancho={96} alto={34} /></span>}
                        </div>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/** Las primeras preguntas: número, título y tres renglones. */
function PreguntasSkeleton() {
    return (
        <div className="sf-lista">
            {[0, 1, 2].map((n) => (
                <div key={n} className="sf-q">
                    <span className="sf-q-num" />
                    <div className="sf-q-cuerpo">
                        <div className="ui-skel ui-skel--linea" style={{ width: ANCHOS[n], height: 15 }} />
                        <div className="ui-skel ui-skel--linea" style={{ width: '26%', height: 11, marginTop: 10 }} />
                        {[0, 1, 2].map((f) => <div key={f} className="ui-skel ui-skel--linea" style={{ width: '100%', height: 12, marginTop: 18 }} />)}
                    </div>
                </div>
            ))}
        </div>
    );
}

/** El resumen (la misma pieza de la lista) y las primeras preguntas. */
export function SurveyDetalleSkeleton() {
    return (
        <div className="survey-detail" aria-hidden="true">
            <div className="survey-row survey-row--resumen">
                <span className="survey-row-fecha"><Linea ancho={40} alto={14} /></span>
                <div className="survey-row-main">
                    <Linea ancho="42%" alto={17} />
                    <div style={{ marginTop: 11 }}><Linea ancho="24%" alto={12} /></div>
                </div>
                <AvanceSkeleton />
            </div>
            <PreguntasSkeleton />
        </div>
    );
}

export function SurveyResponderSkeleton() {
    return <div className="survey-detail" aria-hidden="true"><PreguntasSkeleton /></div>;
}
