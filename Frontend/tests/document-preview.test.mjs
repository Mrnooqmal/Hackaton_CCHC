import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { previewKindOf } from '../src/utils/previewKind.ts';
import { MAX_ROWS, readWorkbook } from '../src/utils/spreadsheet.ts';

const fileOf = (sheets, bookType = 'xlsx', setup = () => {}) => {
    const workbook = XLSX.utils.book_new();
    for (const [name, sheet] of Object.entries(sheets)) XLSX.utils.book_append_sheet(workbook, sheet, name);
    setup(workbook);
    return XLSX.write(workbook, { type: 'array', bookType });
};
const texts = (sheet) => sheet.rows.map((row) => row.cells.map((cell) => cell && cell.text));

test('the stored file decides the viewer, and the name is the fallback', () => {
    assert.equal(previewKindOf('https://s3/x/a.xlsx?X-Amz=1.pdf', 'Matriz de riesgos'), 'spreadsheet');
    assert.equal(previewKindOf('https://s3/firmados/a.pdf?sig=1', 'matriz.xlsx'), 'pdf');
    assert.equal(previewKindOf('blob:https://app/123', 'Informe.PDF'), 'pdf');
    assert.equal(previewKindOf(null, 'acta.docx'), 'word');
    assert.equal(previewKindOf('https://s3/a.doc', 'acta.doc'), null);
    assert.equal(previewKindOf('https://s3/clave', 'pdf'), null);
});

for (const bookType of ['xlsx', 'biff8']) {
    test(`reads ${bookType} with Chilean dates and numbers`, () => {
        const sheet = XLSX.utils.aoa_to_sheet([['Faena', 'Costo', 'Fecha', 'Vigente', 'Versión']]);
        sheet.A2 = { t: 's', v: 'Edificio 1.5' };
        sheet.B2 = { t: 'n', v: 1234567.5, z: '#,##0.00' };
        sheet.C2 = { t: 'n', v: 46037, z: 'm/d/yy' };
        sheet.D2 = { t: 'b', v: true };
        sheet.E2 = { t: 'n', v: 1.5 };
        sheet['!ref'] = 'A1:E2';
        const [view] = readWorkbook(fileOf({ Costos: sheet }, bookType));
        assert.equal(view.name, 'Costos');
        assert.deepEqual(texts(view)[1], ['Edificio 1.5', '1.234.567,50', '15/01/2026', 'VERDADERO', '1,5']);
        assert.equal(view.truncated, false);
    });
}

test('keeps merged cells and leaves out hidden columns and sheets', () => {
    const sheet = XLSX.utils.aoa_to_sheet([['Título', null, null], ['a', 'oculta', 'c']]);
    sheet['!merges'] = [XLSX.utils.decode_range('A1:C1')];
    sheet['!cols'] = [{ wpx: 80 }, { hidden: true }, { wpx: 80 }];
    const views = readWorkbook(fileOf(
        { Visible: sheet, Oculta: XLSX.utils.aoa_to_sheet([['x']]) }, 'xlsx',
        (workbook) => { workbook.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 1 }] }; },
    ));
    assert.deepEqual(views.map((view) => view.name), ['Visible']);
    assert.deepEqual(texts(views[0]), [['Título', null], ['a', 'c']]);
    assert.equal(views[0].rows[0].cells[0].colSpan, 2);
    assert.deepEqual(views[0].columns.map((column) => column.label), ['A', 'C']);
});

test('cuts long sheets and says so', () => {
    const rows = (count) => XLSX.utils.aoa_to_sheet(Array.from({ length: count }, (_, i) => [i]));
    const [long, exact] = readWorkbook(fileOf({ Larga: rows(MAX_ROWS + 50), Justa: rows(MAX_ROWS) }));
    assert.equal(long.rows.length, MAX_ROWS);
    assert.equal(long.truncated, true);
    assert.equal(exact.rows.length, MAX_ROWS);
    assert.equal(exact.truncated, false);
});
