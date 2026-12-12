// er-diagram 部品: データの中の参照 (表・列) を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const out = [];
  const tables = new Map();
  for (const t of d.tables) {
    if (tables.has(t.name)) out.push(`表の名前が重複しています: ${t.name}`);
    tables.set(t.name, new Set(t.columns.map((c) => (typeof c === 'string' ? c.trim().split(/\s+/)[0] : c.name))));
  }
  (d.relations || []).forEach((r, i) => {
    for (const k of ['from', 'to']) {
      const at = r[k].lastIndexOf('.'), t = r[k].slice(0, at), c = r[k].slice(at + 1);
      if (!tables.has(t)) out.push(`relations[${i}].${k} の表がありません: ${r[k]} (「表.列」の形で書く)`);
      else if (!tables.get(t).has(c)) out.push(`relations[${i}].${k} の列がありません: ${r[k]}`);
    }
  });
  (d.steps || []).forEach((s, i) => [].concat(s.on ?? []).forEach((t) => { if (!tables.has(t)) out.push(`steps[${i}].on の表がありません: ${t}`); }));
  return out;
}
