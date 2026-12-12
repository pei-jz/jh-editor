// section 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const n = ctx.numberOf(b.id);
  const depth = n ? n.depth : 0;
  const points = (ctx.doc.meta?.focus?.points || []).flatMap((p, i) => (p.at === b.id ? [i + 1] : [])); // この章が根拠になる要点
  return ctx.el('section', { root: true, class: ['jh-section', b.pageBreak && 'jh-page-break'], 'data-depth': String(depth) }, [
    ctx.el('h' + Math.min(depth + 2, 6), { class: 'jh-section-title' }, [
      n && n.label ? ctx.el('span', { class: 'jh-section-no' }, n.label) : null,
      ctx.el('span', { class: 'jh-section-text', field: 'title' }, ctx.text(n?.title ?? b.title)),
      points.length ? ctx.el('span', { class: 'jh-point-mark' }, '要点 ' + points.join('・')) : null,
    ]),
    b.lead ? ctx.el('p', { class: 'jh-section-lead', field: 'lead' }, ctx.inline(b.lead)) : null,
    ctx.children(b),
  ]);
}
