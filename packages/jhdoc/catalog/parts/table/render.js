// table 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)

import { spansOf, isJoin, UP } from '../../../src/cells.js';

// 表の幅は中の文の長さで配られ、日本語はどこでも折れるので、長い文の列の横に置いた短い列 (分類・優先・担当) は
// 1〜2 文字ずつに折れてしまう。全部のセルが短い列は折らない。合わせて幅を取りすぎるときは、短い順に入るところまで
const SHORT = 10, SHORT_TOTAL = 22; // 全角で数えた文字数
const chars = (v) => (isJoin(v) ? 0 : count(v));
const count = (v) => [...String(v ?? '').replace(/\[([^\]]*)\](\([^)]*\)|\{[^}]*\})/g, '$1').replace(/\*\*|`/g, '')]
  .reduce((n, c) => n + (c.codePointAt(0) < 0x2000 ? 0.6 : 1), 0);
function shortColumns(cols, rows) {
  const out = new Set();
  let total = 0;
  cols.map((c, i) => ({ i, w: Math.max(chars(c.label), ...rows.map((r) => chars(r[i]))), fixed: !!c.width }))
    .filter((c) => !c.fixed && c.w > 0 && c.w <= SHORT)
    .sort((a, z) => a.w - z.w || a.i - z.i)
    .forEach((c) => { if (total + c.w <= SHORT_TOTAL) { total += c.w; out.add(c.i); } });
  return out;
}

export default function render(b, ctx) {
  const width = Math.max(1, ...b.rows.map((r) => r.length));
  const cols = (b.columns || Array.from({ length: width }, () => '')).map((c) => (typeof c === 'string' ? { label: c } : c));
  const alignCls = (a) => (a === 'center' ? 'text-center' : a === 'right' ? 'text-right' : null);
  const accent = new Set(b.accentRows || []);
  const short = shortColumns(cols, b.rows);
  const cls = (c, i) => [alignCls(c.align), short.has(i) && 'is-short'];
  const heads = spansOf([cols.map((c) => c.label)], cols.length);
  // 行を絞り込める表では、縦のつながりを使わず、同じ中身をどの行にも出す (行が隠れると、つながりが切れるため)
  const spans = spansOf(b.filter ? b.rows.map((r) => r.map((v) => (v === UP ? '' : v))) : b.rows, cols.length);
  const joined = b.filter ? spansOf(b.rows, cols.length) : null;
  const many = (n) => (n > 1 ? n : null);
  const pair = cols.length === 2; // 2 列の表は、左の列が見出し (設定値・前提条件・用語と値)
  const table = ctx.el('table', { class: ['table', pair && 'is-pair'] }, [
    b.columns ? ctx.el('thead', {}, ctx.el('tr', {}, cols.map((c, i) => (heads.at(0, i).c === i ? ctx.el('th', { class: cls(c, i), width: c.width, scope: heads.at(0, i).cols > 1 ? 'colgroup' : 'col', colspan: many(heads.at(0, i).cols), field: typeof b.columns[i] === 'string' ? `columns.${i}` : `columns.${i}.label` }, ctx.text(c.label)) : null)))) : null,
    ctx.el('tbody', {}, b.rows.map((row, r) => ctx.el('tr', { class: accent.has(r + 1) ? 'is-accent' : null },
      cols.map((c, i) => {
        const box = spans.at(r, i), from = joined && row[i] === UP ? joined.at(r, i) : null;
        if (box.r !== r || box.c !== i) return null;
        const v = from ? b.rows[from.r][from.c] : row[i];
        return ctx.el(pair && !i ? 'th' : 'td', { class: [cls(c, i), box.rows > 1 && 'is-tall'], scope: pair && !i ? 'row' : null, rowspan: many(box.rows), colspan: many(box.cols), field: from ? null : `rows.${r}.${i}` }, typeof v === 'number' ? ctx.number(v) : v == null ? '' : ctx.inline(v));
      })))),
  ]);
  // filter: 読む人が文字を入れて行を絞る (runtime/interact.js)。JS がなければ欄は使えないが表はそのまま読める
  const tools = b.filter ? ctx.el('div', { class: 'jh-table-tools' }, [
    ctx.el('input', { type: 'search', class: 'jh-table-filter', placeholder: b.filterPlaceholder || '絞り込む (空白で区切ると全部を含む行)', 'aria-label': '表を絞り込む' }),
    ctx.el('span', { class: 'jh-table-filter-count', 'aria-live': 'polite' }),
  ]) : null;
  const body = tools ? [tools, table] : table;
  return b.caption ? ctx.figure(body, { class: 'jh-table' }) : ctx.el('div', { root: true, class: 'jh-table' }, body);
}
