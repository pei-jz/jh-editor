// 試算 (calc) の式。文字を計算の手順 (後置記法の並び) にする。JS の eval は使わない。
// ブラウザ (runtime/calc.js) には手順だけを渡すので、読む側は式を解釈しない。ほかのモジュールを import しない。

const FUNCS = { min: [1, 9], max: [1, 9], round: [1, 2], ceil: [1, 1], floor: [1, 1], abs: [1, 1], sqrt: [1, 1], if: [3, 3] };
const LEVELS = [['<', '<=', '>', '>=', '==', '!='], ['+', '-'], ['*', '/', '%']];

/** @returns {Array} 手順: 数はそのまま、名前は ['v', 名前]、計算は ['o', 記号]、関数は ['f', 名前, 引数の数] */
export function compile(src) {
  const s = String(src ?? ''), t = [];
  for (const m of s.matchAll(/\s+|(\d+(?:\.\d+)?)|([a-z][a-z0-9_]*)|(<=|>=|==|!=|[-+*/%^(),<>])|([\s\S])/g)) {
    if (m[1]) t.push({ n: Number(m[1]) });
    else if (m[2]) t.push({ v: m[2] });
    else if (m[3]) t.push({ o: m[3] });
    else if (m[4]) throw new Error(`使えない文字です: ${m[4]}`);
  }
  const out = [];
  let i = 0, depth = 0;
  const is = (o) => !!t[i] && t[i].o === o;
  const need = (o) => { if (!is(o)) throw new Error(`${o} がありません`); i++; };
  function value() {
    const x = t[i++];
    if (!x) throw new Error('式が途中で終わっています');
    if (x.n != null) { out.push(x.n); return; }
    if (x.v && is('(')) {
      if (!Object.prototype.hasOwnProperty.call(FUNCS, x.v)) throw new Error(`使えない関数です: ${x.v} (使えるもの: ${Object.keys(FUNCS).join(' ')})`);
      i++;
      let n = 1;
      binary(0);
      while (is(',')) { i++; binary(0); n++; }
      need(')');
      const [lo, hi] = FUNCS[x.v];
      if (n < lo || n > hi) throw new Error(`${x.v} の値の数が違います (${n} 個)`);
      out.push(['f', x.v, n]);
      return;
    }
    if (x.v) { out.push(['v', x.v]); return; }
    if (x.o === '(') { binary(0); need(')'); return; }
    throw new Error(`「${x.o}」の使い方が違います`);
  }
  function unary() {
    if (++depth > 60) throw new Error('式の入れ子が深すぎます');
    if (is('-')) { i++; out.push(0); unary(); out.push(['o', '-']); } else {
      value();
      if (is('^')) { i++; unary(); out.push(['o', '^']); }
    }
    depth--;
  }
  function binary(level) {
    if (++depth > 60) throw new Error('式の入れ子が深すぎます');
    const next = () => (level + 1 < LEVELS.length ? binary(level + 1) : unary());
    next();
    while (t[i] && LEVELS[level].includes(t[i].o)) { const o = t[i++].o; next(); out.push(['o', o]); }
    depth--;
  }
  binary(0);
  if (i < t.length) throw new Error(`「${t[i].o || t[i].v || t[i].n}」の前に記号がありません`);
  return out;
}

export const namesIn = (code) => [...new Set(code.filter((x) => x[0] === 'v').map((x) => x[1]))];

/** 手順を計算する。runtime/calc.js にも同じものがある (束に入らない実行部品のため。test/new-parts.test.js が結果を突き合わせる) */
export function run(code, env) {
  const s = [];
  for (const x of code) {
    if (typeof x === 'number') { s.push(x); continue; }
    if (x[0] === 'v') { s.push(env[x[1]]); continue; }
    if (x[0] === 'o') {
      const b = s.pop(), a = s.pop();
      s.push({ '+': a + b, '-': a - b, '*': a * b, '/': a / b, '%': a % b, '^': a ** b, '<': +(a < b), '<=': +(a <= b), '>': +(a > b), '>=': +(a >= b), '==': +(a === b), '!=': +(a !== b) }[x[1]]);
      continue;
    }
    const v = s.splice(-x[2]), p = 10 ** (v[1] || 0);
    s.push(x[1] === 'if' ? (v[0] ? v[1] : v[2]) : x[1] === 'round' ? Math.round(v[0] * p) / p : Math[x[1]](...v));
  }
  return s[0];
}
