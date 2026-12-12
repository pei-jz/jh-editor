// screen-layers 部品: 層の場所 (at) が画面の中にあるかを調べる。スキーマに合ったブロックを受け取り、誤りの文の配列を返す
export default function check(_data, b) {
  const [w, h] = b.size;
  return b.layers.flatMap((l, i) => {
    if (!l.at) return [];
    const [x, y, lw, lh] = l.at;
    if (!lw || !lh) return [`layers[${i}] (${l.label}) の幅か高さが 0 です`];
    return x + lw > w || y + lh > h ? [`layers[${i}] (${l.label}) が画面 ${w}×${h} からはみ出しています: at [${l.at.join(', ')}]`] : [];
  });
}
