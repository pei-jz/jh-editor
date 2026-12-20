import { test, expect } from '@playwright/test';
import { parse } from 'yaml';

/* スライドの中に部品を足す・欄を書き足す (JhDocSlides.frame.js)。画面は tests/e2e/jhdoc.html */
const DECK = `body:
  - { id: cover, part: slide, layout: title, title: 表紙 }
  - id: empty
    part: slide
    title: 課題
  - id: plan
    part: slide
    title: 進め方
    children:
      - { id: plan-body, part: placeholder, intent: 予定 }`;
let page, frame;
async function open(p) {
    page = p;
    page.on('pageerror', (e) => { throw e; });
    await page.goto(`/tests/e2e/jhdoc.html?${new URLSearchParams({ body: DECK })}`);
    frame = page.frameLocator('iframe.jhdoc-view-frame');
    await page.waitForFunction(() => window.view && window.file);
    await page.evaluate(() => { file.content = file.content.replace('type: document', 'type: slides'); view.render(file.content, file); });
    await expect(frame.locator('section.slide.active')).toBeVisible({ timeout: 15000 });
    await settled();
}
const settled = () => expect.poll(() => page.evaluate(() => view.ready && view._drawn === view._seq)).toBe(true);
const slides = async () => parse(await page.evaluate(() => file.content)).body;
const block = async (id) => (await slides()).find((s) => s.id === id);
const go = async (i) => { await page.evaluate((n) => view.frame.contentWindow.postMessage({ jhdeck: 1, type: 'goto', index: n, step: 99 }, '*'), i); await expect(active()).toHaveAttribute('data-jh-id', (await slides())[i].id); };
const active = () => frame.locator('section.slide.active');
const part = (name) => page.locator('.jp-item').filter({ has: page.locator(`.jp-name:text-is("${name}")`) });
const bar = (act) => frame.locator(`#jh-host-bar [data-act="${act}"]`);

test('中身のないスライドに、ボタンから部品を足して、その場で直せる', async ({ page: p }) => {
    await open(p); await go(1);
    await active().locator('.jh-host-slide-btn').click();
    await part('card').dblclick();
    await expect.poll(async () => ((await block('empty')).children || []).map((c) => c.part)).toEqual(['card']);
    await settled();
    await expect(active()).toHaveAttribute('data-jh-id', 'empty');
    await expect(active().locator('.jh-host-slide-btn')).toHaveCount(0);
    const title = active().locator('[data-jh-field="title"]').nth(1);
    await title.click(); await expect(frame.locator('[data-jh-host-editing]')).toBeVisible();
    await page.keyboard.type('困りごと'); await page.keyboard.press('Enter');
    await expect.poll(async () => (await block('empty')).children[0].title).toBe('困りごと');
});

test('スライドの「+」で次の 1 枚を足すと、見本が出て、足したスライドへ移る', async ({ page: p }) => {
    await open(p); await go(1);
    await active().locator('h2').hover(); await bar('add').click();
    await part('slide').click();
    await expect(page.frameLocator('.jp-frame').locator('section.slide.active h2')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await slides()).length).toBe(4);
    const added = (await slides())[2];
    expect(added.children[0].part).toBe('text');
    await expect(active()).toHaveAttribute('data-jh-id', added.id);
    // 前へ動かすと、動かした先の 1 枚を見せる
    await settled();
    await active().locator('h2').hover(); await bar('up').click();
    await expect.poll(async () => (await slides())[1].id).toBe(added.id);
    await expect(active()).toHaveAttribute('data-jh-id', added.id);
});

test('未記入の所は、余白を押せば文で書け、ボタンなら部品に替わる', async ({ page: p }) => {
    await open(p); await go(2);
    await active().locator('.jh-placeholder-tag').click();
    await expect(frame.locator('[data-jh-host-editing]')).toBeVisible();
    await page.keyboard.press('Escape');
    await active().locator('.jh-host-slide-btn').click();
    await expect(part('placeholder')).toHaveCount(0);
    await part('timeline').dblclick();
    await expect.poll(async () => (await block('plan')).children).toMatchObject([{ id: 'plan-body', part: 'timeline' }]);
});

test('表紙の副題などを足し、空にすると消える。やめると何も変わらない', async ({ page: p }) => {
    await open(p); await go(0);
    const before = await page.evaluate(() => file.content);
    const start = async (field) => { await page.mouse.move(5, 5); await active().locator('h1').hover(); await frame.locator(`#jh-host-bar [data-field="${field}"]`).click(); await expect(frame.locator('[data-jh-host-editing]')).toBeVisible(); };
    await start('subtitle'); await page.keyboard.press('Escape');
    await expect(active().locator('.subtitle')).toHaveCount(0);
    expect(await page.evaluate(() => file.content)).toBe(before);
    await start('subtitle'); await page.keyboard.type('来期の案'); await page.keyboard.press('Enter');
    await expect.poll(async () => (await block('cover')).subtitle).toBe('来期の案');
    await settled();
    await start('meta'); await page.keyboard.type('12 月'); await page.keyboard.press('Enter');
    await expect.poll(async () => (await block('cover')).meta).toBe('12 月');
    await settled();
    await active().locator('.subtitle').click(); await expect(frame.locator('[data-jh-host-editing]')).toBeVisible();
    await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await page.keyboard.press('Enter');
    await expect.poll(async () => 'subtitle' in (await block('cover'))).toBe(false);
});

test('読むだけの表示では、足すボタンを出さない', async ({ page: p }) => {
    await open(p); await go(1);
    await expect(active().locator('.jh-host-slide-btn')).toBeVisible();
    await page.evaluate(() => view._setEdit(false));
    await expect(active().locator('.jh-host-slide-btn')).toBeHidden();
});
