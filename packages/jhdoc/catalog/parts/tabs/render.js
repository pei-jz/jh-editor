// tabs 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// children の 1 つが 1 つのタブ。切り替えと記憶は runtime/interact.js (JS がなければ全部が見える)
export default function render(b, ctx) {
  const kids = b.children || [];
  return ctx.el('div', { root: true, class: 'jh-tabs', 'data-group': b.group }, [
    ctx.el('div', { class: 'jh-tab-bar', role: 'tablist' }, b.labels.map((l, i) => ctx.el('button', {
      type: 'button', class: ['jh-tab', i === 0 && 'is-active'], role: 'tab', 'aria-selected': i === 0 ? 'true' : 'false', field: `labels.${i}`,
    }, ctx.text(l)))),
    kids.map((k, i) => ctx.el('div', { class: 'jh-tab-panel', role: 'tabpanel', 'data-tab': b.labels[i] ?? '' }, ctx.blocks([k]))),
  ]);
}
