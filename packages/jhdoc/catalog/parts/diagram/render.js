// diagram 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 図は runtime/diagram-flow.js がデータから描く (view: 3d は runtime/iso.js)。ここでは入れ物とデータ、JS がないときに読める一覧を出す
export default function render(b, ctx) {
  const d = ctx.fields();
  const names = new Map();
  const edges = [];
  (function read(box) {
    for (const n of box.nodes || []) { names.set(n.id, n.label || n.id); if (n.children) read(n.children); }
    edges.push(...(box.edges || []));
  })(d);
  const name = (id) => String(names.get(id) ?? id).replace(/\s+/g, ' ');
  const list = edges.map((e) => ctx.el('li', {}, ctx.text(`${name(e.from)} → ${name(e.to)}${e.label ? `: ${e.label}` : ''}`)));
  return ctx.figure(ctx.el('div', { class: 'diagram', 'data-view': b.view === '3d' ? '3d' : null }, [ctx.data(d), ctx.el('ul', { class: 'dg-fallback' }, list)]), { text: d });
}
