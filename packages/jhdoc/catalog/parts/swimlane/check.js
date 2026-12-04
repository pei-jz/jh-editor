// swimlane 部品: データの中の参照 (id) を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const out = [];
  const lanes = new Set();
  for (const l of d.lanes) { if (lanes.has(l.id)) out.push(`レーンの id が重複しています: ${l.id}`); lanes.add(l.id); }
  const ids = new Set();
  for (const n of d.nodes) {
    if (ids.has(n.id)) out.push(`ノードの id が重複しています: ${n.id}`);
    ids.add(n.id);
    if (!lanes.has(n.lane)) out.push(`ノード ${n.id} のレーンがありません: ${n.lane}`);
  }
  for (const e of d.edges || []) for (const k of ['from', 'to']) if (!ids.has(e[k])) out.push(`矢印の ${k} のノードがありません: ${e[k]}`);
  (d.steps || []).forEach((st, i) => { for (const f of st.focus || []) if (!ids.has(f)) out.push(`steps[${i}].focus のノードがありません: ${f}`); });
  return out;
}
