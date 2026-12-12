// keypoints 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 中身は文書の meta.focus.points。根拠 (at) があれば、その章・図へのリンクを添える
export default function render(b, ctx) {
  const points = ctx.doc.meta?.focus?.points || [];
  return ctx.el('aside', { root: true, class: 'jh-keypoints', 'aria-label': '要点' }, [
    b.title ? ctx.el('div', { class: 'jh-keypoints-title', field: 'title' }, ctx.text(b.title)) : null,
    points.length ? ctx.el('ol', { class: 'jh-keypoints-list' }, points.map((p, i) => {
      const n = p.at ? ctx.numberOf(p.at) : null;
      return ctx.el('li', { class: i === 0 ? 'is-first' : null }, [
        ctx.el('span', { class: 'jh-keypoint-text', docField: `meta.focus.points.${i}.text` }, ctx.inline(p.text)),
        p.at ? ctx.el('a', { class: ['jh-ref', 'jh-keypoint-at'], href: '#' + p.at }, n ? n.ref : '根拠') : null,
      ]);
    })) : ctx.el('p', { class: 'jh-keypoints-empty' }, '要点がまだありません (meta.focus.points)'),
  ]);
}
