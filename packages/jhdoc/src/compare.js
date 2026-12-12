// 2 つの版の違いを、描いた結果の上で示すための対応づけ。
//
// diffDocs (diff.js) は並びを番号で比べるので、表に 1 行足すと、後ろの行が全部「変更」になる。
// ここでは並びの中身を突き合わせ、「足した行」「消した行」「変えた文字」に分ける。
// 左 (前の版) と右 (今の版) の欄の場所を別々に持つので、それぞれの画面で印を付けられる。
import { walkBlocks } from './walk.js';
import { computeNumbers } from './numbers.js';
import { resolveStyle } from './style.js';
import { diffDocs, blockLabel, tokenize } from './diff.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const NAME_KEYS = ['id', 'key', 'name', 'term'];

/** 並びの要素を名前で見分けられるなら、そのキー (どの要素にもあり、重ならないもの) */
function nameKey(a, b) {
  return NAME_KEYS.find((k) => [a, b].every((list) => list.every((x) => isObj(x) && typeof x[k] === 'string') && new Set(list.map((x) => x[k])).size === list.length)) || null;
}

/** 値の中の文字 (名前のキーは除く) */
function wordsOf(v) {
  if (Array.isArray(v)) return v.flatMap(wordsOf);
  if (isObj(v)) return Object.entries(v).filter(([k]) => k !== 'id').flatMap(([, x]) => wordsOf(x));
  return v == null ? [] : tokenize(String(v)).filter((t) => t.trim());
}
/** 似ている度合い 0〜1 (共通の語の割合) */
function likeness(a, b) {
  const x = new Set(wordsOf(a)), y = new Set(wordsOf(b));
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const t of x) if (y.has(t)) n++;
  return (2 * n) / (x.size + y.size);
}

/**
 * 2 つの並びの対応。[[左の番号 | null, 右の番号 | null], …] を右の並びの順 (消えたものは元の場所) で返す
 */
export function alignLists(a, b) {
  const key = a.length && b.length ? nameKey(a, b) : null;
  const eq = key ? (x, y) => x[key] === y[key] : same;
  // 同じ要素の一番長い並び
  const dp = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = eq(a[i], b[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0, gapA = [], gapB = [];
  const flush = () => {
    // 同じものに挟まれた間: 似ているものどうしを、順番を変えずに組にする。数が同じで 1 つずつなら、似ていなくても書き換えとみなす
    const only = !key && gapA.length === 1 && gapB.length === 1;
    let from = 0;
    for (const y of gapB) {
      let hit = -1, best = only ? -1 : 0.34;
      if (!key) for (let k = from; k < gapA.length; k++) { const s = likeness(a[gapA[k]], b[y]); if (s > best) { best = s; hit = k; } }
      if (hit < 0) { out.push([null, y]); continue; }
      for (; from < hit; from++) out.push([gapA[from], null]);
      out.push([gapA[hit], y]);
      from = hit + 1;
    }
    for (; from < gapA.length; from++) out.push([gapA[from], null]);
    gapA = []; gapB = [];
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && eq(a[i], b[j])) { flush(); out.push([i++, j++]); } else if (j >= b.length || (i < a.length && dp[i + 1][j] >= dp[i][j + 1])) gapA.push(i++); else gapB.push(j++);
  }
  flush();
  return out;
}

const join = (p, k) => (p ? `${p}.${k}` : String(k));

/**
 * 値の違いを、欄ごとの小さな変更に分ける。
 * { op: 'set', a, b, before, after }  値を変えた (a・b は左右の欄。片方だけにある欄は null)
 * { op: 'add', b, after } / { op: 'del', a, before }  並びの要素を足した・消した
 */
export function compareValues(a, b, pathA = '', pathB = '', out = []) {
  if (same(a, b)) return out;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (const [i, j] of alignLists(a, b)) {
      if (i == null) out.push({ op: 'add', b: join(pathB, j), after: b[j] });
      else if (j == null) out.push({ op: 'del', a: join(pathA, i), before: a[i] });
      else compareValues(a[i], b[j], join(pathA, i), join(pathB, j), out);
    }
    return out;
  }
  if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (a[k] !== undefined && b[k] !== undefined) compareValues(a[k], b[k], join(pathA, k), join(pathB, k), out);
      else if (a[k] === undefined) out.push({ op: 'set', a: null, b: join(pathB, k), before: undefined, after: b[k] });
      else out.push({ op: 'set', a: join(pathA, k), b: null, before: a[k], after: undefined });
    }
    return out;
  }
  out.push({ op: 'set', a: pathA, b: pathB, before: a, after: b });
  return out;
}

/** 図のデータの違いを、箱と線の印にする (箱は id、線は並びの番号) */
function figureMarks() {
  const left = { nodes: {}, edges: {} }, right = { nodes: {}, edges: {} };
  return {
    left, right,
    read(block, side, path, kind) {
      const marks = side === 'left' ? left : right;
      for (const hit of path.matchAll(/(?:^|\.)(nodes|edges)\.(\d+)(?=\.|$)/g)) {
        const end = hit.index + hit[0].length, whole = end === path.length;
        if (hit[1] === 'edges') { if (/^data\.edges\.\d+/.test(path)) marks.edges[hit[2]] ||= kind; continue; }
        // 中に図を持つ箱も通るので、外の図では、変わったものを含む箱に印が付く
        let v = block;
        for (const k of path.slice(0, end).split('.')) v = v?.[k];
        if (v && typeof v.id === 'string') marks.nodes[v.id] ||= whole ? kind : 'changed';
      }
    },
    used: () => [left, right].some((s) => Object.keys(s.nodes).length || Object.keys(s.edges).length),
  };
}

/**
 * 変更の一覧。今の版の並び順 (消えたブロックは元の場所) で返す
 * @returns {Array<{
 *   kind: 'added' | 'removed' | 'changed' | 'moved' | 'meta', id: string|null, part: string|null, label: string,
 *   where: { no: string, title: string } | null,   含む章
 *   edits: object[],                                compareValues の結果 (changed と meta)
 *   figure: { left, right } | null,                 図の中の箱と線の印
 *   slide: { left: number|null, right: number|null } スライドの番号 (0 から)
 * }>}
 */
export function describeChanges(before, after, catalog) {
  const d = diffDocs(before, after, catalog);
  const scan = (doc) => {
    const map = new Map(), order = [], sections = [];
    const nums = computeNumbers(doc, catalog, { numbering: resolveStyle(doc).numbering }).map;
    let slide = -1;
    walkBlocks(doc, catalog, (b, { parent, depth }) => {
      if (b.part === 'slide') slide++;
      sections.length = Math.min(sections.length, depth);
      const own = { b, parent: parent ? parent.id : null, section: [...sections].reverse().find(Boolean) || null, slide: slide < 0 ? null : slide };
      sections[depth] = b.part === 'section' || b.part === 'slide' ? b : null;
      map.set(b.id, own);
      order.push(b.id);
    });
    const where = (id) => {
      const x = map.get(id), s = x && (x.b.part === 'section' || x.b.part === 'slide' ? x.b : x.section);
      return s ? { no: s.part === 'slide' ? String((map.get(s.id).slide ?? 0) + 1) : nums.get(s.id)?.label || '', title: nums.get(s.id)?.title || String(s.title ?? '') } : null;
    };
    return { map, order, where };
  };
  const A = scan(before), B = scan(after), list = [];
  const slideOf = (id) => ({ left: A.map.get(id)?.slide ?? null, right: B.map.get(id)?.slide ?? null });
  const clean = (b) => {
    const slots = new Set(['id', 'part', 'children', ...(catalog.parts.get(b.part)?.slots || [])]);
    return Object.fromEntries(Object.entries(b).filter(([k]) => !slots.has(k)));
  };

  for (const x of d.added) list.push({ kind: 'added', id: x.id, part: x.part, label: blockLabel(B.map.get(x.id).b), where: B.where(x.id), edits: [], figure: null, slide: slideOf(x.id) });
  for (const x of d.removed) list.push({ kind: 'removed', id: x.id, part: x.part, label: blockLabel(x.block), where: A.where(x.id), edits: [], figure: null, slide: slideOf(x.id) });
  for (const x of d.changed) {
    const a = A.map.get(x.id).b, b = B.map.get(x.id).b;
    const edits = a.part === b.part ? compareValues(clean(a), clean(b)) : [{ op: 'set', a: 'part', b: 'part', before: a.part, after: b.part }];
    const fig = figureMarks();
    for (const e of edits) {
      if (e.a) fig.read(a, 'left', e.a, e.op === 'del' ? 'removed' : 'changed');
      if (e.b) fig.read(b, 'right', e.b, e.op === 'add' ? 'added' : 'changed');
    }
    list.push({ kind: 'changed', id: x.id, part: b.part, label: blockLabel(b), where: B.where(x.id), edits, figure: fig.used() ? { left: fig.left, right: fig.right } : null, slide: slideOf(x.id) });
  }
  const listed = new Set(list.map((x) => x.id));
  for (const x of d.moved) if (!listed.has(x.id)) list.push({ kind: 'moved', id: x.id, part: B.map.get(x.id).b.part, label: blockLabel(B.map.get(x.id).b), where: B.where(x.id), edits: [], figure: null, slide: slideOf(x.id) });

  // 並び: 今の版の順。消えたブロックは、前の版で直前にあったブロックの後ろ
  const rank = new Map(B.order.map((id, i) => [id, i]));
  A.order.forEach((id, i) => {
    if (rank.has(id)) return;
    let k = i - 1;
    while (k >= 0 && !rank.has(A.order[k])) k--;
    rank.set(id, (k >= 0 ? rank.get(A.order[k]) : -1) + 0.5);
  });
  list.sort((x, y) => rank.get(x.id) - rank.get(y.id));

  // 文書の設定 (題・テーマなど)。頼み (requests) は描画に出ないので除く
  const rest = (doc) => Object.fromEntries(Object.entries(doc).filter(([k]) => k !== 'body' && k !== 'requests'));
  const meta = compareValues(rest(before), rest(after));
  if (meta.length) list.unshift({ kind: 'meta', id: null, part: null, label: '', where: null, edits: meta, figure: null, slide: { left: 0, right: 0 } });
  return list;
}
