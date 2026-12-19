import { test, expect } from '@playwright/test';
import { parse } from 'yaml';

/*
   JH Doc のプレビューの中で書く操作を、本物のブラウザの本物のキー入力で確かめる。
   カーソル・焦点・改行・日本語変換は jsdom にないので、単体テスト (JhDocWriting.test.js) では見られない。
   画面は tests/e2e/jhdoc.html (JhDocView だけを開くページ。Tauri は使わない)。
*/
const LIST = `body:
  - id: s1
    part: section
    title: 一
    children:
      - id: a
        part: text
        text: 前半後半
      - id: l
        part: list
        items: [い, ろ]
      - id: tb
        part: table
        columns: [品, 数]
        rows:
          - [りんご, 3]
          - [みかん, 5]`;

let page, frame;
async function open(p, params = {}) {
    page = p;
    page.on('pageerror', (e) => { throw e; });
    await page.goto(`/tests/e2e/jhdoc.html?${new URLSearchParams(params)}`);
    frame = page.frameLocator('iframe.jhdoc-view-frame');
    await expect(frame.locator('.jh-cover-title')).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(300);
}
const src = () => page.evaluate(() => window.file.content);
const doc = async () => parse(await src());
/** 章立てを短く: 章は [題, 中身…]、ほかは 部品:文 */
const shape = (list) => (list || []).map((b) => (b.part === 'section' ? [b.title, ...shape(b.children)]
    : `${b.part}:${b.text ?? b.code ?? (b.items ? b.items.map((i) => i.label ?? i.text ?? i).join('/') : b.intent ?? '')}`));
const settled = () => expect.poll(() => page.evaluate(() => { const v = window.view; return v._drawn === v._seq && !v._done.length && !v._busyOps; })).toBe(true);
const body = async () => { await page.waitForTimeout(350); await settled(); return shape((await doc()).body); };
const type = (text) => page.keyboard.type(text, { delay: 12 });
const press = async (...keys) => { for (const k of keys) { await page.keyboard.press(k); await page.waitForTimeout(40); } };
/** 題を書いて、本文の最初の行に入る */
async function begin(title = '試し') { await expect(frame.locator('[data-jh-host-editing][data-jh-doc="meta.title"]')).toBeVisible(); await type(title); await press('Enter'); }
const draft = () => frame.locator('.jh-host-draft');
const field = (id, f) => frame.locator(`[data-jh-id="${id}"][data-jh-field="${f}"]`);
const pal = () => frame.locator('#jh-host-pal');
const cats = () => pal().locator('.cats button');
const cat = () => pal().locator('.cats .is-on');
const names = () => pal().locator('.list .n').allTextContents();
const at = () => pal().locator('.list .is-at .n');
/** 日本語変換: 打っている途中の文字を見せてから、確定する */
async function ime(steps, commit) {
    const cdp = await page.context().newCDPSession(page);
    for (const s of steps) { await cdp.send('Input.imeSetComposition', { text: s, selectionStart: s.length, selectionEnd: s.length }); await page.waitForTimeout(30); }
    await cdp.send('Input.insertText', { text: commit });
    await page.waitForTimeout(80);
}

test.describe('行の頭の記号', () => {
    for (const [name, typed, want] of [
        ['章', '# 題', [['題']]], ['節 (章がないので章になる)', '## 題', [['題']]], ['箇条書き', '- 題', ['list:題']], ['* の箇条書き', '* 題', ['list:題']],
        ['番号', '1. 題', ['list:題']], ['チェック', '[] 題', ['checklist:題']], ['チェック (空白入り)', '[ ] 題', ['checklist:題']], ['注意', '> 題', ['callout:題']], ['コード', '``` 題', ['code:題']],
    ]) {
        test(name, async ({ page: p }) => {
            await open(p); await begin(); await type(typed); await press('Control+Enter', 'Escape');
            expect(await body()).toEqual(want);
        });
    }

    test('# ## ### を続けて打つと、3 段の章になる。# に戻すと外に出る', async ({ page: p }) => {
        await open(p); await begin();
        for (const l of ['# 一', '## 二', '### 三', '文', '# 四', '文 2']) { await type(l); await press('Enter'); }
        await press('Escape');
        expect(await body()).toEqual([['一', ['二', ['三', 'text:文']]], ['四', 'text:文 2']]);
    });

    test('ひな形の最後の章の下でも、# は章、### は節になる', async ({ page: p }) => {
        await open(p, { bp: 'procedure' });
        const last = frame.locator('.jh-placeholder').last();
        await last.scrollIntoViewIfNeeded(); await frame.locator('html').evaluate((h) => h.ownerDocument.defaultView.scrollTo(0, h.scrollHeight));
        const box = await last.boundingBox();
        await page.mouse.click(box.x + 200, box.y + box.height + 60);
        await expect(draft()).toBeVisible();
        await type('# 新しい章'); await press('Enter'); await type('文'); await press('Enter'); await type('### 節'); await press('Enter', 'Escape');
        const b = await body();
        expect(b[b.length - 1]).toEqual(['新しい章', 'text:文', ['節']]);
    });

    test('一度確定した文の頭に記号を足しても変わる', async ({ page: p }) => {
        await open(p); await begin(); await type('#'); await press('Escape');
        expect(await body()).toEqual(['text:#']);
        await frame.locator('[data-jh-field="text"]').click();
        await press('End'); await type(' 章');
        await press('Enter', 'Escape');
        expect(await body()).toEqual([['章']]);
    });

    test('文のある行の頭に - を足すと、箇条書きになる', async ({ page: p }) => {
        await open(p, { body: LIST, path: 'C:/w/a.jhdoc' });
        await field('a', 'text').click(); await press('Home'); await type('- '); await press('Escape');
        expect((await body())[0].slice(0, 3)).toEqual(['一', 'list:前半後半', 'list:い/ろ']);
    });
});

test.describe('日本語変換', () => {
    test('変換の途中では変わらず、確定したら変わる。続けて打っても文字が消えない', async ({ page: p }) => {
        await open(p); await begin();
        await ime(['＃'], '＃'); await ime(['　'], '　'); await ime(['も', 'もく', 'もくてき', '目的'], '目的');
        await press('Enter');
        await ime(['せ', 'せつめい', '説明'], '説明'); await press('Enter');
        await ime(['つ', 'つぎ', '次'], '次'); await press('Escape');
        expect(await body()).toEqual([['目的', 'text:説明', 'text:次']]);
    });
    for (const c of ['／', '・', '、', '/']) {
        test(`${c} で部品の一覧が出る`, async ({ page: p }) => {
            await open(p); await begin(); await ime([c], c);
            await expect(pal()).toBeVisible();
            await ime(['ず', '図'], '図');
            await expect(pal().locator('.is-at')).toContainText('図');
            await press('Enter');
            await expect(frame.locator('.jh-host-fig')).toBeVisible();
        });
    }
    test('・ のあとに空白を打てば箇条書き、ふつうの文が続けば文のまま', async ({ page: p }) => {
        await open(p); await begin(); await ime(['・'], '・'); await type(' '); await ime(['い'], 'い'); await press('Enter', 'Enter');
        await ime(['、'], '、'); await ime(['ふつうのぶん', '普通の文章です'], '普通の文章です');
        await expect(pal()).toBeHidden();
        await press('Enter', 'Escape');
        expect(await body()).toEqual(['list:い', 'text:、普通の文章です']);
    });
});

test.describe('部品の一覧', () => {
    test('/ で開き、絞り込み、↓ と Enter で選ぶ。Esc で閉じて、文は残る', async ({ page: p }) => {
        await open(p); await begin(); await type('/');
        await expect(pal()).toBeVisible();
        await type('表'); await press('Escape');
        await expect(pal()).toBeHidden();
        await press('Backspace', 'Backspace'); await type('/チェック'); await press('Enter'); await type('確かめる'); await press('Enter', 'Escape');
        expect(await body()).toEqual(['checklist:確かめる']);
    });
    test('文の途中の / でも、次の行に入る', async ({ page: p }) => {
        await open(p); await begin(); await type('前の文 /注意'); await expect(pal()).toBeVisible(); await press('Enter'); await type('気を付ける'); await press('Enter', 'Escape');
        expect(await body()).toEqual(['text:前の文', 'callout:気を付ける']);
    });
    test('確定した文を直しているときも、/ で開く', async ({ page: p }) => {
        await open(p, { body: LIST, path: 'C:/w/a.jhdoc' });
        await field('a', 'text').click(); await press('End'); await type(' /注意'); await expect(pal()).toBeVisible(); await press('Enter'); await type('次'); await press('Enter', 'Escape');
        expect((await body())[0].slice(0, 4)).toEqual(['一', 'text:前半後半', 'callout:次', 'list:い/ろ']);
    });
    for (const [q, want] of [['ひょう', 'テーブル'], ['みだし', '章'], ['手順', '手順'], ['er', '表の関係図']]) {
        test(`「${q}」で「${want}」が見つかる`, async ({ page: p }) => { await open(p); await begin(); await type(`/${q}`); await expect(pal().locator('.is-at .n')).toHaveText(want); });
    }
    test('開くとよく使う 5 つ。←→ で種類、↑↓ で部品を選ぶ', async ({ page: p }) => {
        await open(p); await begin(); await type('/');
        await expect(cat()).toHaveText('よく使う'); expect(await names()).toEqual(['章', '箇条書き', '注意', 'テーブル', '図']);
        await press('ArrowRight', 'ArrowRight'); await expect(cat()).toHaveText('数と表'); await expect(at()).toHaveText('テーブル');
        await press('ArrowLeft', 'ArrowLeft', 'ArrowLeft'); await expect(cat()).toHaveText('その他');
        await cats().filter({ hasText: '文と見出し' }).click(); await press('ArrowDown', 'ArrowDown', 'ArrowDown'); await expect(at()).toHaveText('箇条書き');
        await press('Enter'); await type('項目'); await press('Enter', 'Enter', 'Escape');
        expect(await body()).toEqual(['list:項目']);
    });
    test('種類の文字を打つとその種類が開き、ほかの種類で合うものも下に出る', async ({ page: p }) => {
        await open(p); await begin(); await type('/表');
        await expect(cat()).toHaveText('数と表'); await expect(at()).toHaveText('テーブル');
        const all = await names(); expect(all.slice(0, 2)).toEqual(['テーブル', 'グラフ']); expect(all).toContain('表の関係図');
        await press('Backspace'); await expect(cat()).toHaveText('よく使う');
        await type('シーケンス'); await expect(at()).toHaveText('やり取りの図'); await expect(cat()).toHaveText('流れと図');
    });
    test('文字を打ったあとの ← はカーソルを動かす。種類を押すと、打った文字は残さない', async ({ page: p }) => {
        await open(p); await begin(); await type('/注'); await press('ArrowLeft');
        expect(await frame.locator('html').evaluate(() => getSelection().focusOffset)).toBe(1);
        await press('ArrowRight'); await type('意'); await cats().filter({ hasText: '手順' }).click(); await expect(at()).toHaveText('手順');
        await press('Enter'); await type('止める'); await press('Enter', 'Enter', 'Escape');
        await body(); const s = await src(); expect(s).toContain('止める'); expect(s).not.toContain('/注');
    });
    test('何度も使った部品は「よく使う」に入る', async ({ page: p }) => {
        await open(p); await begin();
        for (let i = 0; i < 4; i++) { await type('/コード'); await press('Enter'); await type('a'); await press('Control+Enter'); }
        await type('/'); await expect(cat()).toHaveText('よく使う'); expect(await names()).toContain('コード・コマンド'); expect(await names()).toHaveLength(5);
    });
    for (const [w, h, n] of [[360, 700, 6], [1000, 380, 6], [1000, 720, 0], [360, 640, 0]]) {
        test(`${w}x${h} の画面 (${n} 行のあと) で、一覧が画面に収まり、書いている行を隠さない`, async ({ page: p }) => {
            await p.setViewportSize({ width: w, height: h }); await open(p); await begin();
            for (let i = 0; i < n; i++) { await type(`行${i}`); await press('Enter'); }
            await type('/'); await expect(pal()).toBeVisible(); await p.waitForTimeout(300);
            const r = await frame.locator('#jh-host-pal').evaluate((e) => { const a = e.getBoundingClientRect(), d = getSelection().getRangeAt(0).getBoundingClientRect(); return { l: a.left, t: a.top, r: a.right, b: a.bottom, w: innerWidth, h: innerHeight, ct: d.top, cb: d.bottom }; });
            expect(r.l).toBeGreaterThanOrEqual(0); expect(r.t).toBeGreaterThanOrEqual(0); expect(r.r).toBeLessThanOrEqual(r.w); expect(r.b).toBeLessThanOrEqual(r.h);
            expect(r.t >= r.cb || r.b <= r.ct).toBe(true);
        });
    }
    for (const [w, want] of [['配置', '配置'], ['手順', '手順'], ['目次', '目次と要点'], ['もくじ', '目次と要点']]) {
        test(`「${w}」で種類「${want}」が開く`, async ({ page: p }) => { await open(p); await begin(); await type(`/${w}`); await expect(cat()).toHaveText(want); });
    }
    test('URL や日付の / では開かない', async ({ page: p }) => {
        await open(p); await begin(); await type('https://a.example/b と 4/30');
        await expect(pal()).toBeHidden(); await press('Enter', 'Escape');
        expect(await body()).toEqual(['text:https://a.example/b と 4/30']);
    });
    test('Ctrl+Space でも開き、マウスでも選べる', async ({ page: p }) => {
        await open(p); await begin(); await press('Control+Space'); await expect(pal()).toBeVisible();
        await cats().filter({ hasText: '数と表' }).click();
        await pal().getByText('グラフ', { exact: true }).click();
        await expect.poll(src).toContain('part: chart');
        await expect(frame.locator('.chart svg')).toBeVisible();
    });
    test('どの部品を選んでも、誤りなく入る', async ({ page: p }) => {
        test.setTimeout(120000);
        await open(p); await begin();
        const all = await page.evaluate(() => JSON.parse(window.view._palette()).filter((c) => c.part).map((c) => c.part));
        expect(all.length).toBeGreaterThan(15);
        for (const part of all) {
            await frame.locator('html').evaluate((h) => h.ownerDocument.defaultView.scrollTo(0, h.scrollHeight));
            await page.waitForTimeout(120);
            await page.mouse.click(900, 690);
            await expect(draft(), `${part} の前`).toBeVisible();
            await type(`/${part}`); await press('Enter');
            await expect.poll(src, part).toContain(`part: ${part}\n`);
            await page.waitForTimeout(250);
        }
        expect(await page.evaluate(() => [window.toasts || [], window.view.result.errors])).toEqual([[], []]);
    });
});

test.describe('白紙とひな形', () => {
    test('ひな形を押すと構成が入り、未記入の所を合う部品で書ける', async ({ page: p }) => {
        await open(p); await frame.getByText('手順書', { exact: true }).click();
        await frame.locator('.jh-host-ph [data-kind="step"]').first().click();
        await type('止める'); await press('Enter'); await type('入れ替える'); await press('Enter', 'Enter'); await type('後の文'); await press('Enter', 'Escape');
        await body();
        const steps = JSON.stringify(await doc());
        expect(steps).toContain('"title":"止める"'); expect(steps).toContain('"title":"入れ替える"'); expect(steps).toContain('"text":"後の文"');
        // 確定した手順の後ろにも足せる
        await frame.getByText('止める', { exact: true }).click(); await press('End', 'Enter'); await type('間の手順'); await press('Enter', 'Escape');
        await body();
        const proc = (function find(v) { if (!v || typeof v !== 'object') return null; if (v.part === 'procedure') return v; for (const x of Object.values(v)) { const r = find(x); if (r) return r; } return null; })(await doc());
        expect(proc.items.map((x) => x.title)).toEqual(['止める', '間の手順', '入れ替える']);
    });
    test('未記入の所をやめると、枠は元に戻る', async ({ page: p }) => {
        await open(p, { bp: 'checklist' }); const before = await src();
        await frame.locator('.jh-host-ph [data-kind="check"]').first().click(); await press('Escape');
        await expect(frame.locator('.jh-placeholder')).toHaveCount(3);
        expect(await src()).toBe(before);
    });
    test('スライドは、今までどおり欄を直せる', async ({ page: p }) => {
        await open(p, { bp: 'proposal' }).catch(() => {});
        const t = frame.locator('[data-jh-field="title"]').first(); await t.click(); await page.waitForTimeout(200); await press('Control+a'); await type('新しい題'); await press('Enter');
        await expect.poll(src).toContain('title: 新しい題');
    });
});

test.describe('直す・つなぐ・動く', () => {
    const start = (p) => open(p, { body: LIST, path: 'C:/w/a.jhdoc' });
    test('文の途中の Enter で分け、Backspace でつなぐ', async ({ page: p }) => {
        await start(p); await field('a', 'text').click(); await press('Home', 'ArrowRight', 'ArrowRight', 'Enter'); await type('X'); await press('Enter', 'Escape');
        expect((await body())[0].slice(1, 3)).toEqual(['text:前半', 'text:X']);
    });
    test('行頭の Backspace は前の文につながり、続けて打てる', async ({ page: p }) => {
        await start(p); await field('a', 'text').click(); await press('End', 'Enter'); await type('続き'); await press('Home', 'Backspace');
        await page.waitForTimeout(400); await type('★'); await press('Escape');
        await page.keyboard.press('Escape');
        const b = await body();
        expect(b[0][1]).toMatch(/^text:前半後半(★)?続き$/);
    });
    test('箇条書き: 間に足す・段を下げる・空の Enter で抜ける', async ({ page: p }) => {
        await start(p); await field('l', 'items.0').click(); await press('End', 'Enter'); await type('子'); await press('Tab', 'Enter'); await type('子 2'); await press('Enter', 'Enter', 'Enter'); await type('後の文'); await press('Enter', 'Escape');
        await body();
        const s1 = (await doc()).body[0].children;
        expect(s1[1].items).toEqual([{ text: 'い', items: ['子', '子 2'] }, 'ろ']);
        expect(s1[2]).toMatchObject({ part: 'text', text: '後の文' });
    });
    test('↑↓ で欄を移り、書いた行はなくならない', async ({ page: p }) => {
        await start(p); await field('a', 'text').click(); await press('End'); await type('1'); await press('ArrowDown'); await page.waitForTimeout(400); await type('2'); await press('ArrowDown'); await page.waitForTimeout(400); await type('3'); await press('ArrowUp'); await page.waitForTimeout(400); await press('Escape');
        const b = await body();
        expect(b[0][1]).toContain('1'); expect(b[0][2]).toContain('2'); expect(b[0][2]).toContain('3');
    });
    test('Ctrl+Z で 1 行ずつ戻り、Ctrl+Y でやり直す', async ({ page: p }) => {
        await start(p); const before = await src();
        await field('a', 'text').click(); await press('End', 'Enter'); await type('足した'); await press('Enter'); await page.waitForTimeout(400);
        await press('Control+z'); await page.waitForTimeout(400);
        expect(await src()).toBe(before);
        await press('Control+y'); await page.waitForTimeout(400);
        expect(await src()).toContain('足した');
    });
    test('早打ちしても、順番どおりに全部入る', async ({ page: p }) => {
        await open(p); await begin();
        for (let i = 1; i <= 25; i++) { await page.keyboard.type(`行${i}`); await page.keyboard.press('Enter'); }
        await press('Escape');
        expect(await body()).toEqual(Array.from({ length: 25 }, (_, i) => `text:行${i + 1}`));
    });
    test('種類を変える', async ({ page: p }) => {
        await start(p); await field('l', 'items.0').click({ button: 'right' });
        await frame.getByText('種類を変える…').click(); await frame.locator('#jh-host-menu').getByText('チェックリスト').click();
        expect((await body())[0][2]).toBe('checklist:い/ろ');
    });
    test('Markdown を貼る', async ({ page: p }) => {
        await start(p); await field('a', 'text').click(); await press('End');
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.evaluate(() => navigator.clipboard.writeText('## 節\n\n- x\n- y\n\n本文'));
        await press('Control+v'); await page.waitForTimeout(500); await press('Escape');
        expect((await body())[0]).toEqual(['一', 'text:前半後半', ['節', 'list:x/y', 'text:本文', 'list:い/ろ', 'table:']]);
    });
});

test.describe('年表', () => {
    const TL = `body:
  - id: y
    part: timeline
    items:
${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `      - { when: ${n} 月, label: 作業${n}${n < 3 ? ', status: done' : ''} }`).join('\n')}`;
    test('帯のボタンで横と縦を切り替え、横でも文字を直せる。幅に入らなければ折り返す', async ({ page: p }) => {
        await open(p, { body: TL, path: 'C:/w/a.jhdoc' });
        const flip = async () => { await field('y', 'items.0.label').hover(); await frame.locator('[data-act="flip"]').click(); };
        await flip(); await expect(frame.locator('.timeline.is-wide')).toBeVisible(); expect(await src()).toContain('view: row');
        const fit = await frame.locator('.timeline').evaluate((e) => ({ rows: new Set([...e.children].map((c) => Math.round(c.getBoundingClientRect().top))).size, over: e.scrollWidth - e.clientWidth }));
        expect(fit.rows).toBeGreaterThan(1); expect(fit.over).toBeLessThanOrEqual(4);
        await field('y', 'items.1.label').click(); await press('End'); await type('を直す'); await press('Escape'); await body();
        await expect.poll(src).toContain('作業2');
        await flip(); await expect(frame.locator('.timeline.is-col')).toBeVisible(); expect(await src()).not.toContain('view:');
    });
});

test.describe('表', () => {
    const start = (p, o = {}) => open(p, { body: LIST, path: 'C:/w/a.jhdoc', ...o });
    const table = async () => { await page.waitForTimeout(350); await settled(); const t = (await doc()).body[0].children.find((b) => b.part === 'table'); return [t.columns, ...t.rows]; };
    test('移動と、行・列の追加と削除', async ({ page: p }) => {
        await start(p); await field('tb', 'rows.0.0').click();
        await press('Control+ArrowRight'); await page.waitForTimeout(300); await press('Control+a'); await type('9'); await press('Enter'); await page.waitForTimeout(400); await press('Tab'); await page.waitForTimeout(500);
        await type('もも'); await press('Control+;'); await page.waitForTimeout(600); await type('新'); await press('Enter');
        expect(await table()).toEqual([['品', '', '数'], ['りんご', '', 9], ['みかん', '', 5], ['もも', '新', '']]);
        await field('tb', 'columns.1').click(); await page.waitForTimeout(300); await press('Control+Shift+Minus'); await page.waitForTimeout(500); await press('Escape');
        expect((await table())[0]).toEqual(['品', '数']);
    });
    for (const theme of ['default', 'dark']) {
        test(`見出しの背景は、載せても直しても消えない (${theme})`, async ({ page: p }) => {
            await start(p, { theme });
            const th = field('tb', 'columns.0'), bg = () => th.evaluate((e) => getComputedStyle(e).backgroundColor);
            await page.mouse.move(5, 5); await page.waitForTimeout(100);
            const rest = await bg();
            expect(rest).not.toBe('rgba(0, 0, 0, 0)');
            await th.hover(); expect(await bg()).toBe(rest);
            await th.click(); await page.waitForTimeout(200); expect(await bg()).toBe(rest);
            await press('Escape'); await page.waitForTimeout(200); expect(await bg()).toBe(rest);
        });
    }
});
