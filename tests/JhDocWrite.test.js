import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';
import { writeOps, turnOps, indentOps, joinOps, pasteOps, parseFigure, parsePaste } from '../src/modules/utils/JhDocWrite.js';
import { applyOps, blockSlots, loadEngine } from '../src/modules/utils/JhDocHost.js';

/*
   続けて書いた行が、JH Doc の形 (章の入れ子・箇条書きの並び・id) になること。
   操作は本物の書き換え (検証つき) に通すので、ここを通れば文書として正しい。
*/
const head = (title = '無題') => `jhdoc: 1\ntype: document\ncatalog: 1\nmeta: { title: ${title} }\n`;
const EMPTY = `${head()}body: []\n`;
const doc = (body) => `${head()}body:\n${body}`;

let slots;
async function setup() { if (!slots) slots = blockSlots((await loadEngine()).catalog); return slots; }
async function run(src, make) {
    const s = await setup();
    const r = make(parse(src), s);
    if (!r) return { src, r };
    const out = await applyOps(src, Array.isArray(r) ? r : r.ops, null);
    expect(out.error).toBeUndefined();
    return { src: out.text, r, body: parse(out.text).body };
}
/** 行を順に書く。w は [種類, 文, ほか]。場所は前の行の続き (next)。text と章は after */
async function type(src, lines) {
    let place = {}, last = null;
    for (const [kind, value, opt = {}] of lines) {
        const step = await run(src, (d, s) => writeOps(d, s, { place: opt.place || place, kind, value, ...opt }));
        src = step.src; last = step;
        place = step.r.next;
    }
    return last;
}
/** 章立てを短く書く: 章は [題, 中身…]、ほかは部品の名前と文 */
const shape = (list) => (list || []).map((b) => (b.part === 'section' ? [b.title, ...shape(b.children)] : `${b.part}:${b.text ?? b.code ?? JSON.stringify(b.items ?? b.rows ?? b.nodes)}`));

describe('書いた行を部品にする', () => {
    it('空の文書に、章・文・箇条書きを続けて書ける', async () => {
        const { body } = await type(EMPTY, [['section', '目的'], ['text', '説明'], ['list', 'い'], ['list', 'ろ'], ['list', 'は', { indent: 1 }]]);
        expect(body).toEqual([{ id: 's-1', part: 'section', title: '目的', children: [
            { id: 't-1', part: 'text', text: '説明' },
            { id: 'list-1', part: 'list', items: ['い', { text: 'ろ', items: ['は'] }] },
        ] }]);
    });

    it('見出しの下の内容は、新しい章に入る (次の章の手前まで)', async () => {
        const src = doc('  - { id: a, part: text, text: a }\n  - { id: b, part: text, text: b }\n  - { id: s, part: section, title: 次 }\n').replace(/ {2}- \{ (.*) \}/g, (m, x) => `  - ${x.split(', ').join('\n    ')}`);
        const { body } = await run(src, (d, s) => writeOps(d, s, { place: { after: 'a' }, kind: 'section', value: '章' }));
        expect(shape(body)).toEqual(['text:a', ['章', 'text:b'], ['次']]);
    });

    it('章の途中で新しい章を書くと、残りの内容と節を引き継ぐ', async () => {
        const src = doc(`  - id: s1
    part: section
    title: 一
    children:
      - id: a
        part: text
        text: a
      - id: b
        part: text
        text: b
      - id: s11
        part: section
        title: 一の一
        children:
          - id: c
            part: text
            text: c
          - id: d
            part: text
            text: d
`);
        const top = await run(src, (d, s) => writeOps(d, s, { place: { after: 'a' }, kind: 'section', value: '二', depth: 1 }));
        expect(shape(top.body)).toEqual([['一', 'text:a'], ['二', 'text:b', ['一の一', 'text:c', 'text:d']]]);
        const sub = await run(src, (d, s) => writeOps(d, s, { place: { after: 'a' }, kind: 'section', value: '節', depth: 2 }));
        expect(shape(sub.body)).toEqual([['一', 'text:a', ['節', 'text:b'], ['一の一', 'text:c', 'text:d']]]);
        const out = await run(src, (d, s) => writeOps(d, s, { place: { after: 'c' }, kind: 'section', value: '三', depth: 1 }));
        expect(shape(out.body)).toEqual([['一', 'text:a', 'text:b', ['一の一', 'text:c']], ['三', 'text:d']]);
    });

    it('上の章がない深い見出しは浅くし、カードの中の見出しは外に出す', async () => {
        expect(shape((await type(EMPTY, [['section', '節', { depth: 3 }]])).body)).toEqual([['節']]);
        const src = doc('  - id: c\n    part: columns\n    ratio: 1-1\n    children:\n      - id: a\n        part: text\n        text: a\n      - id: b\n        part: text\n        text: b\n');
        const { body } = await run(src, (d, s) => writeOps(d, s, { place: { after: 'a' }, kind: 'section', value: '章' }));
        expect(body.map((b) => b.part)).toEqual(['columns', 'section']);
        expect(body[0].children).toHaveLength(2);
    });

    it('チェックの項目には id が付き、途中にも入る', async () => {
        const { body } = await type(EMPTY, [['check', '一'], ['check', '三'], ['check', '二', { place: { item: { id: 'check-1', list: 'items', index: 1 } } }]]);
        expect(body[0].items.map((x) => x.label)).toEqual(['一', '二', '三']);
        expect(new Set(body[0].items.map((x) => x.id)).size).toBe(3);
    });

    it('図は「A -> B: 説明」で書ける', async () => {
        expect(parseFigure('画面 -> API -> DB: 保存\nAPI <-> 認証\n単独\n書きかけ ->')).toEqual({
            nodes: [{ id: 'n1', label: '画面' }, { id: 'n2', label: 'API' }, { id: 'n3', label: 'DB' }, { id: 'n4', label: '認証' }, { id: 'n5', label: '単独' }],
            edges: [{ from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3', label: '保存' }, { from: 'n2', to: 'n4', both: true }],
        });
        const { body } = await type(EMPTY, [['diagram', '画面 → API：送信']]);
        expect(body[0]).toMatchObject({ id: 'fig-1', part: 'diagram', edges: [{ label: '送信' }] });
    });

    it('表・コード・注意も書け、空の行は何もしない', async () => {
        const { body } = await type(EMPTY, [['table', ''], ['code', 'a\n  b', { lang: 'py' }], ['callout', '気を付ける']]);
        expect(body.map((b) => b.part)).toEqual(['table', 'code', 'callout']);
        expect(body[1]).toMatchObject({ lang: 'py', code: 'a\n  b' });
        expect(body[2].variant).toBe('warn');
        const s = await setup();
        for (const kind of ['text', 'list', 'section', 'code', 'diagram']) expect(writeOps(parse(EMPTY), s, { kind, value: ' ' })).toBeNull();
    });
});

describe('形を変える', () => {
    const LIST = doc('  - id: l\n    part: list\n    items:\n      - い\n      - ろ\n      - は\n');
    it('箇条書き → チェック → 文 → 章 と変えても、文は残る', async () => {
        let r = await run(LIST, (d, s) => turnOps(d, s, 'l', 'check'));
        expect(r.body[0]).toMatchObject({ id: 'l', part: 'checklist' });
        r = await run(r.src, (d, s) => turnOps(d, s, 'l', 'text'));
        expect(r.body[0]).toEqual({ id: 'l', part: 'text', text: 'い\nろ\nは' });
        r = await run(r.src, (d, s) => turnOps(d, s, 'l', 'section'));
        expect(shape(r.body)).toEqual([['い ろ は']]);
    });

    it('章を文に戻すと、中身は前の章に続く', async () => {
        const src = (await type(EMPTY, [['section', '一'], ['text', 'a'], ['section', '二'], ['text', 'b']])).src;
        const { body } = await run(src, (d, s) => turnOps(d, s, 's-2', 'text'));
        expect(shape(body)).toEqual([['一', 'text:a', 'text:二', 'text:b']]);
    });

    it('項目の段を下げて上げると、元の並びに戻る', async () => {
        const down = await run(LIST, (d) => indentOps(d, 'l', 'items.1', 1));
        expect(down.body[0].items).toEqual([{ text: 'い', items: ['ろ'] }, 'は']);
        expect(down.r.focus.field).toBe('items.0.items.0');
        const up = await run(down.src, (d) => indentOps(d, 'l', 'items.0.items.0', -1));
        expect(up.body[0].items).toEqual(['い', 'ろ', 'は']);
        expect(indentOps(parse(LIST), 'l', 'items.0', 1)).toBeNull();
    });

    it('行頭の Backspace は、前の欄の終わりにつなぐ', async () => {
        const src = doc('  - id: a\n    part: text\n    text: 前\n  - id: b\n    part: text\n    text: 後\n');
        const r = await run(src, (d) => joinOps(d, { id: 'a', field: 'text' }, '後', { id: 'b', field: 'text' }));
        expect(shape(r.body)).toEqual(['text:前後']);
        expect(r.r.focus).toEqual({ id: 'a', field: 'text', offset: 1 });
        const l = await run(LIST, (d) => joinOps(d, { id: 'l', field: 'items.0' }, 'ろ', { id: 'l', field: 'items.1' }));
        expect(l.body[0].items).toEqual(['いろ', 'は']);
    });
});

describe('貼り付け', () => {
    it('Markdown を章・入れ子の箇条書き・表・コードにする', async () => {
        const md = '# 題\n\n前書き\n折り返し\n\n## 一\n\n- い\n  - ろ\n- は\n\n1. 番号\n\n### 一の一\n\n| a | b |\n|---|--:|\n| 1 | x \\| y |\n\n```js\nlet a;\n\nb();\n```\n\n- [ ] 未\n- [x] 済\n\n> 引用\n> 続き\n\n---\n\n## 二\n';
        const { body, src } = await run(EMPTY, (d, s) => pasteOps(d, s, {}, md));
        expect(parse(src).meta.title).toBe('題');
        expect(shape(body)).toEqual(['text:前書き折り返し', ['一', 'list:["い",{"text":"ろ"},"は"]'.replace('"い",{"text":"ろ"}', '{"text":"い","items":["ろ"]}'), 'list:["番号"]',
            ['一の一', 'table:[["1","x | y"]]', 'code:let a;\n\nb();', expect.stringMatching(/^checklist:.*未.*済/), 'callout:引用\n続き']], ['二']]);
    });

    it('章の中に貼ると節になり、後ろの内容は最後の節に入る', async () => {
        const src = (await type(EMPTY, [['section', '章'], ['text', 'a'], ['text', 'b']])).src;
        const { body } = await run(src, (d, s) => pasteOps(d, s, { after: 't-1' }, '文\n\n# 節 1\n\nx\n\n# 節 2'));
        expect(shape(body)).toEqual([['章', 'text:a', 'text:文', ['節 1', 'text:x'], ['節 2', 'text:b']]]);
    });

    it('表計算のセルは表になる', async () => {
        const { body } = await run(EMPTY, (d, s) => pasteOps(d, s, {}, '名前\t数\r\nりんご\t3\r\n"み""かん"\t\r\n'));
        expect(body[0]).toMatchObject({ part: 'table', columns: ['名前', '数'], rows: [['りんご', '3'], ['み"かん', '']] });
    });

    it('英数字の折り返しは空白でつなぎ、何もなければ null', async () => {
        expect(parsePaste('hello\nworld')[0].value).toBe('hello world');
        expect(pasteOps(parse(EMPTY), await setup(), {}, ' \n')).toBeNull();
    });
});
