// list 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const tag = b.ordered ? 'ol' : 'ul';
  const items = (list, base) => list.map((it, i) => {
    const field = `${base}.${i}`;
    if (typeof it === 'string') return ctx.el('li', { field }, ctx.inline(it));
    return ctx.el('li', {}, [
      ctx.el('span', { field: `${field}.text` }, ctx.inline(it.text)),
      it.items ? ctx.el(tag, {}, items(it.items, `${field}.items`)) : null,
    ]);
  });
  return ctx.el(tag, { root: true, class: 'jh-list' }, items(b.items, 'items'));
}
