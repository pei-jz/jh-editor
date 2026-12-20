import { describe, it, expect } from 'vitest';
import {
    MIN_SHARE, TerminalGroups, layoutOf, leaves, moveDivider, neighborOf, removeLeaf, splitLeaf, tiled,
} from '../src/modules/utils/TerminalGrid.js';

// 1 | 2
//   | 3
const L = splitLeaf(splitLeaf({ id: '1' }, '1', 'row', '2'), '2', 'col', '3');
const boxes = (tree) => Object.fromEntries(layoutOf(tree).panes.map(({ id, ...b }) => [id, b]));

describe('splitting a pane', () => {
    it('halves the pane and nests the other direction', () => {
        expect(leaves(L)).toEqual(['1', '2', '3']);
        expect(boxes(L)).toEqual({
            1: { x: 0, y: 0, w: 0.5, h: 1 }, 2: { x: 0.5, y: 0, w: 0.5, h: 0.5 }, 3: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
        });
    });

    it('keeps one row when splitting the same way again', () => {
        const row = splitLeaf(splitLeaf({ id: '1' }, '1', 'row', '2'), '1', 'row', '3');
        expect(leaves(row)).toEqual(['1', '3', '2']);
        expect(row.sizes).toEqual([0.25, 0.25, 0.5]);
    });

    it('leaves a tree without the pane as it is', () => {
        expect(splitLeaf({ id: '1' }, '9', 'row', '2')).toEqual({ id: '1' });
    });
});

describe('closing a pane', () => {
    it('gives its room to the others and drops a split of one', () => {
        expect(removeLeaf(L, '3')).toEqual({ dir: 'row', kids: [{ id: '1' }, { id: '2' }], sizes: [0.5, 0.5] });
        expect(removeLeaf(removeLeaf(L, '3'), '1')).toEqual({ id: '2' });
        expect(removeLeaf({ id: '1' }, '1')).toBeNull();
        const row = { dir: 'row', kids: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], sizes: [0.5, 0.25, 0.25] };
        expect(removeLeaf(row, 'a').sizes).toEqual([0.5, 0.5]);
        expect(removeLeaf({ dir: 'row', kids: [{ id: 'a' }], sizes: [1] }, 'a')).toBeNull();
    });
});

describe('dividers', () => {
    it('lie between the panes and know their split', () => {
        expect(layoutOf(L).dividers).toEqual([
            { path: [], index: 0, dir: 'row', x: 0.5, y: 0, length: 1, span: 1 },
            { path: [1], index: 0, dir: 'col', x: 0.5, y: 0.5, length: 0.5, span: 1 },
        ]);
        expect(layoutOf(null)).toEqual({ panes: [], dividers: [] });
    });

    it('move only the two panes beside them, down to a minimum', () => {
        expect(moveDivider(L, [1], 0, 0.2).kids[1].sizes).toEqual([0.7, expect.closeTo(0.3)]);
        expect(moveDivider(L, [1], 0, 0.2).sizes).toEqual([0.5, 0.5]);
        expect(moveDivider(L, [], 0, 5).sizes[1]).toBeCloseTo(MIN_SHARE);
        expect(moveDivider(L, [], 0, -5).sizes[0]).toBeCloseTo(MIN_SHARE);
    });
});

describe('the pane next door', () => {
    it('is found in all four directions', () => {
        expect(neighborOf(L, '2', 'down')).toBe('3');
        expect(neighborOf(L, '3', 'up')).toBe('2');
        expect(neighborOf(L, '3', 'left')).toBe('1');
        expect(['2', '3']).toContain(neighborOf(L, '1', 'right'));
    });

    it('is nothing at the edge or for an unknown pane', () => {
        expect(neighborOf(L, '1', 'left')).toBeNull();
        expect(neighborOf(L, '1', 'up')).toBeNull();
        expect(neighborOf(L, '9', 'up')).toBeNull();
    });
});

describe('groups', () => {
    const make = () => { const g = new TerminalGroups(); ['1', '2', '3'].forEach((id) => g.add(id)); return g; };

    it('show one terminal each until some are put together', () => {
        const g = make();
        expect(g.shownWith('2')).toEqual(['2']);
        expect(g.place('3', '1', 'row')).toBe(true);
        expect(g.shownWith('1')).toEqual(['1', '3']);
        expect(g.ids()).toEqual(['1', '3', '2']);
    });

    it('move a terminal within its own group', () => {
        const g = make();
        g.place('2', '1', 'row');
        expect(g.place('2', '1', 'col')).toBe(true);
        expect(g.of('1').dir).toBe('col');
    });

    it('refuse a target that is missing or the terminal itself', () => {
        const g = make();
        expect(g.place('1', '1', 'row')).toBe(false);
        expect(g.place('1', '9', 'row')).toBe(false);
        expect(g.ids()).toEqual(['1', '2', '3']);
    });

    it('detach and remove', () => {
        const g = make();
        g.place('2', '1', 'row');
        expect(g.detach('2')).toBe(true);
        expect(g.shownWith('1')).toEqual(['1']);
        expect(g.detach('2')).toBe(false);
        expect(g.detach('9')).toBe(false);
        g.remove('2');
        g.remove('9');
        expect(g.ids()).toEqual(['1', '3']);
        expect(g.shownWith(null)).toEqual([]);
    });
});

describe('showing every terminal together', () => {
    it('lines up to three along the longer side', () => {
        expect(tiled(['1'], true)).toEqual({ id: '1' });
        expect(boxes(tiled(['1', '2'], true))).toEqual({ 1: { x: 0, y: 0, w: 0.5, h: 1 }, 2: { x: 0.5, y: 0, w: 0.5, h: 1 } });
        expect(tiled(['1', '2', '3'], false).dir).toBe('col');
    });

    it('uses two lines from four on', () => {
        const b = boxes(tiled(['1', '2', '3', '4', '5'], true));
        expect([b[1], b[2], b[3]].every((p) => p.y === 0 && p.h === 0.5)).toBe(true);
        expect([b[4], b[5]].every((p) => p.y === 0.5 && p.w === 0.5)).toBe(true);
    });

    it('joins and separates the groups, keeping the order', () => {
        const g = new TerminalGroups();
        g.arrange(true, true);
        expect(g.list).toEqual([]);
        ['1', '2', '3'].forEach((id) => g.add(id));
        g.place('3', '1', 'col');
        g.arrange(true, true);
        expect(g.shownWith('2')).toEqual(['1', '3', '2']);
        g.arrange(false, true);
        expect(g.list).toEqual([{ id: '1' }, { id: '3' }, { id: '2' }]);
    });
});
