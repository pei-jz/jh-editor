// vars 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 値の反映・確認・保存は runtime/interact.js。HTML には既定値を書いておく (JS が動かなくても読める)
export default function render(b, ctx) {
  return ctx.el('div', { root: true, class: 'jh-vars' }, [
    b.title ? ctx.el('div', { class: 'jh-vars-title', field: 'title' }, ctx.text(b.title)) : null,
    b.items.map((it, i) => ctx.el('label', { class: 'jh-var-item' }, [
      ctx.el('span', { class: 'jh-var-label', field: `items.${i}.label` }, ctx.text(it.label)),
      ctx.el('input', {
        type: 'text', spellcheck: 'false', autocomplete: 'off', 'data-var': it.name, 'data-default': it.default ?? '',
        value: it.default ?? '', 'data-pattern': it.pattern, 'data-pattern-msg': it.patternMessage,
        'data-warn': it.warn ? JSON.stringify(it.warn) : null,
      }),
      it.help ? ctx.el('span', { class: 'jh-var-help', field: `items.${i}.help` }, ctx.text(it.help)) : null,
      ctx.el('span', { class: 'jh-var-msg', 'aria-live': 'polite' }),
    ])),
    ctx.el('button', { type: 'button', class: 'jh-vars-reset' }, '既定に戻す'),
  ]);
}
