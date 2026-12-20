// インライン記法 (仕様 9 章)。Markdown の小さな部分集合と、役割の指定だけを HTML にする。
//
//   **太字**  *斜体*  ***両方***  `code`  [文字](https://...)  [文字](#id)  [](#id)  [文字]{.accent}  改行
//   [文字](other.html) [文字](other.html#id)   同じフォルダ (または下・上のフォルダ) の別の資料へのリンク
//   ~~取り消し線~~   ^[注や出典の文] (番号が付き、文の終わりに並ぶ)   [\\frac{a}{b}]{.math} (数式。LaTeX の書き方の一部)
//   {{name}}   文書の変数 (vars 部品で宣言したもの)。読む人が入れた値に置き換わる
//
// それ以外の文字はすべてエスケープする。<b> と書いても太字にはならず、文字のまま出る。
// \ を前に置くと記法の文字をそのまま書ける (\* \` \[ \] \\)。
import { escapeHtml } from './html.js';
import { mathToHtml, mathError } from './math.js';

export const ROLES = ['accent', 'accent-2', 'accent-3', 'muted', 'danger', 'success', 'kbd', 'badge'];
/** 状態の印: 済み・対応中・注意・未達・未着手。色のほかに形でも見分けられる (見た目は runtime/jhdoc.css) */
export const MARKS = ['ok', 'doing', 'warn', 'ng', 'todo'];
const ESCAPABLE = '\\*`[]{}()_~^<';

/**
 * 記法を解析して部分の並びにする。HTML にする前の形なので、検証 (参照の検査) にも使う。
 * @returns {Array<object>} { t: 'text'|'br'|'strong'|'em'|'strike'|'code'|'link'|'ref'|'role'|'note'|'math', ... }
 */
export function parseInline(src) {
  const s = String(src ?? '');
  const out = [];
  let buf = '';
  const flush = () => { if (buf) { out.push({ t: 'text', v: buf }); buf = ''; } };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length && ESCAPABLE.includes(s[i + 1])) { buf += s[i + 1]; i += 2; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { flush(); out.push({ t: 'br' }); i++; continue; }
    if (c === '`') {
      const end = s.indexOf('`', i + 1);
      if (end > i + 1 && !s.slice(i + 1, end).includes('\n')) { flush(); out.push({ t: 'code', v: s.slice(i + 1, end) }); i = end + 1; continue; }
    }
    if (c === '*' && s[i + 1] === '*') {
      const end = findClose(s, i + 2, '**');
      if (end > i + 2) { flush(); out.push({ t: 'strong', c: parseInline(s.slice(i + 2, end)) }); i = end + 2; continue; }
    }
    if (c === '*' && s[i + 1] !== '*' && s[i + 1] !== ' ') {
      const end = findClose(s, i + 1, '*');
      if (end > i + 1) { flush(); out.push({ t: 'em', c: parseInline(s.slice(i + 1, end)) }); i = end + 1; continue; }
    }
    if (c === '~' && s[i + 1] === '~') {
      const end = findClose(s, i + 2, '~~');
      if (end > i + 2) { flush(); out.push({ t: 'strike', c: parseInline(s.slice(i + 2, end)) }); i = end + 2; continue; }
    }
    if (c === '^' && s[i + 1] === '[') {
      const end = closeBracket(s, i + 1);
      if (end > i + 2) { flush(); out.push({ t: 'note', c: parseInline(s.slice(i + 2, end)) }); i = end + 1; continue; }
    }
    if (c === '[') {
      const m = matchBracket(s, i);
      if (m) { flush(); out.push(m.node); i = m.end; continue; }
    }
    if (c === '{' && s[i + 1] === '{') {
      const m = /^\{\{([a-z][a-z0-9_-]{0,39})\}\}/.exec(s.slice(i));
      if (m) { flush(); out.push({ t: 'var', name: m[1] }); i += m[0].length; continue; }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

/** 閉じの記号を探す (エスケープと `code` の中は飛ばす。改行はまたがない) */
function findClose(s, from, mark) {
  for (let j = from; j < s.length; j++) {
    const c = s[j];
    if (c === '\n') return -1;
    if (c === '\\') { j++; continue; }
    if (c === '`') { const e = s.indexOf('`', j + 1); if (e > 0) { j = e; continue; } }
    if (s.startsWith(mark, j)) {
      const three = s.startsWith('***', j) && s[j + 3] !== '*';
      // 斜体の終わりの ***: 中の太字を閉じるものでなければ、初めの * が終わり (*斜体***太字**)
      if (mark === '*' && three && !endsIn(s, from, j + 2, 'strong')) return j;
      if (mark === '*' && s[j + 1] === '*') { j++; continue; } // ** の中の * ではない
      // 太字の終わりの ***: 中で斜体が開いたままなら、初めの * はその終わり (***両方***・**太字 *斜体***)
      return mark === '**' && three && endsIn(s, from, j + 1, 'em') ? j + 1 : j;
    }
  }
  return -1;
}

/** from から to までを読むと、最後が t (em / strong) で終わるか */
function endsIn(s, from, to, t) { return parseInline(s.slice(from, to)).at(-1)?.t === t; }

/** i の [ に合う ] の位置。なければ -1 (改行はまたがない) */
function closeBracket(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '\n') return -1;
    if (c === '\\') { j++; continue; }
    if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) return j; }
  }
  return -1;
}

/** [文字](url) / [文字]{.role} を読む。読めなければ null (ただの文字として扱う) */
function matchBracket(s, i) {
  const j = closeBracket(s, i);
  if (j < 0) return null;
  const label = s.slice(i + 1, j);
  const after = s[j + 1];
  if (after === '(') {
    const close = s.indexOf(')', j + 2);
    if (close < 0) return null;
    const url = s.slice(j + 2, close).trim();
    if (url.startsWith('#')) {
      const id = url.slice(1);
      if (!label) return { node: { t: 'ref', id }, end: close + 1 };
      return { node: { t: 'link', href: url, id, c: parseInline(label) }, end: close + 1 };
    }
    if (/^https?:\/\/[^\s"'<>]+$/i.test(url) && label) return { node: { t: 'link', href: url, c: parseInline(label) }, end: close + 1 };
    if (isDocLink(url) && label) return { node: { t: 'link', href: url, file: true, c: parseInline(label) }, end: close + 1 };
    return null; // 使えないリンク先 (javascript: など) は文字のまま出す
  }
  if (after === '{') {
    const close = s.indexOf('}', j + 2);
    if (close < 0) return null;
    const m = /^\.([a-z0-9-]+)$/.exec(s.slice(j + 2, close).trim());
    if (m && m[1] === 'math' && label) return { node: { t: 'math', v: label }, end: close + 1 };
    if (m && (ROLES.includes(m[1]) || MARKS.includes(m[1])) && label) return { node: { t: 'role', role: m[1], c: parseInline(label) }, end: close + 1 };
    return null;
  }
  return null;
}

/**
 * 別の資料へのリンクか。相対パスの .html / .htm だけを許す (#id を付けてもよい)。
 * スキーム (javascript: など)・絶対パス・\\ は許さない
 */
export function isDocLink(url) {
  return /^(?:\.{1,2}\/)*(?:[\w.\u3000-\u9fff\uff00-\uffef-]+\/)*[\w.\u3000-\u9fff\uff00-\uffef-]+\.html?(?:#[\w-]+)?$/i.test(url) && !/^\.+$/.test(url);
}

/** 解析結果からブロック id への参照を集める (検証用) */
export function collectRefs(nodes, acc = []) {
  for (const n of nodes) {
    if (n.t === 'ref') acc.push({ id: n.id, empty: true });
    else if (n.t === 'link' && n.id != null) acc.push({ id: n.id, empty: false });
    if (n.c) collectRefs(n.c, acc);
  }
  return acc;
}

/** 数式の誤りを集める (検証用) */
export function mathErrors(nodes, acc = []) {
  for (const n of nodes) {
    if (n.t === 'math') { const e = mathError(n.v); if (e) acc.push(e); }
    if (n.c) mathErrors(n.c, acc);
  }
  return acc;
}

/**
 * HTML にする。
 * @param {(id: string) => string|null} refLabel 番号の参照 ([](#id)) を「図 3」などに置き換える関数
 * @param {(name: string) => string|null} [vars] 変数の既定値 (読む人が値を入れる前に見せるもの)
 * @param {(html: string) => string} [note] 注を受け取り、番号の印の HTML を返す関数。なければ注は (かっこ) でその場に書く
 */
export function inlineToHtml(src, refLabel = () => null, vars = null, note = null) {
  const walk = (nodes) => nodes.map((n) => {
    switch (n.t) {
      case 'text': return escapeHtml(n.v);
      case 'br': return '<br>';
      case 'code': return `<code>${escapeHtml(n.v)}</code>`;
      case 'strong': return `<strong>${walk(n.c)}</strong>`;
      case 'em': return `<em>${walk(n.c)}</em>`;
      case 'strike': return `<s>${walk(n.c)}</s>`;
      case 'note': return note ? note(walk(n.c)) : `<span class="muted">(${walk(n.c)})</span>`;
      case 'math': try { return mathToHtml(n.v).html; } catch (e) { return `<code>${escapeHtml(n.v)}</code>`; }
      case 'role': if (MARKS.includes(n.role)) return `<span class="jh-mark is-${n.role}">${walk(n.c)}</span>`;
        return `<span class="${n.role}">${walk(n.c)}</span>`;
      case 'link': {
        const internal = n.href.startsWith('#');
        const attrs = internal ? ' class="jh-ref"' : n.file ? ' class="jh-doclink"' : ' rel="noopener noreferrer" target="_blank"';
        return `<a href="${escapeHtml(n.href)}"${attrs}>${walk(n.c)}</a>`;
      }
      case 'var': {
        const v = vars ? vars(n.name) : null;
        return `<span class="jh-var" data-var="${escapeHtml(n.name)}">${escapeHtml(v ?? '{{' + n.name + '}}')}</span>`;
      }
      case 'ref': {
        const label = refLabel(n.id);
        return `<a href="#${escapeHtml(n.id)}" class="jh-ref">${escapeHtml(label ?? '#' + n.id)}</a>`;
      }
      default: return '';
    }
  }).join('');
  return walk(parseInline(String(src ?? '').replace(/\s+$/, ''))); // 末尾の改行 (YAML の | の最後) は <br> にしない
}
