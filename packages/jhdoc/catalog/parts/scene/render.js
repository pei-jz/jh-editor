// scene 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 場面ごとの様子を全部描いておく。画面では runtime/play.js が 1 つだけを見せ、物を前の場面の場所から動かす。
// JS がなくても、印刷でも、場面が順に並んで読める
import { framesOf } from '../../../src/scene.js';

export default function render(b, ctx) {
  const { frames } = framesOf(b), label = new Map(b.items.map((x) => [x.id, x.label]));
  const most = Math.max(1, ...frames.flatMap((f) => f.places.map((p) => p.items.length)));
  const cls = ['jh-scene', 'has-' + Math.min(5, b.places.length), 'is-deep-' + Math.min(5, most),
    frames.some((f) => Object.keys(f.say).length) && 'has-say', frames.some((f) => f.places.some((p) => p.state)) && 'has-state'];
  const place = (f, p, n) => ctx.el('div', { class: ['jh-scene-place', p.tone && 'is-' + p.tone] }, [
    f.say[p.id] ? ctx.el('div', { class: 'jh-scene-say' }, ctx.el('span', {}, ctx.text(f.say[p.id]))) : null,
    ctx.el('div', { class: 'jh-scene-label', field: 'places.' + n + '.label' }, ctx.text(p.label)),
    p.text && ctx.el('div', { class: 'jh-scene-sub', field: 'places.' + n + '.text' }, ctx.text(p.text)),
    ctx.el('div', { class: 'jh-scene-state' }, ctx.text(p.state || '')),
    ctx.el('div', { class: 'jh-scene-items' }, p.items.map((it) => ctx.el('div', { class: ['jh-scene-item', it.tone && 'is-' + it.tone], 'data-item': it.id }, [
      ctx.text(label.get(it.id)), it.state && ctx.el('small', {}, ctx.text(it.state)),
    ]))),
  ]);
  return ctx.figure(ctx.el('div', { class: cls }, ctx.el('ol', { class: 'jh-frames' }, frames.map((f, i) => ctx.el('li', { class: 'jh-frame' }, [
    ctx.el('div', { class: 'jh-scene-stage' }, f.places.map((p, n) => place(f, p, n))),
    ctx.el('div', { class: 'jh-frame-text' }, [ctx.el('span', { class: 'jh-frame-no' }, String(i + 1)), ctx.el('span', { field: 'scenes.' + i + '.text' }, ctx.inline(b.scenes[i].text))]),
  ])))), { class: 'is-scene' });
}
