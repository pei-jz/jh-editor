// table 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const width = Math.max(1, ...b.rows.map((r) => r.length));
  const cols = (b.columns || Array.from({ length: width }, () => '')).map((c) => (typeof c === 'string' ? { label: c } : c));
  const alignCls = (a) => (a === 'center' ? 'text-center' : a === 'right' ? 'text-right' : null);
  const accent = new Set(b.accentRows || []);
  const pair = cols.length === 2; // 2 列の表は、左の列が見出し (設定値・前提条件・用語と値)
  const table = ctx.el('table', { class: ['table', pair && 'is-pair'] }, [
    b.columns ? ctx.el('thead', {}, ctx.el('tr', {}, cols.map((c, i) => ctx.el('th', { class: alignCls(c.align), width: c.width, scope: 'col', field: typeof b.columns[i] === 'string' ? `columns.${i}` : `columns.${i}.label` }, ctx.text(c.label))))) : null,
    ctx.el('tbody', {}, b.rows.map((row, r) => ctx.el('tr', { class: accent.has(r + 1) ? 'is-accent' : null },
      cols.map((c, i) => {
        const v = row[i];
        return ctx.el(pair && !i ? 'th' : 'td', { class: alignCls(c.align), scope: pair && !i ? 'row' : null, field: `rows.${r}.${i}` }, typeof v === 'number' ? ctx.number(v) : v == null ? '' : ctx.inline(v));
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
