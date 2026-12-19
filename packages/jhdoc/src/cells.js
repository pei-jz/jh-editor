// 表のつながったセル。rows の中に印だけを書く: "<" は左のセルと、"^" は上のセルとつながる。
//
// 幅や高さの数ではなく印にしているのは、行や列を足し引きしても、ほかの所を書き換えずに済むため。
// ブラウザ用の束とエディタの両方に入るので、ほかのモジュールを import しない。

export const LEFT = '<', UP = '^';
export const isJoin = (v) => v === LEFT || v === UP;

/**
 * @param {Array<Array>} rows
 * @param {number} width 列の数
 * @returns {{ at: (r, c) => { r, c, rows, cols } | null, errors: string[] }}
 *   at: そのセルが属するまとまり (左上の場所と大きさ)。errors: 四角にならないつながり・端の印
 */
export function spansOf(rows, width) {
  const errors = [], owner = rows.map(() => []), boxes = new Map();
  rows.forEach((row, r) => {
    for (let c = 0; c < width; c++) {
      const v = row[c];
      let o = [r, c];
      if (v === LEFT) { if (c) o = owner[r][c - 1]; else errors.push(`${r + 1} 行目 1 列目の "<" は、左にセルがありません`); }
      if (v === UP) { if (r) o = owner[r - 1][c]; else errors.push(`1 行目 ${c + 1} 列目の "^" は、上にセルがありません`); }
      owner[r][c] = o;
      const k = o.join('.');
      const b = boxes.get(k) || { r: o[0], c: o[1], rows: 1, cols: 1, n: 0 };
      b.rows = Math.max(b.rows, r - b.r + 1);
      b.cols = Math.max(b.cols, c - b.c + 1);
      b.n++;
      boxes.set(k, b);
    }
  });
  for (const b of boxes.values()) {
    if (b.n !== b.rows * b.cols) errors.push(`${b.r + 1} 行目 ${b.c + 1} 列目から始まるつながりが、四角になっていません`);
  }
  return { at: (r, c) => (owner[r] && owner[r][c] ? boxes.get(owner[r][c].join('.')) : null), errors };
}

const copy = (rows) => rows.map((r) => r.slice());

/** 行を足す。つながりの途中に足した行も、つながりに入る */
export function addRow(rows, at, width) {
  const s = spansOf(rows, width), out = copy(rows);
  out.splice(at, 0, Array.from({ length: width }, (_, c) => { const b = at > 0 && at < rows.length ? s.at(at, c) : null; return b && b.r < at ? UP : ''; }));
  return out;
}

/** 行を消す。つながりの始まりの行を消すときは、中身を次の行へ移す */
export function removeRow(rows, at, width) {
  const s = spansOf(rows, width), out = copy(rows);
  for (let c = 0; c < width && at + 1 < rows.length; c++) {
    const b = s.at(at, c);
    if (b && b.r === at && b.rows > 1) out[at + 1][c] = c === b.c ? rows[at][c] : LEFT;
  }
  out.splice(at, 1);
  return out;
}

const flip = (rows, width) => Array.from({ length: width }, (_, c) => rows.map((r) => (r[c] === LEFT ? UP : r[c] === UP ? LEFT : r[c] ?? '')));
/** 列を足す・消す (行と列を入れ替えて、同じことをする) */
export const addColumn = (rows, at, width) => (rows.length ? flip(addRow(flip(rows, width), at, rows.length), rows.length) : []);
export const removeColumn = (rows, at, width) => (rows.length ? flip(removeRow(flip(rows, width), at, rows.length), rows.length) : []);

/** セルを左 ('<') か上 ('^') のセルとつなげる。つなげて四角にならなければ null */
export function joinCells(rows, r, c, dir, width) {
  const s = spansOf(rows, width), b = s.at(r, c);
  if (!b) return null;
  const to = dir === LEFT ? s.at(b.r, b.c - 1) : s.at(b.r - 1, b.c);
  if (!to || (dir === LEFT ? to.r !== b.r || to.rows !== b.rows : to.c !== b.c || to.cols !== b.cols)) return null;
  const out = copy(rows), a = out[to.r][to.c], z = out[b.r][b.c], empty = (v) => v == null || v === '';
  out[to.r][to.c] = empty(z) ? a : empty(a) ? z : `${a}\n${z}`;
  out[b.r][b.c] = dir;
  return out;
}

/** つながりを分ける。中身は左上に残る。つながっていなければ null */
export function splitCells(rows, r, c, width) {
  const b = spansOf(rows, width).at(r, c);
  if (!b || b.rows * b.cols < 2) return null;
  const out = copy(rows);
  for (let y = b.r; y < b.r + b.rows; y++) for (let x = b.c; x < b.c + b.cols; x++) if (y !== b.r || x !== b.c) out[y][x] = '';
  return out;
}
