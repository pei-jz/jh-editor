import { test, expect } from '@playwright/test';

/*
   JH Doc のプレビューからソース表示へ移る操作。移るのはボタン・Ctrl+Shift+E・右クリックの項目だけで、
   ダブルクリックでは移らない。画面は tests/e2e/jhdoc.html。
*/
test.describe('ソース表示への切り替え', () => {
    const DOC = `body:
  - id: ch
    part: chart
    type: bar
    labels: [春, 夏]
    series: [{ label: 売上, values: [3, 5] }]
  - id: dg
    part: diagram
    nodes: [{ id: a, label: 画面 }, { id: b, label: 保存先 }]
    edges: [{ from: a, to: b }]
  - id: tb
    part: table
    columns: [品, 数]
    rows: [[りんご, 3]]`;
    for (const mode of ['直す', '読むだけ']) test(`${mode}表示でダブルクリックしても、ソース表示に変わらない。右クリックの項目では変わる`, async ({ page: p }) => {
        const page = p;
        page.on('pageerror', (e) => { throw e; });
        await page.goto(`/tests/e2e/jhdoc.html?${new URLSearchParams({ body: DOC })}`);
        const frame = page.frameLocator('iframe.jhdoc-view-frame');
        await expect(frame.locator('[data-jh-id="ch"] svg').first()).toBeVisible({ timeout: 15000 });
        await page.waitForTimeout(300);
        await page.evaluate(() => { window.shown = []; view._showSource = (at) => window.shown.push(at || null); });
        if (mode === '読むだけ') await page.evaluate(() => view._setEdit(false));
        for (const sel of ['[data-jh-id="ch"] svg', '[data-jh-id="dg"] svg', '[data-jh-id="tb"] td']) {
            await frame.locator(sel).first().dblclick();
            await page.keyboard.press('Escape');
        }
        await page.waitForTimeout(200);
        expect(await page.evaluate(() => window.shown)).toEqual([]);
        if (mode === '読むだけ') return;
        await frame.locator('[data-jh-id="ch"] svg').first().click({ button: 'right' });
        await frame.locator('#jh-host-menu').getByText(/ソース|Show in the source/).click();
        await expect.poll(() => page.evaluate(() => window.shown)).toEqual([{ id: 'ch' }]);
    });
});
