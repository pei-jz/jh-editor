// quote 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  return ctx.el('blockquote', { root: true, class: 'quote' }, [
    ctx.el('p', { field: 'text' }, ctx.inline(b.text)),
    b.cite && ctx.el('cite', { field: 'cite' }, ctx.text(b.cite)),
  ]);
}
