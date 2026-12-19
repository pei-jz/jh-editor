// table 部品: つながったセルの印 ("<" 左と・"^" 上と) が正しいかを調べる
import { spansOf, UP } from '../../../src/cells.js';

export default function check(d) {
  const width = Math.max(1, d.columns ? d.columns.length : 0, ...d.rows.map((r) => r.length));
  const out = d.rows.some((r) => r.some((v) => v === '<' || v === UP)) ? spansOf(d.rows, width).errors : [];
  const labels = (d.columns || []).map((c) => (typeof c === 'string' ? c : c.label));
  if (labels[0] === '<') out.push('最初の列の名前の "<" は、左に列がありません');
  if (labels.includes(UP)) out.push('列の名前に "^" は使えません (上に行がありません)');
  return out;
}
