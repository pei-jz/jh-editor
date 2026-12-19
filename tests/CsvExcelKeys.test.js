import { describe, it, expect } from 'vitest';
import { ShortcutManager } from '../src/modules/core/ShortcutManager.js';
import { CsvController, CsvModel, CsvView } from '../src/modules/editors/CsvEditor.js';

/* Row and column insert / delete were Alt+; and Alt+-, then Excel's keys with
   the selection deciding between row and column. Excel's clashed with the other
   tables here, where the same keys meant the opposite, so every table in the
   app now shares one set:

     Ctrl+;         row below        Ctrl+-         delete row
     Ctrl+Shift+;   column right     Ctrl+Shift+-   delete column
     Shift+Space    select row       Ctrl+Space     select column

   With whole columns selected the plain pair still acts on the columns. */

const csvShortcuts = () => new ShortcutManager().shortcuts.filter((s) => s.scope === 'CSV');

/** Every command bound to `key` + modifiers in the CSV scope. */
const boundTo = (key, { ctrl = false, shift = false, alt = false } = {}) =>
    csvShortcuts()
        .filter((s) => s.key === key && !!s.ctrl === ctrl && !!s.shift === shift && !!s.alt === alt)
        .map((s) => s.cmd);

describe('the CSV grid uses the keys of every table in the app', () => {
    it('adds and removes rows without Shift, columns with it', () => {
        expect(boundTo(';', { ctrl: true })).toEqual(['csv:insert']);
        expect(boundTo('-', { ctrl: true })).toEqual(['csv:delete']);
        expect(boundTo(';', { ctrl: true, shift: true })).toEqual(['csv:insert-cols']);
        expect(boundTo('-', { ctrl: true, shift: true })).toEqual(['csv:delete-cols']);
    });

    /* The same physical key reaches the app under several names. Shift+; is '+'
       on a JIS layout and ':' on a US one; Shift+- is '_' on US and '=' on JIS.
       The numeric keypad sends a bare '+' and '-'. Binding one spelling works on
       the machine it was written on and nowhere else. */
    it('answers to every spelling of the key, not just one keyboard’s', () => {
        for (const k of [';', '=', '+']) expect(boundTo(k, { ctrl: true }), k).toEqual(['csv:insert']);
        for (const k of [';', '+', ':', '=']) expect(boundTo(k, { ctrl: true, shift: true }), k).toEqual(['csv:insert-cols']);
        expect(boundTo('_', { ctrl: true, shift: true })).toEqual(['csv:delete-cols']);
    });

    it('keeps the row and column selection Excel pairs them with', () => {
        expect(boundTo(' ', { shift: true })).toContain('csv:select-row');
        expect(boundTo(' ', { ctrl: true })).toContain('csv:select-col');
    });

    // Not additions: the point was to have ONE pair of keys to remember.
    it('has retired the Alt combinations it replaced', () => {
        expect(csvShortcuts().filter((s) => s.alt && !s.ctrl)).toEqual([]);
    });

    // Inserting to the LEFT has no other key.
    it('leaves Ctrl+Alt+V for pasting copied columns', () => {
        expect(boundTo('v', { ctrl: true, alt: true })).toContain('csv:insert-copied-cols');
    });
});

/* The row-or-column decision. Excel: a selection spanning every row of a column
   IS a column, and that is what insert and delete act on; anything else is a
   row. The real method is exercised — the view's constructor builds a grid of
   DOM, so the prototype is used directly with the two things the decision
   reads. */
const viewOver = (csv, selection) => Object.assign(Object.create(CsvView.prototype), {
    model: new CsvModel(csv),
    selection,
});

const cell = (r, c) => ({ start: { r, c }, end: { r, c } });
const box = (r1, c1, r2, c2) => ({ start: { r: r1, c: c1 }, end: { r: r2, c: c2 } });

describe('whether a selection means rows or columns', () => {
    const SHEET = ['a,b,c', '1,2,3', '4,5,6'].join('\n');   // 3 x 3

    it('calls a full-height, part-width selection a column', () => {
        // Ctrl+Space on the middle column.
        expect(viewOver(SHEET, box(0, 1, 2, 1)).isWholeColumns()).toBe(true);
    });

    it('calls anything shorter a row', () => {
        expect(viewOver(SHEET, box(0, 1, 1, 1)).isWholeColumns()).toBe(false);
        expect(viewOver(SHEET, cell(1, 1)).isWholeColumns()).toBe(false);
    });

    it('calls a whole-row selection a row', () => {
        // Shift+Space on the middle row.
        expect(viewOver(SHEET, box(1, 0, 1, 2)).isWholeColumns()).toBe(false);
    });

    /* The one that matters. Selecting every row of a small file — three rows of
       a three-row CSV, by their row headers — covers the full height exactly as
       a column selection does. Reading that as "columns" would have Ctrl+-
       delete the file's COLUMNS when the user had its rows selected and was
       watching them highlighted. Ambiguous resolves to rows. */
    it('does not mistake "every row of a short file" for a column', () => {
        // Which is also what Ctrl+A selects, and it resolves the same way.
        expect(viewOver(SHEET, box(0, 0, 2, 2)).isWholeColumns()).toBe(false);
    });

    // A one-row file is all ambiguity and no signal. Rows, so that Ctrl+- has
    // nothing left to take rather than quietly removing a column.
    it('treats a single-row file as rows', () => {
        expect(viewOver('a,b,c', box(0, 1, 0, 1)).isWholeColumns()).toBe(false);
    });
});

/* What the commands do to the sheet. The clipboard is empty unless a test says
   otherwise; the view is the few things the commands touch. */
describe('what inserting and deleting do', () => {
    const run = async (command, selection, { event = null, clipboard = [] } = {}) => {
        const model = new CsvModel(['a,b,c', '1,2,3', '4,5,6'].join('\n'));
        const view = Object.assign(Object.create(CsvView.prototype), { model, selection, cursor: {}, updateData() {}, refreshSelection() {}, scrollToCell() {} });
        const editor = Object.assign(Object.create(CsvController.prototype), { model, view, mode: 'grid', isEditingField: () => false, debouncedSave() {}, _readClipboardMatrix: async () => clipboard });
        editor.handleShortcut(command, event);
        await new Promise((r) => setTimeout(r, 0));
        return { rows: model.getData().map((r) => r.join(',')), selection: view.selection, model };
    };

    it('adds as many rows below as are selected, in one undo step', async () => {
        const { rows, selection, model } = await run('csv:insert', box(0, 1, 1, 1));
        expect(rows).toEqual(['a,b,c', '1,2,3', ',,', ',,', '4,5,6']);
        expect(selection).toEqual(box(2, 0, 3, 2));
        model.undo();
        expect(model.getData()).toHaveLength(3);
    });

    it('adds columns to the right with Shift, or when whole columns are selected', async () => {
        expect((await run('csv:insert-cols', cell(1, 0))).rows).toEqual(['a,,b,c', '1,,2,3', '4,,5,6']);
        expect((await run('csv:insert', box(0, 1, 2, 1))).rows).toEqual(['a,b,,c', '1,2,,3', '4,5,,6']);
    });

    it('deletes the row, or the column with Shift', async () => {
        expect((await run('csv:delete', cell(1, 1))).rows).toEqual(['a,b,c', '4,5,6']);
        expect((await run('csv:delete-cols', cell(1, 1))).rows).toEqual(['a,c', '1,3', '4,6']);
    });

    it('takes Shift+- for a delete where the keyboard calls it =', async () => {
        const event = { code: 'Minus', preventDefault() {} };
        expect((await run('csv:insert-cols', cell(1, 1), { event })).rows).toEqual(['a,c', '1,3', '4,6']);
    });

    it('still inserts copied rows when there are any', async () => {
        expect((await run('csv:insert', cell(0, 0), { clipboard: [['x', 'y', 'z']] })).rows).toEqual(['a,b,c', 'x,y,z', '1,2,3', '4,5,6']);
    });
});
