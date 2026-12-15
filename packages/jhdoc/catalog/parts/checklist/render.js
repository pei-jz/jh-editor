// checklist 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const m = ctx.doc.meta || {};
  // 四角が並んでいれば押せると思うので、文書では指定がなくても押せるようにする (スライドは見せるものなので、書いたときだけ)
  const interactive = b.interactive ?? ctx.doc.type === 'document';
  const key = 'jhdoc:' + (m.docNo || m.title || '') + ':' + (m.version || '') + ':';
  return ctx.el('div', { root: true, class: ['jh-checklist', interactive && 'is-interactive'], 'data-store-key': interactive ? key : null }, [
    b.title && ctx.el('div', { class: 'jh-block-title', field: 'title' }, ctx.text(b.title)),
    ctx.el('ul', { class: 'jh-check-list' }, b.items.map((it, i) => ctx.el('li', { class: 'jh-check-item', 'data-jh-item': it.id }, [
      ctx.el('label', { class: 'jh-check-label' }, [
        interactive ? ctx.el('input', { type: 'checkbox', class: 'jh-check-input', 'data-item': it.id }) : null,
        ctx.el('span', { class: 'jh-check-box', 'aria-hidden': 'true' }),
        ctx.el('span', { class: 'jh-check-text' }, [
          ctx.el('span', { field: `items.${i}.label` }, ctx.inline(it.label)),
          it.required ? ctx.el('span', { class: 'jh-check-req' }, '必須') : null,
        ]),
      ]),
      it.owner || it.due ? ctx.el('div', { class: 'jh-check-who' }, [
        it.owner ? ctx.el('span', { class: 'jh-check-owner', field: `items.${i}.owner` }, ctx.text(it.owner)) : null,
        it.due ? ctx.el('span', { class: 'jh-check-due', field: `items.${i}.due` }, ctx.text(it.due)) : null,
      ]) : null,
      it.text && ctx.el('div', { class: 'jh-check-detail', field: `items.${i}.text` }, ctx.inline(it.text)),
    ]))),
    interactive && ctx.el('div', { class: 'jh-check-actions' }, [
      ctx.el('button', { type: 'button', class: 'jh-check-copy' }, '結果をコピー'),
      ctx.el('span', { class: 'jh-check-status', 'aria-live': 'polite' }),
    ]),
  ]);
}
