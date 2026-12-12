// layers 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 層を横の帯にし、その層にある物を中に並べる (先頭が一番上の層)
export default function render(b, ctx) {
  return ctx.figure(ctx.el('ol', { class: 'jh-layers' }, b.layers.map((l, i) => {
    const f = `layers.${i}`;
    return ctx.el('li', { class: 'jh-layer' }, [
      ctx.el('div', { class: 'jh-layer-name' }, [
        ctx.el('span', { class: 'jh-layer-label', field: `${f}.label` }, ctx.text(l.label)),
        l.sub ? ctx.el('span', { class: 'jh-layer-sub', field: `${f}.sub` }, ctx.text(l.sub)) : null,
      ]),
      ctx.el('div', { class: 'jh-layer-body' }, [
        l.items && l.items.length ? ctx.el('ul', { class: 'jh-layer-items' }, l.items.map((x, k) => ctx.el('li', { field: `${f}.items.${k}` }, ctx.text(x)))) : null,
        l.detail ? ctx.el('div', { class: 'jh-layer-detail', field: `${f}.detail` }, ctx.inline(l.detail)) : null,
      ]),
    ]);
  })));
}
