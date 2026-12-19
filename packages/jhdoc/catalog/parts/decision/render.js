// decision 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
const STATUS = { proposed: '提案中', accepted: '決定', rejected: '見送り', replaced: '差し替え済み' };
export default function render(b, ctx) {
  const row = (label, content) => ctx.el('div', { class: 'jh-decision-row' }, [ctx.el('div', { class: 'jh-decision-key' }, label), content]);
  return ctx.el('div', { root: true, class: ['jh-decision', b.status && 'is-' + b.status] }, [
    ctx.el('div', { class: 'jh-decision-head' }, [
      b.status && ctx.el('span', { class: 'jh-decision-status' }, STATUS[b.status]),
      ctx.el('span', { class: 'jh-decision-title', field: 'title' }, ctx.text(b.title)),
      b.by || b.date ? ctx.el('span', { class: 'jh-decision-meta' }, [
        b.by && ctx.el('span', { field: 'by' }, ctx.text(b.by)), b.date && ctx.el('span', { field: 'date' }, ctx.text(b.date)),
      ]) : null,
    ]),
    row('決めたこと', ctx.el('div', { class: 'jh-decision-text', field: 'text' }, ctx.inline(b.text))),
    b.reason && row('理由', ctx.el('div', { field: 'reason' }, ctx.inline(b.reason))),
    b.options && row('見送った案', ctx.el('ul', { class: 'jh-decision-options' }, b.options.map((o, i) => ctx.el('li', {}, [
      ctx.el('span', { class: 'jh-decision-option', field: 'options.' + i + '.label' }, ctx.text(o.label)),
      o.text && ctx.el('span', { field: 'options.' + i + '.text' }, ctx.inline(o.text)),
    ])))),
  ]);
}
