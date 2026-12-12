// seq-diagram 部品: データの中の参照 (参加者) を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const names = new Set(d.participants);
  return d.messages.flatMap((m, i) => ['from', 'to'].filter((k) => !names.has(m[k])).map((k) => `messages[${i}].${k} が participants にありません: ${m[k]}`));
}
