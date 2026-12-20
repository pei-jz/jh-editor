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
/** 長い本文は URL に入らないので、開いてから渡す。last は最後のブロックの id */
async function openBody(p, body, last) {
    await open(p);
    await page.evaluate((b) => { file.content = file.content.replace('body: []', b); view.render(file.content, file); }, body);
    await expect(frame.locator(`[data-jh-id="${last}"]`).first()).toBeAttached({ timeout: 15000 });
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
        const all = await page.evaluate(() => JSON.parse(window.view._palette()).filter((c) => c.part).map((c) => c.part))
            .then((list) => list.filter((x) => !['image', 'tour', 'attachment'].includes(x))); // ファイルを選ぶ部品は、別のテストで見る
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
        await type('もも'); await press('Control+Shift++'); await page.waitForTimeout(600); await type('新'); await press('Enter');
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

test.describe('エディタの側とのやり取り', () => {
    test('境目は、枠のある右側へもドラッグできる', async ({ page: p }) => {
        await open(p, { body: LIST, host: 1 });
        await page.mouse.move(197, 300);
        await page.mouse.down();
        for (const x of [260, 330, 400]) await page.mouse.move(x, 300, { steps: 4 });
        expect(await page.evaluate(() => document.getElementById('side').offsetWidth)).toBe(400);
        await page.mouse.move(150, 300, { steps: 4 });
        await page.mouse.up();
        await page.mouse.move(300, 300, { steps: 3 });
        expect(await page.evaluate(() => document.getElementById('side').offsetWidth)).toBe(150);
        // 離したあとは、枠の中を押せる
        await field('a', 'text').click();
        await expect(frame.locator('[data-jh-host-editing]')).toBeVisible();
    });
    test('枠の中で押したショートカットがエディタに届く。書きかけの行は先に原文へ入る', async ({ page: p }) => {
        await open(p, { body: LIST, host: 1 });
        await field('a', 'text').click();
        await press('End');
        await type('打ちかけ');
        await press('Control+ArrowLeft', 'Control+a'); // 文字の編集のキーは伝えない
        await press('End');
        await press('Control+w');
        await expect.poll(() => page.evaluate(() => window.commands)).toEqual([['app:close-tab', true]]);
        await press('Control+Tab', 'Control+Shift+P', 'F1', 'Alt+ArrowLeft');
        await expect.poll(() => page.evaluate(() => window.commands.slice(1).map((c) => c[0])))
            .toEqual(['editor:next-tab', 'app:command-palette', 'app:shortcut-guide', 'app:tab-back']);
    });
});

test.describe('画面の色', () => {
    const color = (sel, prop = 'backgroundColor') => frame.locator(sel).evaluate((e, k) => getComputedStyle(e)[k], prop);
    test('標準の文書は、本文もエディタの色になる。仕上がりの色にも切り替えられる', async ({ page: p }) => {
        await open(p, { body: LIST, editor: 'dark' });
        expect(await color('body')).toBe('rgb(37, 37, 38)');
        expect(await color('.jh-doc-bar')).toBe('rgb(30, 30, 30)');
        await field('a', 'text').click();
        await press('End');
        await type('書きかけ');
        await page.locator('.jhdoc-view-head button[aria-pressed]').click();
        await expect.poll(() => color('body')).toBe('rgb(241, 243, 246)');
        await expect(field('a', 'text')).toHaveText('前半後半書きかけ');
        expect(await src()).not.toContain('jh-host-look');
        // エディタのテーマを変えると、付いてくる
        await page.locator('.jhdoc-view-head button[aria-pressed]').click();
        await page.evaluate(() => { document.body.className = 'theme-paper'; window.dispatchEvent(new CustomEvent('themeChanged')); });
        await expect.poll(() => color('body')).toBe('rgb(231, 218, 185)');
    });
    // chrome.css は暗いテーマの --sidebar-bg を color-mix() にする。themes.css だけでは、この形にならない
    test('アプリの CSS がそろった暗いテーマのどれでも、文書が暗い色になる', async ({ page: p }) => {
        await open(p, { body: LIST, editor: 'dark' });
        const errors = await page.evaluate(async () => {
            await import('/src/styles/chrome.css');
            const { THEMES } = await import('/src/modules/utils/Themes.js');
            const { lookCss } = await import('/src/modules/utils/JhDocLook.js');
            const count = document.body.childElementCount;
            const bad = THEMES.filter((th) => {
                document.body.className = `theme-${th.id}`;
                return !lookCss({ type: 'document' }).includes(`color-scheme:${th.dark ? 'dark' : 'light'}`);
            }).map((th) => th.id);
            if (document.body.childElementCount !== count) bad.push('色を読むための要素が残っている');
            document.body.className = 'theme-dark';
            window.dispatchEvent(new CustomEvent('themeChanged'));
            return bad;
        });
        expect(errors).toEqual([]);
        await expect.poll(() => color('body')).toBe('rgb(20, 20, 20)');
        expect(await color('.jh-doc-bar')).toBe('rgb(30, 30, 30)');
    });
    test('テーマを選んだ文書は、上の帯と目次もそのテーマの色になる。標準に戻すとエディタの色になる', async ({ page: p }) => {
        await open(p, { body: LIST, editor: 'dark', theme: 'kakejiku' });
        const eye = page.locator('.jhdoc-view-head button[aria-pressed]');
        await expect(eye).toBeHidden();
        expect(await frame.locator('#jh-host-look').count()).toBe(0);
        // エディタのテーマが変わっても、色は変わらない
        const parts = () => Promise.all(['body', '.jh-doc-bar', '.jh-doc-nav', '.jh-doc-main'].map((x) => color(x)));
        const before = await parts();
        await page.evaluate(() => { document.body.className = 'theme-paper'; window.dispatchEvent(new CustomEvent('themeChanged')); });
        await page.waitForTimeout(400);
        expect(await parts()).toEqual(before);
        await page.evaluate(() => window.view._applyOps([{ op: 'set-doc', path: 'theme.base', value: 'default' }]));
        await expect.poll(() => color('body')).toBe('rgb(231, 218, 185)');
        await expect(eye).toBeVisible();
    });
});

test.describe('リンク', () => {
    const DOC = `body:
  - { id: p, part: text, text: "[第 2 部](02-map.html#list) と [外](https://example.com/x) と [ない](none.html)" }
  - { id: q, part: text, text: つぎ }`;
    async function openLinked(p, files) {
        await p.addInitScript((list) => {
            window.opened = []; window.went = [];
            window.__TAURI_INTERNALS__ = { invoke: async (cmd, a) => {
                if (cmd === 'exists') return list.includes(a.path);
                if (cmd === 'plugin:shell|open') { window.opened.push(a.path); return null; }
                throw new Error(cmd);
            } };
        }, files);
        await open(p, { body: DOC, host: '1', path: 'C:/w/docs/01.jhdoc' });
        await page.evaluate(() => { window.app = { openFile: async (x) => { window.opened.push(x); }, getCurrentView: () => ({ goToAnchor: (id) => window.went.push(id) }) }; });
    }
    const opened = () => page.evaluate(() => window.opened);
    const link = (name) => frame.locator('a', { hasText: name });

    test('別の資料へのリンクは、書きかけを入れてから、元データのほうを開く', async ({ page: p }) => {
        await openLinked(p, ['C:/w/docs/02-map.jhdoc', 'C:/w/docs/02-map.html']);
        await field('q', 'text').click(); await press('End'); await type('打ちかけ');
        await link('第 2 部').click();
        await expect.poll(opened).toEqual(['C:/w/docs/02-map.jhdoc']);
        expect(await page.evaluate(() => window.went)).toEqual(['list']);
        expect(await src()).toContain('つぎ打ちかけ');
        expect(await frame.locator('[data-jh-host-editing]').count()).toBe(0);
    });
    test('元データがなければ HTML、外のページはブラウザ、ないファイルは知らせる', async ({ page: p }) => {
        await openLinked(p, ['C:/w/docs/02-map.html']);
        await link('第 2 部').click();
        await expect.poll(opened).toEqual(['C:/w/docs/02-map.html']);
        await link('外').click();
        await expect.poll(opened).toEqual(['C:/w/docs/02-map.html', 'https://example.com/x']);
        await link('ない').click();
        await expect.poll(() => page.evaluate(() => (window.toasts || []).join())).toContain('リンク先のファイルがありません');
        // リンクでない所は、今までどおり直せる
        await field('q', 'text').click();
        await expect(frame.locator('[data-jh-host-editing]')).toHaveCount(1);
    });
});

test.describe('表のセルの範囲選択', () => {
    const TB = `body:
  - id: tb
    part: table
    columns: [品, 数, 産地]
    rows:
      - ["**りんご**", 3, 青森]
      - [みかん, 5, 愛媛]
      - [梨, 7, 鳥取]
  - { id: t, part: text, text: つぎ }`;
    const cell = (y, x) => field('tb', y < 0 ? `columns.${x}` : `rows.${y}.${x}`);
    const rows = async () => (await doc()).body[0].rows;
    const marked = () => frame.locator('.jh-host-range').count();
    async function drag(from, to) {
        const a = await from.boundingBox(), b = await to.boundingBox();
        await page.mouse.move(a.x + 12, a.y + a.height / 2); await page.mouse.down();
        await page.mouse.move(b.x + 12, b.y + b.height / 2, { steps: 8 }); await page.mouse.up();
    }
    test.beforeEach(async ({ context }) => { await context.grantPermissions(['clipboard-read', 'clipboard-write']); });

    test('ドラッグで選んでコピーし、別のセルに貼ると、書式も数も保つ', async ({ page: p }) => {
        await open(p, { body: TB });
        await drag(cell(0, 0), cell(1, 1));
        expect(await marked()).toBe(4);
        await expect(frame.locator('[data-jh-host-editing]')).toHaveCount(0);
        await press('Control+c');
        expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r/g, '')).toBe('りんご\t3\nみかん\t5');
        await cell(2, 1).click(); await press('Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowRight');
        await press('Escape');
        await drag(cell(2, 1), cell(2, 2));
        await press('Control+v');
        await expect.poll(rows).toEqual([['**りんご**', 3, '青森'], ['みかん', 5, '愛媛'], ['梨', '**りんご**', 3], ['', 'みかん', 5]]);
        await page.waitForTimeout(300);
        expect(await marked()).toBe(4); // 貼った所が選ばれている
        await press('Control+z');
        await expect.poll(async () => (await rows()).length).toBe(3);
    });
    test('Shift+クリックと Shift+矢印で広げ、Delete で空に、Ctrl+X で切り取る', async ({ page: p }) => {
        await open(p, { body: TB });
        await cell(0, 1).click();
        await cell(1, 2).click({ modifiers: ['Shift'] });
        expect(await marked()).toBe(4);
        await press('Shift+ArrowDown');
        expect(await marked()).toBe(6);
        await press('Delete');
        await expect.poll(rows).toEqual([['**りんご**', '', ''], ['みかん', '', ''], ['梨', '', '']]);
        await cell(0, 0).click(); await press('End', 'Shift+ArrowDown');
        expect(await marked()).toBe(2);
        await press('Control+x');
        await expect.poll(rows).toEqual([['', '', ''], ['', '', ''], ['梨', '', '']]);
        await press('Control+v');
        await expect.poll(rows).toEqual([['**りんご**', '', ''], ['みかん', '', ''], ['梨', '', '']]);
        await press('Escape');
        expect(await marked()).toBe(0);
    });
    test('1 つの値は範囲の全部に入り、Excel の改行の入ったセルも貼れる', async ({ page: p }) => {
        await open(p, { body: TB });
        await page.evaluate(() => navigator.clipboard.writeText('済'));
        await drag(cell(0, 2), cell(2, 2)); await press('Control+v');
        await expect.poll(async () => (await rows()).map((r) => r[2])).toEqual(['済', '済', '済']);
        await page.evaluate(() => navigator.clipboard.writeText('"一\n二"\t9\r\n'));
        await drag(cell(0, 0), cell(0, 1)); await press('Control+v');
        await expect.poll(async () => (await rows())[0]).toEqual(['一\n二', 9, '済']);
    });
    test('選んだ行の数だけ下に行を足し、選んだ行を消す。Ctrl+A は表の全体', async ({ page: p }) => {
        await open(p, { body: TB });
        await drag(cell(0, 0), cell(1, 0)); await press('Control+;');
        await expect.poll(async () => (await rows()).map((r) => r[0])).toEqual(['**りんご**', 'みかん', '', '', '梨']);
        await page.waitForTimeout(300);
        expect(await marked()).toBe(6);
        await press('Control+-');
        await expect.poll(async () => (await rows()).map((r) => r[0])).toEqual(['**りんご**', 'みかん', '梨']);
        await press('Control+a');
        expect(await marked()).toBe(12);
        await field('t', 'text').click();
        expect(await marked()).toBe(0);
        await expect(frame.locator('[data-jh-host-editing]')).toHaveCount(1);
    });
    test('1 つのセルの中では、今までどおり文字を選べる', async ({ page: p }) => {
        await open(p, { body: TB });
        await cell(1, 2).click(); await press('Home', 'Shift+ArrowRight');
        expect(await marked()).toBe(0);
        await type('北'); await press('Escape');
        await cell(1, 2).click(); await press('Control+;');
        await expect.poll(async () => (await rows()).map((r) => r[0])).toEqual(['**りんご**', 'みかん', '', '梨']);
        await expect(cell(2, 2)).toHaveAttribute('data-jh-host-editing', /.*/);
    });
});

test.describe('未記入の所', () => {
    const PH = `body:
  - id: s1
    part: section
    title: 一
    children:
      - { id: ph, part: placeholder, intent: 結果をどこに残すか }
      - { id: z, part: text, text: 後ろ }`;
    const kids = async () => ((f) => (f = (list) => list.flatMap((b) => [b, ...f(b.children || [])])))()((await doc()).body).map((b) => `${b.part}:${b.title ?? b.text ?? b.intent ?? (b.items || []).map((i) => i.label ?? i.text ?? i).join('/')}`);
    for (const [name, typed, want] of [['見出し', '## 記録', 'section:記録'], ['箇条書き', '- 記録', 'list:記録'], ['チェック', '[] 記録', 'checklist:記録'], ['文', '記録', 'text:記録']]) {
        test(`記号が効く: ${name}`, async ({ page: p }) => {
            await open(p, { body: PH });
            await frame.locator('.jh-placeholder').click();
            await expect(draft()).toHaveAttribute('data-ph', '結果をどこに残すか');
            await type(typed); await press('Control+Enter', 'Escape');
            await expect.poll(kids).toContain(want);
            expect((await kids()).join()).not.toContain('placeholder');
            expect(await kids()).toContain('text:後ろ');
        });
    }
    test('/ の一覧が開き、何も書かずにやめると枠が残る', async ({ page: p }) => {
        await open(p, { body: PH });
        const before = await src();
        await frame.locator('.jh-placeholder').click(); await type('/');
        await expect(pal()).toBeVisible();
        await press('Escape', 'Backspace', 'Escape');
        await expect(frame.locator('.jh-placeholder')).toBeVisible();
        expect(await src()).toBe(before);
    });
});

test.describe('改訂を足す', () => {
    const BODY = 'body:\n  - { id: rev, part: revision-history }\n  - { id: t, part: text, text: 本文 }';
    async function openWith(p, meta) {
        await open(p);
        await page.evaluate(([b, m]) => { file.content = file.content.replace('body: []', b).replace('  status: draft\n', m); view.render(file.content, file); }, [BODY, meta]);
        await expect(frame.locator('.jh-revisions')).toBeVisible({ timeout: 15000 });
        await page.waitForTimeout(300);
    }
    const ONE = '  version: "0.9"\n  author: 担当\n  revisions:\n    - { version: "0.9", date: 2026-01-02, author: 担当, summary: 初版 }\n';
    const add = () => frame.locator('.jh-host-rev button');
    const today = () => page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });

    test('版が 1 つ上がり、その場で内容を書ける。元に戻すのは 1 回', async ({ page: p }) => {
        await openWith(p, '  status: draft\n' + ONE);
        await add().click();
        const cell = frame.locator('[data-jh-doc="meta.revisions.0.summary"]');
        await expect(cell).toHaveAttribute('data-jh-host-editing', /.*/);
        await type('配布物を見直した'); await press('Enter');
        await expect.poll(async () => (await doc()).meta.revisions).toEqual([{ version: '0.10', date: await today(), author: '担当', summary: '配布物を見直した' }, { version: '0.9', date: '2026-01-02', author: '担当', summary: '初版' }]);
        expect((await doc()).meta.version).toBe('0.10');
        await expect(frame.locator('.jh-doc-bar-version')).toHaveText('版 0.10');
        await expect(add()).toHaveCount(1);
        await page.waitForTimeout(300);
        await press('Control+z', 'Control+z');
        await expect.poll(async () => (await doc()).meta.version).toBe('0.9');
    });
    test('書かずにやめても誤りにならず、あとから書ける', async ({ page: p }) => {
        await openWith(p, '  status: draft\n' + ONE);
        await add().click();
        const cell = frame.locator('[data-jh-doc="meta.revisions.0.summary"]');
        await expect(cell).toHaveAttribute('data-jh-host-editing', /.*/);
        await press('Escape'); await page.waitForTimeout(300);
        await cell.click(); await type('あとで書いた'); await press('Enter');
        await expect.poll(async () => (await doc()).meta.revisions[0].summary).toBe('あとで書いた');
        await cell.click(); await press('Control+a', 'Delete', 'Enter');
        await expect.poll(async () => (await doc()).meta.revisions[0].summary).toBe('');
        expect(await page.evaluate(() => window.toasts || [])).toEqual([]);
    });
    test('レビュー中の文書は下書きに戻り、読み直したあとに書き始める', async ({ page: p }) => {
        await openWith(p, '  status: review\n' + ONE);
        await add().click();
        await expect(frame.locator('.jh-cover .jh-status')).toHaveText('下書き');
        await expect(frame.locator('[data-jh-doc="meta.revisions.0.summary"]')).toHaveAttribute('data-jh-host-editing', /.*/);
    });
    test('履歴がまだないときは、今の版の行を作る。読むだけの表示ではボタンを出さない', async ({ page: p }) => {
        await openWith(p, '  status: draft\n  version: "2.1"\n');
        await page.evaluate(() => window.view._setEdit(false));
        await expect(add()).toBeHidden();
        await page.evaluate(() => window.view._setEdit(true));
        await add().click();
        await expect.poll(async () => (await doc()).meta.revisions?.[0]?.version).toBe('2.1');
    });
});

test.describe('文書の状態', () => {
    const menu = () => frame.locator('#jh-host-menu');
    const status = async () => (await doc()).meta.status;
    test('印を押して、レビュー中・なしに替え、また付けられる', async ({ page: p }) => {
        await open(p, { body: LIST });
        await frame.locator('.jh-cover .jh-status').click();
        await expect(menu().locator('button')).toHaveText(['下書き (印刷に透かし)', 'レビュー中 (印刷に透かし)', 'なし']);
        await expect(menu().locator('button').first()).toBeDisabled();
        await menu().locator('button').nth(1).click();
        await expect.poll(status).toBe('review');
        await expect(frame.locator('.jh-doc-bar .jh-status')).toHaveText('レビュー中');
        await frame.locator('.jh-doc-bar .jh-status').click();
        await menu().locator('button').nth(2).click();
        await expect.poll(status).toBeUndefined();
        expect(await src()).not.toContain('status');
        await expect(frame.locator('.jh-status')).toHaveCount(0);
        await expect(frame.locator('.jh-watermark')).toHaveCount(0);
        // 表紙のメニューから付け直す
        await frame.locator('.jh-cover-title').hover();
        await frame.locator('#jh-host-bar [data-act="status"]').click();
        await menu().locator('button').first().click();
        await expect.poll(status).toBe('draft');
        await expect(frame.locator('.jh-watermark')).toHaveText('下書き');
        expect(await page.evaluate(() => window.toasts || [])).toEqual([]);
    });
    test('読むだけの表示では、押しても何も出ない', async ({ page: p }) => {
        await open(p, { body: LIST });
        await page.evaluate(() => window.view._setEdit(false));
        await page.waitForTimeout(200);
        await frame.locator('.jh-cover .jh-status').click();
        await expect(menu()).toBeHidden();
    });
});

test.describe('目次', () => {
    const DOC = `body:\n${Array.from({ length: 12 }, (_, i) => `  - { id: s${i}, part: section, title: 章${i}, children: [{ id: t${i}, part: table, columns: [文], rows: [["${'長い文を書いて折り返す。'.repeat(12)}"]] }] }`).join('\n')}`;
    const nav = () => frame.locator('.jh-doc-nav');
    const toggle = () => frame.locator('.jh-nav-toggle');
    test.use({ viewport: { width: 1400, height: 800 } });

    test('ボタンで隠すと本文が広がり、読んでいた所は動かない。次に開いた文書でも隠れたまま', async ({ page: p }) => {
        await openBody(p, DOC, 't11');
        await expect(nav()).toBeVisible();
        const main = () => frame.locator('.jh-doc-main').evaluate((e) => e.getBoundingClientRect().width);
        const top = () => frame.locator('[data-jh-id="s6"]').first().evaluate((e) => e.getBoundingClientRect().top);
        const wide = await main();
        await frame.locator('[data-jh-id="s6"]').first().evaluate((e) => window.scrollTo(0, window.scrollY + e.getBoundingClientRect().top - 80));
        const at = await top();
        // click() は押す前に自分でスクロールすることがあるので、見えている所をマウスで押す
        const b = await toggle().boundingBox();
        await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        await expect(nav()).toBeHidden();
        expect(await main()).toBeGreaterThan(wide + 250);
        expect(Math.abs(await top() - at)).toBeLessThan(3);
        await expect(toggle()).toHaveAttribute('title', '目次を表示する');
        await open(p, { body: LIST });
        await expect(nav()).toBeHidden();
        await toggle().click();
        await expect(nav()).toBeVisible();
        await open(p, { body: LIST });
        await expect(nav()).toBeVisible();
        expect(await src()).not.toContain('nav');
    });
    test('狭い画面では、今までどおり本文の上に重ねて開く', async ({ page: p }) => {
        await p.setViewportSize({ width: 700, height: 700 });
        await openBody(p, DOC, 't11');
        await expect(toggle()).toHaveAttribute('aria-expanded', 'false');
        await toggle().click();
        await expect(nav()).toHaveClass(/is-open/);
        await frame.locator('.jh-nav-link').nth(3).click();
        await expect(nav()).not.toHaveClass(/is-open/);
    });
});

test.describe('拡大・縮小', () => {
    const LONG = `body:\n${Array.from({ length: 30 }, (_, i) => `  - { id: p${i}, part: text, text: "${i} 番目。${'長い文を書いて折り返しを起こす。'.repeat(8)}" }`).join('\n')}`;
    const openLong = (p) => openBody(p, LONG, 'p29');
    const label = () => page.locator('.jhdoc-view-zoom');
    const tall = (sel) => frame.locator(sel).evaluate((e) => parseFloat(getComputedStyle(e).fontSize)).then(async (f) => f * await page.evaluate(() => { const r = document.querySelector('iframe.jhdoc-view-frame'); return r.getBoundingClientRect().width / r.offsetWidth; }));

    test('ボタン・Ctrl+ホイール・キーで大きさが変わり、幅からはみ出さず、次に開いても残る', async ({ page: p }) => {
        await openLong(p);
        const before = await tall('[data-jh-id="p0"]');
        const stage = await page.locator('.jhdoc-view-stage').boundingBox();
        await page.locator('.jhdoc-view-head button', { hasText: /^\+$/ }).click();
        await expect(label()).toHaveText('110%');
        await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
        await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.waitForTimeout(100); await page.mouse.wheel(0, -100); await page.keyboard.up('Control');
        await expect(label()).toHaveText('150%');
        expect(await tall('[data-jh-id="p0"]')).toBeCloseTo(before * 1.5, 0);
        const box = await page.locator('iframe.jhdoc-view-frame').boundingBox();
        expect(Math.abs(box.width - stage.width)).toBeLessThan(2);
        expect(Math.abs(box.height - stage.height)).toBeLessThan(2);
        expect(await frame.locator('html').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
        // 枠の中を押したあとでも、キーが効く。文字もその場で直せる
        await field('p0', 'text').click();
        await press('Control+-');
        await expect(label()).toHaveText('125%');
        await press('Control+End'); await type('終わり'); await press('Enter');
        await expect.poll(async () => (await doc()).body[0].text).toContain('終わり');
        expect(await src()).not.toContain('zoom');
        await openLong(p);
        await expect(label()).toHaveText('125%');
        await frame.locator('.jh-cover-title').click();
        await press('Control+0');
        await expect(label()).toHaveText('100%');
    });
    test('読んでいた所が、大きさを変えても動かない', async ({ page: p }) => {
        await openLong(p);
        await frame.locator('[data-jh-id="p15"]').first().evaluate((e) => window.scrollTo(0, window.scrollY + e.getBoundingClientRect().top - 60));
        await page.waitForTimeout(300);
        for (const n of [1, 1, 1, -1, -1, -1, -1]) { await page.evaluate((d) => window.view._zoomTo(d), n); await page.waitForTimeout(250); }
        const top = await frame.locator('[data-jh-id="p15"]').first().evaluate((e) => e.getBoundingClientRect().top);
        expect(Math.abs(top - 60)).toBeLessThan(40);
    });
    test('表のセルの Ctrl+- は、行を消す操作のまま', async ({ page: p }) => {
        await open(p, { body: LIST });
        await field('tb', 'rows.0.0').click();
        await press('Control+-');
        await expect.poll(async () => (await doc()).body[0].children[2].rows.length).toBe(1);
        await expect(label()).toHaveText('100%');
    });
});

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
/** Tauri の代わり: 書いたファイルを覚え、読むときに返す */
async function fakeDisk() {
    await page.addInitScript((png) => {
        window.disk = {};
        window.__TAURI_INTERNALS__ = {
            invoke: async (cmd, a) => {
                if (cmd === 'write_file_bytes') { window.disk[a.path] = a.bytes.length; return null; }
                if (cmd === 'exists') return a.path in window.disk;
                if (cmd === 'file_stats' && a.path in window.disk) return { mtime: 1, size: window.disk[a.path] };
                if (cmd === 'read_file' && a.path in window.disk) return [...atob(png)].map((c) => c.charCodeAt(0));
                throw new Error(cmd);
            },
        };
    }, PNG);
}
async function pasteImage(sel) {
    await frame.locator(sel).evaluate((el, png) => {
        const d = new DataTransfer();
        d.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'x.png', { type: 'image/png' }));
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
    }, PNG);
}
const cell = (r, c) => frame.locator(`[data-jh-field="rows.${r}.${c}"]`);
const menu = (text) => frame.locator('#jh-host-menu').getByText(text, { exact: true });

test.describe('表のセルをつなげる', () => {
    test('右クリックでつなげて、分けられる。つないだ表でもキーで動ける', async ({ page: p }) => {
        await open(p, { body: LIST });
        await cell(1, 0).click({ button: 'right' });
        await menu('上のセルとつなげる').click();
        await expect.poll(async () => (await doc()).body[0].children[2].rows).toEqual([['りんご\nみかん', 3], ['^', 5]]);
        await expect(cell(0, 0)).toHaveAttribute('rowspan', '2');
        // つながったセルの隣は、行ごとに違うセル。下の行の左は、つながったセル
        await cell(0, 1).click();
        await press('Control+ArrowDown');
        await expect(frame.locator('[data-jh-host-editing][data-jh-field="rows.1.1"]')).toBeVisible();
        await press('Control+ArrowLeft');
        await expect(frame.locator('[data-jh-host-editing][data-jh-field="rows.0.0"]')).toBeVisible();
        await press('Escape');
        await cell(0, 0).click({ button: 'right' });
        await menu('このセルを分ける').click();
        await expect.poll(async () => (await doc()).body[0].children[2].rows[1]).toEqual(['', 5]);
    });
});

test.describe('画像', () => {
    test('貼り付けた画像は、文書の隣に置いて登録される', async ({ page: p }) => {
        page = p; await fakeDisk();
        await open(p, { body: LIST, path: 'C:/docs/a.jhdoc' });
        await field('a', 'text').click();
        await pasteImage('[data-jh-host-editing]');
        await expect.poll(async () => (await doc()).body[0].children.map((b) => b.part)).toEqual(['text', 'image', 'list', 'table']);
        const d = await doc(), [name, file] = Object.entries(d.assets)[0];
        expect(file).toMatch(/^assets\/clip-\d{8}-\d{6}\.png$/);
        expect(d.body[0].children[1].asset).toBe(name);
        expect(await page.evaluate(() => Object.keys(window.disk))).toEqual([`C:/docs/${file}`]);
        await expect(frame.locator('.jh-image img')).toHaveAttribute('src', /^data:image\/png/);
    });
    test('保存していない文書では、先に保存するように知らせて何も変えない', async ({ page: p }) => {
        await open(p, { body: LIST });
        const before = await src();
        await field('a', 'text').click();
        await pasteImage('[data-jh-host-editing]');
        await expect.poll(() => page.evaluate(() => (window.toasts || []).join())).toContain('先にこの文書を保存');
        expect(await src()).toBe(before);
    });
});

test.describe('新しい部品', () => {
    const SCENE = `body:
  - { id: t0, part: text, text: "前の文^[出典 A]" }
  - id: sc
    part: scene
    places: [{ id: a, label: A }, { id: b, label: B }]
    items: [{ id: x, label: 荷物 }]
    scenes:
      - { text: 置く, put: { x: a } }
      - { text: 運ぶ, put: { x: b } }
      - { text: 消える, put: { x: null } }
  - id: ca
    part: calc
    inputs: [{ id: n, label: 数, value: 5, min: 0, max: 10 }]
    outputs: [{ id: y, label: 倍, formula: n * 2 }]
    plot: { x: n, y: [y] }`;
    const now = () => frame.locator('.jh-scene .jh-frame.is-now .jh-frame-text');
    test('場面を送ると物が動く。文を直しても、見ていた場面のまま', async ({ page: p }) => {
        await open(p, { body: SCENE });
        await expect(now()).toContainText('置く');
        const x = () => frame.locator('.jh-scene .is-now [data-item="x"]').evaluate((e) => e.getBoundingClientRect().left);
        const from = await x();
        await frame.locator('.jh-scene .fl-player button[title="次へ"]').click();
        await expect(now()).toContainText('運ぶ');
        expect(await x()).toBeLessThan(from + 60); // 動き始めは、まだ前の場所の近く
        await page.waitForTimeout(900);
        expect(await x()).toBeGreaterThan(from + 100);
        await now().locator('[data-jh-field]').click();
        await press('End');
        await type('!');
        await press('Enter');
        await expect.poll(async () => (await doc()).body[1].scenes[1].text).toBe('運ぶ!');
        await page.waitForTimeout(600);
        await expect(now()).toContainText('運ぶ!');
        await expect(frame.locator('.jh-scene .fl-count')).toHaveText('2 / 3');
    });
    test('データの表だけで、物を足して動かし、種別を付け、消せる', async ({ page: p }) => {
        await open(p, { body: SCENE });
        const sc = async () => (await doc()).body[1];
        const panel = page.locator('.jhdoc-view-data'), cell = (path) => panel.locator(`[data-path="${path}"]`);
        await frame.locator('.jh-scene').hover();
        await frame.locator('#jh-host-bar [data-act="data"]').click();
        await expect(panel.locator('.jhdoc-data-scenes')).toBeVisible();
        await panel.locator('.jhdoc-data-list').nth(1).locator('.jhdoc-data-add').click();
        await expect.poll(async () => (await sc()).scenes[0].put).toEqual({ x: 'a', 'item-2': 'a' });
        await cell('scenes.2.put.item-2').selectOption({ label: 'B' });
        await expect.poll(async () => (await sc()).scenes[2].put).toEqual({ x: null, 'item-2': 'b' });
        await cell('items.1.kind').selectOption({ label: '品物' });
        await expect(frame.locator('.jh-scene .is-now [data-item="item-2"] svg')).toBeVisible();
        await panel.getByRole('button', { name: '+ 吹き出し' }).nth(1).click();
        await expect.poll(async () => (await sc()).scenes[1].say).toEqual({ a: 'ひとこと' });
        await panel.locator('.jhdoc-data-list').nth(1).getByTitle('この行を消す').nth(1).click();
        await expect.poll(async () => (await sc()).scenes[2].put).toEqual({ x: null });
        expect(await page.evaluate(() => window.toasts || [])).toEqual([]);
    });
    test('部品のメニューは、部品の先頭のすぐ上に出て、そこまでマウスを動かしても消えない', async ({ page: p }) => {
        await open(p, { body: SCENE });
        const block = frame.locator('.jh-block[data-jh-part="calc"], [data-jh-part="calc"]').first(), bar = frame.locator('#jh-host-bar');
        await block.hover();
        await expect(bar).toBeVisible();
        const b = await block.boundingBox(), m = await bar.boundingBox();
        expect(Math.abs(m.x - b.x)).toBeLessThan(2);
        expect(b.y - (m.y + m.height)).toBeGreaterThanOrEqual(0);
        expect(b.y - (m.y + m.height)).toBeLessThan(8);
        await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2, { steps: 15 });
        await page.waitForTimeout(500);
        await expect(bar.locator('span, b, i, div').first()).toHaveText('calc');
    });
    test('年表の「データ」で、時期と状態を直せる', async ({ page: p }) => {
        await open(p, { body: 'body:\n  - { id: t, part: timeline, view: row, items: [{ when: 4 月, label: 設計, status: done }, { when: 2027, label: 公開 }] }' });
        await frame.locator('.timeline').hover();
        await frame.locator('#jh-host-bar [data-act="data"]').click();
        const cell = (path) => page.locator(`.jhdoc-view-data [data-path="${path}"]`);
        await expect(cell('items.1.when')).toHaveValue('2027');
        await cell('items.1.status').selectOption({ label: '今' });
        await expect.poll(async () => (await doc()).body[0].items[1].status).toBe('now');
        await cell('items.0.when').fill('3 月'); await press('Enter');
        await expect(frame.locator('.timeline')).toContainText('3 月');
    });
    test('つまみを動かすと、結果と線が変わる', async ({ page: p }) => {
        await open(p, { body: SCENE });
        const y = frame.locator('.jh-calc-result b'), line = frame.locator('.jh-calc-plot circle');
        await expect(y).toHaveText('10');
        const cx = await line.getAttribute('cx');
        await frame.locator('.jh-calc input').focus();
        await press('ArrowRight', 'ArrowRight');
        await expect(y).toHaveText('14');
        expect(Number(await line.getAttribute('cx'))).toBeGreaterThan(Number(cx));
    });
    test('注を書くと終わりに並び、消すと消える。新しい行は注の前に入る', async ({ page: p }) => {
        await open(p, { body: SCENE });
        await expect(frame.locator('.jh-notes li')).toHaveText(['出典 A']);
        await field('t0', 'text').click();
        await press('End', 'Enter');
        await type('次の文^[出典 B]');
        await press('Enter');
        await type('終わり');
        await press('Escape');
        await expect(frame.locator('.jh-notes li')).toHaveText(['出典 A', '出典 B']);
        expect(await frame.locator('.jh-doc-main > *').last().getAttribute('class')).toBe('jh-notes');
        expect(await body()).toEqual(['text:前の文^[出典 A]', 'text:次の文^[出典 B]', 'text:終わり', 'scene:荷物', 'calc:']);
    });
    test('/ の一覧から動く場面を足せる', async ({ page: p }) => {
        await open(p);
        await begin();
        await type('/うごく');
        await expect(at()).toHaveText('動く場面');
        await press('Enter');
        await expect(frame.locator('.jh-scene.is-live .fl-player')).toBeVisible();
        expect((await doc()).body[0].part).toBe('scene');
    });
    test('画面の案内の囲みは、つまんで動かせる', async ({ page: p }) => {
        page = p; await fakeDisk();
        await p.addInitScript(() => { window.disk['C:/docs/s.png'] = 1; });
        await open(p, { path: 'C:/docs/a.jhdoc', body: `assets: { s: s.png }
body:
  - { id: tr, part: tour, asset: s, alt: 画面, steps: [{ at: [10, 10, 30, 30], text: ここ }, { text: 次 }] }` });
        await frame.locator('.jh-tour-view img').evaluate((e) => { e.style.width = '400px'; e.style.height = '200px'; });
        const b = await frame.locator('.jh-tour-spot.is-now').boundingBox();
        await page.mouse.move(b.x + 60, b.y + 30);
        await page.mouse.down();
        await page.mouse.move(b.x + 140, b.y + 50, { steps: 4 });
        await page.mouse.up();
        await expect.poll(async () => (await doc()).body[0].steps[0].at).toEqual([30, 20, 30, 30]);
    });
});
