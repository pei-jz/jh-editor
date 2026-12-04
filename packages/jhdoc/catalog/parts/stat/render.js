// stat 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  return ctx.el('div', { root: true, class: 'stat' }, [
    ctx.el('div', { class: 'stat-value' }, [
      ctx.el('span', { 'data-count-to': b.countUp === false ? null : String(b.value), field: 'value' }, ctx.number(b.value)),
      b.unit && ctx.el('span', { class: 'unit', field: 'unit' }, ctx.text(b.unit)),
    ]),
    b.label && ctx.el('div', { class: 'stat-label', field: 'label' }, ctx.text(b.label)),
  ]);
}
