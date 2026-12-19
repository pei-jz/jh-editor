// math 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  return ctx.el('div', { root: true, class: 'jh-formula' }, [
    ctx.el('div', { class: 'jh-formula-body', field: 'tex' }, ctx.math(b.tex)),
    b.items && ctx.el('dl', { class: 'jh-formula-where' }, b.items.map((it, i) => ctx.el('div', {}, [
      ctx.el('dt', { field: 'items.' + i + '.label' }, ctx.math(it.label, { block: false })),
      ctx.el('dd', { field: 'items.' + i + '.text' }, ctx.inline(it.text)),
    ]))),
  ]);
}
