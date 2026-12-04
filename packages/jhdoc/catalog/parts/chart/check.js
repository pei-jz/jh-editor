// chart 部品: データの中の参照 (id) を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const out = [];
  d.series.forEach((s, i) => { if (s.data.length !== d.labels.length) out.push(`series[${i}] の data の数 (${s.data.length}) が labels の数 (${d.labels.length}) と違います`); });
  return out;
}
