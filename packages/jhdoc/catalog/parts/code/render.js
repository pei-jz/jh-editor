// code 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  return ctx.el('div', { root: true, class: 'jh-code' }, [
    b.title && ctx.el('div', { class: 'code-title', field: 'title' }, ctx.text(b.title)),
    ctx.el('pre', { class: ['code', b.numbered && 'numbered', b.size === 'small' && 'is-sm'] },
      ctx.el('code', { class: 'hl', 'data-lang': b.lang && b.lang !== 'text' ? b.lang : null, 'data-emph': b.emph, 'data-emph-labels': b.emphLabels, 'data-mark': b.mark }, ctx.text(b.code.replace(/\n$/, '')))),
  ]);
}
