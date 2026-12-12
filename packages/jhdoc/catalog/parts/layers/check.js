// layers 部品: 流れ (flows) の名前と、画面の層の場所 (at) を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const out = [];
  if (d.view === 'screen') {
    if (!d.size) return ['view: screen には size: [幅, 高さ] (画面の大きさ、px) が必要です'];
    const [w, h] = d.size;
    d.layers.forEach((l, i) => {
      if (!l.at) return;
      const [x, y, lw, lh] = l.at;
      if (!lw || !lh) out.push(`layers[${i}] (${l.label}) の幅か高さが 0 です`);
      else if (x + lw > w || y + lh > h) out.push(`layers[${i}] (${l.label}) が画面 ${w}×${h} からはみ出しています: at [${l.at.join(', ')}]`);
    });
  } else {
    if (d.size) out.push('size は view: screen のときだけ使えます');
    d.layers.forEach((l, i) => { for (const k of ['at', 'asset']) if (l[k]) out.push(`layers[${i}].${k} は view: screen のときだけ使えます`); });
  }
  if (d.flows && d.view !== '3d') out.push('flows (流れ) は view: 3d のときだけ使えます');
  const count = new Map();
  d.layers.forEach((l) => (l.items || []).forEach((t) => count.set(t, (count.get(t) || 0) + 1)));
  (d.flows || []).forEach((w, i) => w.path.forEach((t, k) => {
    if (!count.has(t)) out.push(`flows[${i}].path[${k}] が layers の items にありません: ${t}`);
    else if (count.get(t) > 1) out.push(`flows[${i}].path[${k}] の「${t}」が layers に ${count.get(t)} 個あり、どれか決まりません`);
    if (k && t === w.path[k - 1]) out.push(`flows[${i}].path に同じ名前が続いています: ${t}`);
  }));
  return out;
}
