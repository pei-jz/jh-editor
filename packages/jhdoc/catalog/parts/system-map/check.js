// system-map 部品: データの中の参照 (id) を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const out = [];
  const ids = new Set();
  d.nodes.forEach((n, i) => { if (ids.has(n.id)) out.push(`nodes[${i}].id が重複しています: ${n.id}`); ids.add(n.id); });
  const groups = new Set((d.groups || []).map((g) => g.id));
  d.nodes.forEach((n, i) => { if (n.group && !groups.has(n.group)) out.push(`nodes[${i}].group が groups にありません: ${n.group}`); });
  const at = new Map();
  d.nodes.forEach((n) => { const k = n.at.join(','); if (at.has(k)) out.push(`箱「${at.get(k)}」と「${n.label}」が同じ位置 [${k}] にあります`); else at.set(k, n.label); });
  const has = new Set();
  (d.edges || []).forEach((e, i) => {
    for (const k of ['from', 'to']) if (!ids.has(e[k])) out.push(`edges[${i}].${k} が nodes にありません: ${e[k]}`);
    has.add(e.from + '>' + e.to);
    if (e.both) has.add(e.to + '>' + e.from);
  });
  (d.scenarios || []).forEach((s, i) => {
    s.path.forEach((id, k) => {
      if (!ids.has(id)) { out.push(`scenarios[${i}].path[${k}] が nodes にありません: ${id}`); return; }
      if (k > 0 && !has.has(s.path[k - 1] + '>' + id)) out.push(`scenarios[${i}] (${s.label}) の ${s.path[k - 1]} → ${id} をつなぐ線 (edges) がありません`);
    });
    if (s.notes && s.notes.length > s.path.length - 1) out.push(`scenarios[${i}].notes が線の数 (${s.path.length - 1}) より多くあります`);
  });
  return out;
}
