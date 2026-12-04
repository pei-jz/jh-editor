// 描画: 元データ → 1 ファイルの HTML 文字列 (仕様 8 章)。
//
// 同じ入力からは必ず同じ文字列を返す。時刻・乱数・環境に依存する値 (ロケールの数値表記など) を使わない。
// 出力に入れるのは、テーマ + トークンの上書き + 使った部品の CSS / JS だけ。
//
//   slides    1920x1080 のスライド。engine.js がスライド送り・ステップ・発表者ノートを動かす
//   document  縦に読む文書 (仕様 14 章)。文書の頭、本文 1 段 + 追従する目次、印刷用の CSS
import fs from 'node:fs';
import path from 'node:path';
import { SafeHtml, isSafe, escapeHtml, element, trusted, scriptJson, joinChildren } from './html.js';
import { inlineToHtml } from './inline.js';
import { validate, numberBlocks, COMMON_KEYS, assetNames, partData } from './validate.js';
import { walkBlocks } from './walk.js';
import { computeNumbers } from './numbers.js';
import { resolveStyle, STYLE_KEYS } from './style.js';
import { checkTokens, themeCss } from './theme.js';
import { readPkg, pkgVersion } from './paths.js';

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
};
const STATUS_LABELS = { draft: '下書き', review: 'レビュー中', final: '確定' };

/** <script> の中に JS を置くとき、</script で閉じられないようにする */
const safeScript = (s) => s.replace(/<\/script/gi, '<\\/script');

/** CSS の文字列 ("...") にする。<style> から抜け出せないよう < も書き換える */
function cssString(s) {
  return '"' + String(s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ').replace(/</g, '\\3c ') + '"';
}

/** 数値を 3 桁区切りで書く (components.js のカウントアップの最終値と同じ書き方) */
export function formatNumber(v) {
  const n = Number(v);
  const decimals = (String(n).split('.')[1] || '').length;
  const p = n.toFixed(decimals).split('.');
  p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return p.join('.');
}

/** 図の部品のデータの中で、実行部品 (diagrams.js) が HTML として扱うキー。文字として見えるようエスケープしておく */
function escapeHtmlKeys(value, keys) {
  if (Array.isArray(value)) return value.map((v) => escapeHtmlKeys(v, keys));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = keys.includes(k) && typeof v === 'string' ? escapeHtml(v).replace(/\r?\n/g, '<br>') : escapeHtmlKeys(v, keys);
    }
    return out;
  }
  return value;
}

// 図の中の文字を、検索・読み上げで見つかる見えない一覧にする (仕様 17 章)。図は JS で描くので、そのままでは見つからない
const FIGURE_TEXT_KEYS = ['title', 'label', 'sub', 'name', 'note', 'cmd', 'out'];
const FIGURE_TEXT_LISTS = ['labels', 'participants'];
export function figureText(data) {
  const out = [];
  const seen = new Set();
  const add = (s) => {
    const t = String(s).replace(/\s+/g, ' ').trim();
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  };
  const walk = (v, key) => {
    if (Array.isArray(v)) {
      if (FIGURE_TEXT_LISTS.includes(key)) v.forEach((x) => typeof x === 'string' && add(x));
      else v.forEach((x) => walk(x, key));
      return;
    }
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (typeof x === 'string' && FIGURE_TEXT_KEYS.includes(k)) add(x);
        else if (k === 'columns' && Array.isArray(x)) x.forEach((c) => add(typeof c === 'string' ? c.trim().split(/\s+/)[0] : c?.name ?? ''));
        else walk(x, k);
      }
    }
  };
  walk(data, '');
  return out;
}

/**
 * 部品の render.js に渡す道具。部品はこれを通してしか HTML を作れない。
 */
function makeContext(state, block) {
  const slides = state.doc.type === 'slides';
  const ctx = {
    block,
    doc: state.doc,
    /** スタイルの選択肢 (テーマの既定 + 文書の指定) */
    style: state.style,
    /** 要素を作る。attrs.root: true でブロックの印 (data-jh-id・ステップ) を付ける。attrs.field でフィールドの印を付ける */
    el(tag, attrs = {}, children) {
      const a = { ...attrs };
      if (a.root) {
        delete a.root;
        const cls = [].concat(a.class || []);
        if (block.step != null && slides) cls.push('step');
        a.class = cls;
        const out = element(tag, a, children); // data-jh-id は下で先頭に 1 つだけ付ける
        // data-jh-id と data-step は element の後ろではなく先頭に入れる (属性の並びを一定にするため)
        const extra = ` data-jh-id="${escapeHtml(block.id)}" data-jh-part="${escapeHtml(block.part)}"`
          + (block.step != null && slides ? ` data-step="${Number(block.step)}"` : '');
        return trusted(out.html.replace(/^<([a-z0-9]+)/, `<$1${extra}`));
      }
      return element(tag, a, children, { blockId: block.id });
    },
    /** ただの文字 (エスケープする) */
    text(s) { return trusted(escapeHtml(s ?? '')); },
    /** 改行を <br> にする文字 */
    lines(s) { return trusted(escapeHtml(s ?? '').replace(/\r?\n/g, '<br>')); },
    /** インライン記法 (仕様 9 章) */
    inline(s) { return trusted(inlineToHtml(s ?? '', (id) => state.numbers.get(id)?.ref ?? null)); },
    /** 数値の表記 */
    number(v) { return formatNumber(v); },
    /** 番号 (章・図表・手順)。{ kind, label, ref, depth } */
    numberOf(id) { return state.numbers.get(id) || null; },
    /** 目次の木 (section から作る) */
    sections() { return state.sections; },
    /** 子ブロック (children) を描く */
    children(b = block) { return renderBlocks(state, b.children); },
    /** ブロックの配列を描く (compare の before / after など) */
    blocks(list) { return renderBlocks(state, list); },
    /** 図の部品のデータ: <script type="application/json">。htmlKeys のキーは実行部品が HTML として扱うのでエスケープする */
    data(value, { htmlKeys = ['detail'] } = {}) {
      return trusted(`<script type="application/json">${scriptJson(escapeHtmlKeys(value, htmlKeys))}</script>`);
    },
    /**
     * 図・表の入れ物。caption があれば「図 1 …」の題を付ける (仕様 5.7)。ブロックの印は入れ物に付く。
     * text に図のデータを渡すと、図の中の文字を見えない一覧として添える
     */
    figure(content, { class: cls, text } = {}) {
      const label = state.numbers.get(block.id)?.label;
      const cap = block.caption
        ? ctx.el('figcaption', { class: 'jh-caption' }, [
          label ? ctx.el('span', { class: 'jh-caption-no' }, label) : null,
          ctx.el('span', { field: 'caption' }, ctx.inline(block.caption)),
        ])
        : null;
      const words = text ? figureText(text) : [];
      const sr = words.length ? ctx.el('ul', { class: 'jh-sr-only' }, words.map((w) => ctx.el('li', {}, w))) : null;
      return ctx.el(block.caption ? 'figure' : 'div', { root: true, class: ['jh-fig', cls] }, [content, sr, cap]);
    },
  };
  return ctx;
}

function renderBlock(state, block) {
  if (!block || block.hidden) return '';
  const part = state.catalog.parts.get(block.part);
  state.usedParts.add(block.part);
  const data = {};
  for (const [k, v] of Object.entries(block)) if (!['part', 'hidden', 'note'].includes(k)) data[k] = v;
  const out = part.render(data, makeContext(state, block));
  if (!isSafe(out)) throw new Error(`部品 ${block.part} の render.js は ctx.el などで作った HTML を返してください`);
  return out.html;
}

function renderBlocks(state, list) {
  if (!Array.isArray(list)) return trusted('');
  return trusted(list.map((b) => renderBlock(state, b)).join('\n'));
}

function fileToDataUri(file) {
  const type = MIME[path.extname(file).toLowerCase()];
  if (!type) throw new Error(`埋め込めないファイル形式です: ${path.basename(file)} (${Object.keys(MIME).join(' ')})`);
  return `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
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

/** 文書の頭 (仕様 14.1): 上に固定する細い帯と、本文の先頭の表紙 */
function documentHead(doc, style) {
  const m = doc.meta || {};
  const status = m.status ? element('span', { class: ['jh-status', `is-${m.status}`] }, STATUS_LABELS[m.status]) : null;
  const bar = element('header', { class: 'jh-doc-bar' }, [
    element('button', { type: 'button', class: 'jh-nav-toggle', 'aria-expanded': 'false', 'aria-controls': 'jh-doc-nav' }, '目次'),
    m.docNo ? element('span', { class: 'jh-doc-bar-no' }, m.docNo) : null,
    element('span', { class: 'jh-doc-bar-title' }, m.title),
    m.version ? element('span', { class: 'jh-doc-bar-version' }, `版 ${m.version}`) : null,
    status,
  ]);
  const facts = [
    ['文書番号', m.docNo], ['版', m.version], ['日付', m.date], ['作成者', m.author],
  ].filter(([, v]) => v);
  const approvals = (m.approvals || []).filter((a) => a.version === m.version);
  const cover = element('header', { class: 'jh-cover', 'data-asset': style.cover === 'image' && style.coverImage ? style.coverImage : null }, [
    element('div', { class: 'jh-cover-inner' }, [
      status,
      element('h1', { class: 'jh-cover-title' }, m.title),
      m.subtitle ? element('p', { class: 'jh-cover-subtitle' }, m.subtitle) : null,
      facts.length ? element('dl', { class: 'jh-cover-facts' }, facts.map(([k, v]) => element('div', {}, [element('dt', {}, k), element('dd', {}, v)]))) : null,
      approvals.length ? element('dl', { class: ['jh-cover-facts', 'jh-cover-approvals'] }, approvals.map((a) => element('div', {}, [element('dt', {}, a.role), element('dd', {}, `${a.name} (${a.date})`)]))) : null,
    ]),
  ]);
  return { bar: bar.html, cover: cover.html };
}

/** 目次 (本文の左に追従する)。section の木から作る */
function documentNav(sections) {
  const list = (nodes) => (nodes.length ? element('ol', { class: 'jh-nav-list' }, nodes.map((n) => element('li', {}, [
    element('a', { href: '#' + n.id, class: 'jh-nav-link', 'data-target': n.id }, [n.label ? element('span', { class: 'jh-nav-no' }, n.label) : null, n.title]),
    n.depth < 2 ? list(n.children) : null,
  ]))) : null);
  return element('nav', { class: 'jh-doc-nav', id: 'jh-doc-nav', 'aria-label': '目次' }, [
    element('input', { type: 'search', class: 'jh-nav-search', placeholder: '見出しと本文を絞り込む', 'aria-label': '見出しと本文を絞り込む' }),
    element('div', { class: 'jh-nav-count', 'aria-live': 'polite' }),
    list(sections),
  ]).html;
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
 * @returns {{ html: string, warnings: object[] }}
 */
export function render(doc, catalog, { baseDir, brand = null, source = true } = {}) {
  const result = validate(doc, catalog, { baseDir });
  if (!result.ok) throw new ValidationError(result.errors, result.warnings);
  const warnings = [...result.warnings];
  const isDoc = doc.type === 'document';
  const style = resolveStyle(doc);

  const nums = computeNumbers(doc, catalog, { numbering: style.numbering });
  const state = { doc, catalog, style, numbers: nums.map, sections: nums.sections, usedParts: new Set() };
  const bodyHtml = renderBlocks(state, doc.body).html;

  // 使った部品の CSS と、共有の実行部品 (catalog.json の runtimes)。並びはカタログの順で一定にする
  const partCss = [];
  const runtimes = new Set();
  // part.json の uses: 見た目を借りる部品 (stats は stat の CSS を使う)
  for (const name of [...state.usedParts]) for (const dep of catalog.parts.get(name).uses || []) state.usedParts.add(dep);
  for (const [name, part] of catalog.parts) {
    if (!state.usedParts.has(name)) continue;
    if (part.css) partCss.push(`/* part: ${name} */\n${part.css}`);
    for (const r of part.runtime || []) runtimes.add(r);
  }
  const runtimeCss = [], runtimeJs = [];
  for (const [name, rt] of Object.entries(catalog.runtimes)) {
    if (!runtimes.has(name)) continue;
    for (const f of rt.css || []) runtimeCss.push(readPkg(f));
    for (const f of rt.js || []) runtimeJs.push(readPkg(f));
  }

  // 画像: 使ったものだけを data URI で埋め込む
  const used = new Set();
  walkBlocks(doc, catalog, (b) => {
    const part = catalog.parts.get(b.part);
    for (const name of assetNames(part, partData(b))) used.add(name);
  });
  if (style.cover === 'image' && style.coverImage) used.add(style.coverImage);
  const assets = {};
  for (const name of [...used].sort()) assets[name] = fileToDataUri(path.resolve(baseDir || '.', doc.assets[name]));

  const { vars } = checkTokens(doc.theme?.tokens);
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

  const head = `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" data-jhdoc="${doc.jhdoc}" data-catalog="${doc.catalog}" data-type="${escapeHtml(doc.type)}"${styleAttrs}${statusAttr}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="jhdoc-render ${pkgVersion()}">
<title>${escapeHtml(meta.title)}</title>
${isDoc
    ? `<style>@layer engine, theme-base, components, theme, doc, style;\n${printPageCss(doc)}</style>`
    : '<style>@layer engine, theme-base, components, theme, doc, style; @page { size: 1920px 1080px; margin: 0; } html:not(.deck-ready) .deck { visibility: hidden; }</style>'}
<style>
${isDoc ? '' : `@layer engine {\n${readPkg('runtime', 'engine.css').replace(/@page\s*\{[^}]*\}\s*/g, '')}\n}\n`}@layer components {
${readPkg('runtime', 'base.css')}
${readPkg('runtime', 'jhdoc.css')}
${runtimeCss.join('\n')}
${partCss.join('\n')}
}
${isDoc ? `@layer doc {\n${readPkg('runtime', 'document.css')}\n}\n` : ''}@layer style {
${readPkg('runtime', 'styles.css')}
}
</style>
<style>
${themeCss(doc.theme?.base || 'default')}
</style>
${tokenCss}</head>`;

  const data = `${source ? `<script type="application/jhdoc+json" id="jhdoc-source">${scriptJson(doc)}</script>\n` : ''}`
    + (isDoc ? '' : `<script type="application/json" id="jh-brand">${scriptJson({ name: brand?.name || '', label: brand?.label || '', logo: brand?.logo || '' })}</script>\n`)
    + `<script type="application/json" id="jh-assets">${scriptJson(assets)}</script>`;

  let body;
  if (isDoc) {
    const { bar, cover } = documentHead(doc, style);
    const watermark = meta.status === 'draft' || meta.status === 'review'
      ? `<div class="jh-watermark" aria-hidden="true">${escapeHtml(STATUS_LABELS[meta.status])}</div>\n` : '';
    body = `<body class="jh-doc">
${watermark}${bar}
<div class="jh-doc-layout">
${documentNav(state.sections)}
<main class="jh-doc-main">
${cover}
${bodyHtml}
</main>
</div>
${data}
${LICENSE}
<script>
${safeScript(readPkg('runtime', 'components.js'))}
${runtimeJs.map(safeScript).join('\n')}
${safeScript(readPkg('runtime', 'jhdoc-doc.js'))}
</script>
</body>`;
  } else {
    body = `<body>
<div class="deck" data-transition="fade" data-brand="${escapeHtml(brandPos)}">
${bodyHtml}
</div>
${data}
${LICENSE}
<script>
${safeScript(readPkg('runtime', 'engine.js'))}
${safeScript(readPkg('runtime', 'components.js'))}
${runtimeJs.map(safeScript).join('\n')}
${safeScript(readPkg('runtime', 'jhdoc.js'))}
</script>
</body>`;
  }
  return { html: `${head}\n${body}\n</html>\n`, warnings };
}

export { SafeHtml, joinChildren, COMMON_KEYS, numberBlocks };
