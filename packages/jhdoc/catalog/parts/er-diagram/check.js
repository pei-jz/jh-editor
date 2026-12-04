// er-diagram 部品: データの中の参照 (id) を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const out = [];
  const tables = new Map();
  const colName = (c) => (typeof c === 'string' ? c.trim().split(/\s+/)[0] : c.name);
  for (const t of d.tables) {
    if (tables.has(t.name)) out.push(`テーブル名が重複しています: ${t.name}`);
    tables.set(t.name, new Set(t.columns.map(colName)));
  }
  for (const r of d.relations || []) {
    for (const k of ['from', 'to']) {
      const s = String(r[k]);
      const dot = s.lastIndexOf('.');
      const t = s.slice(0, dot), c = s.slice(dot + 1);
      if (!tables.has(t)) out.push(`関連の ${k} のテーブルがありません: ${s}`);
      else if (!tables.get(t).has(c)) out.push(`関連の ${k} の列がありません: ${s}`);
    }
  }
  (d.steps || []).forEach((st, i) => { for (const t of st.show || []) if (!tables.has(t)) out.push(`steps[${i}].show のテーブルがありません: ${t}`); });
  return out;
}
