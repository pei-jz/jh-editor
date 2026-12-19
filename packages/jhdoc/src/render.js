// 描画: 元データ → 1 ファイルの HTML 文字列 (仕様 8 章)。
//
// 同じ入力からは必ず同じ文字列を返す。時刻・乱数・環境に依存する値 (ロケールの数値表記など) を使わない。
// 出力に入れるのは、テーマ + トークンの上書き + 使った部品の CSS / JS だけ。
//
//   slides    1920x1080 のスライド。engine.js がスライド送り・ステップ・発表者ノートを動かす
//   document  縦に読む文書 (仕様 14 章)。文書の頭、本文 1 段 + 追従する目次、印刷用の CSS
import { withCustomParts, applyPartDefaults, resolvePartDefaults } from './custom-parts.js';
import { SafeHtml, escapeHtml, element, scriptJson, joinChildren } from './html.js';
import { yamlScript, textScript } from './container.js';
import { renderBodyMarkup, renderBlock, formatNumber, figureText } from './body.js';
import { validate, numberBlocks, COMMON_KEYS, assetNames, partData } from './validate.js';
import { walkBlocks } from './walk.js';
import { toMarkdown } from './markdown.js';
import { computeNumbers } from './numbers.js';
import { resolveStyle, STYLE_KEYS } from './style.js';
import { checkTokens, themeCss, loadCustomTheme, customThemeLogo } from './theme.js';
import { diffDocs, wordDiff, blockLabel } from './diff.js';
import { env } from './env.js';

// 表示の仕組み (CSS・JS) を読む。min なら空白やコメントを詰めたもの (中身の働きは同じ)
const pkgReader = (min) => (...p) => (min ? env().pkgMin(...p) : env().pkgText(...p));
const pkgVersion = () => env().pkgVersion();

export class ValidationError extends Error {
  constructor(errors, warnings = []) {
    super(errors.map((e) => (e.id ? `[${e.id}] ` : '') + e.message).join('\n'));
    this.errors = errors;
    this.warnings = warnings;
  }
}

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml',
  // 添付 (attachment) のファイル。ブラウザで動くもの (html・js など) は入れない
  '.pdf': 'application/pdf', '.zip': 'application/zip', '.csv': 'text/csv', '.tsv': 'text/tab-separated-values', '.txt': 'text/plain', '.md': 'text/markdown',
  '.json': 'application/json', '.yaml': 'application/yaml', '.yml': 'application/yaml', '.sql': 'application/sql', '.xml': 'application/octet-stream',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/** <script> の中に JS を置くとき、</script で閉じられないようにする */
const safeScript = (s) => s.replace(/<\/script/gi, '<\\/script');

/** CSS の文字列 ("...") にする。<style> から抜け出せないよう < も書き換える */
function cssString(s) {
  return '"' + String(s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ').replace(/</g, '\\3c ') + '"';
}

/** 中身から決まる短い名前 (FNV-1a 64 ビット相当を 2 つの 32 ビットで)。ブラウザでも動くよう crypto は使わない */
function shortHash(text) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0').slice(0, 4);
}

/** 読む人のブラウザに残す状態 (変数・手順の完了・タブ) のキー。文書番号 (なければ題) と版。版が上がると別のキーになる */
function storeKey(doc) {
  const m = doc.meta || {};
  return 'jhdoc:' + (m.docNo || m.title || '') + ':' + (m.version || '');
}

function fileToDataUri(file) {
  const { path, readBase64 } = env();
  const type = MIME[path.extname(file).toLowerCase()];
  if (!type) throw new Error(`埋め込めないファイル形式です: ${path.basename(file)} (${Object.keys(MIME).join(' ')})`);
  return `data:${type};base64,${readBase64(file)}`;
}

const LICENSE = `<!--
  Engine, components and themes: ported from jh-presentation (MIT License)
  Copyright (c) 2026 pei-jz

  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.
-->`;

/**
 * 目次の印: 中に変更のある章の id → 'added' (章ごと追加) | 'changed'
 */
function sectionMarks(doc, catalog, diff) {
  const marks = new Map();
  const added = new Set(diff.added.map((a) => a.id));
  const touched = new Set([...diff.changed.map((c) => c.id), ...diff.added.map((a) => a.id), ...diff.removed.map((r) => r.parent).filter(Boolean)]);
  const stack = [];
  walkBlocks(doc, catalog, (b, { depth }) => {
    stack.length = depth;
    stack[depth] = b;
    if (!touched.has(b.id)) return;
    for (const anc of stack) {
      if (!anc || anc.part !== 'section') continue;
      if (anc === b && added.has(b.id)) marks.set(b.id, 'added');
      else if (marks.get(anc.id) !== 'added') marks.set(anc.id, 'changed');
    }
  });
  return marks;
}

/** 語単位の差分を HTML にする (変わらない部分が長ければ前後だけを残す) */
function wordsHtml(words) {
  return words.map((w) => {
    if (w.t === 'del') return element('del', {}, w.v);
    if (w.t === 'ins') return element('ins', {}, w.v);
    const v = w.v.length > 40 ? `${w.v.slice(0, 18)} … ${w.v.slice(-18)}` : w.v;
    return element('span', {}, v);
  });
}

const shortValue = (v) => {
  if (v === undefined) return '(なし)';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 60 ? s.slice(0, 60) + '…' : s;
};

/** 「変更点を表示」の切り替えと、変更点の一覧 (仕様 16.3) */
function changesPanel(diff, doc, catalog) {
  const total = diff.added.length + diff.changed.length + diff.removed.length + diff.meta.length;
  const label = (id) => {
    let found = null;
    walkBlocks(doc, catalog, (b) => { if (!found && b.id === id) found = b; });
    return blockLabel(found) || id;
  };
  const link = (id) => element('a', { href: '#' + id, class: 'jh-ref' }, label(id));
  // 一覧の行を押すと、その場所へ移って光らせる (runtime/changes.js)。欄があれば欄を、なければブロックを
  const go = (id, field = null) => (id ? { class: 'jh-change-go', 'data-target': id, 'data-field': field || null, title: 'クリックでその場所へ' } : {});
  const metaGo = (path) => {
    const r = /^requests\.(\d+)(\.|$)/.exec(path);
    if (r) {
      const q = Array.isArray(doc.requests) ? doc.requests[Number(r[1])] : null;
      return q && q.target ? go(q.target, q.field) : {};
    }
    return /^meta\.(title|subtitle|docNo|date|author)$/.test(path) ? { class: 'jh-change-go', 'data-doc': path, title: 'クリックでその場所へ' } : {};
  };
  const group = (title, cls, items) => (items.length ? element('section', { class: ['jh-change-group', cls] }, [
    element('h3', {}, `${title} ${items.length} 件`),
    element('ul', {}, items),
  ]) : null);
  const panel = element('aside', { class: 'jh-change-panel', id: 'jh-change-panel', hidden: true, 'aria-label': '変更点' }, [
    element('div', { class: 'jh-change-head' }, total ? `前の版からの変更 ${total} 件` : '前の版からの変更はありません'),
    group('追加', 'is-added', diff.added.map((a) => element('li', go(a.id), [link(a.id), element('span', { class: 'jh-change-part' }, a.part)]))),
    group('変更', 'is-changed', diff.changed.map((c) => element('li', go(c.id), [
      link(c.id),
      element('span', { class: 'jh-change-part' }, c.part),
      element('ul', { class: 'jh-change-fields' }, c.fields.slice(0, 6).map((f) => element('li', go(c.id, f.field), [
        element('code', {}, f.field),
        ' ',
        f.words ? wordsHtml(f.words) : [element('del', {}, shortValue(f.before)), ' → ', element('ins', {}, shortValue(f.after))],
      ]))),
    ]))),
    group('削除', 'is-removed', diff.removed.map((r) => element('li', {}, [element('del', {}, blockLabel(r.block)), element('span', { class: 'jh-change-part' }, r.part)]))),
    group('文書の設定', 'is-meta', diff.meta.slice(0, 12).map((m) => {
      // 改訂履歴・承認の記録は 1 行の文にする
      const row = (v) => (m.path === 'meta.revisions' && v ? `版 ${v.version} (${v.date}) ${v.summary}`
        : m.path === 'meta.approvals' && v ? `${v.role} ${v.name} (版 ${v.version}, ${v.date})` : shortValue(v));
      if ((m.path === 'meta.revisions' || m.path === 'meta.approvals') && (m.before === undefined || m.after === undefined)) {
        const name = m.path === 'meta.revisions' ? '改訂履歴' : '承認';
        return element('li', {}, m.after === undefined ? [`${name}から削除: `, element('del', {}, row(m.before))] : [`${name}に追加: `, element('ins', {}, row(m.after))]);
      }
      return element('li', metaGo(m.path), [element('code', {}, m.path), ' ', element('del', {}, row(m.before)), ' → ', element('ins', {}, row(m.after))]);
    })),
  ]);
  const toggle = element('button', { type: 'button', class: 'jh-change-toggle', 'aria-pressed': 'false', 'aria-controls': 'jh-change-panel' }, `変更点を表示 (${total})`);
  return `${toggle.html}\n${panel.html}\n`;
}

/** 印刷の頭と足 (仕様 14.3)。@page の余白に、題・版・文書番号・ページ番号を出す */
function printPageCss(doc) {
  const m = doc.meta || {};
  return `@page {
  size: A4 portrait;
  margin: 18mm 15mm 16mm;
  @top-left { content: ${cssString(m.title)}; font-size: 8pt; color: #666; }
  @top-right { content: ${cssString(m.version ? `版 ${m.version}` : '')}; font-size: 8pt; color: #666; }
  @bottom-left { content: ${cssString(m.docNo || '')}; font-size: 8pt; color: #666; }
  @bottom-right { content: counter(page) " / " counter(pages); font-size: 8pt; color: #666; }
}
@page :first { @top-left { content: none; } @top-right { content: none; } }`;
}

/**
 * 描画する。検証で誤りがあれば ValidationError を投げる。
 * @param {object} doc 元データ
 * @param {object} catalog loadCatalog() の結果
 * @param {object} [opts]
 * @param {string} [opts.baseDir]   assets の相対パスの基準 (文書のあるフォルダ)
 * @param {{name?: string, label?: string, logo?: string}|null} [opts.brand] 帯の中身 (ワークスペースの brand.json)
 * @param {boolean} [opts.source=true] 元データを埋め込むか
 * @param {string[]} [opts.themeDirs] 自作テーマ (<id>.theme.yaml) を探すフォルダ
 * @param {object} [opts.compare] 前の版の元データ。渡すと変更点の印と「変更点を表示」の切り替えを入れる (仕様 16.3)
 * @returns {{ html: string, warnings: object[], diff?: object }}
 */
/** 出力に埋め込む元データ。頼み (requests) は内輪のやり取りなので外す */
function sourceForOutput(doc) {
  if (!('requests' in doc)) return doc;
  const { requests, ...rest } = doc;
  return rest;
}

/**
 * minify: 表示の仕組み (CSS・JS) の空白とコメントを詰める。人に渡す HTML の大きさが 3 割ほど減る
 * allParts: 使っていない部品の CSS と実行部品も入れる。エディタのプレビューが、読み直さずに新しい部品を差し込むため
 * sourceName: 元の文書のファイル名 (report.jhdoc)。HTML に書いておき、「どれを直すか」を読む人とエディタに伝える
 * engine: 'inline' (既定) は表示の仕組み (CSS と JS) を HTML に埋める 1 ファイル。
 *   'shared' は仕組みを engineDir (既定 jhdoc-engine) の別ファイルにし、HTML からは参照だけにする。
 *   shared のファイルは全部の部品を含み、中身の hash を名前にするので、同じ版のエンジンで作った文書どうしで共有でき、
 *   文書の差分にはデータと本文だけが出る。返す engineFiles を出力先の横に書く (writeEngineFiles)
 */
export function render(docIn, catalog, { baseDir, brand = null, source = true, sourceText = null, themeDirs = [], partDirs = [], compare = null, engine = 'inline', engineDir = 'jhdoc-engine', draw = 'server', minify = false, sourceName = '', allParts = false } = {}) {
  const readPkg = pkgReader(minify);
  const shared = engine === 'shared';
  const result = validate(docIn, catalog, { baseDir, themeDirs, partDirs });
  if (!result.ok) throw new ValidationError(result.errors, result.warnings);
  const warnings = [...result.warnings];
  // 自作部品をカタログに足し、部品ごとの既定を当てた文書で描く (埋め込む元データと変更点は、書いたままの文書で)
  catalog = withCustomParts(catalog, partDirs).catalog;
  const custom = loadCustomTheme(docIn.theme?.base, themeDirs).theme;
  const doc = applyPartDefaults(docIn, catalog, resolvePartDefaults(docIn, custom));
  const isDoc = doc.type === 'document';
  const style = resolveStyle(doc, custom);

  const logo = customThemeLogo(custom);

  // draw: 'client' は本文をブラウザで描く (HTML にはデータだけを入れ、client.js の束が開いたときに描く)。
  // 前の版との比較 (compare) と自作部品 (x-) は、ブラウザ用の束に入らないので、サーバーで描く
  let client = draw === 'client';
  if (client && !source) throw new Error('本文をブラウザで描く (draw: client) には、元データを埋める必要があります (source: false にできません)');
  if (client && compare) { client = false; warnings.push({ code: 'draw', message: '前の版との比較を入れるときは、本文をサーバーで描きます (draw: client を使いません)' }); }
  if (client) {
    const xs = [];
    walkBlocks(doc, catalog, (b) => { if (/^x-/.test(b.part) && !xs.includes(b.part)) xs.push(b.part); });
    if (xs.length) { client = false; warnings.push({ code: 'draw', message: `自作部品 (${xs.join(', ')}) を使っているので、本文をサーバーで描きます (draw: client を使いません)` }); }
  }

  // 前の版との比較: 追加・変更のブロックに印、削除したブロックは元の位置に (表示を切り替えたときだけ見える)
  let diff = null;
  const diffState = (state) => {
    if (!diff) return;
    state.changes = new Map([...diff.added.map((a) => [a.id, 'added']), ...diff.changed.map((c) => [c.id, 'changed'])]);
    state.removed = new Map();
    for (const r of diff.removed) {
      const key = `${r.parent || ''}|${r.slot}`;
      if (!state.removed.has(key)) state.removed.set(key, []);
      state.removed.get(key).push(r);
    }
    const oldStyle = resolveStyle(compare, custom);
    const oldNums = computeNumbers(compare, catalog, { numbering: oldStyle.numbering });
    state.oldState = { doc: compare, runtimes: state.runtimes, catalog, style: oldStyle, numbers: oldNums.map, sections: oldNums.sections, usedParts: state.usedParts };
  };
  if (compare) diff = diffDocs(compare, docIn, catalog);
  // ブラウザで描くときも、使う部品 (CSS と実行部品) を決めるためにここで一度描く
  const { html: markup, state } = renderBodyMarkup(doc, catalog, { style, logo, navMarks: diff ? sectionMarks(doc, catalog, diff) : undefined, extendState: diffState });

  // 使った部品の CSS と、共有の実行部品 (catalog.json の runtimes)。並びはカタログの順で一定にする
  const partCss = [];
  const runtimes = new Set(state.runtimes);
  // part.json の uses: 見た目を借りる部品 (revision-history は table の CSS を使う)
  for (const name of [...state.usedParts]) for (const dep of catalog.parts.get(name).uses || []) state.usedParts.add(dep);
  for (const [name, part] of catalog.parts) {
    if (!shared && !allParts && !state.usedParts.has(name)) continue; // shared は全部の部品を入れる (どの文書からも同じファイルを使う)
    if (part.css) partCss.push(minify ? readPkg('catalog', 'parts', name, 'style.css') : `/* part: ${name} */\n${part.css}`);
    if (shared || allParts) for (const r of part.runtime || []) runtimes.add(r.name || r);
  }
  const runtimeCss = [], runtimeJs = [], files = new Set();
  for (const [name, rt] of Object.entries(catalog.runtimes)) {
    if (!runtimes.has(name)) continue;
    // 同じファイルを使う実行部品がある (図と場面の再生バー)。2 回は入れない
    for (const f of rt.css || []) if (!files.has(f)) { files.add(f); runtimeCss.push(readPkg(...f.split('/'))); }
    for (const f of rt.js || []) if (!files.has(f)) { files.add(f); runtimeJs.push(readPkg(...f.split('/'))); }
  }

  // 画像: 使ったものだけを data URI で埋め込む
  const used = new Set();
  walkBlocks(doc, catalog, (b) => {
    const part = catalog.parts.get(b.part);
    for (const name of assetNames(part, partData(b))) used.add(name);
  });
  if (style.cover === 'image' && style.coverImage) used.add(style.coverImage);
  const assets = {};
  for (const name of [...used].sort()) assets[name] = fileToDataUri(env().path.resolve(baseDir || '.', doc.assets[name]));

  // トークン: 自作テーマのトークンに、文書のトークンを重ねる
  const { vars } = checkTokens({ ...(custom?.tokens || {}), ...(doc.theme?.tokens || {}) });
  if (!brand && logo) brand = { name: '', label: '', logo };
  const tokenCss = vars.length ? `<style>\n:root {\n${vars.map(([k, v]) => `  --${k}: ${v};`).join('\n')}\n}\n</style>\n` : '';
  const brandPos = doc.brand || 'none';
  if (!isDoc && brandPos !== 'none' && !(brand && (brand.name || brand.logo || brand.label))) {
    warnings.push({ code: 'brand', message: `brand: ${brandPos} ですが、帯の中身 (brand.json) が渡されていないので帯は出ません`, path: '/brand' });
  }
  if (isDoc && brandPos !== 'none') warnings.push({ code: 'brand', message: 'document 型ではまだ brand の帯を出しません', path: '/brand' });
  const meta = doc.meta || {};
  const lang = meta.lang || 'ja';
  const styleAttrs = STYLE_KEYS.map((k) => ` data-style-${k}="${escapeHtml(style[k])}"`).join('');
  const statusAttr = meta.status ? ` data-status="${escapeHtml(meta.status)}"` : '';

  const engineCss = `${isDoc ? '' : `@layer engine {\n${readPkg('runtime', 'engine.css').replace(/@page\s*\{[^}]*\}\s*/g, '')}\n}\n`}@layer components {
${readPkg('runtime', 'base.css')}
${readPkg('runtime', 'jhdoc.css')}
${runtimeCss.join('\n')}
${partCss.join('\n')}
}
${isDoc ? `@layer doc {\n${readPkg('runtime', 'document.css')}\n}\n` : ''}@layer style {
${readPkg('runtime', 'styles.css')}
}
${diff || shared ? readPkg('runtime', 'changes.css') : ''}`;
  const themeText = themeCss(custom ? custom.base : doc.theme?.base || 'default', readPkg);
  // ブラウザで描くときは、描く束 (client) を、ほかの実行部品より先に置く (実行部品は描いた本文を前提に動く)。
  // jhdoc-edit.js はさらにその前 (描く前の HTML を保存の元にするため)
  // YAML だけを持つのは、表示の仕組みを共有するとき (engine: shared) だけ。YAML を読む処理 (100KB ほど) が共有のファイルに入るので、
  // HTML ごとには増えない。1 ファイルのときは読んだ JSON も入れ、YAML を読む処理のない小さい束で描く
  const yamlOnly = client && shared && source && typeof sourceText === 'string';
  const clientJs = client ? [env().clientBundle(yamlOnly ? 'yaml' : 'json')] : [];
  const engineJs = isDoc
    ? [source ? readPkg('runtime', 'jhdoc-edit.js') : '', ...clientJs, readPkg('runtime', 'components.js'), ...runtimeJs, readPkg('runtime', 'jhdoc-doc.js'), diff || shared ? readPkg('runtime', 'changes.js') : '']
    : [...clientJs, readPkg('runtime', 'engine.js'), readPkg('runtime', 'components.js'), ...runtimeJs, readPkg('runtime', 'jhdoc.js'), diff || shared ? readPkg('runtime', 'changes.js') : ''];
  const engineFiles = [];
  let engineCssTags, engineJsTags;
  if (shared) {
    // 名前は中身の hash。同じ中身なら同じ名前になるので、ほかの文書と共有できる
    const kind = isDoc ? 'doc' : 'slides';
    const cssName = `${engineDir}/jhdoc-${kind}-${shortHash(engineCss)}.css`; // CSS は描き方に関係なく同じ
    const themeName = `${engineDir}/theme-${shortHash(themeText)}.css`;
    const jsText = engineJs.filter(Boolean).map(safeScript).join('\n');
    const jsName = `${engineDir}/jhdoc-${kind}${client ? '-client' : ''}-${shortHash(jsText)}.js`;
    engineFiles.push({ name: cssName, text: engineCss }, { name: themeName, text: themeText }, { name: jsName, text: jsText });
    engineCssTags = `<link rel="stylesheet" href="${escapeHtml(cssName)}">\n<link rel="stylesheet" href="${escapeHtml(themeName)}">`;
    engineJsTags = `<script src="${escapeHtml(jsName)}"></script>`;
  } else {
    engineCssTags = `<style>\n${engineCss}\n</style>\n<style>\n${themeText}\n</style>`;
    engineJsTags = `<script>\n${engineJs.map((t) => (t ? safeScript(t) : '')).join('\n')}\n</script>`;
  }

  // 頭に入れる Markdown 版: JH Editor も MCP も持たない AI が、CSS を読まずに中身を読めるようにする。
  // YAML だけを持つ HTML (yamlOnly) は、仕組みが別ファイルで原文がすぐ読めるので入れない
  const hasPoints = () => { let found = source; walkBlocks(doc, catalog, (b) => { if (b.part === 'keypoints' && !b.hidden) found = true; }); return found; };
  const text = yamlOnly ? '' : textScript(toMarkdown(doc, catalog, { numbering: style.numbering, points: hasPoints() }), { source });

  const head = `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" data-jhdoc="${doc.jhdoc}" data-catalog="${doc.catalog}" data-type="${escapeHtml(doc.type)}" data-theme="${escapeHtml(doc.theme?.base || 'default')}" data-jh-store="${escapeHtml(storeKey(doc))}"${styleAttrs}${statusAttr}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="jhdoc-render ${pkgVersion()}">
${sourceName ? `<meta name="jhdoc-file" content="${escapeHtml(sourceName)}">\n` : ''}<title>${escapeHtml(meta.title)}</title>
${text}${isDoc
    ? `<style>@layer engine, theme-base, components, theme, doc, style;\n${printPageCss(doc)}</style>`
    : '<style>@layer engine, theme-base, components, theme, doc, style; @page { size: 1920px 1080px; margin: 0; } html:not(.deck-ready) .deck { visibility: hidden; }</style>'}
${engineCssTags}
${tokenCss}</head>`;

  // sourceText: 原文の YAML をそのまま埋める (HTML を正にして持ち回る。container.js)
  // YAML だけを持つとき (yamlOnly) は、ブラウザが YAML を読む。読んだ JSON を重ねて持たない
  const withYaml = source && typeof sourceText === 'string';
  const withJson = source && !yamlOnly;
  const data = `${withYaml ? `${yamlScript(sourceText)}\n` : ''}${withJson ? `<script type="application/jhdoc+json" id="jhdoc-source">${scriptJson(sourceForOutput(docIn))}</script>\n` : ''}`
    + (isDoc ? '' : `<script type="application/json" id="jh-brand">${scriptJson({ name: brand?.name || '', label: brand?.label || '', logo: brand?.logo || '' })}</script>\n`)
    + `<script type="application/json" id="jh-assets">${scriptJson(assets)}</script>`;

  // ブラウザで描くとき: 本文の代わりに置き場所と、描くのに要る値 (スタイル・ロゴ、部品の既定を当てた文書) を置く
  let main = markup;
  if (client) {
    const conf = { style, logo };
    // 部品の既定 (theme.parts) が文書を変えるときだけ、当てたあとの文書も入れる (ふだんは元データから描く)
    if (JSON.stringify(sourceForOutput(doc)) !== JSON.stringify(sourceForOutput(docIn))) conf.doc = sourceForOutput(doc);
    main = '<div id="jh-client-root"></div>\n'
      + '<noscript><p style="padding:24px">この資料は開いたときに JavaScript で本文を描きます。JavaScript を有効にしてください。</p></noscript>\n'
      + `<script type="application/json" id="jhdoc-client">${scriptJson(conf)}</script>`;
  }
  const body = `<body${isDoc ? ' class="jh-doc"' : ''}>
${main}
${data}
${diff ? changesPanel(diff, doc, catalog) : ''}${LICENSE}
${engineJsTags}
</body>`;
  return { html: `${head}\n${body}\n</html>\n`, warnings, draw: client ? 'client' : 'server', ...(diff ? { diff } : {}), ...(shared ? { engineFiles } : {}) };
}

export { SafeHtml, joinChildren, COMMON_KEYS, numberBlocks, formatNumber, figureText, renderBlock };
