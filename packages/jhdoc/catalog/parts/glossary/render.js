// glossary 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const key = (it) => String(it.reading || it.label);
  // 並べ替えは文字の符号の順 (ロケールに依存しない。ひらがなの読みなら五十音順になる)
  const items = b.items.map((it, i) => ({ it, i })).sort((a, z) => (key(a.it) < key(z.it) ? -1 : key(a.it) > key(z.it) ? 1 : a.i - z.i));
  return ctx.el('dl', { root: true, class: 'jh-glossary' }, items.map(({ it, i }) => ctx.el('div', { class: 'jh-gloss' }, [
    ctx.el('dt', {}, [
      ctx.el('span', { field: `items.${i}.label` }, ctx.text(it.label)),
      it.reading ? ctx.el('span', { class: 'jh-gloss-reading', field: `items.${i}.reading` }, ctx.text(it.reading)) : null,
    ]),
    ctx.el('dd', { field: `items.${i}.text` }, it.text ? ctx.inline(it.text) : ''),
  ])));
}
