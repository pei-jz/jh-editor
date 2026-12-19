// approval 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const at = (i, key) => 'items.' + i + '.' + key;
  const row = (label, key) => ctx.el('tr', { class: 'is-' + key }, [
    ctx.el('th', { scope: 'row' }, label),
    ...b.items.map((it, i) => ctx.el('td', { field: at(i, key) }, ctx.text(it[key] || ''))),
  ]);
  return ctx.el('div', { root: true, class: 'jh-approval' }, [
    b.title && ctx.el('div', { class: 'jh-block-title', field: 'title' }, ctx.text(b.title)),
    ctx.el('table', {}, [
      ctx.el('thead', {}, ctx.el('tr', {}, [ctx.el('td', {}, ''), ...b.items.map((it, i) => ctx.el('th', { scope: 'col', field: at(i, 'label') }, ctx.text(it.label)))])),
      ctx.el('tbody', {}, [row('署名・印', 'name'), row('日付', 'date')]),
    ]),
  ]);
}
