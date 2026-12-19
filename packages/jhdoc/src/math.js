// 数式 (LaTeX の書き方の一部) → MathML。
//
// MathML はブラウザが描くので、フォントや JS を HTML に入れずに済む (1 ファイルのまま軽い)。
// 書けるのは、資料でよく使う範囲だけ。知らない命令は誤りにして、黙って崩れた式を出さない。
// ブラウザ用の束に入るので、html.js のほかは import しない。同じ入力からは必ず同じ文字列を返す。
import { element } from './html.js';

const SYMBOLS = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν',
  xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', infty: '∞', partial: '∂', nabla: '∇', emptyset: '∅', ell: 'ℓ', hbar: 'ℏ', degree: '°',
};
const OPERATORS = {
  times: '×', cdot: '⋅', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', equiv: '≡', sim: '∼', propto: '∝', ll: '≪', gg: '≫',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', mapsto: '↦', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', setminus: '∖',
  land: '∧', lor: '∨', neg: '¬', forall: '∀', exists: '∃', cdots: '⋯', ldots: '…', dots: '…', mid: '|', parallel: '∥', perp: '⟂', circ: '∘', ast: '∗', prime: '′', angle: '∠', therefore: '∴', because: '∵',
};
/** 上下に範囲を置く大きい記号 (∫ は横に置く) */
const BIG = { sum: '∑', prod: '∏', bigcup: '⋃', bigcap: '⋂' };
const INTEGRALS = { int: '∫', iint: '∬', oint: '∮' };
const FUNCTIONS = ['sin', 'cos', 'tan', 'log', 'ln', 'exp', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'arg', 'argmax', 'argmin', 'mod', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh'];
const LIMITS = new Set(['lim', 'max', 'min', 'sup', 'inf', 'argmax', 'argmin']);
const ACCENTS = { hat: '^', bar: '¯', overline: '¯', vec: '→', dot: '˙', ddot: '¨', tilde: '~' };
const SPACES = { ',': '.17em', ':': '.22em', ';': '.28em', '!': '-.17em', ' ': '.33em', quad: '1em', qquad: '2em' };
const BRACKETS = { '(': '(', ')': ')', '[': '[', ']': ']', '|': '|', '.': '', '\\{': '{', '\\}': '}', '\\langle': '⟨', '\\rangle': '⟩', '\\lfloor': '⌊', '\\rfloor': '⌋', '\\lceil': '⌈', '\\rceil': '⌉', '\\|': '‖' };
const ENVS = { matrix: ['', ''], pmatrix: ['(', ')'], bmatrix: ['[', ']'], vmatrix: ['|', '|'], cases: ['{', ''], aligned: ['', ''] };
const MAX = 2000, DEPTH = 40;

function tokens(src) {
  const out = [];
  const re = /\\([a-zA-Z]+)\s*|\\(.)|(\d+(?:\.\d+)?)|\s+|([\s\S])/gu;
  for (const m of src.matchAll(re)) {
    if (m[1]) out.push({ k: 'cmd', v: m[1], at: m.index, raw: m[0] });
    else if (m[2] != null) out.push({ k: m[2] === '\\' ? 'row' : 'esc', v: m[2], at: m.index, raw: m[0] });
    else if (m[3]) out.push({ k: 'num', v: m[3], at: m.index, raw: m[0] });
    else if (m[4]) out.push({ k: 'ch', v: m[4], at: m.index, raw: m[0] });
  }
  return out;
}

const el = (tag, children, attrs = {}) => element(tag, attrs, children);
const mo = (v, attrs) => el('mo', v, attrs);

/**
 * @param {string} src LaTeX の書き方の式
 * @param {{ block?: boolean }} [opts] block: 1 行を使って大きく書く
 * @returns {import('./html.js').SafeHtml}
 * @throws {Error} 書き方の誤り・知らない命令
 */
export function mathToHtml(src, { block = false } = {}) {
  const text = String(src ?? '').trim();
  if (text.length > MAX) throw new Error(`式が長すぎます (${text.length} 文字、上限 ${MAX} 文字)`);
  const list = tokens(text);
  let i = 0, depth = 0;
  const peek = () => list[i];
  const is = (k, v) => list[i] && list[i].k === k && list[i].v === v;
  const need = (v) => { if (!is('ch', v)) throw new Error(`式の ${v} がありません${list[i] ? ` (「${list[i].raw.trim()}」の前)` : ' (式の終わり)'}`); i++; };

  /** { ... } の中か、記号 1 つ */
  function group() {
    if (!peek()) throw new Error('式が途中で終わっています');
    if (!is('ch', '{')) return atom().node;
    i++;
    const r = row((t) => t.k === 'ch' && t.v === '}');
    need('}');
    return r;
  }
  /** { } の中の文字をそのまま */
  function rawGroup() {
    need('{');
    const from = peek() ? peek().at : text.length;
    let d = 1, end = text.length;
    while (i < list.length) {
      const t = list[i++];
      if (t.k === 'ch' && t.v === '{') d++;
      if (t.k === 'ch' && t.v === '}' && --d === 0) { end = t.at; return text.slice(from, end); }
    }
    throw new Error('式の } がありません');
  }
  function bracket() {
    const t = list[i++];
    const key = t ? (t.k === 'ch' ? t.v : `\\${t.v}`) : '';
    if (!(key in BRACKETS)) throw new Error(`\\left・\\right の後ろには括弧を書いてください${t ? `: ${t.raw.trim()}` : ''}`);
    return BRACKETS[key];
  }
  function table(name) {
    const env = ENVS[name];
    if (!env) throw new Error(`使えない環境です: ${name} (使えるもの: ${Object.keys(ENVS).join(' ')})`);
    const rows = [[]];
    const stop = (t) => (t.k === 'ch' && t.v === '&') || t.k === 'row' || (t.k === 'cmd' && t.v === 'end');
    for (;;) {
      rows[rows.length - 1].push(row(stop));
      const t = list[i++];
      if (!t) throw new Error(`\\end{${name}} がありません`);
      if (t.k === 'row') rows.push([]);
      else if (t.k === 'cmd') { const end = rawGroup(); if (end !== name) throw new Error(`\\begin{${name}} と \\end{${end}} が合いません`); break; }
    }
    if (rows.length > 1 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0].html === '<mrow></mrow>') rows.pop();
    const body = el('mtable', rows.map((r) => el('mtr', r.map((c, n) => el('mtd', c, name === 'aligned' ? { class: n % 2 ? 'is-left' : 'is-right' } : name === 'cases' ? { class: 'is-left' } : {})))), name === 'aligned' ? { displaystyle: 'true' } : {});
    return env[0] || env[1] ? el('mrow', [env[0] && mo(env[0], { stretchy: 'true' }), body, env[1] && mo(env[1], { stretchy: 'true' })]) : body;
  }
  function command(name) {
    if (name in SYMBOLS) return { node: el('mi', SYMBOLS[name]) };
    if (name in OPERATORS) return { node: mo(OPERATORS[name]) };
    if (name in BIG) return { node: mo(BIG[name]), limits: block };
    if (name in INTEGRALS) return { node: mo(INTEGRALS[name]) };
    if (FUNCTIONS.includes(name)) return { node: el('mi', name.replace(/^arg(?=m)/, 'arg ')), limits: LIMITS.has(name), fn: true };
    if (name in SPACES) return { node: el('mspace', null, { width: SPACES[name] }) };
    if (name in ACCENTS) return { node: el('mover', [group(), mo(ACCENTS[name], { stretchy: name === 'overline' ? 'true' : 'false' })], { accent: 'true' }) };
    switch (name) {
      case 'frac': case 'dfrac': case 'tfrac': return { node: el('mfrac', [group(), group()]) };
      case 'binom': return { node: el('mrow', [mo('('), el('mfrac', [group(), group()], { linethickness: '0' }), mo(')')]) };
      case 'sqrt': {
        if (!is('ch', '[')) return { node: el('msqrt', group()) };
        i++;
        const n = row((t) => t.k === 'ch' && t.v === ']');
        need(']');
        return { node: el('mroot', [group(), n]) };
      }
      case 'text': case 'mathrm': case 'operatorname': return { node: name === 'text' ? el('mtext', rawGroup()) : el('mi', rawGroup(), { mathvariant: 'normal' }) };
      case 'mathbf': return { node: el('mi', rawGroup(), { class: 'is-bold', mathvariant: 'normal' }) };
      case 'left': {
        const a = bracket();
        const inner = row((t) => t.k === 'cmd' && t.v === 'right');
        if (!is('cmd', 'right')) throw new Error('\\left に合う \\right がありません');
        i++;
        const z = bracket();
        return { node: el('mrow', [a && mo(a, { stretchy: 'true' }), inner, z && mo(z, { stretchy: 'true' })]) };
      }
      case 'begin': return { node: table(rawGroup()) };
      default: throw new Error(`使えない命令です: \\${name}`);
    }
  }
  function atom() {
    const t = list[i++];
    if (!t) throw new Error('式が途中で終わっています');
    if (++depth > DEPTH) throw new Error('式の入れ子が深すぎます');
    try {
      if (t.k === 'num') return { node: el('mn', t.v) };
      if (t.k === 'cmd') return command(t.v);
      if (t.k === 'esc') {
        if (t.v in SPACES) return { node: el('mspace', null, { width: SPACES[t.v] }) };
        if (t.v === '|') return { node: mo('‖') };
        if ('{}%$#&_'.includes(t.v)) return { node: mo(t.v) };
        throw new Error(`使えない命令です: \\${t.v}`);
      }
      if (t.k === 'row') throw new Error('改行 (\\\\) は、\\begin{aligned} などの中だけで使えます');
      if (t.v === '{') { i--; return { node: group() }; }
      if ('}^_&'.includes(t.v)) throw new Error(`式の「${t.v}」の使い方が違います`);
      if (/[a-zA-Zα-ωΑ-Ω]/.test(t.v)) return { node: el('mi', t.v) };
      if (/[+\-*/=<>()[\]|,.;:!'?×÷±≤≥≠≈→∞]/.test(t.v)) return { node: mo(t.v === '-' ? '−' : t.v === "'" ? '′' : t.v, '()[]|'.includes(t.v) ? { stretchy: 'false' } : {}) };
      return { node: el('mtext', t.v) };
    } finally { depth--; }
  }
  /** 記号と、その上付き・下付き */
  function scripted() {
    const a = atom();
    let sub = null, sup = null;
    while (is('ch', '^') || is('ch', '_')) {
      const up = list[i++].v === '^';
      if (up ? sup : sub) throw new Error(`${up ? '上付き (^)' : '下付き (_)'} が 2 つ続いています`);
      if (up) sup = group(); else sub = group();
    }
    let node = a.node;
    if (sub && sup) node = el(a.limits ? 'munderover' : 'msubsup', [a.node, sub, sup]);
    else if (sub) node = el(a.limits ? 'munder' : 'msub', [a.node, sub]);
    else if (sup) node = el(a.limits ? 'mover' : 'msup', [a.node, sup]);
    return a.fn && peek() && !is('ch', '(') ? [node, el('mspace', null, { width: '.17em' })] : node;
  }
  function row(stop) {
    const out = [];
    while (i < list.length && !(stop && stop(list[i]))) out.push(scripted());
    return el('mrow', out);
  }

  if (!text) throw new Error('式が空です');
  const body = row(null);
  return el('math', body, { xmlns: 'http://www.w3.org/1998/Math/MathML', class: block ? 'jh-math is-block' : 'jh-math', display: block ? 'block' : 'inline' });
}

/** 式の誤り。なければ null */
export function mathError(src, opts) {
  try { mathToHtml(src, opts); return null; } catch (e) { return e.message; }
}
