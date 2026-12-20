import { test, expect } from '@playwright/test';

/*
   ファイル内検索と置換を、本物の画面で確かめる。JH Doc のプレビューは枠 (iframe) の中を探すので、
   焦点の移り方・枠から届くキー・隠れた所を開く動きは jsdom では分からない。
*/
let page;
/** アプリを開き、その中身のタブを作る */
async function open(p, name, content) {
    page = p;
    page.on('pageerror', (e) => { if (!/transformCallback|'invoke'|'metadata'/.test(e.message)) throw e; }); // Tauri の中でないため
    await page.goto('/');
    await expect(page.locator('#welcome-screen')).toBeVisible();
    await page.evaluate(async ([n, c]) => {
        const ed = await import('/src/modules/core/Editor.js');
        if (n.endsWith('.jhdoc')) await ed.createNewFileOfType('jhdoc', c);
        else await ed.createNewFileOfType('txt', c);
    }, [name, content]);
}
const text = () => page.evaluate(async () => { const { State } = await import('/src/modules/core/Store.js'); return State.openFiles[State.activeTabIndex].content.replace(/\r\n/g, '\n'); });
const count = () => page.locator('#search-match-count');
const status = () => page.locator('#search-status-count');
const dock = () => page.locator('#search-panel');

test.describe('置換', () => {
    const open3 = async (p) => {
        await open(p, 'a.txt', 'cat one\ncat two\ndog\ncat three\n');
        await page.locator('.cm-content').click();
        await page.keyboard.press('Control+Home');
        await page.keyboard.press('Control+f');
        await page.keyboard.press('Alt+p');
        await expect(page.locator('#find-input')).toBeFocused(); // 探す語がまだない
        await page.keyboard.type('cat');
        await expect(count()).toHaveText('1 / 3');
    };

    test('置換の行は検索の行の下に出る', async ({ page: p }) => {
        await open3(p);
        const f = await page.locator('#find-input').boundingBox(), r = await page.locator('#replace-input').boundingBox();
        expect(r.y).toBeGreaterThan(f.y + f.height);
        expect(Math.abs(r.x - f.x)).toBeLessThan(2);
    });

    test('検索欄の Enter は探すだけで閉じず、置換欄の Enter はそのヒットから 1 つずつ置き換える', async ({ page: p }) => {
        await open3(p);
        await page.keyboard.press('Enter'); await expect(count()).toHaveText('1 / 3');
        await page.keyboard.press('Enter'); await expect(count()).toHaveText('2 / 3');
        await expect(dock()).toBeVisible();
        await expect(page.locator('#find-input')).toBeFocused();
        expect(await text()).toBe('cat one\ncat two\ndog\ncat three\n');
        await page.keyboard.press('Tab'); await page.keyboard.type('fox');
        await page.keyboard.press('Enter');
        await expect.poll(text).toBe('cat one\nfox two\ndog\ncat three\n');
        await expect(count()).toHaveText('2 / 2');
        await expect(page.locator('#replace-input')).toBeFocused();
        await page.keyboard.press('Enter');
        await expect.poll(text).toBe('cat one\nfox two\ndog\nfox three\n');
        await expect(count()).toHaveText('1 / 1'); // 飛ばした先頭のヒットへ戻る
        await page.keyboard.press('Shift+Enter'); // 前のヒットへ。置き換えない
        expect(await text()).toContain('cat one');
        await page.locator('#replace-btn').click();
        await expect.poll(text).toBe('fox one\nfox two\ndog\nfox three\n');
    });

    test('本文をクリックしたあとは、そこから先のヒットを見せてから置き換える', async ({ page: p }) => {
        await open3(p);
        await page.locator('#replace-input').fill('fox');
        await page.locator('.cm-line', { hasText: 'dog' }).click();
        await page.locator('#replace-btn').click();
        await expect(count()).toHaveText('3 / 3');
        expect(await text()).not.toContain('fox');
        await page.locator('#replace-btn').click();
        await expect.poll(text).toBe('cat one\ncat two\ndog\nfox three\n');
    });

    test('置換の行を出していなければ、Enter はヒットへ移って閉じる', async ({ page: p }) => {
        await open(p, 'a.txt', 'cat one\ncat two\n');
        await page.locator('.cm-content').click();
        await page.keyboard.press('Control+f'); await page.keyboard.type('cat');
        await expect(count()).toContainText('/ 2');
        await page.keyboard.press('Enter');
        await expect(dock()).toBeHidden();
        await expect(status()).toContainText('/ 2');
    });
});

test.describe('JH Doc のプレビュー', () => {
    const BODY = `jhdoc: 1
type: document
catalog: 1
meta: { title: 検索の試し, lang: ja }
theme: { base: default }
body:
  - id: a
    part: text
    text: 最初の **りん**ごの話
  - id: gap
    part: list
    items: [${Array.from({ length: 70 }, (_, i) => `行${i}`).join(', ')}]
  - id: t
    part: tabs
    labels: [一, 二]
    children:
      - { id: t1, part: text, text: 表の面 }
      - { id: t2, part: text, text: 裏のりんご }
  - id: m
    part: more
    title: 詳しく
    children: [{ id: m1, part: text, text: 畳んだりんご }]
`;
    let frame;
    const marks = () => frame.locator('body').evaluate(() => [CSS.highlights.get('jh-find')?.size || 0, [...(CSS.highlights.get('jh-find-now') || [])].map(String).join()]);
    const openDoc = async (p, body = BODY) => {
        await open(p, 'a.jhdoc', body);
        frame = page.frameLocator('iframe.jhdoc-view-frame');
        await expect(frame.locator('.jh-cover-title, .deck .active').first()).toBeVisible({ timeout: 15000 });
        await page.waitForTimeout(300);
    };

    test('枠の中から Ctrl+F で探せて、F3 で隠れた所も開いて進み、Esc で消える', async ({ page: p }) => {
        await openDoc(p);
        await frame.locator('.jh-cover-title').click(); // 焦点は枠の中
        await page.keyboard.press('Control+f');
        await expect(page.locator('#find-input')).toBeFocused();
        await page.keyboard.type('りんご');
        await expect(count()).toHaveText('1 / 3'); // 太字で分かれた文字も 1 つ。目次や畳んだ所の外は数えない
        expect(await marks()).toEqual([3, 'りんご']);
        await page.keyboard.press('Enter');
        await expect(dock()).toBeHidden();
        await expect(status()).toHaveText('1 / 3');
        await expect(frame.locator('[data-jh-id="t2"]').first()).toBeHidden();
        await page.keyboard.press('F3');
        await expect(status()).toHaveText('2 / 3');
        await expect(frame.locator('[data-jh-id="t2"]').first()).toBeInViewport();
        await page.keyboard.press('Control+k');
        await expect(status()).toHaveText('3 / 3');
        await expect(frame.locator('[data-jh-id="m1"]').first()).toBeInViewport();
        await page.keyboard.press('Shift+F3');
        await expect(status()).toHaveText('2 / 3');
        await page.keyboard.press('Escape');
        await expect(page.locator('#search-status-bar')).toBeHidden();
        expect(await marks()).toEqual([0, '']);
    });

    test('文書が変わると数え直し、置換は原文に触らない', async ({ page: p }) => {
        await openDoc(p);
        await page.keyboard.press('Control+f'); await page.keyboard.type('りんご');
        await expect(count()).toHaveText('1 / 3');
        const before = await text();
        await page.keyboard.press('Alt+p'); await expect(page.locator('#replace-input')).toBeFocused(); await page.keyboard.type('みかん');
        await page.keyboard.press('Enter'); await page.keyboard.press('Alt+a');
        expect(await text()).toBe(before);
        await page.keyboard.press('Escape');
        const el = frame.locator('[data-jh-id="a"][data-jh-field="text"]');
        await el.click(); await page.keyboard.press('End'); await page.keyboard.type('。りんご'); await page.keyboard.press('Control+s');
        await expect(status()).toContainText('/ 4');
    });

    test('スライドでは、ヒットのある 1 枚へ移る', async ({ page: p }) => {
        await openDoc(p, `jhdoc: 1
type: slides
catalog: 1
meta: { title: 試し }
body:
  - { id: s1, part: slide, title: 一枚目, children: [{ id: a, part: text, text: なし }] }
  - { id: s2, part: slide, title: 二枚目, children: [{ id: b, part: text, text: りんご }] }
`);
        await page.keyboard.press('Control+f'); await page.keyboard.type('りんご');
        await expect(count()).toHaveText('1 / 1');
        await expect(frame.locator('section.slide.active')).toContainText('りんご');
    });
});
