// layers 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 層を横の帯にし、その層にある物を中に並べる (先頭が一番上の層)。
// view: 3d では、帯を中に残したまま runtime/iso.js が立体の図を描く (JS がないとき・狭い画面・直しているときは帯が出る)
export default function render(b, ctx) {
  // 流れは物を名前で指す。片方だけ書き換えると流れが切れるので、流れが使う名前には直せる印を付けない
  const tied = new Set((b.flows || []).flatMap((w) => w.path));
  const bands = ctx.el('ol', { class: 'jh-layers' }, b.layers.map((l, i) => {
    const f = `layers.${i}`;
    return ctx.el('li', { class: 'jh-layer' }, [
      ctx.el('div', { class: 'jh-layer-name' }, [
        ctx.el('span', { class: 'jh-layer-label', field: `${f}.label` }, ctx.text(l.label)),
        l.sub ? ctx.el('span', { class: 'jh-layer-sub', field: `${f}.sub` }, ctx.text(l.sub)) : null,
      ]),
      ctx.el('div', { class: 'jh-layer-body' }, [
        l.items && l.items.length ? ctx.el('ul', { class: 'jh-layer-items' }, l.items.map((x, k) => ctx.el('li', tied.has(x) ? {} : { field: `${f}.items.${k}` }, ctx.text(x)))) : null,
        l.detail ? ctx.el('div', { class: 'jh-layer-detail', field: `${f}.detail` }, ctx.inline(l.detail)) : null,
      ]),
    ]);
  }));
  if (b.view !== '3d') return ctx.figure(bands);
  const flows = b.flows || [];
  return ctx.figure(ctx.el('div', { class: 'iso iso-layers' }, [
    ctx.data({ layers: b.layers.map((l) => ({ label: l.label, items: l.items || [] })), flows }, { htmlKeys: [] }),
    // 層を押したときに出す説明 (役割と補足)。記法を描いたものを置いておき、iso.js が写す。印刷ではこの一覧を図の下に出す
    ctx.el('ul', { class: 'iso-details' }, b.layers.map((l) => ctx.el('li', {}, [
      ctx.el('b', {}, ctx.text(l.label)),
      ctx.el('span', { 'data-layer-detail': true }, [l.sub ? ctx.text(l.sub) : null, l.sub && l.detail ? ctx.text('。') : null, l.detail ? ctx.inline(l.detail) : null]),
    ]))),
    ctx.el('div', { class: 'iso-flat' }, bands),
    flows.length ? ctx.el('ol', { class: 'iso-flows' }, flows.map((w, i) => ctx.el('li', {}, [
      ctx.el('b', { field: `flows.${i}.label` }, ctx.text(w.label)), ctx.text(`: ${w.path.join(' → ')}`),
      w.note ? ctx.el('span', { class: 'iso-flow-note', field: `flows.${i}.note` }, ctx.text(w.note)) : null,
    ]))) : null,
  ]));
}
