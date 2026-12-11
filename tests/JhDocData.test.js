import { describe, it, expect, beforeAll } from 'vitest';
import { loadEngine, applyOps, buildDoc } from '../src/modules/utils/JhDocHost.js';
import { hasDataPanel, dataModel, visibleModel, cellText, parseCell, cellOp, rowOp, newRow } from '../src/modules/utils/JhDocData.js';
import { withBridge } from '../src/modules/utils/JhDocBridge.js';

/*
   図・グラフのデータの表: 部品の schema から表の形を作り、欄の書き換えを patch の set にする。
*/
let catalog;
beforeAll(async () => { catalog = (await loadEngine()).catalog; });
const def = (name) => catalog.parts.get(name);

const DIAGRAM = `jhdoc: 1
type: document
catalog: 1
meta:
  title: 題
body:
  - id: d1
    part: diagram
    data:
      direction: LR
      nodes:
        - { id: web, label: Web 画面 }
        - { id: api, label: 注文 API, accent: true }
      edges:
        - { from: web, to: api, label: POST /orders }
`;

describe('data panel model', () => {
    it('is offered for the figure and chart parts only', () => {
        const names = [...catalog.parts.values()].filter((p) => hasDataPanel(p)).map((p) => p.name).sort();
        expect(names).toEqual(['chart', 'diagram', 'er-diagram', 'seq-diagram', 'swimlane', 'system-map', 'terminal']);
    });

    it('lays a diagram out as node and edge tables, main fields first', async () => {
        const { doc } = await buildDoc(DIAGRAM, null);
        const m = dataModel(def('diagram'), doc.body[0].data);
        const v = visibleModel(m);
        const nodes = v.lists.find((l) => l.key === 'nodes');
        expect(nodes.columns.map((c) => c.key)).toEqual(['id', 'label', 'kind', 'accent']);
        expect(nodes.columns.find((c) => c.key === 'kind').kind).toBe('enum');
        const edges = v.lists.find((l) => l.key === 'edges');
        expect(edges.columns.slice(0, 3).map((c) => c.key)).toEqual(['from', 'to', 'label']);
        expect(edges.refs.from).toEqual(['web', 'api']);
        expect(v.hidden).toBeGreaterThan(0);
        expect(visibleModel(m, true).lists.find((l) => l.key === 'nodes').columns.length).toBeGreaterThan(4);
        expect(v.scalars.map((s) => s.key)).toEqual(['title', 'direction']);
    });

    it('writes a changed label, a new node and a new edge as small YAML changes', async () => {
        const { doc } = await buildDoc(DIAGRAM, null);
        const m = dataModel(def('diagram'), doc.body[0].data);
        const nodes = m.lists.find((l) => l.key === 'nodes');
        const edges = m.lists.find((l) => l.key === 'edges');
        const label = nodes.columns.find((c) => c.key === 'label');
        expect(cellOp('d1', nodes, 1, label, '受注 API')).toEqual({ op: 'set', id: 'd1', field: 'data.nodes.1.label', value: '受注 API' });
        let r = await applyOps(DIAGRAM, [rowOp('d1', nodes, 'add', 1, doc.body[0].data, '新しい項目')], null);
        r = await applyOps(r.text, [cellOp('d1', nodes, 1, label, '受注 API')], null);
        expect(r.error).toBeUndefined();
        expect(r.text).toBe(DIAGRAM
            .replace('label: 注文 API', 'label: 受注 API')
            .replace('accent: true }\n', 'accent: true }\n        - { id: node-3, label: 新しい項目 }\n'));
        r = await applyOps(r.text, [rowOp('d1', edges, 'add', null, doc.body[0].data, 'x')], null);
        expect(r.text).toContain('        - { from: web, to: api, label: x }\n');
    });

    it('moves and deletes rows', async () => {
        const { doc } = await buildDoc(DIAGRAM, null);
        const nodes = dataModel(def('diagram'), doc.body[0].data).lists.find((l) => l.key === 'nodes');
        expect(rowOp('d1', nodes, 'up', 0, doc.body[0].data)).toBeNull();
        const down = rowOp('d1', nodes, 'down', 0, doc.body[0].data);
        expect(down.value.map((n) => n.id)).toEqual(['api', 'web']);
        expect(rowOp('d1', nodes, 'del', 1, doc.body[0].data)).toEqual({ op: 'set', id: 'd1', field: 'data.nodes.1', value: null });
    });

    it('handles plain string lists, number lists and mixed ER columns', () => {
        const seq = dataModel(def('seq-diagram'), { participants: ['利用者', 'API'], messages: [{ from: '利用者', to: 'API', label: '注文' }] });
        const parts = seq.lists.find((l) => l.key === 'participants');
        expect(parts.strings).toBe(true);
        expect(newRow(parts, { participants: ['利用者', 'API'] })).toBe('actor-3');
        expect(cellOp('s', parts, 0, parts.columns[0], '')).toEqual({ op: 'set', id: 's', field: 'data.participants.0', value: '' });
        expect(seq.lists.find((l) => l.key === 'messages').refs.to).toEqual(['利用者', 'API']);

        const chart = dataModel(def('chart'), { labels: ['4月'], series: [{ name: '売上', data: [1, 2] }] });
        const series = chart.lists.find((l) => l.key === 'series');
        const data = series.columns.find((c) => c.key === 'data');
        expect(cellText(data, [1, 2]).text).toBe('1, 2');
        expect(parseCell(data, '3, 4、5')).toEqual([3, 4, 5]);

        const er = dataModel(def('er-diagram'), { tables: [{ name: 'users', columns: ['id', { name: 'mail', type: 'text' }] }] });
        const cols = er.lists.find((l) => l.key === 'tables').columns.find((c) => c.key === 'columns');
        expect(cellText(cols, ['id', { name: 'mail' }])).toEqual({ text: 'id, mail', readOnly: true });
        expect(cellText(cols, ['id', 'mail'])).toEqual({ text: 'id, mail' });
    });

    it('merges the shapes of terminal lines into one table and starts a new line as a command', () => {
        const term = dataModel(def('terminal'), { lines: [{ cmd: 'npm test' }, { out: 'ok', type: 'ok' }] });
        const lines = term.lists.find((l) => l.key === 'lines');
        expect(lines.columns.map((c) => c.key)).toEqual(['cmd', 'prompt', 'out', 'type']);
        expect(newRow(lines, {}, 'echo')).toEqual({ cmd: 'echo' });
    });

    it('turns numbers back into numbers and empty fields into removed keys', () => {
        expect(parseCell({ kind: 'number' }, '12')).toBe(12);
        expect(parseCell({ kind: 'number' }, 'x')).toBe('x');
        expect(parseCell({ kind: 'text' }, '')).toBeNull();
        expect(cellOp('d1', null, null, { key: 'direction', kind: 'enum' }, 'TB')).toEqual({ op: 'set', id: 'd1', field: 'data.direction', value: 'TB' });
    });

    it('puts a data button on the handle of the parts the editor names', () => {
        const html = withBridge('<html><body></body></html>');
        expect(html).toContain("if (barKind === 'data') list.push(['data', 'Data']);");
        expect(html).toContain('L.dataParts');
    });
});
