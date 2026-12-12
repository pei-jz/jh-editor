// more 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 知りたい人だけが開く細かい話。スライドと印刷では開いて見せる (印刷は runtime/jhdoc-doc.js が開く)
export default function render(b, ctx) {
  return ctx.el('details', { root: true, class: 'jh-more', open: ctx.doc.type === 'slides' }, [
    ctx.el('summary', {}, ctx.el('span', { field: 'title' }, ctx.text(b.title))),
    ctx.el('div', { class: 'jh-more-body' }, ctx.children(b)),
  ]);
}
