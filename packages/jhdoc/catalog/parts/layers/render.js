// layers 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 層を横の帯にし、その層にある物を中に並べる (先頭が一番上の層)。
// view: 3d では、帯を中に残したまま runtime/iso.js が立体の図を描く (JS がないとき・狭い画面・直しているときは帯が出る)
/** view: screen — 画面の層を奥から順に重ねた立体の図。JS がないときは層の一覧を見せる */
function screen(b, ctx) {
  return ctx.figure(ctx.el('div', { class: 'iso iso-screen' }, [
    ctx.data({ size: b.size, layers: b.layers.map((l) => ({ label: l.label, ...(l.at ? { at: l.at } : {}), ...(l.text ? { text: l.text } : {}) })) }),
    ctx.el('ol', { class: 'iso-flat iso-list' }, b.layers.map((l, i) => ctx.el('li', {}, [
      ctx.el('b', { field: `layers.${i}.label` }, ctx.text(l.label)),
      l.text ? ctx.el('span', { field: `layers.${i}.text` }, ctx.inline(l.text)) : null,
      l.asset ? ctx.el('img', { 'data-asset': l.asset, 'data-layer': String(i), alt: l.label }) : null,
    ]))),
  ]));
}

export default function render(b, ctx) {
  if (b.view === 'screen') return screen(b, ctx);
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
        l.text ? ctx.el('div', { class: 'jh-layer-detail', field: `${f}.text` }, ctx.inline(l.text)) : null,
      ]),
    ]);
  }));
  if (b.view !== '3d') return ctx.figure(bands);
  const flows = b.flows || [];
  return ctx.figure(ctx.el('div', { class: 'iso iso-layers' }, [
    ctx.data({ layers: b.layers.map((l) => ({ label: l.label, items: l.items || [] })), flows }),
    // 層を押したときに出す説明 (役割と補足)。記法を描いたものを置いておき、iso.js が写す。印刷ではこの一覧を図の下に出す
    ctx.el('ul', { class: 'iso-details' }, b.layers.map((l) => ctx.el('li', {}, [
      ctx.el('b', {}, ctx.text(l.label)),
      ctx.el('span', { 'data-layer-detail': true }, [l.sub ? ctx.text(l.sub) : null, l.sub && l.text ? ctx.text('。') : null, l.text ? ctx.inline(l.text) : null]),
    ]))),
    ctx.el('div', { class: 'iso-flat' }, bands),
    flows.length ? ctx.el('ol', { class: 'iso-flows' }, flows.map((w, i) => ctx.el('li', {}, [
      ctx.el('b', { field: `flows.${i}.label` }, ctx.text(w.label)), ctx.text(`: ${w.path.join(' → ')}`),
      w.text ? ctx.el('span', { class: 'iso-flow-note', field: `flows.${i}.text` }, ctx.text(w.text)) : null,
    ]))) : null,
  ]));
}
