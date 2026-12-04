// deflist 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const dl = ctx.el('dl', { class: 'jh-deflist' }, b.items.map((it, i) => ctx.el('div', { class: 'jh-def' }, [
    ctx.el('dt', { field: `items.${i}.term` }, ctx.text(it.term)),
    ctx.el('dd', { field: `items.${i}.desc` }, it.desc ? ctx.inline(it.desc) : ''),
  ])));
  return b.caption ? ctx.figure(dl, { class: 'jh-deflist-fig' }) : ctx.el('div', { root: true, class: 'jh-deflist-wrap' }, dl);
}
