// quote 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  return ctx.el('figure', { root: true, class: 'jh-quote' }, [
    ctx.el('blockquote', { field: 'text' }, ctx.inline(b.text)),
    b.by || b.source ? ctx.el('figcaption', {}, [
      b.by && ctx.el('span', { class: 'jh-quote-by', field: 'by' }, ctx.text(b.by)),
      b.source && ctx.el('cite', { field: 'source' }, ctx.inline(b.source)),
    ]) : null,
  ]);
}
