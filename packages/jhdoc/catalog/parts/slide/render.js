// slide 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const layout = b.layout || 'normal';
  const notes = b.notes ? ctx.el('aside', { class: 'notes', field: 'notes' }, ctx.lines(b.notes)) : null;
  const cls = ['slide', layout !== 'normal' && `layout-${layout}`, (layout === 'title' || layout === 'end') && 'no-chrome'];
  const cover = layout === 'title' && ctx.style && ctx.style.cover === 'image' ? ctx.style.coverImage : null;
  const attrs = { root: true, class: cls, 'data-transition': b.transition, 'data-asset': cover };
  if (layout === 'title') {
    return ctx.el('section', attrs, [
      b.eyebrow && ctx.el('div', { class: 'eyebrow', field: 'eyebrow' }, ctx.text(b.eyebrow)),
      b.title && ctx.el('h1', { field: 'title' }, ctx.text(b.title)),
      b.subtitle && ctx.el('div', { class: 'subtitle', field: 'subtitle' }, ctx.inline(b.subtitle)),
      b.meta && ctx.el('div', { class: 'meta', field: 'meta' }, ctx.text(b.meta)),
      ctx.children(b), ctx.notes(), notes,
    ]);
  }
  if (layout === 'section') {
    return ctx.el('section', attrs, [
      b.eyebrow && ctx.el('div', { class: 'section-no', field: 'eyebrow' }, ctx.text(b.eyebrow)),
      b.title && ctx.el('h2', { field: 'title' }, ctx.text(b.title)),
      b.subtitle && ctx.el('p', { field: 'subtitle' }, ctx.inline(b.subtitle)),
      ctx.children(b), ctx.notes(), notes,
    ]);
  }
  if (layout === 'end') {
    return ctx.el('section', attrs, [
      b.title && ctx.el('h1', { field: 'title' }, ctx.text(b.title)),
      b.subtitle && ctx.el('p', { class: 'subtitle', field: 'subtitle' }, ctx.inline(b.subtitle)),
      ctx.children(b), ctx.notes(), notes,
    ]);
  }
  return ctx.el('section', attrs, [
    b.title && ctx.el('h2', { class: 'slide-title', field: 'title' }, ctx.text(b.title)),
    ctx.el('div', { class: ['fill', 'jh-slide-body'] }, ctx.children(b)),
    ctx.notes(), notes,
  ]);
}
