import { test, expect } from '@playwright/test';

/* Splitting the terminal panel, on tests/e2e/terminal.html: the real TerminalManager and xterm, with stand-in shells. */
const pane = (page, id) => page.locator(`.terminal-instance[data-term-id="${id}"]`);
const item = (page, n) => page.locator('.terminal-list-item').nth(n);
const menu = (page, label) => page.locator('#context-menu .context-menu-item', { hasText: label });
const active = (page) => page.evaluate(() => window.terms.activeId);
const typedInto = (page) => page.evaluate(() => window.calls.filter((c) => c[0] === 'write_to_pty').map((c) => c[1].id + c[1].data));
const sizes = (page) => page.evaluate(() => Object.fromEntries(window.calls.filter((c) => c[0] === 'resize_pty').map((c) => [c[1].id, [c[1].cols, c[1].rows]])));

test.beforeEach(async ({ page }) => {
    page.on('pageerror', (e) => { throw e; });
    await page.goto('/tests/e2e/terminal.html');
    await page.waitForFunction(() => window.ready);
    await page.locator('#new-terminal-btn').click();
    await expect(pane(page, 1)).toBeVisible();
});

async function split(page, label) {
    const n = await page.locator('.terminal-instance').count();
    await page.locator('#split-terminal-btn').click();
    await menu(page, label).click();
    await expect(page.locator('.terminal-list-item')).toHaveCount(n + 1);
    await expect.poll(() => active(page)).toBe(String(n + 1));
}

test('split right and down: all are on screen, side by side, and each shell knows its size', async ({ page }) => {
    await split(page, 'Split to the right');
    await split(page, 'Split downward');
    const [a, b, c] = await Promise.all([1, 2, 3].map((n) => pane(page, n).boundingBox()));
    expect(a.x + a.width).toBeLessThanOrEqual(b.x);
    expect(b.y + b.height).toBeLessThanOrEqual(c.y);
    expect(Math.abs(b.x - c.x)).toBeLessThan(1);
    await expect.poll(async () => { const s = await sizes(page); return s[1][1] > s[2][1] && s[2][1] === s[3][1]; }).toBe(true);
    await page.evaluate(() => { window.say(1, 'from one'); window.say(3, 'from three'); });
    await expect(pane(page, 1).locator('.xterm-rows')).toContainText('from one');
    await expect(pane(page, 3).locator('.xterm-rows')).toContainText('from three');
});

test('typing goes to the pane clicked, and Ctrl+Alt+arrows move between panes', async ({ page }) => {
    await split(page, 'Split to the right');
    await pane(page, 1).click();
    await expect.poll(() => active(page)).toBe('1');
    await page.keyboard.type('x');
    await page.keyboard.press('Control+Alt+ArrowRight');
    await expect.poll(() => active(page)).toBe('2');
    await page.waitForTimeout(50); // the keyboard follows on the next turn
    await page.keyboard.type('y');
    await page.keyboard.press('Control+Alt+ArrowRight'); // at the edge: stays
    await expect.poll(() => typedInto(page)).toEqual(['1x', '2y']);
    expect(await active(page)).toBe('2');
});

test('the keys split too, and stop at the cap', async ({ page }) => {
    await pane(page, 1).click();
    await page.keyboard.press('Alt+Shift+Equal');
    await expect(page.locator('.terminal-list-item')).toHaveCount(2);
    await page.waitForTimeout(50);
    await page.keyboard.press('Alt+Shift+Minus');
    await expect(page.locator('.terminal-list-item')).toHaveCount(3);
    await page.evaluate(async () => { for (let i = 0; i < 4; i++) await window.terms.splitActive('row'); });
    await expect(page.locator('.terminal-list-item')).toHaveCount(5);
    expect(await typedInto(page)).toEqual([]);
});

test('dragging a divider changes the two panes beside it', async ({ page }) => {
    await split(page, 'Split to the right');
    const before = await pane(page, 1).boundingBox();
    const d = await page.locator('.terminal-divider').boundingBox();
    await page.mouse.move(d.x + 3, d.y + 100);
    await page.mouse.down();
    await page.mouse.move(d.x - 197, d.y + 100, { steps: 4 });
    await page.mouse.up();
    const after = await pane(page, 1).boundingBox();
    expect(Math.abs(before.width - after.width - 200)).toBeLessThan(3);
    await page.mouse.move(d.x + 200, d.y + 100);
    expect((await pane(page, 1).boundingBox()).width).toBe(after.width);
});

test('running terminals can be put together from the list, and taken apart again', async ({ page }) => {
    await page.locator('#new-terminal-btn').click();
    await expect(pane(page, 2)).toBeVisible();
    await expect(pane(page, 1)).toBeHidden();
    await item(page, 0).click({ button: 'right' });
    await menu(page, 'Show to the right').click();
    await expect(pane(page, 1)).toBeVisible();
    await expect(pane(page, 2)).toBeVisible();
    await expect(page.locator('.terminal-list-item.split-first, .terminal-list-item.split-last')).toHaveCount(2);
    await pane(page, 1).click({ button: 'right' });
    await menu(page, 'Take out of the split').click();
    await expect(pane(page, 2)).toBeHidden();
    await expect(page.locator('.terminal-divider')).toHaveCount(0);
    await item(page, 0).click();
    await expect(pane(page, 2)).toBeVisible();
    expect(await page.evaluate(() => window.calls.filter((c) => c[0] === 'stop_pty').length)).toBe(0);
});

test('a shell that exits leaves its room to the others; the last one leaves the panel empty', async ({ page }) => {
    await split(page, 'Split to the right');
    const half = (await pane(page, 1).boundingBox()).width;
    await page.evaluate(() => window.exit(2));
    await expect(pane(page, 2)).toHaveCount(0);
    await expect.poll(async () => (await pane(page, 1).boundingBox()).width).toBeGreaterThan(half * 1.9);
    expect(await active(page)).toBe('1');
    await page.evaluate(() => window.terms.splitActive('col'));
    await expect(pane(page, 3)).toBeVisible();
    await page.evaluate(() => window.exit(1)); // not the active one
    await expect(page.locator('.terminal-list-item')).toHaveCount(1);
    await page.evaluate(() => window.exit(3));
    await expect(page.locator('.terminal-instance')).toHaveCount(0);
});

const another = async (page, n) => { await page.locator('#new-terminal-btn').click(); await expect(pane(page, n)).toBeVisible(); };
const groundOf = (page, id) => pane(page, id).evaluate((el) => getComputedStyle(el, '::before').backgroundColor);

test('the button in the list puts a running terminal beside the current one', async ({ page }) => {
    await another(page, 2);
    await expect(item(page, 1).locator('.is-beside')).toHaveCount(0); // already on screen
    await item(page, 0).locator('.is-beside').click();
    const [a, b] = await Promise.all([1, 2].map((n) => pane(page, n).boundingBox()));
    expect(b.x + b.width).toBeLessThanOrEqual(a.x);
    await expect(page.locator('.is-beside')).toHaveCount(0);
});

test('the split button shows every open terminal together, and one at a time again', async ({ page }) => {
    for (const n of [2, 3, 4]) await another(page, n);
    await page.locator('#split-terminal-btn').click();
    await menu(page, 'Show all open terminals together').click();
    for (const n of [1, 2, 3, 4]) await expect(pane(page, n)).toBeVisible();
    await expect(page.locator('.terminal-divider')).toHaveCount(3);
    expect(await active(page)).toBe('4');
    await page.locator('#split-terminal-btn').click();
    await expect(menu(page, 'Show all open terminals together')).toHaveCount(0);
    await menu(page, 'Show one at a time').click();
    await expect(page.locator('.terminal-instance:visible')).toHaveCount(1);
    expect(await page.evaluate(() => window.calls.filter((c) => c[0] === 'stop_pty').length)).toBe(0);
});

test('a background belongs to one terminal, and can go back to the theme', async ({ page }) => {
    await split(page, 'Split to the right');
    const theme = await groundOf(page, 1);
    await item(page, 1).locator('.is-color').click();
    const picker = page.locator('.terminal-bg-picker');
    await picker.locator('[data-color="#14213d"]').click();
    expect(await groundOf(page, 2)).toBe('rgb(20, 33, 61)');
    expect(await groundOf(page, 1)).toBe(theme);
    expect(await page.evaluate(() => window.terms.sessions.get('2').term.options.theme.foreground)).toBe('#e4e4e4');
    await picker.locator('input[type=color]').fill('#fdf6e3');
    expect(await groundOf(page, 2)).toBe('rgb(253, 246, 227)');
    await page.evaluate(() => window.terms.applyTheme()); // the app theme changed
    expect(await groundOf(page, 2)).toBe('rgb(253, 246, 227)');
    await picker.locator('.terminal-bg-reset').click();
    expect(await groundOf(page, 2)).toBe(theme);
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await another(page, 3);
    expect(await groundOf(page, 3)).toBe(theme);
});

test('a background kept for the shell is used by new terminals until unticked', async ({ page }) => {
    await pane(page, 1).click({ button: 'right' });
    await menu(page, 'Background color').click();
    const picker = page.locator('.terminal-bg-picker');
    await picker.locator('[data-color="#12291f"]').click();
    await picker.locator('input[type=checkbox]').check();
    await page.mouse.click(5, 300); // outside
    await expect(picker).toHaveCount(0);
    await another(page, 2);
    expect(await groundOf(page, 2)).toBe('rgb(18, 41, 31)');
    await item(page, 1).click({ button: 'right' });
    await menu(page, 'Background color').click();
    await picker.locator('input[type=checkbox]').uncheck();
    await page.keyboard.press('Escape');
    await another(page, 3);
    expect(await groundOf(page, 3)).not.toBe('rgb(18, 41, 31)');
    expect(await groundOf(page, 2)).toBe('rgb(18, 41, 31)');
});
