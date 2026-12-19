// tour 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
export default function render(b, ctx) {
  return ctx.figure(ctx.el('div', { class: 'jh-tour' }, [
    ctx.el('div', { class: 'jh-tour-view' }, [
      ctx.el('img', { 'data-asset': b.asset, alt: b.alt }),
      b.steps.map((s, i) => ctx.el('span', { class: 'jh-tour-spot', 'data-at': (s.at || [35, 40, 30, 20]).join(' '), 'data-index': String(i), 'aria-hidden': 'true' }, ctx.el('b', {}, String(i + 1)))),
    ]),
    ctx.el('ol', { class: 'jh-frames' }, b.steps.map((s, i) => ctx.el('li', { class: 'jh-frame' }, ctx.el('div', { class: 'jh-frame-text' }, [
      ctx.el('span', { class: 'jh-frame-no' }, String(i + 1)), ctx.el('span', { field: 'steps.' + i + '.text' }, ctx.inline(s.text)),
    ])))),
  ]), { class: 'is-tour' });
}
