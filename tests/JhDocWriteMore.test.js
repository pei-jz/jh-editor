import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { cellsAt, cellsOps, eraseOps, indentOps, joinOps, parseFigure, parsePaste, turnOps, writeOps } from '../src/modules/utils/JhDocWrite.js';
import { applyOps, blockSlots, loadEngine } from '../src/modules/utils/JhDocHost.js';

/*
   表のセルの範囲と、部品の種類の変更・つなぐ操作の、ふつうでない場合。
   ops は本物の書き換え (検証つき) に通し、文書として正しいままであることも確かめる。
*/
let slots;
beforeAll(async () => { slots = blockSlots((await loadEngine()).catalog); });
const text = (body) => `jhdoc: 1\ntype: document\ncatalog: 1\nmeta: { title: 題 }\nbody:\n${body}`;
async function run(src, r) {
    const out = await applyOps(src, Array.isArray(r) ? r : r.ops, null);
    expect(out.error || '').toBe('');
    return parse(out.text).body;
}

const TABLE = text(`  - id: t
    part: table
    columns: [{ label: 品, width: 80px }, 数, 産地]
    rows:
      - [りんご, 3, 青森]
      - [みかん, "<", 愛媛]
      - [梨, 7, "^"]
  - id: plain
    part: table
    rows: [[a, 1]]
  - { id: x, part: text, text: 文 }
`);
const doc = () => parse(TABLE);

describe('表のセルの範囲', () => {
    it('見出しも含めて元の値を読み、つながりの印は空にする', () => {
        expect(cellsAt(doc(), 't', 'columns.0', [4, 3])).toEqual([['品', '数', '産地'], ['りんご', 3, '青森'], ['みかん', '', '愛媛'], ['梨', 7, '']]);
        expect(cellsAt(doc(), 't', 'rows.2.2', [2, 2])).toEqual([['', ''], ['', '']]); // 表の外
        expect(cellsAt(doc(), 'plain', 'columns.0', [1, 1])).toEqual([['']]);           // 見出しのない表
    });
    it('空にしても、つながりと、見出しの幅は残る', async () => {
        const [t] = await run(TABLE, eraseOps(doc(), 't', 'columns.0', [3, 2]));
        expect(t.columns).toEqual([{ label: '', width: '80px' }, '', '産地']);
        expect(t.rows).toEqual([['', '', '青森'], ['', '<', '愛媛'], ['梨', 7, '^']]);
        const body = await run(TABLE, eraseOps(doc(), 'plain', 'rows.0.1', [1, 1]));
        expect(body[1].rows).toEqual([['a', '']]);
    });
    it('1 つの値は範囲の全部に入り、数のセルには数のまま入る', async () => {
        const r = cellsOps(doc(), 't', 'rows.0.0', '9', { size: [2, 2] });
        expect(r.range).toEqual([2, 2]);
        expect((await run(TABLE, r))[0].rows.slice(0, 2)).toEqual([['9', 9, '青森'], ['9', '9', '愛媛']]);
    });
    it('覚えておいた元の値を使い、見出しの形も保つ。印と同じ文字は、ただの文字として書く', async () => {
        const r = cellsOps(doc(), 't', 'columns.0', '太\t<', { size: [1, 1], values: [['**太**', '<'], ['<', 5]] });
        const [t] = await run(TABLE, r);
        expect(t.columns.slice(0, 1)).toEqual([{ label: '**太**', width: '80px' }]);
        expect(t.rows[0].slice(0, 2)).toEqual(['\\<', 5]);
    });
    it('見出しのない表にも貼れ、足りない行と列を足す', async () => {
        const r = cellsOps(doc(), 'plain', 'rows.0.1', '"一\n二"\tb\nc');
        expect(r.focus).toMatchObject({ id: 'plain', field: 'rows.0.1' });
        expect((await run(TABLE, r))[1].rows).toEqual([['a', '一\n二', 'b'], ['', 'c', '']]);
    });
    it('表でないブロックや、セルでない場所には何もしない', () => {
        for (const fn of [(...a) => cellsAt(...a, [1, 1]), (...a) => eraseOps(...a, [1, 1]), (...a) => cellsOps(...a, 'v')]) {
            for (const [id, f] of [['x', 'rows.0.0'], ['none', 'rows.0.0'], ['t', 'caption'], ['t', null]]) expect(fn(doc(), id, f)).toBeNull();
        }
    });
});

describe('種類を変える', () => {
    const SRC = text(`  - { id: t, part: text, text: "一\\n二" }
  - { id: c, part: callout, variant: warn, text: 注意 }
  - { id: l, part: list, items: [い, { text: ろ, items: [は] }] }
  - { id: k, part: checklist, items: [{ id: k1, label: 確認 }] }
  - { id: d, part: code, code: "a = 1\\n" }
  - { id: s, part: section, title: 章, children: [{ id: in, part: text, text: 中 }] }
  - { id: p, part: timeline, items: [{ label: 項目 }] }
`);
    const turn = async (id, kind, depth) => (await run(SRC, turnOps(parse(SRC), slots, id, kind, depth))).find((b) => b.id === id);
    it('文は行ごとに項目になり、id は変わらない', async () => {
        expect(await turn('t', 'list')).toMatchObject({ part: 'list', items: ['一', '二'] });
        expect(await turn('t', 'num')).toMatchObject({ part: 'list', ordered: true });
        expect((await turn('t', 'check')).items.map((x) => x.label)).toEqual(['一', '二']);
        expect(await turn('t', 'callout')).toMatchObject({ part: 'callout', text: '一\n二' });
        expect(await turn('t', 'code')).toMatchObject({ part: 'code', code: '一\n二' });
    });
    it('ほかの部品からも、中の文を失わずに変えられる', async () => {
        expect(await turn('c', 'text')).toMatchObject({ part: 'text', text: '注意' });
        expect(await turn('l', 'num')).toMatchObject({ ordered: true, items: ['い', 'ろ', 'は'] });
        expect(await turn('k', 'list')).toMatchObject({ part: 'list', items: ['確認'] });
        expect(await turn('d', 'text')).toMatchObject({ part: 'text', text: 'a = 1' });
    });
    it('章を文に戻すと、中身は前へ出る。変えられないものは null', async () => {
        const body = await run(SRC, turnOps(parse(SRC), slots, 's', 'text'));
        expect(body.some((b) => b.part === 'section')).toBe(false);
        expect(body.find((b) => b.id === 'in').text).toBe('中');
        for (const [id, kind] of [['none', 'text'], ['p', 'text'], ['s', 'list'], ['t', 'そんな種類']]) expect(turnOps(parse(SRC), slots, id, kind), id).toBeNull();
    });
});

describe('つなぐ・段を変える', () => {
    const SRC = text(`  - { id: a, part: text, text: 前 }
  - { id: b, part: callout, variant: warn, text: 後 }
  - { id: l, part: list, items: [い, { text: ろ, items: [は] }] }
  - { id: t, part: table, rows: [[1]] }
`);
    it('注意の文も、前の文につなぐと元のブロックが消える', async () => {
        const body = await run(SRC, joinOps(parse(SRC), { id: 'a', field: 'text' }, '後', { id: 'b', field: 'text' }));
        expect(body.map((x) => x.id)).toEqual(['a', 'l', 't']);
        expect(body[0].text).toBe('前後');
    });
    it('子の項目をつなぐと、空になった並びも消える', async () => {
        const body = await run(SRC, joinOps(parse(SRC), { id: 'l', field: 'items.1.text' }, 'は', { id: 'l', field: 'items.1.items.0' }));
        expect(JSON.stringify(body[2].items)).toBe(JSON.stringify(['い', { text: 'ろは' }]));
    });
    it('つなげない相手や、ない場所では何もしない', () => {
        const d = parse(SRC), to = { id: 'a', field: 'text' };
        expect(joinOps(d, { id: 'none', field: 'text' }, 'x')).toBeNull();
        expect(joinOps(d, { id: 't', field: 'rows.0.0' }, 'x')).toBeNull();
        expect(joinOps(d, to, 'x', { id: 'none', field: 'text' })).toBeNull();
        expect(joinOps(d, to, 'x', { id: 't', field: 'rows.0.0' })).toBeNull();
        expect(indentOps(d, 'a', 'text', 1)).toBeNull();
        expect(indentOps(d, 'l', 'caption', 1)).toBeNull();
        expect(indentOps(d, 'none', 'items.0', 1)).toBeNull();
    });
});

describe('書き方の端', () => {
    it('空の図・知らない言語のコード・ない場所', () => {
        expect(parseFigure('')).toBeNull();
        expect(parseFigure(null)).toBeNull();
        const d = parse(text('  - { id: a, part: text, text: a }\n'));
        expect(writeOps(d, slots, { place: {}, kind: 'diagram', value: '' })).toBeNull();
        expect(writeOps(d, slots, { place: {}, kind: 'code', value: 'x', lang: 'klingon' }).ops[0].block).not.toHaveProperty('lang');
        expect(parsePaste('')).toEqual([]);
        expect(parsePaste(null)).toEqual([]);
    });
});
