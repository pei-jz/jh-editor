// stats 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const cls = ['', 'cols-2', 'cols-2', 'cols-3', 'cols-4'][b.items.length] || 'cols-4';
  return ctx.el('div', { root: true, class: [b.items.length > 1 ? cls : null, 'middle', 'jh-stats'] }, b.items.map((it, i) =>
    ctx.el('div', { class: 'stat' }, [
      ctx.el('div', { class: 'stat-value' }, [
        ctx.el('span', { 'data-count-to': it.countUp === false ? null : String(it.value), field: `items.${i}.value` }, ctx.number(it.value)),
        it.unit && ctx.el('span', { class: 'unit', field: `items.${i}.unit` }, ctx.text(it.unit)),
      ]),
      it.label && ctx.el('div', { class: 'stat-label', field: `items.${i}.label` }, ctx.text(it.label)),
    ])));
}
