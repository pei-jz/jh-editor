// timeline 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  return ctx.el('ol', { root: true, class: 'timeline' }, b.items.map((it, i) => ctx.el('li', { class: it.done ? 'is-done' : null }, [
    it.when != null && ctx.el('div', { class: 'when', field: `items.${i}.when` }, ctx.text(String(it.when))),
    ctx.el('div', { class: 'what', field: `items.${i}.what` }, ctx.text(it.what)),
    it.desc && ctx.el('div', { class: 'desc', field: `items.${i}.desc` }, ctx.inline(it.desc)),
  ])));
}
