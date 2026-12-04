// card 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const icons = { check: '✓', warn: '!', idea: '★', user: '●', gear: '◆' };
  return ctx.el('div', { root: true, class: ['card', b.variant && `is-${b.variant}`] }, [
    b.icon && ctx.el('div', { class: ['icon', 'accent'] }, icons[b.icon]),
    b.title && ctx.el('h3', { field: 'title' }, ctx.text(b.title)),
    b.body && ctx.el('div', { class: 'card-body', field: 'body' }, ctx.inline(b.body)),
    ctx.children(b),
  ]);
}
