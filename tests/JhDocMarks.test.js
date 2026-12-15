import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { readMarks, writeMark } from '../src/modules/utils/JhDocMarks.js';
import { withBridge, BRIDGE_TAG } from '../src/modules/utils/JhDocBridge.js';
import { buildDoc, loadEngine } from '../src/modules/utils/JhDocHost.js';
import { JhDocView } from '../src/modules/views/JhDocView.js';

/* 読む人が付けたチェックを、エディタの中の表示 (閉じた枠) でも覚えておく */
const DOC = `jhdoc: 1
type: document
catalog: 1
meta: { title: 点検, docNo: T-1, version: "1" }
body:
  - id: c1
    part: checklist
    items:
      - { id: a, label: 一つ目 }
      - { id: b, label: 二つ目 }
`;
const PATH = 'C:\\work\\a.jhdoc';
let frames = [];

beforeEach(async () => { localStorage.clear(); await loadEngine(); });
afterEach(() => { frames.forEach((f) => f.window.close()); frames = []; });

/** 枠の中身を動かす。localStorage は sandbox の枠と同じく触れない。知らせ (postMessage) は sent に入る */
async function open(store) {
    const r = await buildDoc(DOC, PATH);
    const sent = [];
    const dom = new JSDOM(withBridge(r.html, { store }), {
        runScripts: 'dangerously', pretendToBeVisual: true,
        beforeParse(w) {
            Object.defineProperty(w, 'localStorage', { get() { throw new Error('SecurityError'); } });
            Object.defineProperty(w, 'parent', { value: { postMessage: (m) => sent.push(m) } });
            w.scrollTo = () => {};
            w.matchMedia = w.matchMedia || (() => ({ matches: false, addEventListener() {}, addListener() {} }));
        },
    });
    frames.push(dom);
    return { d: dom.window.document, w: dom.window, sent };
}

describe('チェックリスト', () => {
    it('指定がなくても押せて、押したことをエディタへ知らせ、開き直しても残る', async () => {
        const one = await open(readMarks(PATH));
        // 文字を直すモードでも、四角は押せる
        const edit = new one.w.Event('message');
        Object.defineProperties(edit, { data: { value: { [BRIDGE_TAG]: 1, type: 'edit', on: true } }, source: { value: one.w.parent } });
        one.w.dispatchEvent(edit);
        expect(one.d.documentElement.classList.contains('jh-host-edit')).toBe(true);
        one.d.querySelector('[data-jh-item="a"] .jh-check-box').click();
        expect(one.d.querySelector('[data-item="a"]').checked).toBe(true);
        const told = one.sent.filter((m) => m.type === 'store');
        expect(told).toHaveLength(1);
        expect(told[0][BRIDGE_TAG]).toBe(1);

        const source = {};
        const view = Object.assign(Object.create(JhDocView.prototype), { file: { path: PATH }, frame: { contentWindow: source } });
        view._onMessage({ source, data: told[0] });
        const two = await open(readMarks(PATH));
        expect([...two.d.querySelectorAll('.jh-check-input')].map((i) => i.checked)).toEqual([true, false]);

        // ほかの枠からの知らせは受けない
        view._onMessage({ source: {}, data: { ...told[0], value: null } });
        expect(Object.keys(readMarks(PATH))).toHaveLength(1);
    });
});

describe('印の置き場所', () => {
    it('ファイルごとに分かれ、外すと消える', () => {
        writeMark(PATH, 'k', '1');
        expect(readMarks('c:/work/A.jhdoc')).toEqual({ k: '1' });
        expect(readMarks('C:/work/b.jhdoc')).toEqual({});
        writeMark(PATH, 'k', null);
        expect(readMarks(PATH)).toEqual({});
    });

    it('枠から来た変な形や大きすぎる値は残さない', () => {
        writeMark(PATH, 'k', { a: 1 });
        writeMark(PATH, 'k', 'x'.repeat(5000));
        writeMark(PATH, 5, '1');
        expect(localStorage.getItem('jhdoc_marks')).toBeNull();
    });

    it('印の中の </script> で枠の HTML が壊れない', () => {
        const html = withBridge('<html><head></head><body></body></html>', { store: { k: '</script><b>x' } });
        expect(html).not.toContain('</script><b>x');
    });
});

describe('枠に埋め込むスクリプト', () => {
    it('文字列の中のコードにも構文の誤りがない', () => {
        const html = withBridge('<html><head></head><body></body></html>', { slide: 2, store: {} });
        const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
        expect(scripts).toHaveLength(3);
        for (const s of scripts) expect(() => new Function(s)).not.toThrow();
    });
});

describe('JhDocView の書き換え', () => {
    it('原文・ほかのペイン・Undo がそろって動く', () => {
        const told = [];
        const view = Object.assign(Object.create(JhDocView.prototype), {
            file: { path: PATH, content: 'title: 前' }, pane: 'left',
            options: { onDocChanged: (f, change) => told.push(change) },
            _markDirty() {}, _rebuild() {},
        });
        view._commit({ from: 7, to: 8, insert: '後' });
        expect(view.file.content).toBe('title: 後');
        view.undo();
        expect(view.file.content).toBe('title: 前');
        view.redo();
        expect(view.file.content).toBe('title: 後');
        expect(told).toHaveLength(3);
    });
});
