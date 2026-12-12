// swimlane 部品: データの中の参照 (id) を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const out = [];
  const lanes = new Set();
  for (const l of d.lanes) { if (lanes.has(l.id)) out.push(`レーンの id が重複しています: ${l.id}`); lanes.add(l.id); }
  const ids = new Set();
  for (const n of d.nodes) {
    if (ids.has(n.id)) out.push(`箱の id が重複しています: ${n.id}`);
    ids.add(n.id);
    if (!lanes.has(n.lane)) out.push(`箱 ${n.id} のレーンがありません: ${n.lane}`);
  }
  for (const e of d.edges || []) for (const k of ['from', 'to']) if (!ids.has(e[k])) out.push(`線の ${k} の箱がありません: ${e[k]}`);
  (d.steps || []).forEach((st, i) => [].concat(st.on ?? []).forEach((ref) => {
    for (const id of String(ref).split(/\s*->\s*/)) if (!ids.has(id)) out.push(`steps[${i}].on の箱がありません: ${id}`);
  }));
  return out;
}
