// @vitest-environment node
// 描いた結果の上で違いを示すための対応づけ (compare.js) と、1 行に詰めて書かない書き込み (patch.js)
import { describe, it, expect, beforeAll } from 'vitest';
import { loadCatalog, parseSource, describeChanges, compareValues } from '../src/index.js';
import { patchSource } from '../src/patch.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });
const doc = (children, meta = { title: 'T' }) => ({ jhdoc: 1, type: 'document', catalog: 1, meta, body: [{ id: 's', part: 'section', title: '章', children }] });
const table = (rows) => ({ id: 't', part: 'table', columns: ['a', 'b'], rows });

describe('値の対応づけ', () => {
  it('表に行を足しても、後ろの行を変更にしない', () => {
    expect(compareValues([['1', 'x'], ['2', 'y']], [['1', 'x'], ['新しい', 'z'], ['2', 'y']])).toEqual([{ op: 'add', b: '1', after: ['新しい', 'z'] }]);
  });
  it('足した行と、ずれた行の中の変更を分ける', () => {
    const e = compareValues([['3 世代を残す', '失敗に備える'], ['一時ファイル', '壊さない']], [['更新時刻を比べる', '上書きを防ぐ'], ['5 世代を残す', '失敗に備える'], ['一時ファイル', '壊さない']]);
    expect(e).toEqual([{ op: 'add', b: '0', after: ['更新時刻を比べる', '上書きを防ぐ'] }, { op: 'set', a: '0.0', b: '1.0', before: '3 世代を残す', after: '5 世代を残す' }]);
  });
  it('id のある並びは id で突き合わせる', () => {
    const e = compareValues([{ id: 'a', t: '1' }, { id: 'b', t: '2' }], [{ id: 'b', t: '3' }, { id: 'c', t: '1' }]);
    expect(e.map((x) => x.op).sort()).toEqual(['add', 'del', 'set']);
    expect(e.find((x) => x.op === 'set')).toMatchObject({ a: '1.t', b: '0.t' });
  });
});

describe('変更の一覧', () => {
  it('今の版の順に、含む章と一緒に並べる。消えたものは元の場所', () => {
    const before = doc([{ id: 'x', part: 'text', text: '前' }, { id: 'gone', part: 'text', text: '消える' }, table([['1', '2']])]);
    const after = doc([{ id: 'x', part: 'text', text: '後' }, table([['1', '3']]), { id: 'new', part: 'text', text: '足す' }], { title: 'T2' });
    const list = describeChanges(before, after, catalog);
    expect(list.map((c) => [c.kind, c.id])).toEqual([['meta', null], ['changed', 'x'], ['removed', 'gone'], ['changed', 't'], ['added', 'new']]);
    expect(list[1].where).toEqual({ no: '1', title: '章' });
    expect(list[0].edits).toEqual([{ op: 'set', a: 'meta.title', b: 'meta.title', before: 'T', after: 'T2' }]);
  });
  it('図は、変えた箱と線に印を付ける (中の図の箱も)', () => {
    const fig = (nodes, edges) => doc([{ id: 'f', part: 'diagram', data: { nodes, edges } }]);
    const before = fig([{ id: 'a', label: 'A' }, { id: 'b', label: 'B', children: { nodes: [{ id: 'k', label: '中' }] } }, { id: 'c', label: 'C' }], [{ from: 'a', to: 'b' }]);
    const after = fig([{ id: 'a', label: 'A2' }, { id: 'b', label: 'B', children: { nodes: [{ id: 'k', label: '中 2' }] } }, { id: 'd', label: 'D' }], [{ from: 'a', to: 'b' }, { from: 'a', to: 'd' }]);
    const { figure } = describeChanges(before, after, catalog)[0];
    expect(figure.left).toEqual({ nodes: { a: 'changed', b: 'changed', k: 'changed', c: 'removed' }, edges: {} });
    expect(figure.right).toEqual({ nodes: { a: 'changed', b: 'changed', k: 'changed', d: 'added' }, edges: { 1: 'added' } });
  });
  it('頼みだけの違いは出さない', () => {
    const a = doc([table([['1', '2']])]);
    expect(describeChanges(a, { ...a, requests: [{ id: 'req-1', target: 't', text: 'x', status: 'open' }] }, catalog)).toEqual([]);
  });
});

describe('長い 1 行を開く', () => {
  const long = { id: 'n', part: 'section', title: '節', children: [{ id: 'nt', part: 'text', text: 'ながい本文。'.repeat(30) }, table([['1', '2']])] };
  const base = 'jhdoc: 1\ntype: document\ncatalog: 1\nmeta: { title: T }\nbody:\n  - id: s\n    part: section\n    title: 章\n    children:\n      - { id: p, part: placeholder, intent: 書く }\n';
  it('空になった章に足しても、ブロックごとに行を分ける。表の行は 1 行のまま', () => {
    const r = patchSource(base, [{ op: 'delete', id: 'p' }, { op: 'insert', parent: 's', block: long }], catalog);
    expect(r.text).toMatch(/\n {6}- id: n\n {8}part: section\n/);
    expect(r.text).not.toMatch(/children: \[/);
    expect(parseSource(r.text)).toEqual(r.doc);
  });
  it('1 行に詰まった前の文書は、次に直したときに開く。短い行はそのまま', () => {
    const packed = base.replace('      - { id: p, part: placeholder, intent: 書く }\n', '').replace('children:\n', `children: ${JSON.stringify([long])} \n`);
    const r = patchSource(packed, [{ op: 'set', id: 's', field: 'title', value: '章 2' }], catalog);
    expect(r.text.split('\n').filter((l) => l.length > 240)).toEqual([]);
    expect(parseSource(r.text)).toEqual(r.doc);
    expect(patchSource(base, [{ op: 'set', id: 's', field: 'title', value: '章 2' }], catalog).text).toContain('- { id: p, part: placeholder, intent: 書く }');
  });
});
