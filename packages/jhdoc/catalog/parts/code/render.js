// code 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 本文は複数行のまま直せる欄 (data-jh-multi: エディタの表示で Enter は改行、Ctrl+Enter で確定)
export default function render(b, ctx) {
  return ctx.el('div', { root: true, class: 'jh-code' }, [
    b.title && ctx.el('div', { class: 'code-title', field: 'title' }, ctx.text(b.title)),
    ctx.el('pre', { class: ['code', b.numbered && 'numbered', b.size === 'small' && 'is-sm'] },
      ctx.el('code', { class: 'hl', field: 'code', 'data-jh-multi': '', 'data-lang': b.lang && b.lang !== 'text' ? b.lang : null, 'data-emph': b.emph, 'data-emph-labels': b.emphLabels, 'data-mark': b.mark }, ctx.text(b.code.replace(/\n$/, '')))),
  ]);
}
