import { describe, it, expect, beforeAll } from 'vitest';
import { loadEngine, applyOps, buildDoc } from '../src/modules/utils/JhDocHost.js';
import { itemOf, listShape, itemShapes, itemList, itemOp, figureLabel, freshCopy, remapAccentRows } from '../src/modules/utils/JhDocData.js';
import { withBridge } from '../src/modules/utils/JhDocBridge.js';

/*
   部品の中の項目 (チェックリストの行・数字の並びなど) を、その並びの中で足す・消す・動かす。
   選んだ文言への頼み (requests の field と quote)。
*/
let catalog;
beforeAll(async () => { catalog = (await loadEngine()).catalog; });
const def = (name) => catalog.parts.get(name);

const DOC = `jhdoc: 1
type: document
catalog: 1
meta:
  title: 題
body:
  - id: c1
    part: checklist
    items:
      - { id: a, text: 一つ目 }
      - { id: b, text: 二つ目, required: true }
      - { id: c, text: 三つ目 }
  - id: s1
    part: stats
    items:
      - { value: 52, unit: "%", label: 削減 }
      - { value: 3, unit: 倍, label: 処理数 }
`;

describe('items inside a part', () => {
    it('reads the list and index from a field path', () => {
        expect(itemOf('items.3.text')).toEqual({ list: 'items', index: 3 });
        expect(itemOf('items.0.items.1.text')).toEqual({ list: 'items.0.items', index: 1 });
        expect(itemOf('items.2')).toEqual({ list: 'items', index: 2 });
        expect(itemOf('title')).toBeNull();
        expect(listShape('items.0.items')).toBe('items.items');
    });

    it('offers item lists for list-like parts, with their on/off fields, the rows of a table, but not figures', () => {
        expect(itemShapes(def('checklist'))).toEqual({ items: ['required'] });
        expect(Object.keys(itemShapes(def('stats')))).toEqual(['items']);
        expect(itemShapes(def('table'))).toEqual({ rows: [] });
        expect(itemShapes(def('diagram'))).toEqual({});
    });

    it('moves a checklist item within its list as a small change', async () => {
        const { doc } = await buildDoc(DOC, null);
        const c1 = doc.body[0];
        const l = itemList(def('checklist'), c1, 'items');
        const op = itemOp('c1', l, 'move', 2, { block: c1, to: 0 });
        expect(op.value.map((x) => x.id)).toEqual(['c', 'a', 'b']);
        const r = await applyOps(DOC, [op], null);
        expect(r.error).toBeUndefined();
        expect(r.text).toContain('    items:\n      - { id: c, text: 三つ目 }\n      - { id: a, text: 一つ目 }\n');
        expect(itemOp('c1', l, 'up', 0, { block: c1 })).toBeNull();
        expect(itemOp('c1', l, 'move', 1, { block: c1, to: 1 })).toBeNull();
    });

    it('adds an item with a fresh id, deletes one, and toggles required', async () => {
        const { doc } = await buildDoc(DOC, null);
        const c1 = doc.body[0];
        const l = itemList(def('checklist'), c1, 'items');
        const add = itemOp('c1', l, 'add', 0, { block: c1, label: '新しい項目' });
        expect(add.value[1]).toEqual({ id: 'item-4', text: '新しい項目' });
        let r = await applyOps(DOC, [add], null);
        expect(r.error).toBeUndefined();
        expect(itemOp('c1', l, 'del', 2, { block: c1 })).toEqual({ op: 'set', id: 'c1', field: 'items.2', value: null });
        expect(itemOp('c1', l, 'flag', 1, { block: c1, key: 'required' })).toEqual({ op: 'set', id: 'c1', field: 'items.1.required', value: null });
        expect(itemOp('c1', l, 'flag', 0, { block: c1, key: 'required' })).toEqual({ op: 'set', id: 'c1', field: 'items.0.required', value: true });
        r = await applyOps(DOC, [itemOp('c1', l, 'flag', 0, { block: c1, key: 'required' })], null);
        expect(r.text).toContain('- { id: a, text: 一つ目, required: true }');
    });

    it('swaps stats items in place', async () => {
        const { doc } = await buildDoc(DOC, null);
        const s1 = doc.body[1];
        const l = itemList(def('stats'), s1, 'items');
        const r = await applyOps(DOC, [itemOp('s1', l, 'down', 0, { block: s1 })], null);
        expect(r.error).toBeUndefined();
        expect(r.text.indexOf('label: 処理数')).toBeLessThan(r.text.indexOf('label: 削減'));
    });
});

describe('a request on selected words', () => {
    it('keeps the field and the quote', async () => {
        const r = await applyOps(DOC, [{ op: 'request', target: 'c1', field: 'items.1.text', quote: '二つ目', text: 'もっと具体的に' }], null);
        expect(r.error).toBeUndefined();
        expect(r.text).toMatch(/quote: 二つ目/);
        const { doc } = await buildDoc(r.text, null);
        expect(doc.requests[0]).toMatchObject({ target: 'c1', field: 'items.1.text', quote: '二つ目', status: 'open' });
    });
});

describe('the preview script', () => {
    it('has the left handle, the item handle and the ask button, and no hover outline on fields', () => {
        const html = withBridge('<html><body></body></html>');
        expect(html).toContain("mk('div', 'jh-host-grip'");
        expect(html).toContain("mk('div', 'jh-host-igrip'");
        expect(html).toContain("type: 'ask-ai'");
        expect(html).toContain("action: 'move-to'");
        expect(html).not.toMatch(/\[data-jh-field\]:hover[^']*outline:1px dashed/);
        // テンプレートの中の正規表現が、\d のまま残っている
        expect(html).toContain(String.raw`/^(.*[A-Za-z_][\w-]*)\.(\d+)(?:\.|$)/`);
    });
});

describe('changing a request', () => {
    it('rewrites only the text of that request', async () => {
        const a = await applyOps(DOC, [{ op: 'request', target: 'c1', text: '最初の頼み' }, { op: 'request', target: 's1', text: '二つ目の頼み' }], null);
        const b = await applyOps(a.text, [{ op: 'set-doc', path: 'requests.1.text', value: '直した頼み' }], null);
        expect(b.error).toBeUndefined();
        const before = a.text.split('\n'), after = b.text.split('\n');
        expect(after.length).toBe(before.length);
        expect(after.filter((l, i) => l !== before[i])).toHaveLength(1);
        const { doc } = await buildDoc(b.text, null);
        expect(doc.requests.map((q) => q.text)).toEqual(['最初の頼み', '直した頼み']);
    });
});

describe('request marks in the preview', () => {
    const html = withBridge('<html><body></body></html>');
    it('puts a bubble by the block, counts in the table of contents, and sends request-act', () => {
        expect(html).toContain("className = 'jh-host-bubble'");
        expect(html).toContain('jh-host-navreq');
        expect(html).toContain("type: 'request-act'");
        // 印は 1 種類 (波線・点線の枠は使わない)
        expect(html).not.toContain('underline wavy');
        expect(html).not.toContain('outline:2px dashed');
    });
    it('draws the handle as six dots, not a repeating pattern', () => {
        expect(html).not.toContain('background-repeat:repeat');
        expect(html).toContain('mask:var(--jh-dots)');
    });
});

describe('editing a label on a figure', () => {
    const data = { nodes: [{ id: 'a', label: '人' }, { id: 'b' }], edges: [{ from: 'a', to: 'b', label: '呼ぶ' }, { from: 'b', to: 'a' }] };
    it('finds a node by its id, and an edge by its number', () => {
        expect(figureLabel(data, { node: 'a' })).toEqual({ field: 'data.nodes.0.label', value: '人' });
        expect(figureLabel(data, { node: 'b' })).toEqual({ field: 'data.nodes.1.label', value: 'b' });
        expect(figureLabel(data, { edge: '0' })).toEqual({ field: 'data.edges.0.label', value: '呼ぶ' });
        expect(figureLabel(data, { edge: 1 })).toEqual({ field: 'data.edges.1.label', value: '' });
    });
    it('finds nested nodes, but not edges of a nested figure', () => {
        const nested = { nodes: [{ id: 'p', label: '親', children: { nodes: [{ id: 'c', label: '子' }], edges: [] } }], edges: [] };
        expect(figureLabel(nested, { node: 'c' })).toEqual({ field: 'data.nodes.0.children.nodes.0.label', value: '子' });
        expect(figureLabel(nested, { edge: 0 })).toBeNull();
    });
    it('does not rename things that are referred to by name', () => {
        expect(figureLabel({ tables: [{ name: 'users', columns: [] }] }, { node: 'users' })).toBeNull();
        expect(figureLabel(data, { node: 'zzz' })).toBeNull();
    });
    it('writes the label back with a set op', async () => {
        const src = DOC + `  - id: d1
    part: diagram
    data:
      nodes:
        - { id: a, label: 人 }
        - { id: b, label: AI }
      edges:
        - { from: a, to: b, label: 呼ぶ }
`;
        const r = await applyOps(src, [{ op: 'set', id: 'd1', field: 'data.nodes.1.label', value: 'MCP' }], null);
        expect(r.error).toBeUndefined();
        expect(r.text).toContain('{ id: b, label: MCP }');
    });
});

describe('copies of a block', () => {
    it('gives the copy and the blocks inside it ids that are not used yet', () => {
        const doc = { body: [{ id: 's1', part: 'section', children: [{ id: 't1', part: 'text' }] }, { id: 's1-copy', part: 'text' }] };
        const c = freshCopy(doc.body[0], doc);
        expect(c.id).toBe('s1-copy-2');
        expect(c.children[0].id).toBe('t1-copy');
        expect(doc.body[0].id).toBe('s1');
    });
    it('keeps item ids inside a part', () => {
        const b = { id: 'c1', part: 'checklist', items: [{ id: 'a', text: 'x' }] };
        expect(freshCopy(b, { body: [b] }).items[0].id).toBe('a');
    });
});

describe('the preview script menus', () => {
    const html = withBridge('<html><body></body></html>');
    it('has the right-click menu and the figure label editor', () => {
        expect(html).toContain("addEventListener('contextmenu'");
        expect(html).toContain("type: 'figure-edit'");
        expect(html).toContain("action: 'duplicate'");
    });
});

describe('items of a bulleted list (text or { text, items })', () => {
    it('are items too, nested ones included', () => {
        const s = itemShapes(def('list'));
        expect(Object.keys(s)).toEqual(expect.arrayContaining(['items', 'items.items']));
    });
    it('adds a plain text item when the items are plain text, and { text } otherwise', () => {
        const plain = { id: 'l1', part: 'list', items: ['一つ目', '二つ目'] };
        const l1 = itemList(def('list'), plain, 'items');
        expect(itemOp('l1', l1, 'add', 0, { block: plain, label: '新しい項目' }).value).toEqual(['一つ目', '新しい項目', '二つ目']);
        const objs = { id: 'l2', part: 'list', items: [{ text: 'a', items: ['a1'] }, { text: 'b' }] };
        const l2 = itemList(def('list'), objs, 'items');
        expect(itemOp('l2', l2, 'add', 1, { block: objs, label: '新' }).value[2]).toEqual({ text: '新' });
        const inner = itemList(def('list'), objs, 'items.0.items');
        expect(itemOp('l2', inner, 'add', 0, { block: objs, label: 'a2' }).value).toEqual(['a1', 'a2']);
        expect(itemOp('l2', l2, 'down', 0, { block: objs }).value.map((x) => x.text)).toEqual(['b', 'a']);
    });
});

describe('rows of a table', () => {
    const t1 = { id: 't1', part: 'table', columns: ['決めたこと', '理由'], rows: [['a', '1'], ['b', '2'], ['c', '3']], accentRows: [1] };
    it('move, add (empty cells) and delete as items', () => {
        const l = itemList(def('table'), t1, 'rows');
        expect(itemOp('t1', l, 'move', 0, { block: t1, to: 2 }).value.map((r) => r[0])).toEqual(['b', 'c', 'a']);
        expect(itemOp('t1', l, 'add', 0, { block: t1 }).value[1]).toEqual(['', '']);
        expect(itemOp('t1', l, 'del', 1, { block: t1 })).toEqual({ op: 'set', id: 't1', field: 'rows.1', value: null });
    });
    it('keep the accented row marked where it went', () => {
        const l = itemList(def('table'), t1, 'rows');
        const after = itemOp('t1', l, 'move', 0, { block: t1, to: 2 }).value;
        expect(remapAccentRows(t1.accentRows, t1.rows, after)).toEqual([3]);
        expect(remapAccentRows(t1.accentRows, t1.rows, t1.rows.slice(1))).toEqual([]);
        expect(remapAccentRows(t1.accentRows, t1.rows, t1.rows)).toBeNull();
    });
});
