// 描画: 元データ → 1 ファイルの HTML 文字列 (仕様 8 章)。
//
// 同じ入力からは必ず同じ文字列を返す。時刻・乱数・環境に依存する値 (ロケールの数値表記など) を使わない。
// 出力に入れるのは、テーマ + トークンの上書き + 使った部品の CSS / JS だけ。
import fs from 'node:fs';
import path from 'node:path';
import { SafeHtml, isSafe, escapeHtml, element, trusted, scriptJson, joinChildren } from './html.js';
import { inlineToHtml } from './inline.js';
import { validate, numberBlocks, COMMON_KEYS } from './validate.js';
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

/** <script> の中に JS を置くとき、</script で閉じられないようにする */
const safeScript = (s) => s.replace(/<\/script/gi, '<\\/script');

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

/**
 * 部品の render.js に渡す道具。部品はこれを通してしか HTML を作れない。
 */
function makeContext(state, block) {
  const ctx = {
    block,
    doc: state.doc,
    /** 要素を作る。attrs.root: true でブロックの印 (data-jh-id・ステップ) を付ける。attrs.field でフィールドの印を付ける */
    el(tag, attrs = {}, children) {
      const a = { ...attrs };
      if (a.root) {
        delete a.root;
        const cls = [].concat(a.class || []);
        if (block.step != null && state.doc.type === 'slides') cls.push('step');
        a.class = cls;
        const out = element(tag, a, children); // data-jh-id は下で先頭に 1 つだけ付ける
        // data-jh-id と data-step は element の後ろではなく先頭に入れる (属性の並びを一定にするため)
        const extra = ` data-jh-id="${escapeHtml(block.id)}" data-jh-part="${escapeHtml(block.part)}"`
          + (block.step != null && state.doc.type === 'slides' ? ` data-step="${Number(block.step)}"` : '');
        return trusted(out.html.replace(/^<([a-z0-9]+)/, `<$1${extra}`));
      }
      return element(tag, a, children, { blockId: block.id });
    },
    /** ただの文字 (エスケープする) */
    text(s) { return trusted(escapeHtml(s ?? '')); },
    /** 改行を <br> にする文字 */
    lines(s) { return trusted(escapeHtml(s ?? '').replace(/\r?\n/g, '<br>')); },
    /** インライン記法 (仕様 9 章) */
    inline(s) { return trusted(inlineToHtml(s ?? '', (id) => state.numbers.get(id) ?? null)); },
    /** 数値の表記 */
    number(v) { return formatNumber(v); },
    /** 子ブロック (children) を描く */
    children(b = block) { return renderBlocks(state, b.children); },
    /** ブロックの配列を描く (compare の before / after など) */
    blocks(list) { return renderBlocks(state, list); },
    /** 図の部品のデータ: <script type="application/json">。htmlKeys のキーは実行部品が HTML として扱うのでエスケープする */
    data(value, { htmlKeys = ['detail'] } = {}) {
      return trusted(`<script type="application/json">${scriptJson(escapeHtmlKeys(value, htmlKeys))}</script>`);
    },
    /**
     * 図・表の入れ物。caption があれば「図 1 …」の題を付ける (仕様 5.7)。
     * ブロックの印は入れ物に付く。
     */
    figure(content, { class: cls } = {}) {
      const label = state.numbers.get(block.id);
      const cap = block.caption
        ? ctx.el('figcaption', { class: 'jh-caption' }, [
          label ? ctx.el('span', { class: 'jh-caption-no' }, label) : null,
          ctx.el('span', { field: 'caption' }, ctx.inline(block.caption)),
        ])
        : null;
      return ctx.el(block.caption ? 'figure' : 'div', { root: true, class: ['jh-fig', cls] }, [content, cap]);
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

  const state = { doc, catalog, numbers: numberBlocks(doc, catalog), usedParts: new Set() };
  const slides = renderBlocks(state, doc.body).html;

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
  const assets = {};
  const used = new Set();
  const collect = (list) => (list || []).forEach((b) => {
    if (!b || b.hidden) return;
    const part = catalog.parts.get(b.part);
    for (const k of part.assetKeys || []) if (typeof b[k] === 'string') used.add(b[k]);
    collect(b.children);
    for (const s of part.slots || []) collect(b[s]);
  });
  collect(doc.body);
  for (const name of [...used].sort()) {
    const rel = doc.assets[name];
    assets[name] = fileToDataUri(path.resolve(baseDir || '.', rel));
  }

  const { vars } = checkTokens(doc.theme?.tokens);
  const tokenCss = vars.length ? `<style>\n:root {\n${vars.map(([k, v]) => `  --${k}: ${v};`).join('\n')}\n}\n</style>\n` : '';
  const engineCss = readPkg('runtime', 'engine.css').replace(/@page\s*\{[^}]*\}\s*/g, '');
  const brandPos = doc.brand || 'none';
  if (brandPos !== 'none' && !(brand && (brand.name || brand.logo || brand.label))) {
    warnings.push({ code: 'brand', message: `brand: ${brandPos} ですが、帯の中身 (brand.json) が渡されていないので帯は出ません`, path: '/brand' });
  }
  const meta = doc.meta || {};
  const lang = meta.lang || 'ja';

  const html = `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" data-jhdoc="${doc.jhdoc}" data-catalog="${doc.catalog}" data-type="${escapeHtml(doc.type)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="jhdoc-render ${pkgVersion()}">
<title>${escapeHtml(meta.title)}</title>
<style>@layer engine, theme-base, components, theme; @page { size: 1920px 1080px; margin: 0; } html:not(.deck-ready) .deck { visibility: hidden; }</style>
<style>
@layer engine {
${engineCss}
}
@layer components {
${readPkg('runtime', 'base.css')}
${readPkg('runtime', 'jhdoc.css')}
${runtimeCss.join('\n')}
${partCss.join('\n')}
}
</style>
<style>
${themeCss(doc.theme?.base || 'default')}
</style>
${tokenCss}</head>
<body>
<div class="deck" data-transition="fade" data-brand="${escapeHtml(brandPos)}">
${slides}
</div>
${source ? `<script type="application/jhdoc+json" id="jhdoc-source">${scriptJson(doc)}</script>\n` : ''}<script type="application/json" id="jh-brand">${scriptJson({ name: brand?.name || '', label: brand?.label || '', logo: brand?.logo || '' })}</script>
<script type="application/json" id="jh-assets">${scriptJson(assets)}</script>
${LICENSE}
<script>
${safeScript(readPkg('runtime', 'engine.js'))}
${safeScript(readPkg('runtime', 'components.js'))}
${runtimeJs.map(safeScript).join('\n')}
${safeScript(readPkg('runtime', 'jhdoc.js'))}
</script>
</body>
</html>
`;
  return { html, warnings };
}

export { SafeHtml, joinChildren, COMMON_KEYS };
