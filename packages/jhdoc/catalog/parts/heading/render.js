// heading 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const tag = 'h' + ((b.level || 3));
  return ctx.el(tag, { root: true, class: 'jh-heading', field: 'text' }, ctx.text(b.text));
}
