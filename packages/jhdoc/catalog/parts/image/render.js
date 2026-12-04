// image 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const img = ctx.el('img', { 'data-asset': b.asset, alt: b.alt, class: [b.fit === 'cover' ? 'img-cover' : 'img-fit', b.frame && 'frame'] });
  return ctx.figure(img, { class: 'jh-image' });
}
