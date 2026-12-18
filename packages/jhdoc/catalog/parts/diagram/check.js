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
    // 囲みは、片方がもう片方を全部含む (入れ子) か、1 つも重ならないか
    const holds = (a, b) => b.nodes.every((id) => a.nodes.includes(id));
    (box.groups || []).forEach((g, i) => {
      if (g.kind === 'loop' && !String(g.label || '').trim()) out.push(`${where}groups[${i}] (loop) に label がありません。繰り返す条件 (明細の件数分 など) を書いてください`);
      if (g.kind === 'loop' && d.view === '3d') out.push(`${where}groups[${i}] の loop は view: 3d では描けません。view を消すか、loop を消してください`);
      for (const o of box.groups.slice(i + 1)) if ((g.kind === 'loop' || o.kind === 'loop') && !holds(g, o) && !holds(o, g) && g.nodes.some((id) => o.nodes.includes(id))) out.push(`囲み「${g.label || ''}」と「${o.label || ''}」が一部だけ重なっています。片方の nodes に、もう片方の箱を全部入れるか、分けてください`);
    });
    // 名前のない箱は id がそのまま出る。説明 (text) だけを書いたのは、text を箱に出る文字だと思った書き間違い
    const bare = box.nodes.filter((n) => !n.label && n.text && n.kind !== 'start' && n.kind !== 'end').map((n) => n.id);
    if (bare.length) out.push(`${where}nodes に label がない箱があります: ${bare.join(', ')}。このままでは箱に id が出て、text は押すまで見えません。箱に出す短い名前を label に書いてください`);
    box.nodes.forEach((n, i) => { if (n.tone && !n.state) out.push(`${where}nodes[${i}].tone は state と一緒に書いてください`); });
    // 位置は全部に書くか、全部に書かないか
    const placed = box.nodes.filter((n) => n.at);
    if (placed.length && placed.length < box.nodes.length) out.push(`at (位置) は全部の箱に書くか、どれにも書かないでください。ない箱: ${box.nodes.filter((n) => !n.at).map((n) => n.id).join(', ')}`);
    // 囲みは中の箱から大きさが決まる。別の囲みや、囲みの外の箱が間に入ると重なる
    if (placed.length === box.nodes.length) {
      const area = (box.groups || []).map((g) => {
        const ps = box.nodes.filter((n) => g.nodes.includes(n.id)).map((n) => n.at);
        return { g, nodes: g.nodes, x0: Math.min(...ps.map((p) => p[0])) - 0.5, x1: Math.max(...ps.map((p) => p[0])) + 0.5, y0: Math.min(...ps.map((p) => p[1])) - 0.5, y1: Math.max(...ps.map((p) => p[1])) + 0.5 };
      });
      area.forEach((a, i) => {
        for (const b of area.slice(i + 1)) if (!holds(a, b) && !holds(b, a) && a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) out.push(`囲み「${a.g.label || ''}」と「${b.g.label || ''}」が重なります (中の箱の at を離すか、at を全部消して自動で並べる)`);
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
  // 状態の変化が指す箱。始まり・終わりの丸と、立体の図には状態を書く所がない
  const round = new Set(boxes.flatMap(({ box }) => box.nodes.filter((n) => n.kind === 'start' || n.kind === 'end').map((n) => n.id)));
  const states = (list, where) => (list || []).forEach((s, i) => Object.keys(s.set || {}).forEach((id) => {
    if (!ids.has(id)) out.push(`${where}[${i}].set の箱がありません: ${id}`);
    else if (round.has(id)) out.push(`${where}[${i}].set の ${id} は丸 (start / end) なので、状態を出せません`);
  }));
  states(d.steps, 'steps');
  (d.flows || []).forEach((f, i) => states(f.steps, `flows[${i}].steps`));
  if (d.view === '3d' && (boxes.some(({ box }) => box.nodes.some((n) => n.state)) || [d, ...(d.flows || [])].some((f) => (f.steps || []).some((s) => s.set)))) out.push('view: 3d では状態 (state・set) を描けません。view を消してください');
  steps(d.steps, 'steps');
  (d.flows || []).forEach((f, i) => steps(f.steps, `flows[${i}].steps`));
  return out;
}
