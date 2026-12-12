// card 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 図の箱の絵 (runtime/diagram-flow.js) と同じ線の太さで描く
const ICONS = {
  check: 'M2.5 8.5l3.5 3.5 7.5-8',
  warn: 'M8 1.5L15 14H1zM8 6v4M8 12v.1',
  idea: 'M5.5 12.5h5M6.5 15h3M5.5 10.5C3 8.5 3 5 4.8 3.2a4.5 4.5 0 016.4 0C13 5 13 8.5 10.5 10.5z',
  user: 'M8 8a3 3 0 100-6 3 3 0 000 6zM2 15c0-4 2.5-6 6-6s6 2 6 6',
  gear: 'M8 5.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5zM8 1v2.5M8 12.5V15M1 8h2.5M12.5 8H15M3 3l1.8 1.8M11.2 11.2L13 13M13 3l-1.8 1.8M4.8 11.2L3 13',
};

export default function render(b, ctx) {
  return ctx.el('div', { root: true, class: ['card', b.variant && `is-${b.variant}`] }, [
    b.icon || b.title ? ctx.el('div', { class: 'card-head' }, [
      b.icon ? ctx.el('svg', { class: 'icon', viewbox: '0 0 16 16', 'aria-hidden': 'true' }, ctx.el('path', { d: ICONS[b.icon] })) : null,
      b.title && ctx.el('h3', { field: 'title' }, ctx.text(b.title)),
    ]) : null,
    b.text && ctx.el('div', { class: 'card-body', field: 'text' }, ctx.inline(b.text)),
    ctx.children(b),
  ]);
}
