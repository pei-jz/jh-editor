// table 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const cols = b.columns.map((c) => (typeof c === 'string' ? { label: c } : c));
  const alignCls = (a) => (a === 'center' ? 'text-center' : a === 'right' ? 'text-right' : null);
  const accent = new Set(b.accentRows || []);
  const table = ctx.el('table', { class: 'table' }, [
    ctx.el('thead', {}, ctx.el('tr', {}, cols.map((c, i) => ctx.el('th', { class: alignCls(c.align), width: c.width, field: typeof b.columns[i] === 'string' ? `columns.${i}` : `columns.${i}.label` }, ctx.text(c.label))))),
    ctx.el('tbody', {}, b.rows.map((row, r) => ctx.el('tr', { class: accent.has(r + 1) ? 'is-accent' : null },
      cols.map((c, i) => {
        const v = row[i];
        return ctx.el('td', { class: alignCls(c.align), field: `rows.${r}.${i}` }, typeof v === 'number' ? ctx.number(v) : v == null ? '' : ctx.inline(v));
      })))),
  ]);
  return b.caption ? ctx.figure(table, { class: 'jh-table' }) : ctx.el('div', { root: true, class: 'jh-table' }, table);
}
