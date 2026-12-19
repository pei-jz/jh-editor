import { test, expect } from '@playwright/test';

/*
   The folder list's columns are shares of the pane: they fill it at any width,
   and the headings stay above their columns. Layout only a real browser does.
*/
const COLS = ['name', 'size', 'modified', 'type'];
/** Left edge and width of each column on screen, in the headings and in the first row. */
const measure = (page) => page.evaluate((cols) => {
    const of = (row) => cols.map((c) => row.querySelector(`.flv-${c}`).getBoundingClientRect()).filter((r) => r.width).map((r) => [Math.round(r.left), Math.round(r.width)]);
    const row = document.querySelector('.flv-list .flv-row');
    const pad = parseFloat(getComputedStyle(row).paddingRight);
    return { head: of(document.querySelector('.flv-head')), row: of(row), end: Math.round(row.getBoundingClientRect().right - pad), cut: [...document.querySelectorAll('.flv-list .flv-row:first-child .flv-modified')].map((e) => e.scrollWidth - e.clientWidth)[0] };
}, COLS);
async function open(page, width) {
    await page.setViewportSize({ width, height: 500 });
    await page.goto('/tests/e2e/folder-list.html');
    await expect(page.locator('.flv-list .flv-row').first()).toBeVisible({ timeout: 15000 });
}

test('the columns fill the pane at any width, in line with their headings', async ({ page }) => {
    await open(page, 1400);
    const share = [];
    for (const [width, shown] of [[1400, 4], [820, 4], [560, 4], [450, 3], [340, 2]]) {
        await page.setViewportSize({ width, height: 500 });
        const m = await measure(page);
        expect(m.row, String(width)).toHaveLength(shown);
        expect(m.head, String(width)).toEqual(m.row);
        const [left, w] = m.row[m.row.length - 1];
        expect(Math.abs(left + w - m.end), String(width)).toBeLessThanOrEqual(1);
        if (shown > 2) expect(m.cut, String(width)).toBeLessThanOrEqual(0);
        share.push(m.row[0][1] / m.row.reduce((s, r) => s + r[1], 0));
    }
    expect(Math.abs(share[0] - share[1])).toBeLessThan(0.02);
});

test('dragging an edge shares the space with the next column, and is kept as a share', async ({ page }) => {
    await open(page, 1000);
    const before = await measure(page);
    const grip = await page.locator('.flv-name .flv-resize').boundingBox();
    await page.mouse.move(grip.x + 2, grip.y + 5);
    await page.mouse.down();
    await page.mouse.move(grip.x - 98, grip.y + 5, { steps: 5 });
    await page.mouse.up();
    const after = await measure(page);
    expect(Math.abs(before.row[0][1] - after.row[0][1] - 100)).toBeLessThan(3);
    expect(Math.abs(after.row[1][1] - before.row[1][1] - 100)).toBeLessThan(3);
    expect(after.row.slice(2)).toEqual(before.row.slice(2));
    expect(after.head).toEqual(after.row);
    // Half the pane, half of each column; the choice survives a restart
    await open(page, 1500);
    const wide = await measure(page);
    const part = (m) => m.row[0][1] / m.row.reduce((s, r) => s + r[1], 0);
    expect(Math.abs(part(wide) - part(after))).toBeLessThan(0.01);
    await page.locator('.flv-name .flv-resize').dblclick();
    expect(part(await measure(page))).toBeCloseTo(0.55, 1);
});
