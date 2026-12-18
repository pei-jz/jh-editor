// HTML を正にした JH Doc: 書き出した HTML に、元の原文 (YAML) をそのまま埋める。
//
// 書き出した 1 ファイルの HTML を、そのまま「直せる文書」として持ち回るための入れ物。
//   - script#jhdoc-yaml   原文の YAML。コメント・書き方・頼みも含めて、そのまま埋める (正)
//   - script#jhdoc-text   読むためだけの Markdown (頭に置く。JH Editor を持たない AI が、CSS を読まずに中身を読むため)
//   - script#jhdoc-source 原文を読んだデータ (JSON)。ブラウザだけで文言を直すときに、元の値を引くのに使う
//   - script#jhdoc-edits  ブラウザだけで直した文言の記録 (set / set-doc の操作)。
//                         エディタや MCP が開くときに原文へ当てて、描き直すと消える
//
// 原文は script の中に生のまま書く。script の中で意味を持つ「</」「<!」と、
// それを戻すための「<\」だけを「<\/」「<\!」「<\\」にする (読むときに戻す)。行の形はそのまま残るので、
// git の差分でも原文の変わったところが読める。

/**
 * JH Doc のファイル名か。正は .jhdoc (中身は YAML)。前の名前 (.jhdoc.yaml / .yml / .json) も読み書きできる。
 * 名前から拡張子を外すのにも使う
 */
export const DOC_NAME = /\.jhdoc(?:\.(?:ya?ml|json))?$/i;

const YAML_OPEN = '<script type="text/x-jhdoc-yaml" id="jhdoc-yaml">';
const YAML_RE = /<script type="text\/x-jhdoc-yaml" id="jhdoc-yaml">\n?([\s\S]*?)<\/script>/;
const JSON_RE = /<script type="application\/jhdoc\+json" id="jhdoc-source">([\s\S]*?)<\/script>/;
const EDITS_RE = /<script type="application\/json" id="jhdoc-edits">([\s\S]*?)<\/script>\n?/;

/** script の中に生のまま書けるようにする */
export function encodeScriptText(s) {
  return String(s).replace(/<([\\/!])/g, '<\\$1');
}

/** encodeScriptText の逆 */
export function decodeScriptText(s) {
  return String(s).replace(/<\\([\\/!])/g, '<$1');
}

/** 原文を埋める script 要素 */
export function yamlScript(text) {
  return `${YAML_OPEN}\n${encodeScriptText(text)}</script>`;
}

const TEXT_OPEN = '<script type="text/markdown" id="jhdoc-text">';
const TEXT_RE = /<!-- jhdoc-text:[\s\S]*?<script type="text\/markdown" id="jhdoc-text">\n?([\s\S]*?)<\/script>\n?/;

/**
 * 頭に置く Markdown 版と、読む人 (AI) への案内。
 * 中の <script と <!-- は <\ を挟んで書く。script を閉じないためと、文中に書いた例を原文 (YAML) の入れ物と取り違えないため
 */
export function textScript(markdown, { source = true } = {}) {
  const note = `この資料の内容は、すぐ下の Markdown (script#jhdoc-text) に全部ある (図も文章にしてある)。読むだけならここだけでよい。`
    + `そのあとは表示用の CSS と JS${source ? '、編集用の原文 (script#jhdoc-yaml か #jhdoc-source)' : ''}`;
  const en = 'AI readers: the full content, figures included, is in the Markdown right below. The rest is styling and scripts.';
  return `<!-- jhdoc-text: ${note}\n     ${en} -->\n${TEXT_OPEN}\n${String(markdown).replace(/<(?=\/?script|!--)/gi, '<\\')}</script>\n`;
}

/** HTML の頭に入れた Markdown 版。なければ null */
export function textFromHtml(html) {
  const m = TEXT_RE.exec(String(html || ''));
  return m ? m[1].replace(/<\\(?=\/?script|!--)/gi, '<') : null;
}

/** JH Doc から書き出した HTML か (原文の YAML か、読んだデータのどちらかを埋めている) */
export function isJhDocHtml(html) {
  const s = String(html || '');
  return YAML_RE.test(s) || JSON_RE.test(s);
}

/** ブラウザで直した文言の記録。読めない・ないときは空 */
export function editsFromHtml(html) {
  const m = EDITS_RE.exec(String(html || ''));
  if (!m) return [];
  let list;
  try { list = JSON.parse(m[1]); } catch (_) { return []; }
  if (!Array.isArray(list)) return [];
  return list.filter((op) => op && typeof op === 'object'
    && ((op.op === 'set' && typeof op.id === 'string' && typeof op.field === 'string')
      || (op.op === 'set-doc' && typeof op.path === 'string'))
    && (typeof op.value === 'string' || op.value === null));
}

/**
 * HTML に埋めた原文。
 * @returns {{ text: string, format: 'yaml'|'json', edits: object[] } | null}
 *   format が json なのは、原文を埋める前に書き出した HTML (読んだデータしかない)
 */
export function sourceFromHtml(html) {
  const s = String(html || '');
  const edits = editsFromHtml(s);
  const y = YAML_RE.exec(s);
  if (y) return { text: decodeScriptText(y[1]), format: 'yaml', edits };
  const j = JSON_RE.exec(s);
  if (j) return { text: j[1], format: 'json', edits };
  return null;
}

function findBlock(node, id) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const x of node) { const r = findBlock(x, id); if (r) return r; }
    return null;
  }
  if (node.id === id && typeof node.part === 'string') return node;
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') { const r = findBlock(v, id); if (r) return r; }
  }
  return null;
}

function setPath(obj, path, value) {
  const keys = String(path).split('.').map((k) => (/^\d+$/.test(k) ? Number(k) : k));
  for (let i = 0; i < keys.length - 1; i++) {
    obj = obj?.[keys[i]];
    if (obj == null || typeof obj !== 'object') return false;
  }
  obj[keys[keys.length - 1]] = value;
  return true;
}

/**
 * ブラウザで直した文言を、読んだデータに当てる (原文の文字列には当てない。読むだけのとき用)。
 * 当たらなかった操作 (ブロックがなくなったなど) は飛ばす
 */
export function applyEditsToDoc(doc, edits) {
  for (const e of edits || []) {
    if (e.op === 'set-doc') setPath(doc, e.path, e.value);
    else if (e.op === 'set') { const b = findBlock(doc.body, e.id); if (b) setPath(b, e.field, e.value); }
  }
  return doc;
}

/**
 * 描き直せないとき (原文に誤りがあるなど) に、前の HTML の原文だけを差し替える。
 * 見た目は前のままだが、原文は失わない。ブラウザで直した記録は原文に入ったので消す。
 * 頭の Markdown 版は、新しい原文と食い違うので外す
 */
export function replaceSourceInHtml(html, text) {
  let s = String(html || '').replace(EDITS_RE, '').replace(TEXT_RE, '');
  const block = yamlScript(text);
  if (YAML_RE.test(s)) return s.replace(YAML_RE, () => block);
  const at = s.lastIndexOf('</body>');
  return at < 0 ? `${s}\n${block}\n` : `${s.slice(0, at)}${block}\n${s.slice(at)}`;
}

/**
 * 表示の仕組みをどう持っているか。shared なら仕組みは別ファイル (render の engine: 'shared')。
 * draw: 'client' なら本文はブラウザで描く (render の draw: 'client')。
 * 直して書き直すときに、前と同じ持ち方にするために使う
 * @returns {{ engine: 'inline'|'shared', engineDir?: string, draw: 'server'|'client' }}
 */
export function engineModeOf(html) {
  const text = String(html || '');
  const m = /<script src="([^"]+)\/jhdoc-(?:doc|slides)(?:-client)?-[0-9a-f]+\.js"><\/script>/.exec(text);
  const draw = /<div id="jh-client-root"><\/div>/.test(text) ? 'client' : 'server';
  return m ? { engine: 'shared', engineDir: m[1], draw } : { engine: 'inline', draw };
}
