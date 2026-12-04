// compare 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  return ctx.figure(ctx.el('div', {
    class: 'compare', 'data-before': b.beforeLabel, 'data-after': b.afterLabel,
    'data-reveal': b.reveal === 'step' ? 'step' : null, 'data-position': b.position != null ? String(b.position) : null,
  }, [ctx.el('div', {}, ctx.blocks(b.before)), ctx.el('div', {}, ctx.blocks(b.after))]));
}
