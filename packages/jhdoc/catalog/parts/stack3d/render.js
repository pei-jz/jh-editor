// stack3d 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  return ctx.figure(ctx.el('div', { class: 'stack3d', 'data-explode': b.explode === 'step' ? 'step' : null, 'data-rotate': b.rotate != null ? String(b.rotate) : null },
    b.layers.map((l, i) => ctx.el('div', { class: 'layer3d', 'data-detail': l.detail, field: `layers.${i}.label` }, ctx.text(l.label)))));
}
