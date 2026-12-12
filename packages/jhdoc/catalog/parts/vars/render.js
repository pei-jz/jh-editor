// vars 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 画面の上に付いてくる 1 行の帯。完了を付ける手順 (procedure の interactive) があれば、文書全体の進み具合と「次へ」も出す。
// 題・補足・戻すボタンは、欄に入ったとき (とエディタで直すとき) だけ帯の下に出す。
// 値の反映・確認・保存は runtime/interact.js。HTML には既定値を書いておく (JS が動かなくても読める)
export default function render(b, ctx) {
  return ctx.el('div', { root: true, class: 'jh-vars' }, [
    ctx.el('div', { class: 'jh-vars-row' }, [
      b.items.map((it, i) => ctx.el('label', { class: 'jh-var-item' }, [
        ctx.el('span', { class: 'jh-var-label', field: `items.${i}.label` }, ctx.text(it.label)),
        ctx.el('input', {
          type: 'text', spellcheck: 'false', autocomplete: 'off', size: String(Math.max(6, Math.min(24, String(it.default ?? '').length + 1))),
          'data-var': it.name, 'data-default': it.default ?? '',
          value: it.default ?? '', title: it.help, 'data-pattern': it.pattern, 'data-pattern-msg': it.patternMessage,
          'data-warn': it.warn ? JSON.stringify(it.warn) : null,
        }),
        ctx.el('span', { class: 'jh-var-msg', 'aria-live': 'polite' }),
      ])),
      ctx.el('span', { class: 'jh-vars-progress', hidden: true }, [
        ctx.el('span', {}, ['完了 ', ctx.el('span', { class: 'jh-vars-count' })]),
        ctx.el('span', { class: 'jh-vars-meter' }, ctx.el('i', {})),
        ctx.el('button', { type: 'button', class: 'jh-vars-next' }, '次へ'),
      ]),
    ]),
    ctx.el('div', { class: 'jh-vars-more' }, [
      b.title ? ctx.el('span', { class: 'jh-vars-title', field: 'title' }, ctx.text(b.title)) : null,
      b.items.map((it, i) => (it.help ? ctx.el('span', { class: 'jh-var-help', field: `items.${i}.help` }, ctx.text(it.help)) : null)),
      ctx.el('button', { type: 'button', class: 'jh-vars-reset' }, '値を既定に戻す'),
      ctx.el('button', { type: 'button', class: 'jh-vars-clear', hidden: true }, '完了の印を全部消す'),
    ]),
  ]);
}
