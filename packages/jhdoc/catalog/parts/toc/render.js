// toc 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const max = b.depth || 2;
  const list = (nodes, d) => (nodes.length ? ctx.el('ol', { class: 'jh-toc-list' }, nodes.map((n) => ctx.el('li', {}, [
    ctx.el('a', { href: '#' + n.id, class: ['jh-ref', 'jh-toc-link'] }, [n.label ? ctx.el('span', { class: 'jh-toc-no' }, n.label) : null, ctx.text(n.title)]),
    d < max ? list(n.children, d + 1) : null,
  ]))) : null);
  return ctx.el('nav', { root: true, class: 'jh-toc', 'aria-label': '目次' }, [
    ctx.el('div', { class: 'jh-block-title', field: 'title' }, ctx.text(b.title || '目次')),
    list(ctx.sections(), 1),
  ]);
}
