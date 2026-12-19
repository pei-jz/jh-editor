// math 部品: データの書き方を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
import { mathError } from '../../../src/math.js';

export default function check(d) {
  return [['tex', d.tex, true], ...(d.items || []).map((it, i) => ['items[' + i + '].label', it.label, false])]
    .map(([k, v, block]) => [k, mathError(v, { block })]).filter(([, e]) => e).map(([k, e]) => k + ': ' + e);
}
