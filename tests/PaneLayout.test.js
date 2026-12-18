import { describe, it, expect } from 'vitest';
import {
    layoutPanes, layoutRects, splitPaneIn, removePaneFrom, renamePaneIn, neighbourOf, setRatio, validLayout,
} from '../src/modules/core/PaneLayout.js';

const right = splitPaneIn('left', 'left', 'horizontal', 'right');
const near = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, +v.toFixed(4)]));

describe('PaneLayout', () => {
    it('gives panes in a row equal room', () => {
        const { panes } = layoutRects(splitPaneIn(right, 'right', 'horizontal', 'third'));
        expect(Object.values(panes).map((r) => +r.w.toFixed(4))).toEqual([0.3333, 0.3333, 0.3333]);
    });

    it('makes a pane beside two stacked, and a two by two grid', () => {
        const three = splitPaneIn(right, 'right', 'vertical', 'third');
        expect(near(layoutRects(three).panes.left)).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
        expect(near(layoutRects(three).panes.third)).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
        const four = splitPaneIn(three, 'left', 'vertical', 'fourth');
        expect(Object.values(layoutRects(four).panes).map((r) => r.w * r.h)).toEqual([0.25, 0.25, 0.25, 0.25]);
        expect(layoutRects(four).dividers).toHaveLength(3);
    });

    it('keeps a divider the user moved where it was', () => {
        const tree = splitPaneIn('left', 'left', 'horizontal', 'right');
        setRatio(tree, 0.7);
        expect(layoutRects(splitPaneIn(tree, 'right', 'horizontal', 'third')).panes.left.w).toBe(0.7);
        setRatio(tree, 5);
        expect(tree.ratio).toBe(0.9);
    });

    it('gives a closed pane\'s room to its neighbour', () => {
        const three = splitPaneIn(right, 'right', 'vertical', 'third');
        expect(neighbourOf(three, 'third')).toBe('right');
        expect(neighbourOf(three, 'left')).toBe('right');
        const without = removePaneFrom(three, 'left');
        expect(layoutPanes(without)).toEqual(['right', 'third']);
        expect(layoutPanes(renamePaneIn(without, 'right', 'left'))).toEqual(['left', 'third']);
        expect(removePaneFrom(right, 'right')).toBe('left');
    });

    it('refuses a saved layout that is not whole', () => {
        expect(validLayout(JSON.parse(JSON.stringify(right)))).toEqual(right);
        for (const bad of [null, undefined, 'left', {}, { dir: 'horizontal', a: 'left' },
            { dir: 'horizontal', a: 'left', b: 'left' }, { dir: 'horizontal', a: 'right', b: 'third' },
            { dir: 'diagonal', a: 'left', b: 'right' }, { dir: 'vertical', a: 'left', b: 'fifth' }]) {
            expect(validLayout(bad), JSON.stringify(bad)).toBeNull();
        }
    });
});
