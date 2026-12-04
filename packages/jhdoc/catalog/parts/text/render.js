// text 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const size = b.size && b.size !== 'normal' ? b.size : null;
  const align = b.align === 'center' ? 'text-center' : b.align === 'right' ? 'text-right' : null;
  return ctx.el('p', { root: true, class: ['jh-text', size, align], field: 'text' }, ctx.inline(b.text));
}
