import * as XLSX from 'xlsx';

export const MAX_ROWS = 1000;
export const MAX_COLUMNS = 100;

export interface SheetCell { text: string; numeric: boolean; rowSpan: number; colSpan: number }
export interface SheetRow { number: number; cells: Array<SheetCell | null> }
export interface SheetView {
    name: string;
    columns: Array<{ label: string; width: number }>;
    /** `null` marks a cell covered by a merged one. */
    rows: SheetRow[];
    truncated: boolean;
}

const DEFAULT_COLUMN_WIDTH = 96;

function cellText(cell?: XLSX.CellObject): string {
    if (!cell || cell.t === 'z') return '';
    if (cell.t === 'b') return cell.v ? 'VERDADERO' : 'FALSO';
    const text = cell.w ?? String(cell.v ?? '');
    if (cell.t !== 'n' || XLSX.SSF.is_date(String(cell.z ?? ''))) return text;
    // SheetJS always formats numbers the US way.
    return text.replace(/(?<=\d)[.,](?=\d)/g, (separator) => (separator === '.' ? ',' : '.'));
}

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

function readSheet(name: string, sheet: XLSX.WorkSheet): SheetView {
    const cellAt = (r: number, c: number) => sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
    // The declared range often includes thousands of empty formatted cells.
    let lastRow = -1;
    let lastColumn = -1;
    for (const key of Object.keys(sheet)) {
        if (key.startsWith('!') || !cellText(sheet[key])) continue;
        const { r, c } = XLSX.utils.decode_cell(key);
        lastRow = Math.max(lastRow, r);
        lastColumn = Math.max(lastColumn, c);
    }
    const fullRange = sheet['!fullref'] as string | undefined;
    const truncated = lastRow >= MAX_ROWS || lastColumn >= MAX_COLUMNS
        || (!!fullRange && lastRow >= 0 && XLSX.utils.decode_range(fullRange).e.r >= MAX_ROWS);

    const visibleRows = range(0, Math.min(lastRow, MAX_ROWS - 1)).filter((r) => !sheet['!rows']?.[r]?.hidden);
    const visibleColumns = range(0, Math.min(lastColumn, MAX_COLUMNS - 1)).filter((c) => !sheet['!cols']?.[c]?.hidden);

    const merged = new Map<string, SheetCell | null>();
    for (const { s, e } of sheet['!merges'] ?? []) {
        const rows = visibleRows.filter((r) => r >= s.r && r <= e.r);
        const columns = visibleColumns.filter((c) => c >= s.c && c <= e.c);
        const cell = cellAt(s.r, s.c);
        rows.forEach((r, i) => columns.forEach((c, j) => merged.set(`${r}:${c}`, i || j ? null : {
            text: cellText(cell), numeric: cell?.t === 'n', rowSpan: rows.length, colSpan: columns.length,
        })));
    }

    return {
        name,
        truncated,
        columns: visibleColumns.map((c) => ({
            label: XLSX.utils.encode_col(c),
            width: Math.min(480, Math.max(40, Math.round(sheet['!cols']?.[c]?.wpx ?? DEFAULT_COLUMN_WIDTH))),
        })),
        rows: visibleRows.map((r) => ({
            number: r + 1,
            cells: visibleColumns.map((c) => {
                const known = merged.get(`${r}:${c}`);
                if (known !== undefined) return known;
                const cell = cellAt(r, c);
                return { text: cellText(cell), numeric: cell?.t === 'n', rowSpan: 1, colSpan: 1 };
            }),
        })),
    };
}

export function readWorkbook(data: ArrayBuffer): SheetView[] {
    const workbook = XLSX.read(data, {
        type: 'array', cellStyles: true, cellNF: true, cellHTML: false, cellFormula: false,
        dateNF: 'dd/mm/yyyy', sheetRows: MAX_ROWS + 1,
    });
    return workbook.SheetNames
        .filter((_, i) => !workbook.Workbook?.Sheets?.[i]?.Hidden)
        .filter((name) => workbook.Sheets[name])
        .map((name) => readSheet(name, workbook.Sheets[name]));
}
