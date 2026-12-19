// calc 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
import { compile, run } from '../../../src/formula.js';

export default function render(b, ctx) {
  const env = Object.fromEntries(b.inputs.map((x) => [x.id, x.value]));
  const outputs = b.outputs.map((o) => {
    const code = compile(o.formula);
    env[o.id] = run(code, env);
    return { id: o.id, label: o.label, digits: o.digits ?? 0, code };
  });
  const show = (v, digits) => (Number.isFinite(v) ? ctx.number(Number(v.toFixed(digits))) : '—');
  const inputs = b.inputs.map((x) => ({ id: x.id, label: x.label, value: x.value, min: x.min, max: x.max, step: x.step || 1, unit: x.unit || '' }));
  const value = (id, text, unit) => ctx.el('span', { class: 'jh-calc-value' }, [ctx.el('b', { 'data-show': id }, text), unit && ctx.el('small', {}, ctx.text(unit))]);
  return ctx.el('div', { root: true, class: 'jh-calc' }, [
    b.title && ctx.el('div', { class: 'jh-block-title', field: 'title' }, ctx.text(b.title)),
    ctx.el('div', { class: 'jh-calc-in' }, inputs.map((x, i) => ctx.el('div', { class: 'jh-calc-row' }, [
      ctx.el('span', { class: 'jh-calc-label', field: 'inputs.' + i + '.label' }, ctx.text(x.label)),
      ctx.el('input', { type: 'range', min: String(x.min), max: String(x.max), step: String(x.step), value: String(x.value), 'data-in': x.id, 'aria-label': x.label }),
      value(x.id, ctx.number(x.value), x.unit),
    ]))),
    ctx.el('div', { class: 'jh-calc-out' }, b.outputs.map((o, i) => ctx.el('div', { class: ['jh-calc-result', o.accent && 'is-accent'] }, [
      ctx.el('span', { class: 'jh-calc-label', field: 'outputs.' + i + '.label' }, ctx.text(o.label)),
      value(o.id, show(env[o.id], o.digits ?? 0), o.unit),
    ]))),
    b.plot && ctx.el('div', { class: 'jh-calc-plot' }),
    ctx.data({ inputs, outputs, plot: b.plot || null }),
  ]);
}
