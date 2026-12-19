import { describe, expect, it } from 'vitest';
import { cleanShares, dragShares } from '../src/modules/utils/ColumnShares.js';

const MIN = { name: 120, size: 64, modified: 124, type: 50 };
const SHARES = { name: 55, size: 12, modified: 20, type: 13 };
const px = (width, shares = SHARES) => Object.fromEntries(Object.entries(shares).map(([k, v]) => [k, (width * v) / 100]));
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);

describe('column shares', () => {
    it('moves space to the neighbour and leaves the others alone', () => {
        const next = dragShares(px(1000), SHARES, 'name', 'size', -100, MIN);
        expect(next).toEqual({ name: 45, size: 22, modified: 20, type: 13 });
    });

    it('stops at the least width of either column', () => {
        expect(dragShares(px(1000), SHARES, 'name', 'size', 900, MIN).size).toBeCloseTo(6.4);
        expect(dragShares(px(1000), SHARES, 'name', 'size', -900, MIN).name).toBeCloseTo(12);
    });

    it('keeps the share of a column hidden in a narrow pane', () => {
        const { type, ...shown } = px(400);
        const next = dragShares(shown, SHARES, 'name', 'size', -20, MIN);
        expect(next.type).toBe(13);
        expect(sum(next)).toBeCloseTo(100, 1);
    });

    it('does nothing where neither can give way', () => {
        expect(dragShares({ name: 120, size: 64 }, SHARES, 'name', 'size', 30, MIN)).toEqual(SHARES);
    });

    it('falls back to the defaults on anything unusable', () => {
        for (const bad of [null, 3, {}, { name: 50 }, { ...SHARES, size: 0 }, { ...SHARES, type: 'x' }]) expect(cleanShares(bad, SHARES)).toEqual(SHARES);
        expect(cleanShares({ ...SHARES, name: 70, extra: 1 }, SHARES)).toEqual({ ...SHARES, name: 70 });
    });
});
