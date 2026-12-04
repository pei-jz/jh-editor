// 文書の木と、部品のスキーマをたどる道具 (検証・番号・描画で共有する)

/**
 * 文書の中のブロックを順にたどる (children と、部品が宣言したスロット)。
 * @param {(block, info: { path, depth, parent }) => void} fn
 */
export function walkBlocks(doc, catalog, fn) {
  const visit = (list, base, depth, parent) => {
    if (!Array.isArray(list)) return;
    list.forEach((b, i) => {
      const p = `${base}/${i}`;
      if (!b || typeof b !== 'object' || Array.isArray(b)) return;
      fn(b, { path: p, depth, parent });
      visit(b.children, `${p}/children`, depth + 1, b);
      const part = catalog.parts.get(b.part);
      for (const slot of part?.slots || []) visit(b[slot], `${p}/${slot}`, depth + 1, b);
    });
  };
  visit(doc.body, '/body', 0, null);
}

/**
 * 部品のスキーマに沿ってデータをたどり、印 (x-jh-format / x-jh-asset / x-jh-id) の付いた文字列を探す。
 * @param {(value: string, schema: object, pointer: string) => void} cb
 */
export function eachMarked(schema, value, root, test, cb, pointer = '', depth = 0) {
  if (!schema || depth > 60) return;
  if (schema.$ref && schema.$ref.startsWith('#/')) {
    const target = schema.$ref.slice(2).split('/').reduce((o, k) => (o ? o[k] : undefined), root);
    eachMarked(target, value, root, test, cb, pointer, depth + 1);
    return;
  }
  if (typeof value === 'string' && test(schema)) cb(value, schema, pointer);
  const alts = [...(schema.anyOf || []), ...(schema.oneOf || [])];
  // anyOf の枝は、値の形に合うものだけをたどる (同じ文字列を 2 回数えないため)
  for (const alt of alts) {
    const t = alt.$ref ? null : alt.type;
    if (t === 'string' && typeof value !== 'string') continue;
    if (t === 'object' && (typeof value !== 'object' || value === null || Array.isArray(value))) continue;
    if (t === 'array' && !Array.isArray(value)) continue;
    if (t && !['string', 'object', 'array'].includes(t)) continue;
    eachMarked(alt, value, root, test, cb, pointer, depth + 1);
    break;
  }
  if (Array.isArray(value) && schema.items) value.forEach((v, i) => eachMarked(schema.items, v, root, test, cb, `${pointer}/${i}`, depth + 1));
  else if (value && typeof value === 'object' && !Array.isArray(value) && schema.properties) {
    for (const [k, v] of Object.entries(value)) eachMarked(schema.properties[k], v, root, test, cb, `${pointer}/${k}`, depth + 1);
  }
}
