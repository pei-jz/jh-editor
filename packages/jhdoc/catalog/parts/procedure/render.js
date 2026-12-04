// procedure 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const steps = (items, base, prefix, start) => ctx.el('ol', { class: 'jh-proc-list' }, items.map((it, i) => {
    const no = prefix ? prefix + '-' + (i + 1) : String(start + i);
    const f = base + '.' + i;
    return ctx.el('li', { class: 'jh-proc-step', 'data-jh-item': it.id }, [
      ctx.el('div', { class: 'jh-proc-no' }, no),
      ctx.el('div', { class: 'jh-proc-content' }, [
        ctx.el('div', { class: 'jh-proc-title', field: f + '.title' }, ctx.text(it.title)),
        it.body && ctx.el('div', { class: 'jh-proc-body', field: f + '.body' }, ctx.inline(it.body)),
        it.image && ctx.el('img', { class: ['jh-proc-image', 'frame'], 'data-asset': it.image, alt: it.title }),
        it.caution && ctx.el('div', { class: ['callout', 'is-warn', 'jh-proc-note'] }, [ctx.el('span', { class: 'jh-proc-tag' }, '注意'), ctx.el('span', { field: f + '.caution' }, ctx.inline(it.caution))]),
        it.check && ctx.el('div', { class: ['callout', 'is-success', 'jh-proc-note'] }, [ctx.el('span', { class: 'jh-proc-tag' }, '確認'), ctx.el('span', { field: f + '.check' }, ctx.inline(it.check))]),
        it.items ? steps(it.items, f + '.items', no, 1) : null,
      ]),
    ]);
  }));
  return ctx.el('div', { root: true, class: 'jh-procedure' }, steps(b.items, 'items', '', b.start || 1));
}
