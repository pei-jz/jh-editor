// screen-layers 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 画面の層を奥から順に重ねた立体の図。描画は runtime/iso.js。JS がないときは層の一覧を見せる
export default function render(b, ctx) {
  return ctx.figure(ctx.el('div', { class: 'iso iso-screen' }, [
    ctx.data({ size: b.size, layers: b.layers.map((l) => ({ label: l.label, ...(l.at ? { at: l.at } : {}), ...(l.note ? { note: l.note } : {}) })) }, { htmlKeys: [] }),
    ctx.el('ol', { class: 'iso-flat iso-list' }, b.layers.map((l, i) => ctx.el('li', {}, [
      ctx.el('b', { field: `layers.${i}.label` }, ctx.text(l.label)),
      l.note ? ctx.el('span', { field: `layers.${i}.note` }, ctx.text(l.note)) : null,
      l.asset ? ctx.el('img', { 'data-asset': l.asset, 'data-layer': String(i), alt: l.label }) : null,
    ]))),
  ]));
}
