// revision-history 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  const revs = (ctx.doc.meta && ctx.doc.meta.revisions) || [];
  return ctx.el('div', { root: true, class: 'jh-revisions' }, [
    ctx.el('div', { class: 'jh-block-title', field: 'title' }, ctx.text(b.title || '改訂履歴')),
    ctx.el('div', { class: 'jh-table-scroll' }, ctx.el('table', { class: 'table' }, [
      ctx.el('thead', {}, ctx.el('tr', {}, ['版', '日付', '作成者', '内容'].map((h) => ctx.el('th', {}, h)))),
      ctx.el('tbody', {}, revs.map((r) => ctx.el('tr', {}, [
        ctx.el('td', { class: 'nowrap' }, ctx.text(r.version)),
        ctx.el('td', { class: 'nowrap' }, ctx.text(r.date)),
        ctx.el('td', {}, ctx.text(r.author || '')),
        ctx.el('td', {}, ctx.inline(r.summary)),
      ]))),
    ])),
  ]);
}
