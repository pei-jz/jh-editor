// compare 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 文書では左右に並べる (片方が隠れると読めない)。画像どうしとスライドでは重ねて、境界を動かして比べる (runtime/diagrams.js)
export default function render(b, ctx) {
  const image = (list) => list.length === 1 && list[0].part === 'image';
  const slides = ctx.doc.type === 'slides';
  const slider = b.view ? b.view === 'slider' : slides || (image(b.before) && image(b.after));
  const labels = [b.beforeLabel || '変える前', b.afterLabel || '変えた後'];
  if (slider) {
    return ctx.figure(ctx.el('div', { class: 'compare', 'data-before': labels[0], 'data-after': labels[1], 'data-reveal': b.reveal === 'step' ? 'step' : null },
      [ctx.el('div', {}, ctx.blocks(b.before)), ctx.el('div', {}, ctx.blocks(b.after))]));
  }
  const side = (k, i, list) => ctx.el('div', { class: ['jh-compare-side', i && 'is-after'] }, [
    ctx.el('div', { class: 'jh-compare-label', field: b[k] ? k : null }, ctx.text(labels[i])), ctx.blocks(list),
  ]);
  return ctx.figure(ctx.el('div', { class: 'jh-compare-pair' }, [side('beforeLabel', 0, b.before), side('afterLabel', 1, b.after)]));
}
