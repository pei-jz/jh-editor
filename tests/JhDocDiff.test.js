// 見た目の差分 (views/JhDocDiff.js): 変更を人の言葉にする所と、枠の中の印付け (utils/JhDocDiffFrame.js)
import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { fieldWords, sideRanges } from '../src/modules/views/JhDocDiff.js';
import { withDiffFrame, DIFF_TAG } from '../src/modules/utils/JhDocDiffFrame.js';

describe('変更を言葉にする', () => {
    it('欄の場所を、番号か名前で呼ぶ', () => {
        expect(fieldWords('rows.1.0')).toBe('Row 2・Column 1');
        expect(fieldWords('items.0.text')).toBe('Item 1・Text');
        expect(fieldWords('data.nodes.0.sub', { data: { nodes: [{ id: 'u', label: '利用者' }] } })).toBe('Box「利用者」・Small label');
        expect(fieldWords('meta.title')).toBe('Title');
    });
    it('文字の差分から、左右それぞれの範囲を出す', () => {
        expect(sideRanges([{ t: 'same', v: 'ab' }, { t: 'del', v: 'X' }, { t: 'ins', v: 'YZ' }, { t: 'same', v: 'c' }])).toEqual({ left: [[2, 3]], right: [[2, 4]] });
    });
});

describe('枠の中', () => {
    const open = async () => {
        const sent = [];
        const html = withDiffFrame('<!DOCTYPE html><html data-type="document"><head><style>a{}</style></head><body><main>'
            + '<div data-jh-part="table" data-jh-id="t"><p data-jh-id="t" data-jh-field="rows.0.0">一</p><p data-jh-id="t" data-jh-field="rows.1.0">二<b>三</b></p></div>'
            + '<details><summary>s</summary><div data-jh-part="text" data-jh-id="x">x</div></details></main></body></html>');
        const dom = new JSDOM(html, { runScripts: 'dangerously', beforeParse(w) {
            Object.defineProperty(w, 'parent', { value: { postMessage: (m) => sent.push(m) } });
            w.Element.prototype.getClientRects = () => [1];
            w.scrollBy = () => {};
        } });
        await new Promise((r) => setTimeout(r, 30));
        const post = (m) => dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: { [DIFF_TAG]: true, ...m }, source: dom.window.parent }));
        return { dom, d: dom.window.document, sent, post };
    };
    it('用意ができたら知らせ、印の番号を付け、比べる文字を返す', async () => {
        const f = await open();
        expect(f.sent[0].type).toBe('ready');
        f.post({ type: 'marks', side: 'right', blocks: [{ no: 1, id: 't', kind: 'changed' }, { no: 2, id: 'x', kind: 'added' }], texts: [{ key: 'k', id: 't', field: 'rows.1.0', mode: 'words' }, { key: 'n', id: 't', field: 'rows.9', mode: 'words' }] });
        expect([...f.d.querySelectorAll('.jhd-no')].map((b) => b.textContent)).toEqual(['1', '2']);
        expect(f.sent.find((m) => m.type === 'texts').list).toEqual([{ key: 'k', text: '二三' }, { key: 'n', text: null }]);
        expect(f.d.querySelector('details').open).toBe(true); // 折りたたみの中の変更も見せる
    });
    it('印や変わったブロックを押すと、その番号を知らせる', async () => {
        const f = await open();
        f.post({ type: 'marks', side: 'right', blocks: [{ no: 3, id: 't', kind: 'changed' }], texts: [] });
        f.d.querySelector('.jhd-no').click();
        f.d.querySelector('b').dispatchEvent(new f.dom.window.MouseEvent('click', { bubbles: true }));
        f.d.querySelector('[data-jh-id="x"]').dispatchEvent(new f.dom.window.MouseEvent('click', { bubbles: true }));
        expect(f.sent.filter((m) => m.type === 'pick').map((m) => m.no)).toEqual([3, 3]);
    });
});
