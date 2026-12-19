// pages 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  return ctx.el('div', { root: true, class: 'jh-pages' }, [
    b.title && ctx.el('div', { class: 'jh-block-title', field: 'title' }, ctx.text(b.title)),
    ctx.el('div', { class: 'jh-frames' }, (b.children || []).filter((k) => k && !k.hidden).map((k, i) => ctx.el('div', { class: 'jh-frame' }, [
      b.labels?.[i] && ctx.el('div', { class: 'jh-pages-label', field: 'labels.' + i }, ctx.text(b.labels[i])),
      ctx.blocks([k]),
    ]))),
  ]);
}
