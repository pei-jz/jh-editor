// scene 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 場面ごとの様子を全部描いておく。画面では runtime/play.js が 1 つだけを見せ、物を前の場面の場所から動かす。
// JS がなくても、印刷でも、場面が順に並んで読める
import { framesOf } from '../../../src/scene.js';

// 種別の絵。図の箱の絵 (runtime/diagram-flow.js) と同じ線の太さで描く
const ICONS = {
  user: 'M8 8a3 3 0 100-6 3 3 0 000 6zM2 15c0-4 2.5-6 6-6s6 2 6 6',
  screen: 'M1.5 2.5h13v11h-13zM1.5 6h13',
  server: 'M1.5 2h13v5h-13zM1.5 9h13v5h-13zM4 4.5h.1M4 11.5h.1',
  db: 'M2 4c0-3.2 12-3.2 12 0s-12 3.2-12 0v8c0 3.2 12 3.2 12 0V4M2 8c0 3.2 12 3.2 12 0',
  queue: 'M1 4h14M1 8h14M1 12h9',
  ext: 'M4.5 13a3.5 3.5 0 01-.3-7A4.3 4.3 0 0112.4 7a3 3 0 01-.4 6z',
  file: 'M3 1h6l4 4v10H3zM9 1v4h4',
  mail: 'M1 3h14v10H1zM1.5 4L8 9l6.5-5',
  card: 'M1 3h14v10H1zM1 7h14M4 10.5h3',
  box: 'M8 1.5l6 3v7l-6 3-6-3v-7zM2 4.5l6 3 6-3M8 7.5v7',
  key: 'M5 13.5a3 3 0 100-6 3 3 0 000 6zM7.2 8.4L14 1.6M11 4.6l2.4 2.4',
};

export default function render(b, ctx) {
  const { frames } = framesOf(b);
  const most = Math.max(1, ...frames.flatMap((f) => f.places.map((p) => p.items.length)));
  const cls = ['jh-scene', 'has-' + Math.min(5, b.places.length), 'is-deep-' + Math.min(5, most),
    frames.some((f) => Object.keys(f.say).length) && 'has-say', frames.some((f) => f.places.some((p) => p.state)) && 'has-state'];
  const item = new Map(b.items.map((x) => [x.id, x]));
  const icon = (kind) => (kind ? ctx.el('svg', { class: 'jh-scene-icon', viewbox: '0 0 16 16', 'aria-hidden': 'true' }, ctx.el('path', { d: ICONS[kind] })) : null);
  const place = (f, p, n) => ctx.el('div', { class: ['jh-scene-place', p.tone && 'is-' + p.tone] }, [
    f.say[p.id] ? ctx.el('div', { class: 'jh-scene-say' }, ctx.el('span', {}, ctx.text(f.say[p.id]))) : null,
    ctx.el('div', { class: 'jh-scene-label' }, [icon(p.kind), ctx.el('span', { field: 'places.' + n + '.label' }, ctx.text(p.label))]),
    p.text && ctx.el('div', { class: 'jh-scene-sub', field: 'places.' + n + '.text' }, ctx.text(p.text)),
    ctx.el('div', { class: 'jh-scene-state' }, ctx.text(p.state || '')),
    ctx.el('div', { class: 'jh-scene-items' }, p.items.map((it) => ctx.el('div', { class: ['jh-scene-item', it.tone && 'is-' + it.tone], 'data-item': it.id }, [
      icon(item.get(it.id).kind), ctx.text(item.get(it.id).label), it.state && ctx.el('small', {}, ctx.text(it.state)),
    ]))),
  ]);
  return ctx.figure(ctx.el('div', { class: cls }, ctx.el('ol', { class: 'jh-frames' }, frames.map((f, i) => ctx.el('li', { class: 'jh-frame' }, [
    ctx.el('div', { class: 'jh-scene-stage' }, f.places.map((p, n) => place(f, p, n))),
    ctx.el('div', { class: 'jh-frame-text' }, [ctx.el('span', { class: 'jh-frame-no' }, String(i + 1)), ctx.el('span', { field: 'scenes.' + i + '.text' }, ctx.inline(b.scenes[i].text))]),
  ])))), { class: 'is-scene' });
}
