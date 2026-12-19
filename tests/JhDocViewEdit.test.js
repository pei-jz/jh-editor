import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { JhDocView } from '../src/modules/views/JhDocView.js';
import { loadEngine } from '../src/modules/utils/JhDocHost.js';

/*
   JH Doc 表示の一周: 枠の中をクリック → エディタが原文の値を返す → 直して確定 → 原文の該当箇所だけが変わる → 描き直す。
   枠 (iframe) の代わりに別の JSDOM を置き、エディタとのやり取り (postMessage) を両方向につなぐ。
   描画・連携のスクリプト・原文の書き換えは、どれも本物を動かす。
*/
const DOC = `# 手で書いたコメント
jhdoc: 1
type: document
catalog: 1
meta: { title: 元の題, version: "1" }
theme:
  base: default
  tokens: { accent: "#123456" }
  style: { table: grid }
body:
  - id: t1
    part: text
    text: 本文の **太字** です   # 行末のコメント
  - id: tb
    part: table
    columns: [項目, 値, 備考]
    rows:
      - [件数, 12, 多い]
`;

let views = [], doms = [];
beforeEach(async () => { localStorage.clear(); window.showToast = vi.fn(); await loadEngine(); });
afterEach(() => {
    views.forEach((v) => v.destroy());
    doms.forEach((d) => d.window.close());
    views = []; doms = []; document.body.innerHTML = '';
});

/** sandbox の枠の代わり。srcdoc を入れるたびに中身を開き直す。loads は描き直した回数 (読み直しと、変わったブロックの差し込み) */
function fakeFrame(view) {
    const frame = { style: {}, contentWindow: null, loads: 0, dom: null };
    Object.defineProperty(frame, 'srcdoc', {
        set(html) {
            const win = {
                postMessage(data) {
                    if (frame.contentWindow !== win) return;
                    const w = frame.dom.window;
                    const ev = new w.Event('message');
                    Object.defineProperties(ev, { data: { value: JSON.parse(JSON.stringify(data)) }, source: { value: w.parent } });
                    w.dispatchEvent(ev);
                    if (data.type === 'patch' && data.patch) frame.loads++;
                },
            };
            frame.contentWindow = win;
            const queue = [];
            let open = false;
            const deliver = (m) => view._onMessage({ source: win, data: m });
            frame.dom = new JSDOM(html, {
                runScripts: 'dangerously', pretendToBeVisual: true,
                beforeParse(w) {
                    Object.defineProperty(w, 'localStorage', { get() { throw new Error('SecurityError'); } });
                    Object.defineProperty(w, 'parent', { value: { postMessage: (m) => { const c = JSON.parse(JSON.stringify(m)); if (open) deliver(c); else queue.push(c); } } });
                    w.scrollTo = () => {};
                    w.Element.prototype.scrollIntoView = () => {};
                },
            });
            doms.push(frame.dom);
            open = true;
            queue.forEach(deliver);
            frame.loads++;
        },
    });
    return frame;
}

async function open(content = DOC) {
    const box = document.createElement('div');
    document.body.append(box);
    const file = { path: 'C:/work/a.jhdoc', name: 'a.jhdoc', content, savedContent: content };
    const told = [];
    const view = new JhDocView(box, { onDocChanged: (f, change) => told.push(change) });
    views.push(view);
    view.render(content, file);
    view.frame = fakeFrame(view);
    await loaded(view, 1);
    return { view, file, told };
}
const loaded = (view, n) => vi.waitFor(() => expect(view.frame.loads).toBeGreaterThanOrEqual(n), { timeout: 5000 });
const $ = (view, sel) => view.frame.dom.window.document.querySelector(sel);

/** 欄をクリックして直し、Enter で確定する。描き直しが終わるまで待つ */
async function retype(view, sel, value, key = 'Enter') {
    const n = view.frame.loads;
    const w = view.frame.dom.window;
    const el = $(view, sel);
    el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(el.hasAttribute('data-jh-host-editing'), '直し始めていること').toBe(true);
    const shown = el.textContent;
    el.textContent = value;
    w.getSelection().selectAllChildren(el); w.getSelection().collapseToEnd(); // 打ったあとのカーソルは終わりにある
    el.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    if (key === 'Enter') await loaded(view, n + 1);
    return shown;
}

describe('JH Doc 表示: クリックから原文まで', () => {
    it('文をクリックすると原文の書き方で直せ、その値だけが変わる', async () => {
        const { view, file, told } = await open();
        const shown = await retype(view, '[data-jh-id="t1"][data-jh-field="text"]', '直した **本文** です');
        expect(shown).toBe('本文の **太字** です'); // 描いた文字ではなく、記法のままの値
        expect(file.content).toBe(DOC.replace('本文の **太字** です', '直した **本文** です'));
        expect(told).toHaveLength(1);
        expect($(view, '[data-jh-id="t1"] strong, strong').textContent).toBe('本文');

        const n = view.frame.loads;
        view.undo();
        await loaded(view, n + 1);
        expect(file.content).toBe(DOC);
    });

    it('Esc でやめると、原文も表示も変わらない', async () => {
        const { view, file } = await open();
        const sel = '[data-jh-id="t1"][data-jh-field="text"]';
        const before = $(view, sel).innerHTML;
        await retype(view, sel, '捨てる文字', 'Escape');
        expect($(view, sel).innerHTML).toBe(before);
        expect(file.content).toBe(DOC);
    });

    it('表の数は数のまま、題は meta に書く', async () => {
        const { view, file } = await open();
        await retype(view, '[data-jh-id="tb"][data-jh-field="rows.0.1"]', '15');
        expect(file.content).toContain('- [件数, 15, 多い]');
        await retype(view, '[data-jh-doc="meta.title"]', '新しい題');
        expect(file.content).toContain('title: 新しい題');
        expect(file.content).toContain('# 手で書いたコメント');
    });

    it('YAML の記号を含む文字を入れても、同じ文字として読める', async () => {
        const { view, file } = await open();
        const odd = '値: "引用" # 印 - {a}';
        await retype(view, '[data-jh-id="tb"][data-jh-field="rows.0.2"]', odd);
        expect(view.result.errors).toEqual([]);
        expect(view.result.doc.body[1].rows[0][2]).toBe(odd);
        expect(file.content).toContain('# 行末のコメント');
    });

    it('待つ間に原文が変わっていたら、古い位置へ書き込まない', async () => {
        const { view, file } = await open();
        const n = view.frame.loads;
        const commit = view._editCommit('t1', 'text', '上書き');
        const other = DOC.replace('件数', '個数');
        file.content = other;
        await commit;
        await loaded(view, n + 1);
        expect(file.content).toBe(other);
        expect($(view, '[data-jh-id="tb"][data-jh-field="rows.0.0"]').textContent).toBe('個数');
    });

    it('誤りのある原文では、前に描けた内容を残して知らせる', async () => {
        const { view, file } = await open();
        const n = view.frame.loads;
        file.content = DOC.replace('part: text', 'part: nothing');
        await view._rebuild();
        expect(view.frame.loads).toBe(n);
        expect(view.banner.hidden).toBe(false);
        expect(view.result.errors.length).toBeGreaterThan(0);
    });
});

describe('JH Doc 表示: テーマの切り替え', () => {
    it('テーマを変えても、文書に書いた色とスタイルが勝つ', async () => {
        const { view, file } = await open();
        const own = () => {
            const d = view.frame.dom.window.document;
            const css = [...d.querySelectorAll('style')].map((s) => s.textContent).join('\n');
            const accents = [...css.matchAll(/--accent:\s*([^;}]+)/g)].map((m) => m[1].trim());
            return { table: d.documentElement.getAttribute('data-style-table'), last: accents[accents.length - 1] };
        };
        expect(own()).toEqual({ table: 'grid', last: '#123456' });

        view._openLook(true);
        const dark = await vi.waitFor(() => {
            const b = view.lookPanel.querySelector('.jhdoc-look-seg button[title="dark"]');
            expect(b).toBeTruthy();
            return b;
        }, { timeout: 5000 });
        const n = view.frame.loads;
        dark.click();
        await loaded(view, n + 1);
        expect(file.content).toBe(DOC.replace('base: default', 'base: dark'));
        expect(own()).toEqual({ table: 'grid', last: '#123456' });
    });
});
