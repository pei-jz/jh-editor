import { describe, it, expect } from 'vitest';
import { recordSourceEdit, undoSourceEdit } from '../src/modules/utils/SourceHistory.js';

/* JH Doc 表示での書き換えと、ソース表示の Undo 履歴を 1 本にする (utils/SourceHistory.js) */
const edit = (file, change, pane = 'left') => { file.content = recordSourceEdit(file, pane, change); };
const step = (file, redo = false, pane = 'left') => {
    const r = undoSourceEdit(file, pane, redo);
    if (r) file.content = r.source;
    return r;
};

describe('SourceHistory', () => {
    it('書き換えを順に戻し、やり直せる', () => {
        const file = { content: 'abc' };
        edit(file, { from: 0, to: 1, insert: 'X' });
        edit(file, { from: 2, to: 3, insert: 'Z' });
        expect(file.content).toBe('XbZ');
        while (step(file)) { /* 最後まで戻す */ }
        expect(file.content).toBe('abc');
        while (step(file, true)) { /* 最後まで進める */ }
        expect(file.content).toBe('XbZ');
    });

    it('戻せるものがなければ null で、内容に触れない', () => {
        const file = { content: 'abc' };
        expect(step(file)).toBeNull();
        expect(file.content).toBe('abc');
    });

    it('戻した所の位置を返す', () => {
        const file = { content: 'one two three' };
        edit(file, { from: 4, to: 7, insert: 'TWO' });
        expect(step(file).offset).toBe(4);
    });

    it('外で内容が変わっていたら、古い履歴を当てはめない', () => {
        const file = { content: 'abc' };
        edit(file, { from: 0, to: 1, insert: 'X' });
        file.content = 'まったく別の内容';
        expect(step(file)).toBeNull();
        expect(file.content).toBe('まったく別の内容');
    });

    it('ペインごとに履歴を分け、スクロール位置を引き継ぐ', () => {
        const file = { content: 'abc' };
        edit(file, { from: 0, to: 1, insert: 'X' });
        file._cmViewState.left.scrollTop = 120;
        edit(file, { from: 1, to: 2, insert: 'Y' });
        expect(file._cmViewState.left.scrollTop).toBe(120);
        expect(undoSourceEdit(file, 'right')).toBeNull();
    });
});
