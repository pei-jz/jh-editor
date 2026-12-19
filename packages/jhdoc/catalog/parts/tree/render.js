// tree 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const list = (items, path) => ctx.el('ul', {}, items.map((it, i) => {
    const o = typeof it === 'string' ? { label: it } : it, at = path + '.' + i;
    return ctx.el('li', { class: [(o.items || /[\\/]$/.test(o.label)) && 'is-folder', o.accent && 'is-accent'] }, [
      ctx.el('div', { class: 'jh-tree-row' }, [
        ctx.el('span', { class: 'jh-tree-label', field: typeof it === 'string' ? at : at + '.label' }, ctx.text(o.label)),
        o.text && ctx.el('span', { class: 'jh-tree-text', field: at + '.text' }, ctx.inline(o.text)),
      ]),
      o.items && list(o.items, at + '.items'),
    ]);
  }));
  return ctx.figure(ctx.el('div', { class: 'jh-tree' }, [b.title && ctx.el('div', { class: 'jh-block-title', field: 'title' }, ctx.text(b.title)), list(b.items, 'items')]), { class: 'is-tree' });
}
