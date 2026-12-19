// timeline 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 文書では縦 (view: row で横)、スライドではいつも横に並べる
export default function render(b, ctx) {
  const dir = ctx.doc.type === 'slides' ? 'is-row' : b.view === 'row' ? 'is-wide' : 'is-col';
  return ctx.el('ol', { root: true, class: ['timeline', dir] }, b.items.map((it, i) => ctx.el('li', { class: it.status ? `is-${it.status}` : null }, [
    ctx.el('div', { class: 'when', field: it.when != null ? `items.${i}.when` : null }, ctx.text(it.when != null ? String(it.when) : '')),
    ctx.el('div', { class: 'timeline-body' }, [
      ctx.el('div', { class: 'what' }, [
        ctx.el('span', { field: `items.${i}.label` }, ctx.text(it.label)),
        it.status === 'now' ? ctx.el('span', { class: 'timeline-now' }, '今') : null,
      ]),
      it.text && ctx.el('div', { class: 'desc', field: `items.${i}.text` }, ctx.inline(it.text)),
    ]),
  ])));
}
