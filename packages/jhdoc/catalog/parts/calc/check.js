// calc 部品: データの書き方を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
import { compile, namesIn } from '../../../src/formula.js';

export default function check(d) {
  const out = [], known = new Set();
  const add = (id) => { if (known.has(id)) out.push('id が重複しています: ' + id); known.add(id); };
  for (const x of d.inputs) {
    add(x.id);
    if (x.min >= x.max) out.push(x.id + ': min は max より小さくしてください');
    else if (x.value < x.min || x.value > x.max) out.push(x.id + ': value (' + x.value + ') が min と max の外です');
  }
  for (const o of d.outputs) {
    try {
      for (const n of namesIn(compile(o.formula))) if (!known.has(n)) out.push(o.id + ' の式に、知らない名前があります: ' + n + ' (入力か、前に書いた結果の id を使います)');
    } catch (e) { out.push(o.id + ' の式: ' + e.message); }
    add(o.id);
  }
  if (d.plot) {
    if (!d.inputs.some((x) => x.id === d.plot.x)) out.push('plot.x は入力の id にしてください: ' + d.plot.x);
    for (const y of d.plot.y) if (!d.outputs.some((o) => o.id === y)) out.push('plot.y は結果の id にしてください: ' + y);
  }
  return out;
}
