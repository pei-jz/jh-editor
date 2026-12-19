import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { parse } from 'yaml';

const agent = { asked: [] };
vi.mock('../src/modules/ai/AgentConnection.js', () => ({ aiClientBundled: true }));
vi.mock('../src/modules/utils/AiPrefs.js', () => ({ aiEnabled: () => true }));
vi.mock('../src/modules/ai/AIAgent.js', () => ({ default: { openInAgent: async (o) => { agent.asked.push(o); return true; } } }));
let answer = 'agent';
vi.mock('../src/modules/ui/Dialog.js', () => ({ showDialog: async ({ content }) => { content.querySelector('textarea').value = 'リリースの手順'; return answer; } }));

const { JhDocView } = await import('../src/modules/views/JhDocView.js');
const { loadEngine } = await import('../src/modules/utils/JhDocHost.js');
const { blankDocText } = await import('../src/modules/utils/JhDocAuthor.js');

/*
   プレビューの中で続けて書く: 打つ → 確定 → 原文が変わる → 変わったブロックだけが差し込まれる、まで。
   枠の代わりに別の JSDOM を置き、エディタとのやり取りを両方向につなぐ (JhDocViewEdit.test.js と同じ)。
   描画・書き換え・枠の中のスクリプトは本物。jsdom に入力の仕組みはないので、文字は書いて input を送る。
*/
let view, file, dom, loads;
beforeEach(async () => { localStorage.clear(); window.showToast = vi.fn(); agent.asked = []; answer = 'agent'; await loadEngine(); });
afterEach(() => { if (view) view.destroy(); if (dom) dom.window.close(); view = dom = null; document.body.innerHTML = ''; });

async function open(content, { path = 'C:/work/a.jhdoc', name = 'a.jhdoc' } = {}) {
    const box = document.createElement('div');
    document.body.append(box);
    file = { path, name, content, savedContent: content };
    loads = 0;
    view = new JhDocView(box, { saveFile: async () => { file.path = file.path || `C:/work/${file.name}`; file.savedContent = file.content; file.isDirty = false; } });
    view.render(content, file);
    const frame = { style: {}, contentWindow: null, focus() {} };
    Object.defineProperty(frame, 'srcdoc', {
        set(html) {
            const win = { postMessage(data) {
                if (frame.contentWindow !== win) return;
                const ev = new dom.window.Event('message');
                Object.defineProperties(ev, { data: { value: JSON.parse(JSON.stringify(data)) }, source: { value: dom.window.parent } });
                dom.window.dispatchEvent(ev);
            } };
            frame.contentWindow = win;
            const queue = [];
            let ready = false;
            const deliver = (m) => view && view._onMessage({ source: win, data: m });
            dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, beforeParse(w) {
                Object.defineProperty(w, 'parent', { value: { postMessage: (m) => { const c = JSON.parse(JSON.stringify(m)); if (ready) deliver(c); else queue.push(c); } } });
                Object.defineProperty(w, 'localStorage', { get() { throw new Error('SecurityError'); } });
                w.scrollTo = () => {};
                w.Element.prototype.scrollIntoView = () => {};
                w.Range.prototype.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, height: 0, width: 0 });
                w.document.execCommand = () => true;
            } });
            ready = true;
            queue.forEach(deliver);
            loads++;
        },
    });
    view.frame = frame;
    await vi.waitFor(() => expect(loads).toBe(1), { timeout: 8000 });
    await settled();
}
const $ = (sel) => dom.window.document.querySelector(sel);
const $$ = (sel) => [...dom.window.document.querySelectorAll(sel)];
const draft = () => $('.jh-host-draft');
const body = () => parse(file.content).body;
/** 送った書き換えが全部済み、差し込まれるまで */
const settled = async () => { await view._writing; await vi.waitFor(() => { expect($('.jh-host-sent')).toBeNull(); expect(view._drawn).toBe(view._seq); expect(view._done).toHaveLength(0); }, { timeout: 5000 }); };
const click = (el) => { for (const type of ['mousedown', 'click']) el.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, cancelable: true })); };
const key = (el, k, o = {}) => el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));
function caret(el, at) { const s = dom.window.getSelection(); if (el.firstChild) s.collapse(el.firstChild, at); else s.collapse(el, 0); }
/** 書きかけの行に打つ (カーソルは終わり) */
function type(text) {
    const el = draft();
    el.textContent = text;
    caret(el, text.length);
    el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}
const line = (text) => { type(text); key(draft(), 'Enter'); };

describe('白紙から書く', () => {
    it('題・章・箇条書きを続けて打つと、枠を読み直さずに文書ができる', async () => {
        await open(blankDocText(), { path: null, name: 'Untitled.jhdoc' });
        await vi.waitFor(() => expect($('[data-jh-host-editing][data-jh-doc="meta.title"]')).not.toBeNull(), { timeout: 5000 });
        expect($$('.jh-host-starter button').map((b) => b.textContent)).toContain('チェックリスト');
        const title = $('[data-jh-doc="meta.title"]');
        title.textContent = '在庫のしくみ';
        key(title, 'Enter');
        line('# 目的');
        line('説明の文');
        line('- 一つ目');
        line('二つ目');
        expect(draft().closest('li')).not.toBeNull();
        key(draft(), 'Enter');            // 空の項目で Enter: 箇条書きを終える
        line('＃＃ 節');                    // 全角の記号
        type('書きかけ');
        await settled();
        expect(draft().textContent).toBe('書きかけ');
        expect(loads).toBe(1);
        expect(body()).toEqual([{ id: 's-1', part: 'section', title: '目的', children: [
            { id: 't-1', part: 'text', text: '説明の文' }, { id: 'list-1', part: 'list', items: ['一つ目', '二つ目'] }, { id: 's-2', part: 'section', title: '節' },
        ] }]);
        expect($('.jh-host-starter')).toBeNull();
        expect($$('.jh-nav-link').map((a) => a.textContent)).toEqual(['1目的', '1.1節']);
        expect(draft().parentNode.getAttribute('data-jh-id')).toBe('s-2');
        // 題がファイル名になる
        expect(file.name).toBe('在庫のしくみ.jhdoc');
        key(draft(), 'Escape');
        await settled();
        expect(body()[0].children[2].children).toEqual([{ id: 't-2', part: 'text', text: '書きかけ' }]);
    }, 30000);

    it('ひな形を選ぶと、その構成になる', async () => {
        await open(blankDocText(), { path: null, name: 'Untitled.jhdoc' });
        await vi.waitFor(() => expect($('.jh-host-starter')).not.toBeNull(), { timeout: 5000 });
        $$('.jh-host-starter button').find((b) => b.textContent === 'チェックリスト').click();
        await vi.waitFor(() => expect(file.content).toContain('part: placeholder'), { timeout: 5000 });
        await settled();
        expect(parse(file.content).meta.title).toBe('チェックリスト');
        // 未記入の所は、合う部品で書き始められる
        const b = $('.jh-host-ph [data-kind="check"]');
        const id = b.closest('[data-jh-id]').getAttribute('data-jh-id');
        click(b);
        line('確かめる');
        await settled();
        // 未記入の枠と入れ替わる。id は保つ (ほかの所からの参照が切れないように)
        expect(file.content).toContain(`- id: ${id}\n        part: checklist`);
    }, 30000);

    it('AI と書く: 保存してから、そのファイルに書く依頼を渡す', async () => {
        await open(blankDocText('手順'), { path: null, name: '手順.jhdoc' });
        await view._askToWrite();
        expect(file.path).toBe('C:/work/手順.jhdoc');
        expect(agent.asked).toHaveLength(1);
        expect(agent.asked[0].workspace).toBe('C:/work');
        expect(agent.asked[0].prompt).toContain('C:/work/手順.jhdoc');
        expect(agent.asked[0].prompt).toContain('リリースの手順');
        answer = null;
        await view._askToWrite();
        expect(agent.asked).toHaveLength(1);
    }, 20000);
});

const DOC = `# 手で書いたコメント
jhdoc: 1
type: document
catalog: 1
meta: { title: 題 }
body:
  - id: s1
    part: section
    title: 一
    children:
      - id: a
        part: text
        text: 前半後半
      - id: l
        part: list
        items:
          - い
          - ろ
`;
const field = (id, f) => $(`[data-jh-id="${id}"][data-jh-field="${f}"]`);

describe('ある文書に書き足す', () => {
    it('文の途中の Enter で 2 つに分かれ、Backspace で元に戻る', async () => {
        await open(DOC);
        click(field('a', 'text'));
        caret(field('a', 'text'), 2);
        key(field('a', 'text'), 'Enter');
        expect(draft().textContent).toBe('後半');
        await settled();
        expect(body()[0].children[0].text).toBe('前半');
        key(draft(), 'Escape');
        await settled();
        expect(body()[0].children.map((b) => b.text)).toEqual(['前半', '後半', undefined]);
        click(field('t-1', 'text'));
        caret(field('t-1', 'text'), 0);
        key(field('t-1', 'text'), 'Backspace');
        await settled();
        expect(body()[0].children[0].text).toBe('前半後半');
        expect(file.content).toContain('# 手で書いたコメント');
        expect(loads).toBe(1);
    }, 30000);

    it('直してから行頭で Enter を押しても、直した文は残る', async () => {
        await open(DOC);
        const el = field('a', 'text');
        click(el);
        el.textContent = '直した文';
        caret(el, 0);
        key(el, 'Enter');
        line('前の行');
        key(draft(), 'Escape');
        await settled();
        expect(body()[0].children.slice(0, 2).map((b) => b.text)).toEqual(['前の行', '直した文']);
    }, 30000);

    it('項目の間に足し、Tab で段を下げる', async () => {
        await open(DOC);
        click(field('l', 'items.0'));
        caret(field('l', 'items.0'), 1);
        key(field('l', 'items.0'), 'Enter');
        type('間');
        key(draft(), 'Tab');
        key(draft(), 'Enter');
        type('次');
        key(draft(), 'Escape');
        await settled();
        expect(body()[0].children[1].items).toEqual([{ text: 'い', items: ['間', '次'] }, 'ろ']);
    }, 30000);

    it('空白のクリックで書き始め、書かずに離れると何も残らない', async () => {
        await open(DOC);
        click($('.jh-doc-main'));
        expect(!!draft()).toBe(true);
        draft().dispatchEvent(new dom.window.Event('focusout', { bubbles: true })); // jsdom は contenteditable に焦点を当てない
        expect(!!draft()).toBe(false);
        await settled();
        expect(file.content).toBe(DOC);
    }, 20000);

    it('/ で部品を絞り込んで入れ、図は文字で書く', async () => {
        await open(DOC);
        click($('.jh-doc-main'));
        type('/fig');
        expect($('#jh-host-pal').style.display).not.toBe('none');
        expect($('#jh-host-pal .is-at .n').textContent).toBe('Figure');
        key(draft(), 'Enter');
        type('画面 -> API: 送信');
        await vi.waitFor(() => expect($('.jh-host-figview svg')).not.toBeNull(), { timeout: 5000 });
        key(draft(), 'Enter', { ctrlKey: true });
        await settled();
        expect(file.content).toContain('label: 送信');
        expect($('[data-jh-part="diagram"] svg')).not.toBeNull();
        type('/stats');
        key(draft(), 'Enter');
        await vi.waitFor(() => expect(file.content).toContain('part: stats'), { timeout: 5000 });
        await settled();
    }, 30000);

    it('Markdown を貼ると部品になる。ただの文は貼り付けに任せる', async () => {
        await open(DOC);
        click($('.jh-doc-main'));
        const paste = (text) => { const ev = new dom.window.Event('paste', { bubbles: true, cancelable: true }); ev.clipboardData = { getData: () => text }; draft().dispatchEvent(ev); return ev.defaultPrevented; };
        expect(paste('ただの文')).toBe(false);
        expect(paste('## 節\n\n- い\n- ろ\n\n| a | b |\n|---|---|\n| 1 | 2 |')).toBe(true);
        await vi.waitFor(() => expect(file.content).toContain('part: table'), { timeout: 5000 });
        await settled();
        expect(!!draft()).toBe(true); // 続きを書ける
        key(draft(), 'Escape');
        view.undo();                    // 貼り付けは 1 回で戻る
        await settled();
        expect(file.content).toBe(DOC);
    }, 30000);

    it('変換中は、記号を変えず、差し込みも待つ', async () => {
        await open(DOC);
        click($('.jh-doc-main'));
        line('先の行');
        draft().dispatchEvent(new dom.window.Event('compositionstart', { bubbles: true }));
        type('- へんかん');
        await vi.waitFor(() => expect(view._done).toHaveLength(0), { timeout: 5000 });
        await vi.waitFor(() => expect(file.content).toContain('先の行'), { timeout: 5000 });
        expect(draft().closest('li')).toBeNull();
        const el = draft();
        el.dispatchEvent(new dom.window.Event('compositionend', { bubbles: true }));
        await settled();
        expect(draft().closest('li')).not.toBeNull();
        expect(draft().textContent).toBe('へんかん');
    }, 30000);

    it('種類を変えても、書き終えるまで枠を読み直さない', async () => {
        await open(DOC);
        click($('.jh-doc-main'));
        line('[] 確かめる');
        type('次');
        await settled();
        expect(loads).toBe(1);
        key(draft(), 'Escape');
        await vi.waitFor(() => expect(loads).toBe(2), { timeout: 5000 }); // チェックを押せるようにする
        expect(body()[0].items.map((x) => x.label)).toEqual(['確かめる', '次']);
    }, 30000);
});

describe('表: Markdown 表示の表と同じキー', () => {
    const TABLE = `jhdoc: 1
type: document
catalog: 1
meta: { title: 題 }
body:
  - id: tb
    part: table
    columns: [品, 数]
    rows:
      - [りんご, 3]
      - [みかん, 5]
`;
    const at = () => { const e = $('[data-jh-host-editing]'); return e && e.getAttribute('data-jh-field'); };
    const now = () => $('[data-jh-host-editing]');
    const put = (text) => { now().textContent = text; };
    const started = (f) => vi.waitFor(() => expect(at()).toBe(f), { timeout: 5000 });

    it('Enter で下、Tab で右、Ctrl+方向で隣へ。最後の Tab は行を足す', async () => {
        await open(TABLE);
        click(field('tb', 'columns.0'));
        key(now(), 'Enter');
        await started('rows.0.0');
        put('青りんご');
        key(now(), 'Tab');
        await started('rows.0.1');
        key(now(), 'ArrowDown', { ctrlKey: true });
        await started('rows.1.1');
        key(now(), 'ArrowRight', { ctrlKey: true }); // 端では動かない
        expect(at()).toBe('rows.1.1');
        put('7');
        key(now(), 'Tab');
        await started('rows.2.0');
        put('もも');
        key(now(), 'ArrowUp', { ctrlKey: true });
        await started('rows.1.0');
        await settled();
        expect(body()[0].rows).toEqual([['青りんご', 3], ['みかん', 7], ['もも', '']]);
        expect(loads).toBe(1);
    }, 30000);

    it('行と列を、書いているまま足したり消したりできる', async () => {
        await open(TABLE);
        click(field('tb', 'rows.0.0'));
        put('梨');
        key(now(), '+', { ctrlKey: true, shiftKey: true, code: 'Semicolon' }); // 右に列
        await started('rows.0.1');
        put('青森');
        key(now(), ';', { ctrlKey: true, code: 'Semicolon' });               // 下に行
        await vi.waitFor(() => expect(body()[0].rows).toHaveLength(3), { timeout: 5000 });
        await started('rows.1.1');
        await settled();
        expect(body()[0]).toMatchObject({ columns: ['品', '', '数'], rows: [['梨', '青森', 3], ['', '', ''], ['みかん', '', 5]] });
        key(now(), '-', { ctrlKey: true, code: 'Minus' });                   // 行を消す
        await vi.waitFor(() => expect(body()[0].rows).toHaveLength(2), { timeout: 5000 });
        await settled();
        key(now(), '=', { ctrlKey: true, shiftKey: true, code: 'Minus' });   // 列を消す
        await vi.waitFor(() => expect(body()[0].columns).toEqual(['品', '数']), { timeout: 5000 });
        await settled();
        expect(body()[0].rows).toEqual([['梨', 3], ['みかん', 5]]);
    }, 30000);

    it('表計算のセルを貼ると、そのセルから書き込み、足りない行と列を足す', async () => {
        await open(TABLE);
        click(field('tb', 'rows.1.1'));
        const ev = new dom.window.Event('paste', { bubbles: true, cancelable: true });
        ev.clipboardData = { getData: () => '8\t長野\r\n9\t山梨\r\n' };
        now().dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(true);
        await settled();
        expect(body()[0]).toMatchObject({ columns: ['品', '数', ''], rows: [['りんご', 3, ''], ['みかん', 8, '長野'], ['', '9', '山梨']] });
    }, 30000);
});
