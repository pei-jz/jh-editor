// seq-diagram 部品: データの中の参照 (id) を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const out = [];
  const ps = new Set(d.participants);
  d.messages.forEach((m, i) => { for (const k of ['from', 'to']) if (!ps.has(m[k])) out.push(`messages[${i}].${k} が participants にありません: ${m[k]}`); });
  return out;
}
