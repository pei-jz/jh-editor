// stack3d 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 描画は layers の view: 3d と同じ (runtime/iso.js)。前からある文書のために残している
export default function render(b, ctx) {
  return ctx.figure(ctx.el('div', { class: 'iso iso-layers', 'data-explode': b.explode === 'step' ? 'step' : null }, [
    ctx.data({ layers: b.layers.map((l) => ({ label: l.label })), ...(b.rotate != null ? { rotate: b.rotate } : {}) }, { htmlKeys: [] }),
    ctx.el('ol', { class: 'iso-flat iso-list' }, b.layers.map((l, i) => ctx.el('li', {}, [
      ctx.el('b', { field: `layers.${i}.label` }, ctx.text(l.label)),
      ctx.el('span', { 'data-layer-detail': true }, l.detail ? ctx.lines(l.detail) : null),
    ]))),
  ]));
}
