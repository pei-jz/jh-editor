// diagram 部品: データの中の参照 (id) を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const out = [];
  const ids = new Set();
  const edges = new Set();
  const boxes = [];
  (function read(box, where) {
    boxes.push({ box, where });
    box.nodes.forEach((n, i) => {
      if (ids.has(n.id)) out.push(`箱の id が重複しています: ${n.id}`);
      ids.add(n.id);
      if (n.children) read(n.children, `${where}nodes[${i}].children.`);
    });
  })(d, '');
  for (const { box, where } of boxes) {
    (box.edges || []).forEach((e, i) => {
      for (const k of ['from', 'to']) if (!ids.has(e[k])) out.push(`${where}edges[${i}].${k} の箱がありません: ${e[k]}`);
      if (e.from === e.to) out.push(`${where}edges[${i}] は同じ箱 (${e.from}) への線です。描けないので、箱の sub か text に書いてください`);
      edges.add(`${e.from}->${e.to}`);
      if (e.both) edges.add(`${e.to}->${e.from}`);
    });
    const own = new Set(box.nodes.map((n) => n.id));
    (box.groups || []).forEach((g, i) => g.nodes.forEach((id) => { if (!own.has(id)) out.push(`${where}groups[${i}]「${g.label || ''}」の箱が、同じ階層にありません: ${id}`); }));
    // 位置は全部に書くか、全部に書かないか
    const placed = box.nodes.filter((n) => n.at);
    if (placed.length && placed.length < box.nodes.length) out.push(`at (位置) は全部の箱に書くか、どれにも書かないでください。ない箱: ${box.nodes.filter((n) => !n.at).map((n) => n.id).join(', ')}`);
    // 囲みは中の箱から大きさが決まる。別の囲みや、囲みの外の箱が間に入ると重なる
    if (placed.length === box.nodes.length) {
      const area = (box.groups || []).map((g) => {
        const ps = box.nodes.filter((n) => g.nodes.includes(n.id)).map((n) => n.at);
        return { g, x0: Math.min(...ps.map((p) => p[0])) - 0.5, x1: Math.max(...ps.map((p) => p[0])) + 0.5, y0: Math.min(...ps.map((p) => p[1])) - 0.5, y1: Math.max(...ps.map((p) => p[1])) + 0.5 };
      });
      area.forEach((a, i) => {
        for (const b of area.slice(i + 1)) if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) out.push(`囲み「${a.g.label || ''}」と「${b.g.label || ''}」が重なります (中の箱の at を離すか、at を全部消して自動で並べる)`);
        for (const n of box.nodes) if (!a.g.nodes.includes(n.id) && n.at[0] > a.x0 && n.at[0] < a.x1 && n.at[1] > a.y0 && n.at[1] < a.y1) out.push(`箱「${n.id}」が、入っていない囲み「${a.g.label || ''}」の中にあります (at を離すか、groups に入れる)`);
      });
    }
    const taken = new Map();
    for (const n of placed) { const k = n.at.join(','); if (taken.has(k)) out.push(`箱「${taken.get(k)}」と「${n.id}」が同じ位置 [${k}] にあります`); else taken.set(k, n.id); }
  }
  if (d.steps && d.flows) out.push('steps と flows は両方書けません。流れが 1 つなら steps、2 つ以上なら flows にしてください');
  const steps = (list, where) => (list || []).forEach((s, i) => [].concat(s.on ?? []).forEach((ref) => {
    const at = `${where}[${i}].on`;
    const m = /^(.+?)\s*->\s*(.+)$/.exec(ref);
    if (!m) { if (!ids.has(ref)) out.push(`${at} の箱がありません: ${ref}`); return; }
    const lost = [m[1], m[2]].filter((id) => !ids.has(id));
    if (lost.length) out.push(`${at} の箱がありません: ${lost.join(', ')}`);
    else if (!edges.has(`${m[1]}->${m[2]}`)) out.push(`${at} の ${m[1]} -> ${m[2]} をつなぐ線 (edges) がありません${edges.has(`${m[2]}->${m[1]}`) ? '。線は逆向きに書かれています (両向きなら both: true)' : ''}`);
  }));
  steps(d.steps, 'steps');
  (d.flows || []).forEach((f, i) => steps(f.steps, `flows[${i}].steps`));
  return out;
}
