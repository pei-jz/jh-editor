// HTML を組み立てる最小の道具。
//
// 部品の render.js は、ここで作る SafeHtml だけを返せる。
// 文字列をそのまま渡すと必ずエスケープされるので、データに書いた <script> などは HTML にならない。

/** エスケープ済みの HTML 片。この型だけが「HTML として出してよい」印になる */
export class SafeHtml {
  constructor(html) { this.html = html; }
  toString() { return this.html; }
}

export const isSafe = (v) => v instanceof SafeHtml;

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** 内部専用: エスケープ済みと分かっている文字列を SafeHtml にする (部品には渡さない) */
export const trusted = (html) => new SafeHtml(html);

/** <script> の中に置く JSON。</script や <!-- で抜け出せないよう、< > & と行区切り文字を \u で書く */
const LS = new RegExp(String.fromCharCode(0x2028), 'g'); // 行区切り文字 (JSON では書けるが JS の文字列では改行になる)
const PS = new RegExp(String.fromCharCode(0x2029), 'g');
export function scriptJson(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(LS, String.fromCharCode(92) + 'u2028')
    .replace(PS, String.fromCharCode(92) + 'u2029');
}

const VOID = new Set(['br', 'img', 'hr', 'col', 'wbr']);
const TAG_RE = /^[a-z][a-z0-9]*$/;
const ATTR_RE = /^[a-z][a-z0-9-]*$/;
// 部品に作らせない要素と属性。部品の HTML から JS を動かす道をふさぐ
const FORBIDDEN_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form', 'template']);

/** 子の並び (入れ子の配列・null・false を含んでよい) を 1 つの HTML 文字列にする */
export function joinChildren(children) {
  if (children == null || children === false || children === true) return '';
  if (Array.isArray(children)) return children.map(joinChildren).join('');
  if (isSafe(children)) return children.html;
  return escapeHtml(children);
}

function classValue(v) {
  if (Array.isArray(v)) return v.flat(Infinity).filter((c) => c && typeof c === 'string').join(' ');
  return v ? String(v) : '';
}

function checkUrl(name, value) {
  const s = String(value);
  if (name === 'href' && !/^(https?:\/\/|#)/i.test(s)) throw new Error(`使えないリンク先です: ${s}`);
}

/**
 * 要素を作る。
 *   attrs.class  文字列か配列 (偽の値は捨てる)
 *   attrs.field  データのキー名。data-jh-id / data-jh-field を付ける (ctx から blockId を受け取る)
 *   attrs.docField  文書の値の場所 (meta.title など)。data-jh-doc を付ける
 *   on* 属性と style 属性は受け付けない
 */
export function element(tag, attrs, children, { blockId } = {}) {
  if (!TAG_RE.test(tag) || FORBIDDEN_TAGS.has(tag)) throw new Error(`部品から作れない要素です: <${tag}>`);
  let out = '<' + tag;
  const a = attrs || {};
  for (const key of Object.keys(a)) {
    const v = a[key];
    if (v == null || v === false) continue;
    if (key === 'docField') {
      // 文書の値 (meta など) の場所。エディタはこれを手がかりに set-doc で直す
      out += ` data-jh-doc="${escapeHtml(v)}"`;
      continue;
    }
    if (key === 'field') {
      if (blockId) out += ` data-jh-id="${escapeHtml(blockId)}"`;
      out += ` data-jh-field="${escapeHtml(v)}"`;
      continue;
    }
    if (!ATTR_RE.test(key) || key.startsWith('on') || key === 'style' || key === 'srcdoc') {
      throw new Error(`部品から付けられない属性です: ${key}`);
    }
    if (key === 'class') {
      const c = classValue(v);
      if (c) out += ` class="${escapeHtml(c)}"`;
      continue;
    }
    checkUrl(key, v);
    out += v === true ? ` ${key}` : ` ${key}="${escapeHtml(v)}"`;
  }
  out += '>';
  if (VOID.has(tag)) return new SafeHtml(out);
  return new SafeHtml(out + joinChildren(children) + `</${tag}>`);
}
