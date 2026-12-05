// 2 つの版の差分 (仕様 16.3)。ブロックを id で突き合わせ、追加・変更・削除を出す。
//
// - 並べ替え・移動だけでは「変更」にしない (moved に参考として出す)
// - 子ブロック (children とスロット) はそれぞれのブロックとして比べ、親の変更には数えない
// - 文字の変更は語単位の差分 (words) を付ける。語は文字の種類 (漢字・ひらがな・カタカナ・英数字・空白・記号) の切れ目で分ける
//   (ICU の単語分割に頼らない。環境によって結果が変わらないように)
// - meta・theme など body 以外の変更は meta に出す
import { walkBlocks } from './walk.js';

const CONTENT_SKIP = new Set(['id', 'part', 'children']);

const isObj = (v) => v && typeof v === 'object';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 値を葉 (文字・数・真偽) の一覧にする: { 'items.0.text': '...' } */
function leaves(v, prefix, out) {
  if (Array.isArray(v)) {
    if (!v.length) out[prefix] = [];
    v.forEach((x, i) => leaves(x, prefix ? `${prefix}.${i}` : String(i), out));
  } else if (isObj(v)) {
    const keys = Object.keys(v);
    if (!keys.length) out[prefix] = {};
    for (const k of keys) leaves(v[k], prefix ? `${prefix}.${k}` : k, out);
  } else out[prefix] = v;
  return out;
}

const TOKEN_RE = /[\p{Script=Han}々〆ヵヶ]+|[\p{Script=Katakana}ー]+|[\p{Script=Hiragana}]+|[A-Za-z0-9_]+|\s+|[^]/gu;
export function tokenize(s) { return String(s).match(TOKEN_RE) || []; }

/**
 * 語単位の差分。[{ t: 'same' | 'del' | 'ins', v }]
 * 長すぎる文字は全体の置き換えとして返す (計算量を抑えるため)
 */
export function wordDiff(a, b) {
  const x = tokenize(a), y = tokenize(b);
  if (x.length * y.length > 250_000) return [{ t: 'del', v: String(a) }, { t: 'ins', v: String(b) }];
  const n = x.length, m = y.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  const push = (t, v) => { const last = out[out.length - 1]; if (last && last.t === t) last.v += v; else out.push({ t, v }); };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { push('same', x[i]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) push('del', x[i++]); else push('ins', y[j++]);
  }
  while (i < n) push('del', x[i++]);
  while (j < m) push('ins', y[j++]);
  return out;
}

/** 文書のブロックの索引: id → { block, parent (id | null), slot, index, depth } */
function indexBlocks(doc, catalog) {
  const map = new Map();
  walkBlocks(doc, catalog, (b, { parent, path }) => {
    if (typeof b.id !== 'string') return;
    const m = /\/(children|[a-z]+)\/(\d+)$/.exec(path) || [];
    map.set(b.id, { block: b, parent: parent ? parent.id : null, slot: parent ? m[1] : 'body', index: Number(m[2]), path });
  });
  return map;
}

/** ブロックの中身 (子ブロックを除く) */
function content(block, part) {
  const out = {};
  const slots = new Set(part?.slots || []);
  for (const [k, v] of Object.entries(block)) if (!CONTENT_SKIP.has(k) && !slots.has(k)) out[k] = v;
  return out;
}

/** ブロックの見出しにする文字 (題・テキストの先頭) */
export function blockLabel(b) {
  if (!b) return '';
  let t = b.title ?? b.caption ?? b.text ?? b.intent ?? b.what ?? b.body;
  // 題のない部品 (手順・チェックリスト・一覧など) は、先頭の項目の文字にする
  if (t == null && Array.isArray(b.items) && b.items.length) {
    const first = b.items[0];
    t = typeof first === 'string' ? first : first && (first.title ?? first.text ?? first.term ?? first.what ?? first.label);
    if (typeof t === 'string' && b.items.length > 1) t += ' など';
  }
  return typeof t === 'string' && t ? (t.length > 24 ? t.slice(0, 24) + '…' : t) : b.id;
}

/**
 * 差分を作る。
 * @returns {{
 *   meta: Array<{ path, before, after }>,
 *   added: Array<{ id, part, parent }>,
 *   changed: Array<{ id, part, fields: Array<{ field, before, after, words? }> }>,
 *   removed: Array<{ id, part, parent, slot, before, block }>,
 *   moved: Array<{ id, from: { parent, index }, to: { parent, index } }>,
 * }}
 */
export function diffDocs(before, after, catalog) {
  const A = indexBlocks(before, catalog);
  const B = indexBlocks(after, catalog);
  const result = { meta: [], added: [], changed: [], removed: [], moved: [] };

  // body 以外 (meta・theme・assets・brand など)。
  // 改訂履歴と承認の記録は行の並びがずれるので、版 (と役割) で突き合わせ、足された行・消された行・変わった行だけを出す
  const LISTS = { revisions: (r) => String(r?.version), approvals: (a) => `${a?.role}@${a?.version}` };
  const strip = (doc) => {
    const out = Object.fromEntries(Object.entries(doc).filter(([k]) => k !== 'body'));
    if (out.meta && typeof out.meta === 'object') out.meta = Object.fromEntries(Object.entries(out.meta).filter(([k]) => !LISTS[k]));
    return out;
  };
  const metaA = leaves(strip(before), '', {});
  const metaB = leaves(strip(after), '', {});
  for (const k of [...new Set([...Object.keys(metaA), ...Object.keys(metaB)])].sort()) {
    if (!same(metaA[k], metaB[k])) result.meta.push({ path: k, before: metaA[k], after: metaB[k] });
  }
  for (const [name, key] of Object.entries(LISTS)) {
    const la = Array.isArray(before.meta?.[name]) ? before.meta[name] : [];
    const lb = Array.isArray(after.meta?.[name]) ? after.meta[name] : [];
    const ma = new Map(la.map((x) => [key(x), x]));
    const mb = new Map(lb.map((x) => [key(x), x]));
    for (const [k, x] of mb) if (!ma.has(k)) result.meta.push({ path: `meta.${name}`, before: undefined, after: x });
    for (const [k, x] of mb) if (ma.has(k) && !same(ma.get(k), x)) result.meta.push({ path: `meta.${name}`, before: ma.get(k), after: x });
    for (const [k, x] of ma) if (!mb.has(k)) result.meta.push({ path: `meta.${name}`, before: x, after: undefined });
  }

  // 追加: 新しい版だけにあるブロック。親も追加されたものは、親の追加にまとめる
  for (const [id, b] of B) {
    if (A.has(id)) continue;
    if (b.parent && !A.has(b.parent)) continue;
    result.added.push({ id, part: b.block.part, parent: b.parent });
  }

  // 変更と移動
  for (const [id, b] of B) {
    const a = A.get(id);
    if (!a) continue;
    const part = catalog.parts.get(b.block.part);
    const ca = content(a.block, catalog.parts.get(a.block.part));
    const cb = content(b.block, part);
    if (a.block.part !== b.block.part) {
      result.changed.push({ id, part: b.block.part, fields: [{ field: 'part', before: a.block.part, after: b.block.part }] });
    } else if (!same(ca, cb)) {
      const la = leaves(ca, '', {}), lb = leaves(cb, '', {});
      const fields = [];
      for (const k of [...new Set([...Object.keys(la), ...Object.keys(lb)])]) {
        if (same(la[k], lb[k])) continue;
        const f = { field: k, before: la[k], after: lb[k] };
        if (typeof la[k] === 'string' && typeof lb[k] === 'string') f.words = wordDiff(la[k], lb[k]);
        fields.push(f);
      }
      result.changed.push({ id, part: b.block.part, fields });
    }
    if (a.parent !== b.parent || a.slot !== b.slot) result.moved.push({ id, from: { parent: a.parent, index: a.index }, to: { parent: b.parent, index: b.index } });
  }

  // 削除: 古い版だけにあるブロック。親も削除されたものは、親の削除にまとめる。
  // 元の位置は「元の並びで後ろにあり、新しい版の同じ親にまだあるブロック」の前とする
  for (const [id, a] of A) {
    if (B.has(id)) continue;
    if (a.parent && !B.has(a.parent)) continue;
    const parentBlock = a.parent ? A.get(a.parent).block : null;
    const siblings = a.parent ? parentBlock[a.slot] : before.body;
    let beforeId = null;
    for (let i = a.index + 1; i < (siblings || []).length; i++) {
      const s = siblings[i];
      const nb = s && B.get(s.id);
      if (nb && nb.parent === a.parent && nb.slot === a.slot) { beforeId = s.id; break; }
    }
    result.removed.push({ id, part: a.block.part, parent: a.parent, slot: a.slot, before: beforeId, block: a.block });
  }
  return result;
}

/** 差分の件数 */
export function diffCount(d) {
  return d.added.length + d.changed.length + d.removed.length + d.meta.length;
}

/**
 * 改訂履歴の summary の下書き (仕様 16.1)。人が直して確定する前提の短い文
 */
export function diffSummary(d, after, catalog) {
  const B = indexBlocks(after, catalog);
  const names = (items, pick) => items.slice(0, 3).map(pick).join('、') + (items.length > 3 ? ` ほか ${items.length - 3} 件` : '');
  const label = (x) => blockLabel(B.get(x.id)?.block) || x.id;
  const parts = [];
  if (d.added.length) parts.push(`追加: ${names(d.added, label)}`);
  if (d.changed.length) parts.push(`変更: ${names(d.changed, label)}`);
  if (d.removed.length) parts.push(`削除: ${names(d.removed, (x) => blockLabel(x.block))}`);
  const meta = d.meta.filter((m) => !/^meta\.(version|status|revisions|approvals)/.test(m.path));
  if (meta.length) parts.push(`文書の設定: ${meta.slice(0, 3).map((m) => m.path).join('、')}`);
  return parts.join(' / ') || '変更なし';
}
