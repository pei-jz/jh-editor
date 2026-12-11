// system-map 部品: データの中の参照 (id) を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const out = [];
  const ids = new Set();
  d.nodes.forEach((n, i) => { if (ids.has(n.id)) out.push(`nodes[${i}].id が重複しています: ${n.id}`); ids.add(n.id); });
  const groups = new Set((d.groups || []).map((g) => g.id));
  d.nodes.forEach((n, i) => { if (n.group && !groups.has(n.group)) out.push(`nodes[${i}].group が groups にありません: ${n.group}`); });
  const at = new Map();
  d.nodes.forEach((n) => { const k = n.at.join(','); if (at.has(k)) out.push(`箱「${at.get(k)}」と「${n.label}」が同じ位置 [${k}] にあります`); else at.set(k, n.label); });
  // 囲みは中の箱から大きさが決まる。別の囲みの箱が間に入ると囲みどうしが重なる (runtime/sysmap.js と同じ寸法の目安)
  const boxes = (d.groups || []).map((g) => {
    const ms = d.nodes.filter((n) => n.group === g.id);
    if (!ms.length) return null;
    const xs = ms.map((n) => n.at[0]), ys = ms.map((n) => n.at[1]);
    return { g, x0: Math.min(...xs) - 0.5, x1: Math.max(...xs) + 0.5, y0: Math.min(...ys) - 0.5, y1: Math.max(...ys) + 0.4 };
  }).filter(Boolean);
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) out.push(`囲み「${a.g.label}」と「${b.g.label}」が重なります (中の箱の位置 at を離す)`);
  }));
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
