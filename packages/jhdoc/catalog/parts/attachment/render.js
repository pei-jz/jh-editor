// attachment 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 中身は assets に data URI で入っていて、実行部品 (jhdoc-doc.js・engine.js) がリンク先に入れる
export default function render(b, ctx) {
  const file = (name) => String((ctx.doc.assets || {})[name] || name).split('/').pop();
  const ext = (name) => (/\.([a-z0-9]+)$/i.exec(file(name)) || [])[1] || '';
  return ctx.el('div', { root: true, class: 'jh-attachment' }, [
    b.title && ctx.el('div', { class: 'jh-block-title', field: 'title' }, ctx.text(b.title)),
    ctx.el('ul', {}, b.items.map((it, i) => ctx.el('li', {}, [
      ctx.el('span', { class: 'jh-attachment-ext', 'aria-hidden': 'true' }, ext(it.asset).toUpperCase()),
      ctx.el('span', { class: 'jh-attachment-body' }, [
        ctx.el('span', { class: 'jh-attachment-name', field: 'items.' + i + '.label' }, ctx.text(it.label)),
        it.text && ctx.el('span', { class: 'jh-attachment-text', field: 'items.' + i + '.text' }, ctx.inline(it.text)),
      ]),
      ctx.el('a', { class: 'jh-attachment-save', 'data-asset': it.asset, download: file(it.asset), title: file(it.asset) }, '保存'),
    ]))),
  ]);
}
