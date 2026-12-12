// callout 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 種類は絵と言葉で示す (色だけに頼らない)
const KINDS = {
  info: ['補足', 'M8 7.2v4M8 4.6v.2'],
  warn: ['注意', 'M8 4.4v4.2M8 11.2v.2'],
  danger: ['危険', 'M5.4 5.4l5.2 5.2M10.6 5.4l-5.2 5.2'],
  success: ['確認済み', 'M4.8 8.3l2.2 2.2 4.2-4.8'],
};

export default function render(b, ctx) {
  const kind = KINDS[b.variant] ? b.variant : 'info';
  const [word, mark] = KINDS[kind];
  return ctx.el('div', { root: true, class: ['callout', `is-${kind}`] }, [
    ctx.el('div', { class: 'callout-kind' }, [
      ctx.el('svg', { viewbox: '0 0 16 16', 'aria-hidden': 'true' }, [ctx.el('circle', { cx: '8', cy: '8', r: '7.2' }), ctx.el('path', { d: mark })]),
      b.title ? ctx.el('span', { field: 'title' }, ctx.text(b.title)) : ctx.el('span', {}, word),
    ]),
    ctx.el('div', { class: 'callout-text', field: 'text' }, ctx.inline(b.text)),
  ]);
}
