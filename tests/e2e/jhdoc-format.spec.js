import { test, expect } from '@playwright/test';
import { parse } from 'yaml';

/*
   JH Doc のプレビューの書式バーと、部品の設定。選択・焦点・日本語変換は jsdom にないので、本物のブラウザで確かめる。
   計算だけの確かめは tests/JhDocInlineMarks.test.js と tests/JhDocPartSettings.test.js。
*/
const BODY = `body:
  - id: a
    part: text
    text: 前の **太い** 言葉と後ろ
  - id: s
    part: section
    title: 章の題
    children:
      - id: c
        part: callout
        variant: warn
        text: 気を付ける
      - id: k
        part: code
        lang: js
        code: let a = 1;
  - id: l
    part: list
    items: [いちご, りんご]
  - id: tb
    part: table
    columns: [品, 数]
    rows:
      - [りんご, 3]
  - id: e
    part: text
    text: 終わりの文`;

let page, frame;
async function open(p, params = { body: BODY }) {
    page = p;
    page.on('pageerror', (e) => { throw e; });
    await page.goto(`/tests/e2e/jhdoc.html?${new URLSearchParams(params)}`);
    frame = page.frameLocator('iframe.jhdoc-view-frame');
    await expect(frame.locator('.jh-cover-title, .deck .active').first()).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(300);
}
const src = () => page.evaluate(() => window.file.content);
const find = (list, id) => { for (const b of list || []) { if (b.id === id) return b; const k = find(b.children, id); if (k) return k; } return null; };
const block = async (id) => find(parse(await src()).body, id);
const field = (id, f) => frame.locator(`[data-jh-id="${id}"][data-jh-field="${f}"]`);
const bar = () => frame.locator('#jh-host-fmt .row');
const btn = (kind) => frame.locator(`#jh-host-fmt [data-fmt="${kind}"]`);
const set = () => frame.locator('#jh-host-set');
const press = async (...keys) => { for (const k of keys) { await page.keyboard.press(k); await page.waitForTimeout(40); } };
/** 欄の中の文字を、マウスで選んだのと同じ形にする */
const pick = (loc, word) => loc.evaluate((el, w) => {
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n;
    while ((n = tw.nextNode())) { const i = n.nodeValue.indexOf(w); if (i >= 0) { getSelection().setBaseAndExtent(n, i, n, i + w.length); return; } }
    throw new Error(w);
}, word);
const picked = () => frame.locator('body').evaluate(() => String(getSelection()));
const overlap = async (a, b) => { const [p, q] = [await a.boundingBox(), await b.boundingBox()]; return p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height; };

test.describe('書式バー', () => {
    test('直している欄で選ぶと出て、付け外しでき、確定すると原文に入る', async ({ page: p }) => {
        await open(p);
        const el = field('a', 'text');
        await el.click(); await expect(el).toHaveAttribute('data-jh-host-editing', '');
        await expect(bar()).toBeHidden();
        await pick(el, '言葉'); await expect(bar()).toBeVisible();
        expect(await overlap(bar(), frame.locator('#jh-host-ask'))).toBe(false);
        await btn('strong').click();
        await expect(el).toHaveText('前の **太い** **言葉**と後ろ');
        expect(await picked()).toBe('言葉');
        await expect(btn('strong')).toHaveClass(/is-on/);
        await btn('strong').click();
        await expect(el).toHaveText('前の **太い** 言葉と後ろ');
        await btn('role').click();
        const line = await el.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return { y: r.y, h: r.height }; }), f = await page.locator('iframe.jhdoc-view-frame').boundingBox();
        const list = await frame.locator('#jh-host-fmt .roles').boundingBox(); // 選んだ行に重ならない
        expect(list.y >= f.y + line.y + line.h || list.y + list.height <= f.y + line.y).toBe(true);
        await frame.locator('#jh-host-fmt [data-role="danger"]').click();
        await expect(el).toHaveText('前の **太い** [言葉]{.danger}と後ろ');
        await press('End', 'Enter', 'Escape');
        await expect.poll(async () => (await block('a')).text).toBe('前の **太い** [言葉]{.danger}と後ろ');
        await expect(field('a', 'text').locator('.danger')).toHaveText('言葉');
        await expect(bar()).toBeHidden();
    });

    test('ブラウザの Ctrl+Z で、付けた記号だけが戻る', async ({ page: p }) => {
        await open(p);
        const el = field('e', 'text');
        await el.click(); await pick(el, '文');
        await press('Control+b'); await expect(el).toHaveText('終わりの**文**');
        await press('Control+z');
        // 直している欄の Ctrl+Z は、欄を確定してからエディタが戻す (今までと同じ)
        await expect.poll(async () => (await block('e')).text).toBe('終わりの文');
    });

    test('まだ直していない文字をドラッグで選んでも、その場で付く', async ({ page: p }) => {
        await open(p);
        const el = field('a', 'text'), q = await el.evaluate((x) => { const r = document.createRange(), n = x.lastChild; r.setStart(n, 1); r.setEnd(n, 3); const b = r.getBoundingClientRect(); return { x: b.x, y: b.y + b.height / 2, w: b.width }; });
        const f = await page.locator('iframe.jhdoc-view-frame').boundingBox();
        await page.mouse.move(f.x + q.x + 1, f.y + q.y); await page.mouse.down(); await page.mouse.move(f.x + q.x + q.w - 1, f.y + q.y, { steps: 5 }); await page.mouse.up();
        await expect(bar()).toBeVisible();
        expect(await picked()).toBe('言葉');
        expect(await overlap(bar(), frame.locator('#jh-host-ask'))).toBe(false);
        await btn('em').click();
        await expect(field('a', 'text')).toHaveText('前の **太い** *言葉*と後ろ');
        expect(await picked()).toBe('言葉');
        await press('End', 'Enter', 'Escape');
        await expect.poll(async () => (await block('a')).text).toBe('前の **太い** *言葉*と後ろ');
    });

    test('描いた太字を選ぶと太字のボタンに印が付き、押すと外れる', async ({ page: p }) => {
        await open(p);
        await pick(field('a', 'text'), '太い');
        await expect(btn('strong')).toHaveClass(/is-on/); await expect(btn('em')).not.toHaveClass(/is-on/);
        await btn('strong').click();
        await expect(field('a', 'text')).toHaveText('前の 太い 言葉と後ろ');
    });

    test('書きかけの行でも、キーで付け外しできる。続けて打てる', async ({ page: p }) => {
        await open(p);
        const el = field('e', 'text');
        await el.click(); await press('End', 'Enter');
        const draft = frame.locator('.jh-host-draft');
        await page.keyboard.type('新しい行'); await press('Shift+ArrowLeft');
        await expect(bar()).toBeVisible();
        await press('Control+b'); await expect(draft).toHaveText('新しい**行**');
        await press('Control+i'); await expect(draft).toHaveText('新しい***行***');
        await press('Control+b'); await expect(draft).toHaveText('新しい*行*');
        await press('End', 'Control+b'); await page.keyboard.type('太く'); await press('Control+b'); await page.keyboard.type('戻る');
        await expect(draft).toHaveText('新しい*行***太く**戻る');
        await press('Enter', 'Escape');
        await expect.poll(async () => parse(await src()).body.at(-1).text).toBe('新しい*行***太く**戻る');
    });

    test('行頭の / を含む文字でも、部品の一覧は開かない', async ({ page: p }) => {
        await open(p);
        await field('e', 'text').click(); await press('End', 'Enter');
        await page.keyboard.type('a/usr'); await press('Home', 'Delete', 'Escape');
        // 一度確定した行を選び直し、太字を付けて外す
        const el = frame.locator('.jh-text', { hasText: '/usr' });
        await el.click(); await press('Control+a', 'Control+b'); await expect(el).toHaveText('**/usr**');
        await press('Control+b'); await expect(el).toHaveText('/usr');
        await expect(frame.locator('#jh-host-pal')).toBeHidden();
    });

    test('リンク: Ctrl+K で行き先を書き、直し、外す。使えない行き先は断る', async ({ page: p }) => {
        await open(p, { body: BODY, host: '1' });
        const el = field('e', 'text'), input = frame.locator('#jh-host-fmt input');
        await el.click(); await pick(el, '文'); await press('Control+k');
        await expect(input).toBeFocused(); await expect(el).toHaveAttribute('data-jh-host-editing', '');
        await page.keyboard.type('javascript:alert(1)'); await press('Enter');
        await expect(frame.locator('#jh-host-fmt .bad')).toBeVisible(); await expect(el).toHaveText('終わりの文');
        await press('Control+a'); await page.keyboard.type('example.com/a'); await press('Enter');
        await expect(el).toHaveText('終わりの[文](https://example.com/a)'); await expect(el).toBeFocused();
        await press('Control+k'); await expect(input).toHaveValue('https://example.com/a');
        await press('Control+a'); await page.keyboard.type('#a'); await press('Enter');
        await expect(el).toHaveText('終わりの[文](#a)');
        await press('Control+k'); await frame.locator('[data-link="remove"]').click();
        await expect(el).toHaveText('終わりの文');
        await press('Control+k', 'Escape'); await expect(input).toBeHidden(); expect(await picked()).toBe('文');
        // エディタの Ctrl+K (次を検索) には渡らない
        expect((await page.evaluate(() => window.commands)).map((c) => c[0])).not.toContain('app:find-next');
        await press('Enter');
    });

    test('リンクの行き先を書いている間にほかの所を押すと、直した文は残って確定する', async ({ page: p }) => {
        await open(p);
        const el = field('e', 'text');
        await el.click(); await pick(el, '文'); await press('Control+b', 'Control+k');
        await expect(frame.locator('#jh-host-fmt input')).toBeFocused();
        await field('s', 'title').click();
        await expect.poll(async () => (await block('e')).text).toBe('終わりの**文**');
        await expect(field('s', 'title')).toHaveAttribute('data-jh-host-editing', '');
    });

    test('コードの本文と、記法の効かない題には出さない。キーはエディタに渡る', async ({ page: p }) => {
        await open(p, { body: BODY, host: '1' });
        for (const [id, f, w] of [['k', 'code', 'let'], ['s', 'title', '章']]) {
            const el = field(id, f);
            await el.click(); await expect(el).toHaveAttribute('data-jh-host-editing', '');
            await pick(el, w); await page.waitForTimeout(300);
            await expect(bar()).toBeHidden();
            const was = await el.textContent(); await press('Control+b'); expect(await el.textContent()).toBe(was);
            await press('Escape');
        }
        await page.evaluate(() => { window.commands.length = 0; });
        await frame.locator('body').press('Control+k');
        await expect.poll(() => page.evaluate(() => window.commands.map((c) => c[0]))).toContain('app:find-next');
    });

    test('日本語の変換中は動かさない', async ({ page: p }) => {
        await open(p);
        const el = field('e', 'text');
        await el.click(); await press('End');
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Input.imeSetComposition', { text: 'へんかん', selectionStart: 0, selectionEnd: 4 });
        await page.waitForTimeout(250);
        await expect(bar()).toBeHidden();
        await press('Control+b'); expect(await el.textContent()).not.toContain('*');
    });

    test('表のセルと箇条書きの項目でも付く', async ({ page: p }) => {
        await open(p);
        const cell = field('tb', 'rows.0.0');
        await cell.click(); await press('Control+a', 'Control+b'); await expect(cell).toHaveText('**りんご**');
        await press('Control+Enter');
        const it = field('l', 'items.1');
        await it.click(); await press('Home', 'Shift+ArrowRight', 'Control+i'); await expect(it).toHaveText('*り*んご');
        await press('Escape');
        await expect.poll(async () => (await block('tb')).rows[0][0]).toBe('**りんご**');
    });

    test('スライドでも使える', async ({ page: p }) => {
        await open(p);
        await page.evaluate(() => { file.content = 'jhdoc: 1\ntype: slides\ncatalog: 1\nmeta: { title: T }\nbody:\n  - id: p1\n    part: slide\n    title: 一枚\n    children:\n      - { id: t, part: text, text: スライドの文 }\n'; view.render(file.content, file); });
        const el = field('t', 'text');
        await expect(el).toBeVisible({ timeout: 15000 }); await page.waitForTimeout(400);
        await el.click(); await pick(el, '文'); await btn('strong').click();
        await expect(el).toHaveText('スライドの**文**'); await press('Enter');
        await expect.poll(async () => (await block('p1')).children[0].text).toBe('スライドの**文**');
    });

    test('画面の端でも、バーと「AI に頼む」がはみ出さない', async ({ page: p }) => {
        await p.setViewportSize({ width: 480, height: 420 });
        await open(p);
        const el = field('a', 'text');
        await el.click(); await pick(el, '後ろ'); await expect(bar()).toBeVisible();
        const ask = frame.locator('#jh-host-ask'), w = await frame.locator('html').evaluate((h) => h.clientWidth), f = await page.locator('iframe.jhdoc-view-frame').boundingBox();
        for (const x of [await bar().boundingBox(), await ask.boundingBox()]) { expect(x.x).toBeGreaterThanOrEqual(f.x); expect(x.x + x.width).toBeLessThanOrEqual(f.x + w + 1); }
        expect(await overlap(bar(), ask)).toBe(false);
    });
});

test.describe('部品の設定', () => {
    const openSet = async (loc) => { await loc.click({ button: 'right' }); await frame.locator('#jh-host-menu button', { hasText: '部品の設定' }).click(); await expect(set()).toBeVisible(); };
    const opt = (name) => set().getByRole('radio', { name, exact: true });

    test('右クリックから種類を変え、既定に戻し、Ctrl+Z で戻る', async ({ page: p }) => {
        await open(p);
        const before = await src();
        await openSet(field('c', 'text'));
        await expect(opt('注意')).toHaveAttribute('aria-checked', 'true');
        await opt('危険').click();
        await expect(frame.locator('.callout.is-danger')).toBeVisible();
        await expect(opt('危険')).toHaveAttribute('aria-checked', 'true'); // 開いたまま、印が移る
        expect((await block('c')).variant).toBe('danger');
        await opt('(既定)').click();
        await expect.poll(async () => 'variant' in (await block('c'))).toBe(false);
        await press('Control+z'); await expect.poll(async () => (await block('c')).variant).toBe('danger');
        await press('Control+z'); await expect.poll(src).toBe(before);
        await expect(opt('注意')).toHaveAttribute('aria-checked', 'true');
        await press('Escape'); await expect(set()).toBeHidden();
    });

    test('取っ手からも開き、枠を読み直しても開いたまま', async ({ page: p }) => {
        await open(p);
        await field('k', 'code').hover();
        await frame.locator('#jh-host-grip').click();
        await frame.locator('#jh-host-menu button', { hasText: '部品の設定' }).click();
        await set().getByRole('radiogroup', { name: '行番号' }).getByRole('radio', { name: 'オン', exact: true }).click();
        await expect.poll(async () => (await block('k')).numbered).toBe(true);
        await page.waitForTimeout(900);
        await expect(set().getByRole('radiogroup', { name: '行番号' }).getByRole('radio', { name: 'オン', exact: true })).toHaveAttribute('aria-checked', 'true');
        await frame.locator('.jh-cover-title').click(); await expect(set()).toBeHidden();
    });

    test('自作部品は、中のどこを押しても、骨組みに差し込む値を選べる', async ({ page: p }) => {
        await p.addInitScript(() => {
            const part = 'name: risk\nlabel: 危険の重さ\nuse: 試し\nparams:\n  level: { label: 重さ }\n  text: { label: 説明, required: true }\ntemplate:\n  - { id: box, part: callout, variant: "{{level}}", text: "{{text}}" }\n';
            const bytes = [...new TextEncoder().encode(part)], at = 'C:/docs/parts/risk.part.yaml';
            window.__TAURI_INTERNALS__ = { invoke: async (cmd, a) => {
                if (cmd === 'read_dir' && a.path === 'C:/docs/parts') return [{ name: 'risk.part.yaml', is_directory: false }];
                if (cmd === 'file_stats' && a.path === at) return { mtime: 1, size: bytes.length };
                if (cmd === 'read_file' && a.path === at) return bytes;
                throw new Error(cmd);
            } };
        });
        await open(p, { body: 'body:\n  - { id: r, part: x-risk, text: 火気に注意 }', path: 'C:/docs/a.jhdoc' });
        await openSet(field('r--box', 'text'));
        await expect(set().getByRole('radiogroup', { name: '重さ' })).toBeVisible();
        await opt('危険').click();
        await expect(frame.locator('.callout.is-danger')).toBeVisible();
        expect((await block('r')).level).toBe('danger');
        await opt('(既定)').click();
        await expect.poll(async () => 'level' in (await block('r'))).toBe(false);
        await press('Escape');
        // 中の文字にも書式が付き、使う側の値に入る
        await field('r--box', 'text').click(); await press('Home', 'Shift+ArrowRight', 'Control+b', 'End', 'Enter', 'Escape');
        await expect.poll(async () => (await block('r')).text).toBe('**火**気に注意');
    });

    test('設定のない部品では、メニューに出さない', async ({ page: p }) => {
        await open(p, { body: 'body:\n  - { id: f, part: flow, items: [あ, い] }' });
        await field('f', 'items.0').click({ button: 'right' });
        await expect(frame.locator('#jh-host-menu')).toBeVisible();
        await expect(frame.locator('#jh-host-menu button', { hasText: '部品の設定' })).toHaveCount(0);
    });
});
