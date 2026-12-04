// diagram 部品: データの中の参照 (id) を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const out = [];
  const ids = new Set();
  const tables = new Map();
  const colName = (c) => (typeof c === 'string' ? c.trim().split(/\s+/)[0] : c && c.name);
  const nodesOf = (g) => {
    for (const n of g.nodes || []) {
      if (ids.has(n.id)) out.push(`ノードの id が重複しています: ${n.id}`);
      ids.add(n.id);
      if (n.kind === 'table') tables.set(n.id, new Set((n.columns || []).map(colName)));
      if (n.children) nodesOf(n.children);
    }
  };
  nodesOf(d);
  const edges = new Set();
  const edgesOf = (g) => {
    for (const e of g.edges || []) {
      for (const k of ['from', 'to']) if (!ids.has(e[k])) out.push(`矢印の ${k} のノードがありません: ${e[k]}`);
      edges.add(e.from + '->' + e.to);
    }
    for (const r of g.relations || []) {
      for (const k of ['from', 'to']) {
        const s = String(r[k]);
        const dot = s.lastIndexOf('.');
        const t = s.slice(0, dot), c = s.slice(dot + 1);
        if (!tables.has(t)) out.push(`関連の ${k} のテーブルがありません: ${s}`);
        else if (!tables.get(t).has(c)) out.push(`関連の ${k} の列がありません: ${s}`);
      }
    }
    for (const gr of g.groups || []) for (const id of gr.nodes || []) if (!ids.has(id)) out.push(`groups のノードがありません: ${id}`);
    for (const n of g.nodes || []) if (n.children) edgesOf(n.children);
  };
  edgesOf(d);
  const flows = new Set();
  for (const f of d.flows || []) {
    flows.add(f.id);
    const ps = f.path.map((p) => (typeof p === 'string' ? p : p.id));
    ps.forEach((p) => { if (!ids.has(p)) out.push(`flows ${f.id} の path のノードがありません: ${p}`); });
    for (let i = 1; i < ps.length; i++) {
      if (!edges.has(ps[i - 1] + '->' + ps[i]) && !edges.has(ps[i] + '->' + ps[i - 1])) out.push(`flows ${f.id} の ${ps[i - 1]} と ${ps[i]} の間に矢印がありません`);
    }
  }
  (d.steps || []).forEach((st, i) => {
    const where = `steps[${i}]`;
    for (const id of st.focus || []) if (!ids.has(id)) out.push(`${where}.focus のノードがありません: ${id}`);
    for (const k of ['zoom', 'select', 'state']) if (st[k] != null && !ids.has(st[k])) out.push(`${where}.${k} のノードがありません: ${st[k]}`);
    if (st.at != null && st.at !== '' && !ids.has(st.at)) out.push(`${where}.at のノードがありません: ${st.at}`);
    if (typeof st.flow === 'string' && !flows.has(st.flow)) out.push(`${where}.flow の流れがありません: ${st.flow}`);
    if (Array.isArray(st.flow)) {
      for (const key of st.flow) {
        const [a, z] = String(key).split('->');
        if (!ids.has(a) || !ids.has(z)) out.push(`${where}.flow の矢印の端のノードがありません: ${key}`);
      }
    }
  });
  return out;
}
