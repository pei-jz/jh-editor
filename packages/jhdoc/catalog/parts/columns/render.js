// columns 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const cls = { '1-1': 'cols-2', '1-1-1': 'cols-3', '1-1-1-1': 'cols-4', '2-1': 'cols-2-1', '1-2': 'cols-1-2' }[b.ratio || '1-1'];
  const cards = !b.align && b.children.every((c) => c.part === 'card'); // カードだけの段組みは、高さをそろえる
  return ctx.el('div', { root: true, class: [cls, b.align === 'middle' && 'middle', (cards || b.align === 'stretch') && 'stretch'] }, ctx.children(b));
}
