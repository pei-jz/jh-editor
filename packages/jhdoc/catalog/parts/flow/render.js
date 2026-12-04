// flow 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  return ctx.el('div', { root: true, class: 'flow' }, b.items.map((it, i) => ctx.el('div', { field: `items.${i}` }, ctx.inline(it))));
}
