// layers 部品: 流れ (flows) の名前を調べる。スキーマに合ったブロックを受け取り、誤りの文の配列を返す
export default function check(_data, b) {
  const out = [];
  if (b.flows && b.view !== '3d') out.push('flows (流れ) は view: 3d のときだけ使えます');
  const count = new Map();
  b.layers.forEach((l) => (l.items || []).forEach((t) => count.set(t, (count.get(t) || 0) + 1)));
  (b.flows || []).forEach((w, i) => w.path.forEach((t, k) => {
    if (!count.has(t)) out.push(`flows[${i}].path[${k}] が layers の items にありません: ${t}`);
    else if (count.get(t) > 1) out.push(`flows[${i}].path[${k}] の「${t}」が layers に ${count.get(t)} 個あり、どれか決まりません`);
    if (k && t === w.path[k - 1]) out.push(`flows[${i}].path に同じ名前が続いています: ${t}`);
  }));
  return out;
}
