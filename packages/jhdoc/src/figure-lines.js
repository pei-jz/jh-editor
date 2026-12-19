// 図を、図が見えなくても分かる文の並びにする (つながり・順番・状態まで)。
//
// 使う所は 2 つ: 図に添える見えない一覧 (body.js。読み上げ・検索・HTML を文字にして読む AI 用) と、
// HTML の頭に入れる Markdown 版 (markdown.js)。図は JS で描くので、どちらもここの文だけが頼りになる。
// ブラウザ用の束に入るので、scene.js のほかは import しない。

import { framesOf } from './scene.js';

const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const KINDS = { user: '人', screen: '画面', db: '保存先', queue: '待ち行列', ext: '外部', dev: '開発中', start: '開始', end: '終了' };
const LANE_KINDS = { decision: '分かれ道', start: '開始', end: '終了', doc: '帳票', wait: '待ち' };
const CHART_TYPES = {
  bar: '棒グラフ', hbar: '横棒グラフ', line: '折れ線グラフ', stacked: '積み上げ棒グラフ', share: '割合の帯', donut: '円グラフ', scatter: '散布図',
  heatmap: 'ヒートマップ', waterfall: '増減の内訳', bullet: '目標との対比', dumbbell: '前後の比較', gantt: '作業の期間', funnel: '段階ごとの減り', radar: 'レーダー', treemap: '面積の比較',
};

/** 箱の id → 読める名前。同じ名前の箱が 2 つあれば id を添えて区別する */
function namer(nodes, kinds) {
  const base = new Map(nodes.map((n) => [n.id, flat(n.label) || kinds[n.kind] || n.id]));
  const count = new Map();
  for (const v of base.values()) count.set(v, (count.get(v) || 0) + 1);
  return (id) => { const v = base.get(id); return v == null ? flat(id) : count.get(v) > 1 ? `${v} [${id}]` : v; };
}

const edgeLine = (e, name) => `${name(e.from)} ${e.both ? '⇔' : '→'} ${name(e.to)}${e.label ? `: ${flat(e.label)}` : ''}`;
/** steps の on (a->b か id、またはその並び) を名前で書く */
const onText = (on, name) => [].concat(on ?? []).map((o) => String(o).split('->').map((x) => name(x.trim())).join(' → ')).join('、');

function stepLines(steps, name) {
  return (steps || []).map((s, i) => {
    const set = Object.entries(s.set || {}).map(([id, v]) => `${name(id)} = ${flat(v && typeof v === 'object' ? v.state ?? v.tone : v)}`);
    return `手順 ${i + 1}. ${[onText(s.on, name), flat(s.text)].filter(Boolean).join(': ')}${s.round ? ` (${flat(s.round)} 回目)` : ''}${set.length ? ` [状態: ${set.join('、')}]` : ''}`;
  });
}

function diagram(d) {
  const all = [];
  (function read(box) { for (const n of box.nodes || []) { all.push(n); if (n.children) read(n.children); } })(d);
  const name = namer(all, KINDS);
  const nodes = [], edges = [], groups = [];
  (function read(box, parent) {
    for (const n of box.nodes || []) {
      const about = [n.kind && KINDS[n.kind] !== name(n.id) ? KINDS[n.kind] : '', flat(n.sub), n.accent ? '主役' : '', n.state ? `初めの状態: ${flat(n.state)}` : ''].filter(Boolean);
      nodes.push(`箱: ${parent ? `${parent} の中の ` : ''}${name(n.id)}${about.length ? ` (${about.join('、')})` : ''}${n.text ? ` — ${flat(n.text)}` : ''}`);
      if (n.children) read(n.children, name(n.id));
    }
    edges.push(...(box.edges || []).map((e) => `線: ${edgeLine(e, name)}`));
    groups.push(...(box.groups || []).map((g) => `${g.kind === 'loop' ? '繰り返し' : '囲み'}${g.label ? ` (${flat(g.label)})` : ''}: ${(g.nodes || []).map(name).join('、')}`));
  })(d, '');
  const flows = (d.flows || []).flatMap((f) => [`流れ: ${flat(f.label)}`, ...stepLines(f.steps, name)]);
  return [...nodes, ...edges, ...groups, ...stepLines(d.steps, name), ...flows];
}

function swimlane(d) {
  const name = namer(d.nodes || [], LANE_KINDS);
  return [
    ...(d.lanes || []).map((l) => `担当: ${flat(l.label) || l.id}${l.kind === 'system' ? ' (システム)' : ''} — ${(d.nodes || []).filter((n) => n.lane === l.id).map((n) => {
      const about = [LANE_KINDS[n.kind] !== name(n.id) ? LANE_KINDS[n.kind] : '', flat(n.text)].filter(Boolean);
      return `${name(n.id)}${about.length ? ` (${about.join('、')})` : ''}`;
    }).join('、')}`),
    ...(d.edges || []).map((e) => `線: ${edgeLine(e, name)}`),
    ...stepLines(d.steps, name),
  ];
}

function seq(d) {
  return [
    `登場するもの: ${(d.participants || []).map(flat).join('、')}`,
    ...(d.messages || []).map((m, i) => {
      const about = [m.type === 'return' ? '応答' : m.type === 'async' ? '非同期' : '', m.loop ? `繰り返し: ${[].concat(m.loop).map(flat).join(' > ')}` : ''].filter(Boolean);
      return `手順 ${i + 1}. ${flat(m.from)} → ${flat(m.to)}${m.label ? `: ${flat(m.label)}` : ''}${about.length ? ` (${about.join('、')})` : ''}${m.text ? ` — ${flat(m.text)}` : ''}`;
    }),
  ];
}

function er(d) {
  const col = (c) => (typeof c === 'string' ? flat(c) : `${[c.name, c.type, c.pk ? 'PK' : '', c.fk ? 'FK' : ''].filter(Boolean).map(flat).join(' ')}${c.text ? ` (${flat(c.text)})` : ''}`);
  return [
    ...(d.tables || []).map((t) => `表: ${flat(t.name)}${t.label ? ` (${flat(t.label)})` : ''}${t.text ? ` — ${flat(t.text)}` : ''}。列: ${(t.columns || []).map(col).join('、')}`),
    ...(d.relations || []).map((r) => `つながり: ${flat(r.from)} → ${flat(r.to)}${r.card ? ` (${r.card})` : ''}${r.label ? `: ${flat(r.label)}` : ''}`),
    ...stepLines(d.steps, flat),
  ];
}

/** グラフの値。waterfall の合計 (null) は、画面と同じく積み上げた値にする */
export function chartValues(d, s) {
  if (d.type !== 'waterfall') return s.values || [];
  let sum = 0;
  return (s.values || []).map((v, i) => {
    const x = v == null ? Math.round(sum * 1e6) / 1e6 : v;
    sum = v == null || (d.totals || []).includes((d.labels || [])[i]) ? x : sum + v;
    return x;
  });
}

/** グラフの種類と読み方 (値のほか) */
export function chartHead(d) {
  return [
    CHART_TYPES[d.type] || '棒グラフ', d.unit ? `単位: ${flat(d.unit)}` : '', d.xLabel ? `横: ${flat(d.xLabel)}` : '', d.yLabel ? `縦: ${flat(d.yLabel)}` : '',
    d.highlight?.length ? `注目: ${d.highlight.map(flat).join('、')}` : '', d.totals?.length ? `合計の項目: ${d.totals.map(flat).join('、')}` : '',
  ].filter(Boolean).join('。');
}

/** 期間と散布図の行 (表にしにくいもの) */
function chartRows(d) {
  if (d.tasks) return d.tasks.map((t) => `${t.group ? `${flat(t.group)} / ` : ''}${flat(t.label)}: ${t.start}${t.end ? ` ～ ${t.end}` : ''}`);
  if (d.type === 'scatter') return (d.series || []).map((s) => `${flat(s.label)}: ${(s.x || []).map((x, i) => `(${x}, ${s.values?.[i] ?? '-'})`).join(' ')}`);
  return null;
}

function chart(d) {
  return [chartHead(d), ...(chartRows(d) || (d.series || []).map((s) => `${s.label ? `${flat(s.label)}: ` : ''}${chartValues(d, s).map((v, i) => `${flat(d.labels?.[i])} ${v ?? '-'}`).join('、')}`))];
}

/** グラフを表で書けるか (書けないものは figureLines の行を使う) */
export const chartAsTable = (d) => !chartRows(d);

export function layerLines(d) {
  return [
    d.view === 'screen' ? '奥から手前の順' : '上から下の順',
    ...(d.layers || []).map((l, i) => `${i + 1}. ${flat(l.label)}${l.sub ? ` (${flat(l.sub)})` : ''}${l.items?.length ? `: ${l.items.map(flat).join('、')}` : ''}${l.text ? ` — ${flat(l.text)}` : ''}`),
    ...(d.flows || []).map((w) => `流れ: ${flat(w.label)}: ${(w.path || []).map(flat).join(' → ')}${w.text ? ` — ${flat(w.text)}` : ''}`),
  ];
}

/** 場面ごとに、説明と、どこに何があるか */
function sceneLines(d) {
  const name = new Map((d.items || []).map((x) => [x.id, flat(x.label)]));
  const about = (x) => [flat(x.state), x.tone === 'error' ? '失敗' : x.tone === 'done' ? '完了' : ''].filter(Boolean).join('・');
  return framesOf(d).frames.map((f, i) => `場面 ${i + 1}. ${flat(d.scenes[i].text)} [${f.places.map((p) => {
    const inside = p.items.map((x) => `${name.get(x.id)}${about(x) ? ` (${about(x)})` : ''}`).join('、');
    return `${flat(p.label)}${about(p) ? ` (${about(p)})` : ''}: ${inside || 'なし'}${f.say[p.id] ? ` 「${flat(f.say[p.id])}」` : ''}`;
  }).join(' / ')}]`);
}

const FIGURES = { scene: sceneLines, diagram, swimlane, chart, 'seq-diagram': seq, 'er-diagram': er, layers: layerLines };

/** 図の部品のデータ → 文の並び。図でない部品は null */
export function figureLines(part, data) {
  return Object.prototype.hasOwnProperty.call(FIGURES, part) ? FIGURES[part](data) : null;
}
