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
const chart = (data) => ({ id: 'c', part: 'chart', ...data });
const L = ['a', 'b', 'c'];

describe('グラフ', () => {
  const two = [{ label: 'X', values: [3, 5, 4] }, { label: 'Y', values: [1, 2, 6] }];
  const cases = {
    bar: { labels: L, series: two }, hbar: { labels: L, series: two }, line: { labels: L, series: [two[0], { label: 'Y', values: [1, null, 6] }] },
    stacked: { labels: L, series: two }, share: { labels: L, series: two }, donut: { labels: L, series: [two[0]] },
    scatter: { series: [{ label: 'X', x: [1, 2], values: [3, 4] }] }, heatmap: { labels: L, series: two },
    waterfall: { labels: L, totals: ['a', 'c'], series: [{ values: [10, -3, null] }] }, bullet: { labels: L, series: two }, dumbbell: { labels: L, series: two },
    gantt: { tasks: [{ label: '設計', start: '2026-04-01', end: '2026-04-10' }, { label: '実装', start: '2026-04-08', end: '2026-06-30' }] },
    funnel: { labels: L, series: [two[0]] }, radar: { labels: L, series: two }, treemap: { labels: L, series: [two[0]] },
  };
  it('スキーマの全部の種類を、誤りなく描ける', () => {
    const types = catalog.parts.get('chart').schema.properties.type.enum;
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
    for (const type of ['bar', 'hbar', 'line', 'stacked', 'share', 'donut', 'heatmap', 'waterfall', 'funnel', 'treemap']) {
      for (const values of [[0], [5]]) expect(run(chart({ type, labels: ['a'], series: [{ values }] })).innerHTML, `${type} ${values}`).not.toMatch(/NaN|Infinity|undefined/);
    }
  }, 30000);
  it('種類に合わないデータを誤りにする', () => {
    expect(errors(chart({ type: 'bar', series: two }))).toContain('labels が要ります');
    expect(errors(chart({ type: 'gantt', labels: L, series: two }))).toContain('tasks');
    expect(errors(chart({ type: 'gantt', tasks: [{ label: 'x', start: '2026-02-30', end: '2026-01-01' }] }))).toMatch(/ない日付[\s\S]*より前/);
    expect(errors(chart({ type: 'scatter', series: [{ values: [1] }] }))).toContain('x が要ります');
    expect(errors(chart({ type: 'bullet', labels: L, series: [two[0]] }))).toContain('2 つ');
    expect(errors(chart({ type: 'donut', labels: L, series: [{ values: [1, -1, 2] }] }))).toContain('負の値');
    expect(errors(chart({ type: 'waterfall', labels: L, totals: ['z'], series: [two[0]] }))).toContain('totals');
    expect(errors(chart({ type: 'bar', labels: L, series: two, highlight: ['Z'] }))).toContain('highlight');
    expect(errors(chart({ type: 'waterfall', labels: L, series: [{ values: [1, null, 2] }] }))).toContain('値がありません');
  });
  it('目立たせる所だけに色を付け、残りは引く。滝の合計は計算する', () => {
    const item = run(chart({ labels: L, series: [two[0]], highlight: ['b'] }));
    expect([...item.querySelectorAll('.chart-part')].map((g) => g.classList.contains('is-quiet'))).toEqual([true, false, true]);
    const one = run(chart({ type: 'line', labels: L, series: two, highlight: ['Y'] }));
    expect([...one.querySelectorAll('.chart-series')].map((g) => g.classList.contains('is-quiet'))).toEqual([true, false]);
    expect([...run(chart({ type: 'waterfall', ...cases.waterfall })).querySelectorAll('.chart-value')].map((t) => t.textContent)).toEqual(['10', '-3', '7']);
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
  const diagram = (data) => ({ id: 'd', part: 'diagram', nodes, edges, ...data });
  it('steps の説明に番号を付け、押すとその流れだけを目立たせる', () => {
    const el = run(diagram({ steps: [{ on: 'a->b', text: '送る説明' }, { on: ['b->c', 'c->b'], text: '行き来する説明' }] }));
    expect([...el.querySelectorAll('.fl-list > li')].map((li) => li.textContent)).toEqual(['1送る説明', '2行き来する説明']);
    expect([...el.querySelectorAll('.fl-no-text')].map((t) => t.textContent)).toEqual(['1', '2', '2']);
    el.querySelectorAll('.fl-list > li')[1].click();
    expect([...el.querySelectorAll('.dg-edge')].map((g) => g.classList.contains('is-focus'))).toEqual([false, true, true]);
    expect([...el.querySelectorAll('.dg-node')].map((g) => g.classList.contains('is-focus'))).toEqual([false, true, true]);
    el.querySelectorAll('.fl-list > li')[1].click();
    expect(el.querySelector('.dg-edge.is-focus')).toBeNull();
  });
  it('説明がなければ番号を付けない', () => {
    expect(run(diagram({})).querySelector('.fl-list, .fl-no')).toBeNull();
  });
  it('流れが 2 つ以上なら、ボタンで選んで説明を替える。箱の場所は変わらない', () => {
    const el = run(diagram({ flows: [{ label: '行き', steps: [{ on: 'a->b', text: '送る' }, { on: 'b->c', text: '入れる' }] }, { label: '帰り', steps: [{ on: 'c->b', text: '返す' }] }] }));
    const at = () => [...el.querySelectorAll('.dg-node > .dg-shape')].map((r) => [r.getAttribute('x'), r.getAttribute('y')].join());
    const before = at();
    expect([...el.querySelectorAll('.fl-picks button')].map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['行き', 'true'], ['帰り', 'false']]);
    el.querySelectorAll('.fl-picks button')[1].click();
    expect(el.querySelector('.fl-list').textContent).toBe('1返す');
    expect(at()).toEqual(before);
    expect(el.querySelector('.fl-paper').textContent).toBe('帰り返す'); // 紙では選べないので、ほかの流れも出す
  });
  it('JS がなくても、つながりを文で読める', () => {
    const { html } = render(doc(diagram({})), catalog, { source: false });
    expect([...new JSDOM(html).window.document.querySelectorAll('.dg-fallback li')].map((l) => l.textContent)).toEqual(['A → B: 送る', 'B → C', 'C → B: 返す']);
  });
  it('始まりと終わりは丸、画面は上に帯のある箱にする。囲みの中に関係のない箱を入れない', () => {
    const el = run({ id: 'd', part: 'diagram', nodes: [{ id: 's', kind: 'start' }, { id: 'p', label: '一覧', kind: 'screen' }, { id: 'q', label: '外', kind: 'ext' }, { id: 'r', label: '保存先', kind: 'db' }, { id: 'e', kind: 'end', label: '終わり' }],
      edges: [{ from: 's', to: 'p' }, { from: 'p', to: 'q' }, { from: 'p', to: 'r' }, { from: 'r', to: 'e' }], groups: [{ label: '中', nodes: ['p', 'r', 'e'] }] });
    expect(el.querySelectorAll('circle.dg-shape')).toHaveLength(2);
    expect(el.querySelector('.fl-chrome')).not.toBeNull();
    const g = el.querySelector('.dg-group rect'), o = el.querySelector('[data-id="q"] > .dg-shape'), n = (x, k) => Number(x.getAttribute(k));
    expect(n(o, 'y') >= n(g, 'y') + n(g, 'height') || n(o, 'y') + n(o, 'height') <= n(g, 'y')).toBe(true);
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

describe('繰り返し (loop) の枠', () => {
  const num = (e, k) => Number(e.getAttribute(k));
  const rect = (e) => ({ x: num(e, 'x'), y: num(e, 'y'), x2: num(e, 'x') + num(e, 'width'), y2: num(e, 'y') + num(e, 'height') });
  const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x2 <= b.x2 && a.y2 <= b.y2;
  const apart = (a, b) => a.x2 <= b.x || b.x2 <= a.x || a.y2 <= b.y || b.y2 <= a.y;
  const box = (el, id) => rect(el.querySelector(`.dg-node[data-id="${id}"] > .dg-shape`));
  const frames = (el) => [...el.querySelectorAll('.dg-group.is-loop > rect')].map(rect);
  const path = (el, i) => { // 角の点と行き先 (丸めた角は、曲がる点で読む)
    const n = el.querySelector(`.dg-edge[data-idx="${i}"] .dg-edge-line`).getAttribute('d').match(/-?\d+(\.\d+)?/g).map(Number);
    return { x: Math.min(...n.filter((_, k) => k % 2 === 0)), x2: Math.max(...n.filter((_, k) => k % 2 === 0)), y: Math.min(...n.filter((_, k) => k % 2)), y2: Math.max(...n.filter((_, k) => k % 2)) };
  };
  const nodes = ['o', 'r', 'c', 's', 'e'].map((id) => ({ id, label: id }));
  const chain = [{ from: 'o', to: 'r' }, { from: 'r', to: 'c' }, { from: 'c', to: 's' }, { from: 's', to: 'e' }];
  it.each(['LR', 'TB'])('二重でも、箱も戻りの線も自分の枠の内側に収まる (%s)', (direction) => {
    const el = run({ id: 'd', part: 'diagram', direction, nodes, edges: [...chain, { from: 'c', to: 'r', label: '次の明細' }, { from: 's', to: 'o' }],
      groups: [{ kind: 'loop', label: '明細の件数分', nodes: ['r', 'c'] }, { kind: 'loop', label: '受注の件数分', nodes: ['o', 'r', 'c', 's'] }] });
    const [outer, inner] = frames(el);
    expect(inside(inner, outer)).toBe(true);
    for (const id of ['r', 'c']) expect(inside(box(el, id), inner), id).toBe(true);
    for (const id of ['o', 's']) { expect(inside(box(el, id), outer), id).toBe(true); expect(apart(box(el, id), inner), id).toBe(true); }
    expect(apart(box(el, 'e'), outer)).toBe(true);
    expect(inside(path(el, 4), inner)).toBe(true);
    expect(inside(path(el, 5), outer)).toBe(true);
    expect([...el.querySelectorAll('.dg-loop-tag text')].map((t) => t.textContent).sort()).toEqual(['受注の件数分', '明細の件数分'].sort());
    expect(el.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });
  it('枝分かれした先の関係のない箱は、枠の外へ出す', () => {
    const el = run({ id: 'd', part: 'diagram', nodes: [...nodes, { id: 'x', label: '通知' }], edges: [...chain, { from: 's', to: 'r' }, { from: 'c', to: 'x' }], groups: [{ kind: 'loop', label: '件数分', nodes: ['r', 'c', 's'] }] });
    expect(apart(box(el, 'x'), frames(el)[0])).toBe(true);
  });
  it('戻りの線がない 1 つの箱の繰り返しにも、札の入る枠を付ける', () => {
    const el = run({ id: 'd', part: 'diagram', nodes, edges: chain, groups: [{ kind: 'loop', label: 'とても長い繰り返しの条件', nodes: ['c'] }] });
    const tag = rect(el.querySelector('.dg-loop-tag rect')), f = frames(el)[0];
    expect(tag.x >= f.x && tag.x2 <= f.x2).toBe(true);
  });
  it('条件のない繰り返し・一部だけ重なる囲み・立体の図での繰り返しを誤りにする', () => {
    const d = (data) => errors({ id: 'd', part: 'diagram', nodes, edges: chain, ...data });
    expect(d({ groups: [{ kind: 'loop', nodes: ['r'] }] })).toContain('label がありません');
    expect(d({ groups: [{ kind: 'loop', label: 'a', nodes: ['r', 'c'] }, { label: 'b', nodes: ['c', 's'] }] })).toContain('一部だけ重なっています');
    expect(d({ groups: [{ kind: 'loop', label: 'a', nodes: ['r', 'c'] }, { label: 'b', nodes: ['r', 'c', 's'] }] })).toBe('');
    expect(d({ view: '3d', groups: [{ kind: 'loop', label: 'a', nodes: ['r'] }] })).toContain('view: 3d では描けません');
  });
  it('やり取りの図は、同じ loop が続く所を 1 つの枠にし、並びで書けば入れ子にする', () => {
    const m = (loop) => ({ from: 'A', to: 'B', label: 'x', ...(loop ? { loop } : {}) });
    const el = run({ id: 'q', part: 'seq-diagram', participants: ['A', 'B'], messages: [m(), m('受注'), m(['受注', '明細']), m(['受注', '明細']), m('受注'), m(), m('受注')] });
    expect([...el.querySelectorAll('.dg-loop-tag text')].map((t) => t.textContent)).toEqual(['受注', '明細', '受注']);
    const [outer, inner, again] = frames(el);
    expect(inside(inner, outer)).toBe(true);
    expect(apart(outer, again)).toBe(true);
  });
});

describe('再生と状態の変化', () => {
  const nodes = [{ id: 'a', label: 'A', state: '待機' }, { id: 'b', label: 'B' }], edges = [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }];
  const steps = [
    { on: 'a->b', text: '送る', round: '1/2', set: { a: { state: '送信済' }, b: { state: '受付', tone: 'active' } } },
    { on: 'a->b', text: 'もう一度', round: '2/2' },
    { on: 'b->a', text: '返す', set: { b: { state: '完了', tone: 'done' } } },
  ];
  const data = { id: 'd', part: 'diagram', nodes, edges, steps, groups: [{ kind: 'loop', label: '2 回', nodes: ['b'] }] };
  const states = (el) => [...el.querySelectorAll('.fl-state')].map((t) => t.textContent);
  const button = (el, name) => el.querySelector(`.fl-player button[aria-label="${name}"]`);
  it('状態は初めの状態に変化を重ねて出し、どの段へ飛んでも、戻っても同じになる', () => {
    const el = run(data);
    expect(states(el)).toEqual(['待機', '']);
    button(el, '3 番目へ').click();
    expect(states(el)).toEqual(['送信済', '完了']);
    expect(el.querySelector('[data-id="b"]').classList.contains('tone-done')).toBe(true);
    button(el, '前へ').click();
    expect(states(el)).toEqual(['送信済', '受付']);
    expect(el.querySelector('.dg-loop-tag text').textContent).toBe('2 回  2/2');
    button(el, '1 番目へ').click(); button(el, '前へ').click();
    expect(states(el)).toEqual(['待機', '']);
    expect(el.querySelector('.fl-count').textContent).toBe('0 / 3');
  });
  it('自分からは動かず、押すと最後まで進んで止まる。途中で止められる', async () => {
    const el = run(data), w = el.ownerDocument.defaultView, timers = [];
    w.setTimeout = (fn) => timers.push(fn); w.clearTimeout = () => { timers.length = 0; };
    const tick = () => timers.splice(0).forEach((fn) => fn()), count = () => el.querySelector('.fl-count').textContent;
    expect(count()).toBe('0 / 3');
    button(el, '再生').click(); tick();
    expect(count()).toBe('2 / 3');
    button(el, '一時停止').click(); tick();
    expect(count()).toBe('2 / 3');
    button(el, '再生').click(); tick();
    expect(count()).toBe('3 / 3');
    expect(button(el, '再生')).not.toBeNull();
  });
  it('紙には最後の状態と、変化の文を出し、印刷が終わると初めに戻す', () => {
    const el = run(data), w = el.ownerDocument.defaultView;
    w.dispatchEvent(new w.Event('beforeprint'));
    expect(states(el)).toEqual(['送信済', '完了']);
    expect(el.querySelector('.fl-changes').textContent).toBe('A: 待機 → 送信済B: 受付');
    w.dispatchEvent(new w.Event('afterprint'));
    expect(states(el)).toEqual(['待機', '']);
  });
  it('説明が 1 つだけの図には再生バーを付けない。やり取りの図は 1 本ずつ送れる', () => {
    expect(run({ ...data, steps: [steps[0]] }).querySelector('.fl-player')).toBeNull();
    const q = run({ id: 'q', part: 'seq-diagram', participants: ['A', 'B'], messages: [{ from: 'A', to: 'B', label: '1' }, { from: 'B', to: 'A', label: '2' }] });
    button(q, '次へ').click(); button(q, '次へ').click();
    expect([...q.querySelectorAll('.seq-msg')].map((g) => g.classList.contains('is-focus'))).toEqual([false, true]);
  });

  it('説明は今の番号だけを見せ、「一覧」で全部並べる。描き直しても選んだほうを保つ', () => {
    const el = run(data), list = el.querySelector('.fl-list'), all = el.querySelector('.fl-all');
    expect([list.classList.contains('is-single'), list.classList.contains('is-before')]).toEqual([true, true]);
    button(el, '次へ').click();
    expect(list.classList.contains('is-before')).toBe(false);
    expect([...list.querySelectorAll('li.is-on')]).toHaveLength(1);
    expect(list.querySelectorAll('li')).toHaveLength(steps.length); // 印刷と読み上げのために、全部は残す
    all.click();
    expect([list.classList.contains('is-single'), all.getAttribute('aria-pressed')]).toEqual([false, 'true']);
  });
  it('状態の変化が指す箱を調べる', () => {
    const bad = (set, more = {}) => errors({ ...data, ...more, steps: [{ text: 'x', set }] });
    expect(bad({ zzz: { state: 'x' } })).toContain('set の箱がありません: zzz');
    expect(bad({ a: { state: 'x', tone: 'pink' } })).not.toBe('');
    expect(bad({ a: { state: 'x' } }, { view: '3d', groups: [] })).toContain('状態 (state・set) を描けません');
    expect(bad({ s: { state: 'x' } }, { nodes: [...nodes, { id: 's', kind: 'start' }] })).toContain('状態を出せません');
  });
});

describe('中に図を持つ図 (children) と拡大', () => {
  const data = {
    direction: 'TB',
    nodes: [
      { id: 'user', label: '利用者' },
      { id: 'app', label: 'アプリ', text: '<b>中身</b>', children: { nodes: [{ id: 'ui', label: '画面' }, { id: 'core', label: '処理', children: { nodes: [{ id: 'deep', label: '奥' }] } }], edges: [{ from: 'ui', to: 'core', label: '呼ぶ' }] } },
      { id: 'db', label: '保存先', kind: 'db' },
    ],
    edges: [{ from: 'user', to: 'ui', label: '操作' }, { from: 'deep', to: 'db', label: '書く' }],
    steps: [{ on: 'user->ui', text: '入口' }, { on: 'deep->db', text: '出口' }],
  };
  const ids = (el) => [...el.querySelectorAll('.dg-node')].map((n) => n.getAttribute('data-id'));
  const click = (el, sel) => el.querySelector(sel).dispatchEvent(new (el.ownerDocument.defaultView.MouseEvent)('click', { bubbles: true }));
  it('外の図では、中の箱への線をそれを含む箱にまとめる', () => {
    const el = run({ id: 'd', part: 'diagram', ...data });
    expect(ids(el)).toEqual(['user', 'app', 'db']);
    expect([...el.querySelectorAll('.dg-edge-label')].map((t) => t.textContent)).toEqual(['操作', '書く']);
    expect([...el.querySelectorAll('.fl-list > li > span:last-child')].map((x) => x.textContent)).toEqual(['入口', '出口']);
    expect(el.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });
  it('押すと中の図に替わり、外の箱は点線で出る。何段でも入れ、戻れる', () => {
    const el = run({ id: 'd', part: 'diagram', ...data });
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
    const el = run({ id: 'd', part: 'diagram', nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }] });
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
    expect(run(chart({ labels: L, series: [{ values: [1, 2, 3] }] })).querySelector('.jh-zoom')).toBeNull();
  });
});

describe('表の関係・やり取り・業務の流れ', () => {
  const click = (el, sel) => el.querySelector(sel).dispatchEvent(new (el.ownerDocument.defaultView.MouseEvent)('click', { bubbles: true }));
  it('表を押すと、つながる表と列が目立つ。説明は番号付きで図の下に並ぶ', () => {
    const el = run({ id: 'e', part: 'er-diagram', tables: [{ name: 'users', label: '利用者', columns: ['id PK bigint'] }, { name: 'orders', columns: ['id bigint PK', 'user_id FK bigint'], text: '1 回で 1 行' }, { name: 'logs', columns: ['id'] }], relations: [{ from: 'orders.user_id', to: 'users.id' }], steps: [{ on: ['users', 'orders'], text: '注文は利用者に属す' }] });
    expect([...el.querySelectorAll('.er-title')].map((t) => t.textContent)).toEqual(['利用者', 'orders', 'logs']);
    expect(el.querySelector('[data-id="users"] .er-row .er-type').textContent).toBe('bigint');
    click(el, '.er-table[data-id="orders"]');
    expect([...el.querySelectorAll('.er-table.is-focus')].map((g) => g.getAttribute('data-id'))).toEqual(['users', 'orders']);
    expect([...el.querySelectorAll('.er-row.is-key .er-col')].map((t) => t.textContent)).toEqual(['id', 'user_id']);
    expect(el.querySelector('.dg-panel-body').textContent).toBe('1 回で 1 行');
    expect(el.querySelector('.fl-list').textContent).toBe('1注文は利用者に属す');
    expect(el.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });
  it('やり取りの説明には、線と同じ番号を付ける', () => {
    const el = run({ id: 'q', part: 'seq-diagram', participants: ['A', 'B'], messages: [{ from: 'A', to: 'B', label: '頼む' }, { from: 'B', to: 'B', label: '考える' }, { from: 'B', to: 'A', label: '返す', type: 'return', text: '遅くても 1 秒' }] });
    expect([...el.querySelectorAll('.seq-label')].map((t) => t.textContent)).toEqual(['頼む', '考える', '返す']);
    expect(el.querySelector('.fl-list').textContent).toBe('3遅くても 1 秒');
    el.querySelector('.fl-list > li').click();
    expect([...el.querySelectorAll('.seq-msg')].map((g) => g.classList.contains('is-focus'))).toEqual([false, false, true]);
    expect(el.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });
  it('業務の流れも、説明を押すとそこだけが目立ち、箱を押すと説明が出る', () => {
    const el = run({ id: 's', part: 'swimlane', lanes: [{ id: 'x', label: '顧客' }, { id: 'y', label: '営業' }], nodes: [{ id: 'a', lane: 'x', label: '頼む' }, { id: 'b', lane: 'y', label: '受ける', text: '当日中' }, { id: 'c', lane: 'y', label: '送る' }], edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }], steps: [{ on: ['a', 'b'], text: '受付' }] });
    el.querySelector('.fl-list > li').click();
    expect([...el.querySelectorAll('.sl-node')].map((g) => g.classList.contains('is-dim'))).toEqual([false, false, true]);
    click(el, '.sl-node[data-id="b"]');
    expect(el.querySelector('.dg-panel').hidden).toBe(false);
    expect(el.querySelector('.dg-panel-body').textContent).toBe('当日中');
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
    const el = run({ id: 'l', part: 'layers', layers: [{ label: '画面', sub: '入力', items: ['一覧', '表'] }, { label: '保存先', text: '`db` に書く' }] });
    expect(el.querySelectorAll('.jh-layer')).toHaveLength(2);
    expect(el.querySelector('[data-jh-field="layers.0.items.1"]').textContent).toBe('表');
    expect(el.querySelector('[data-jh-field="layers.1.text"] code').textContent).toBe('db');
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
