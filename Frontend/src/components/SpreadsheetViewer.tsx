import { useEffect, useState } from 'react';
import type { SheetView } from '../utils/spreadsheet';
import PreviewStatus from './PreviewStatus';

type State = { status: 'loading' | 'error' } | { status: 'ready'; sheets: SheetView[] };

/** Mount with `key={url}`: the state belongs to a single file. */
export default function SpreadsheetViewer({ url }: { url: string }) {
    const [state, setState] = useState<State>({ status: 'loading' });
    const [active, setActive] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        (async () => {
            try {
                const [{ readWorkbook }, response] = await Promise.all([
                    import('../utils/spreadsheet'),
                    fetch(url, { signal: controller.signal }),
                ]);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const sheets = readWorkbook(await response.arrayBuffer());
                if (!controller.signal.aborted) setState({ status: 'ready', sheets });
            } catch (error) {
                if (controller.signal.aborted) return;
                console.error('Spreadsheet preview failed:', error);
                setState({ status: 'error' });
            }
        })();
        return () => controller.abort();
    }, [url]);

    if (state.status !== 'ready') {
        return <PreviewStatus status={state.status} errorText="No se pudo mostrar la planilla. Puede estar dañada o protegida con contraseña." />;
    }

    const sheet = state.sheets[active];
    return (
        <div className="sheet-viewer">
            <div className="sheet-scroll" key={active} tabIndex={0} role="region" aria-label={sheet ? `Hoja ${sheet.name}` : 'Planilla'}>
                {!sheet?.rows.length ? <p className="sheet-empty">Esta hoja está vacía.</p> : (
                    <table style={{ width: 48 + sheet.columns.reduce((sum, column) => sum + column.width, 0) }}>
                        <colgroup>
                            <col style={{ width: 48 }} />
                            {sheet.columns.map((column) => <col key={column.label} style={{ width: column.width }} />)}
                        </colgroup>
                        <thead>
                            <tr>
                                <th aria-hidden="true" />
                                {sheet.columns.map((column) => <th key={column.label} scope="col">{column.label}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            {sheet.rows.map((row) => (
                                <tr key={row.number}>
                                    <th scope="row">{row.number}</th>
                                    {row.cells.map((cell, i) => cell && (
                                        <td key={i} rowSpan={cell.rowSpan} colSpan={cell.colSpan} className={cell.numeric ? 'is-numeric' : undefined}>
                                            {cell.text}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
            {sheet?.truncated && <p className="sheet-notice">Se muestra solo una parte de esta hoja. Descarga el archivo para verla completa.</p>}
            {state.sheets.length > 1 && (
                <div className="sheet-tabs" role="group" aria-label="Hojas">
                    {state.sheets.map((item, i) => (
                        <button key={item.name} type="button" aria-pressed={i === active} onClick={() => setActive(i)}>{item.name}</button>
                    ))}
                </div>
            )}
        </div>
    );
}
