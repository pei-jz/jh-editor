// system-map 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 図は runtime/sysmap.js がデータ (JSON) から SVG で描く。ここでは入れ物とデータと、JS がなくても読める一覧を出す
export default function render(b, ctx) {
  const d = b.data;
  const name = (id) => (d.nodes.find((n) => n.id === id) || {}).label || id;
  const fallback = ctx.el('ol', { class: 'smap-fallback' }, (d.edges || []).map((e) => ctx.el('li', {}, ctx.text(`${name(e.from)} → ${name(e.to)}${e.label ? ' : ' + e.label : ''}`))));
  return ctx.figure(ctx.el('div', { class: ['system-map', d.kind === 'screens' && 'is-screens'] }, [ctx.data(d, { htmlKeys: ['detail'] }), fallback]), { text: d });
}
