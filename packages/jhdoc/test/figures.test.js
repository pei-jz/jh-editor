// @vitest-environment node
// 図の描画 (charts.js・diagram-flow.js) と、種類ごとのデータの検査。描画は jsdom で実行部品を動かして確かめる
import { describe, it, expect, beforeAll } from 'vitest';
import { JSDOM } from 'jsdom';
import { loadCatalog, parseSource, render, validate } from '../src/index.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });

const doc = (block) => parseSource(`jhdoc: 1
type: document
catalog: 1
meta: { title: 図 }
body:
  - ${JSON.stringify(block)}
`);
const errors = (block) => validate(doc(block), catalog).errors.map((e) => e.message).join('\n');

/** 実行部品まで動かした文書 */
function run(block) {
  const { html } = render(doc(block), catalog, { source: false });
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.test/', beforeParse(w) {
    w.CSS = w.CSS || { escape: (s) => s };
    w.matchMedia = w.matchMedia || (() => ({ matches: false, addEventListener() {} }));
    w.HTMLCanvasElement.prototype.getContext = () => null;
  } });
  return dom.window.document.querySelector(`[data-jh-id="${block.id}"]`);
}
const chart = (data) => ({ id: 'c', part: 'chart', data });
const L = ['a', 'b', 'c'];

describe('グラフ', () => {
  const two = [{ name: 'X', data: [3, 5, 4] }, { name: 'Y', data: [1, 2, 6] }];
  const cases = {
    bar: { labels: L, series: two }, hbar: { labels: L, series: two }, line: { labels: L, series: two }, area: { labels: L, series: [two[0]] },
    stacked: { labels: L, series: two }, share: { labels: L, series: two }, pie: { labels: L, series: [two[0]] }, donut: { labels: L, series: [two[0]] },
    scatter: { series: [{ name: 'X', x: [1, 2], data: [3, 4] }] }, heatmap: { labels: L, series: two },
    waterfall: { labels: L, totals: ['a', 'c'], series: [{ data: [10, -3, 7] }] }, bullet: { labels: L, series: two }, dumbbell: { labels: L, series: two },
    gantt: { tasks: [{ name: '設計', start: '2026-04-01', end: '2026-04-10' }, { name: '実装', start: '2026-04-08', end: '2026-06-30' }] },
    funnel: { labels: L, series: [two[0]] }, radar: { labels: L, series: two }, treemap: { labels: L, series: [two[0]] },
  };
  it('スキーマの全部の種類を、誤りなく描ける', () => {
    const types = catalog.parts.get('chart').schema.properties.data.properties.type.enum;
    expect(Object.keys(cases).sort()).toEqual([...types].sort());
    for (const [type, d] of Object.entries(cases)) {
      expect(errors(chart({ type, ...d })), type).toBe('');
      const el = run(chart({ type, ...d }));
      expect(el.querySelectorAll('.chart-mark').length, type).toBeGreaterThan(0);
      expect(el.querySelector('.dg-error'), type).toBeNull();
      expect(el.innerHTML, type).not.toMatch(/NaN|Infinity|undefined/);
    }
  }, 30000); // 種類の数だけ jsdom を起こすので、ほかのテストと並ぶと 5 秒を超える
  it('0 だけ・1 項目だけのデータでも壊れない', () => {
    for (const type of ['bar', 'hbar', 'line', 'area', 'stacked', 'share', 'pie', 'donut', 'heatmap', 'waterfall', 'funnel', 'treemap']) {
      for (const data of [[0], [5]]) expect(run(chart({ type, labels: ['a'], series: [{ data }] })).innerHTML, `${type} ${data}`).not.toMatch(/NaN|Infinity|undefined/);
    }
  }, 30000);
  it('種類に合わないデータを誤りにする', () => {
    expect(errors(chart({ type: 'bar', series: two }))).toContain('labels が要ります');
    expect(errors(chart({ type: 'gantt', labels: L, series: two }))).toContain('tasks');
    expect(errors(chart({ type: 'gantt', tasks: [{ name: 'x', start: '2026-02-30', end: '2026-01-01' }] }))).toMatch(/ない日付[\s\S]*より前/);
    expect(errors(chart({ type: 'scatter', series: [{ data: [1] }] }))).toContain('x が要ります');
    expect(errors(chart({ type: 'bullet', labels: L, series: [two[0]] }))).toContain('2 つ');
    expect(errors(chart({ type: 'pie', labels: L, series: [{ data: [1, -1, 2] }] }))).toContain('負の値');
    expect(errors(chart({ type: 'waterfall', labels: L, totals: ['z'], series: [two[0]] }))).toContain('totals');
  });
  it('系列が 2 つ以上のときだけ凡例を出し、押すと隠せる', () => {
    expect(run(chart({ labels: L, series: [two[0]] })).querySelector('.chart-key')).toBeNull();
    const el = run(chart({ labels: L, series: two }));
    const key = el.querySelectorAll('button.chart-key')[1];
    key.click();
    expect(key.getAttribute('aria-pressed')).toBe('false');
    expect(el.querySelector('.chart-series[data-s="1"]').classList.contains('is-off')).toBe(true);
  });
});

describe('番号と説明を添える図', () => {
  const nodes = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C', kind: 'db' }];
  const edges = [{ from: 'a', to: 'b', label: '送る' }, { from: 'b', to: 'c' }, { from: 'c', to: 'b', label: '返す' }];
  const diagram = (data) => ({ id: 'd', part: 'diagram', data: { nodes, edges, ...data } });
  it('steps の説明に番号を付け、押すとその流れだけを目立たせる', () => {
    const el = run(diagram({ steps: [{ note: '全体' }, { flow: ['a->b'], note: '送る説明' }, { flow: ['b->c', 'c->b'], note: '行き来する説明' }] }));
    expect([...el.querySelectorAll('.fl-list > li')].map((li) => li.textContent)).toEqual(['1送る説明', '2行き来する説明']);
    expect([...el.querySelectorAll('.fl-no-text')].map((t) => t.textContent)).toEqual(['1', '2', '2']);
    el.querySelectorAll('.fl-list > li')[1].click();
    expect([...el.querySelectorAll('.dg-edge')].map((g) => g.classList.contains('is-focus'))).toEqual([false, true, true]);
    expect([...el.querySelectorAll('.dg-node')].map((g) => g.classList.contains('is-focus'))).toEqual([false, true, true]);
    el.querySelectorAll('.fl-list > li')[1].click();
    expect(el.querySelector('.dg-edge.is-focus')).toBeNull();
  });
  it('説明のない関連図には番号を付けない。edges の note でも番号が付く', () => {
    expect(run(diagram({})).querySelector('.fl-list, .fl-no')).toBeNull();
    const el = run(diagram({ edges: [{ ...edges[0], note: '最初' }, edges[1]] }));
    expect(el.querySelector('.fl-list').textContent).toBe('1最初');
  });
  it('戻りの矢印があっても、箱は進む順に左から並ぶ', () => {
    const el = run(diagram({}));
    const x = [...el.querySelectorAll('.dg-node > .dg-shape')].map((r) => Number(r.getAttribute('x')));
    expect(x[0]).toBeLessThan(x[1]);
    expect(x[1]).toBeLessThan(x[2]);
    expect(el.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });
  it('エディタが矢印と箱の文字を直せる印 (data-id・data-idx) を残す', () => {
    const el = run(diagram({}));
    expect([...el.querySelectorAll('.dg-node')].map((g) => g.getAttribute('data-id'))).toEqual(['a', 'b', 'c']);
    expect([...el.querySelectorAll('.dg-edge')].map((g) => g.getAttribute('data-idx'))).toEqual(['0', '1', '2']);
  });
});

describe('中に図を持つ図 (children) と拡大', () => {
  const data = {
    direction: 'TB', zoom: true,
    nodes: [
      { id: 'user', label: '利用者' },
      { id: 'app', label: 'アプリ', detail: '<b>中身</b>', children: { nodes: [{ id: 'ui', label: '画面' }, { id: 'core', label: '処理', children: { nodes: [{ id: 'deep', label: '奥' }] } }], edges: [{ from: 'ui', to: 'core', label: '呼ぶ', note: '中の説明' }] } },
      { id: 'db', label: '保存先', kind: 'db' },
    ],
    edges: [{ from: 'user', to: 'ui', label: '操作' }, { from: 'deep', to: 'db', label: '書く' }],
    steps: [{ note: '前置き' }, { focus: ['user', 'ui'], note: '入口' }, { focus: ['deep', 'db'], note: '出口' }],
  };
  const ids = (el) => [...el.querySelectorAll('.dg-node')].map((n) => n.getAttribute('data-id'));
  const click = (el, sel) => el.querySelector(sel).dispatchEvent(new (el.ownerDocument.defaultView.MouseEvent)('click', { bubbles: true }));
  it('外の図では、中の箱への線をそれを含む箱にまとめる', () => {
    const el = run({ id: 'd', part: 'diagram', data });
    expect(ids(el)).toEqual(['user', 'app', 'db']);
    expect([...el.querySelectorAll('.dg-edge-label')].map((t) => t.textContent)).toEqual(['操作', '書く']);
    expect(el.querySelector('.fl-intro').textContent).toBe('前置き'); // どこも指さない説明を捨てない
    expect([...el.querySelectorAll('.fl-list > li > span:last-child')].map((x) => x.textContent)).toEqual(['入口', '出口']);
    expect(el.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });
  it('押すと中の図に替わり、外の箱は点線で出る。何段でも入れ、戻れる', () => {
    const el = run({ id: 'd', part: 'diagram', data });
    click(el, '.dg-node[data-id="app"]');
    expect(ids(el)).toEqual(['ui', 'core', 'user', 'db']);
    expect([...el.querySelectorAll('.is-outside')].map((n) => n.getAttribute('data-id'))).toEqual(['user', 'db']);
    expect(el.querySelector('.fl-about').textContent).toBe('<b>中身</b>'); // 文字として出す
    click(el, '.dg-node[data-id="core"]');
    expect(ids(el)).toEqual(['deep', 'db']);
    click(el, '.fl-crumbs button');
    expect(ids(el)).toEqual(['user', 'app', 'db']);
    expect(el.querySelector('.fl-crumbs').hidden).toBe(true);
  });
  it('拡大のボタンで図の範囲を狭め、全体に戻せる。グラフには付けない', () => {
    const el = run({ id: 'd', part: 'diagram', data: { nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }] } });
    const svg = el.querySelector('.dg-svg'), w = el.ownerDocument.defaultView, before = svg.getAttribute('viewBox');
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200 });
    Object.defineProperty(w, 'innerHeight', { value: 800 });
    const [less, now, more] = el.querySelectorAll('.jh-zoom button');
    expect(less.disabled).toBe(true);
    more.click();
    expect(now.textContent).toBe('135%');
    expect(svg.getAttribute('viewBox')).not.toBe(before);
    now.click();
    expect(svg.getAttribute('viewBox')).toBe(before);
    expect(run(chart({ labels: L, series: [{ data: [1, 2, 3] }] })).querySelector('.jh-zoom')).toBeNull();
  });
  it('状態遷移図は、前からの階層マップで描く', () => {
    const el = run({ id: 'd', part: 'diagram', data: { nodes: [{ id: 'a', kind: 'state', initial: true }, { id: 'b', kind: 'state', final: true }], edges: [{ from: 'a', to: 'b' }] } });
    expect(el.querySelector('.dg-state-start')).not.toBeNull();
  });
});

describe('章の題の中の参照', () => {
  it('題と目次では文字にし、指す先がなければ消して知らせる', () => {
    const src = parseSource(`jhdoc: 1
type: document
catalog: 1
meta: { title: T }
body:
  - { id: s, part: section, title: "保存先 ([](#f))", children: [{ id: f, part: layers, caption: 層, layers: [{ label: a }, { label: b }] }] }
  - { id: u, part: section, title: "つながり ([](#nai))", children: [{ id: t, part: text, text: x }] }
`);
    const { html } = render(src, catalog, { source: false });
    const d = new JSDOM(html).window.document;
    expect([...d.querySelectorAll('.jh-section-text')].map((x) => x.textContent)).toEqual(['保存先 (図 1)', 'つながり']);
    expect(d.querySelector('.jh-doc-nav').textContent).not.toContain('](#');
    expect(validate(src, catalog).warnings.filter((w) => w.code === 'title')).toHaveLength(2);
  });
});

describe('layers', () => {
  it('層を帯にし、中の物を並べる。どの文字にも直せる印が付く', () => {
    const el = run({ id: 'l', part: 'layers', layers: [{ label: '画面', sub: '入力', items: ['一覧', '表'] }, { label: '保存先', detail: '`db` に書く' }] });
    expect(el.querySelectorAll('.jh-layer')).toHaveLength(2);
    expect(el.querySelector('[data-jh-field="layers.0.items.1"]').textContent).toBe('表');
    expect(el.querySelector('[data-jh-field="layers.1.detail"] code').textContent).toBe('db');
  });
});

describe('手順と版の帯', () => {
  const body = (extra) => parseSource(`jhdoc: 1
type: document
catalog: 1
meta: { title: 手順 }
body:
${extra.map((b) => '  - ' + JSON.stringify(b)).join('\n')}
`);
  const proc = (id) => ({ id, part: 'procedure', interactive: true, items: [{ id: id + '1', title: 'x', run: [{ code: 'go {{version}}' }] }, { id: id + '2', title: 'y' }] });
  it('帯に文書全体の進み具合をまとめ、完了した手順を畳む。印を全部消せる', () => {
    const vars = { id: 'v', part: 'vars', items: [{ name: 'version', label: '版', default: '1.0' }] };
    const { html } = render(body([vars, proc('p'), proc('q')]), catalog, { source: false });
    const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.test/' });
    const d = dom.window.document;
    const strip = d.querySelector('.jh-vars');
    expect(strip.querySelector('.jh-vars-count').textContent).toBe('0 / 4');
    d.querySelector('[data-step-key="q1"] .jh-proc-check').click();
    expect(strip.querySelector('.jh-vars-count').textContent).toBe('1 / 4');
    expect(d.querySelector('[data-step-key="q1"]').classList.contains('is-done')).toBe(true);
    d.querySelector('[data-step-key="q1"] .jh-proc-fold').click();
    expect(d.querySelector('[data-step-key="q1"]').classList.contains('is-open')).toBe(true);
    const input = strip.querySelector('input');
    input.value = '2.0';
    input.dispatchEvent(new dom.window.Event('input'));
    expect(d.querySelector('.jh-copy-src').textContent).toBe('go 2.0');
    strip.querySelector('.jh-vars-clear').click();
    expect(strip.querySelector('.jh-vars-count').textContent).toBe('0 / 4');
  });
});
