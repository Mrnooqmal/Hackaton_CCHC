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

/** `avance`: las filas de "Encuestas creadas" (con sus respuestas y sin rótulo de grupo). */
export function SurveyRowsSkeleton({ rows = 4, avance = false }: { rows?: number; avance?: boolean }) {
    return (
        <div aria-hidden="true">
            {!avance && (
                <div className="survey-group">
                    <span className="ui-skel ui-skel--linea" style={{ width: 80, height: 13, margin: '4px 0' }} />
                </div>
            )}
            <ul className="survey-row-list">
                {Array.from({ length: rows }, (_, i) => (
                    <li key={i}>
                        <div className="survey-row survey-row--skel">
                            <span className="survey-row-fecha"><span className="ui-skel ui-skel--linea" style={{ display: 'block', width: 30, height: 30 }} /></span>
                            <div className="survey-row-main">
                                <div className="ui-skel ui-skel--linea" style={{ width: `calc(${ANCHOS[i % ANCHOS.length]} * 0.6)`, height: 14 }} />
                                <div className="ui-skel ui-skel--linea" style={{ width: '58%', height: 12, marginTop: 10 }} />
                                <div className="ui-skel ui-skel--linea" style={{ width: '22%', height: 11, marginTop: 10 }} />
                            </div>
                            {avance
                                ? <span className="survey-row-avance"><span className="ui-skel ui-skel--linea" style={{ width: 70, height: 14 }} /></span>
                                : <span className="ui-skel ui-skel--linea" style={{ width: 64, height: 11 }} />}
                            <span className="survey-row-chevron" style={{ width: 16 }} />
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
                <span className="survey-row-fecha"><span className="ui-skel ui-skel--linea" style={{ display: 'block', width: 30, height: 30 }} /></span>
                <div className="survey-row-main">
                    <div className="ui-skel ui-skel--linea" style={{ width: '42%', height: 15 }} />
                    <div className="ui-skel ui-skel--linea" style={{ width: '24%', height: 11, marginTop: 10 }} />
                </div>
                <span className="survey-row-avance"><span className="ui-skel ui-skel--linea" style={{ width: 70, height: 14 }} /></span>
            </div>
            <PreguntasSkeleton />
        </div>
    );
}

export function SurveyResponderSkeleton() {
    return <div className="survey-detail" aria-hidden="true"><PreguntasSkeleton /></div>;
}
