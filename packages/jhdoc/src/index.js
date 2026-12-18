// JH Doc の描画エンジン (入口)
//
//   const catalog = await loadCatalog();
//   const doc = loadFile('proposal.jhdoc');
//   const { errors } = validate(doc, catalog, { baseDir });
//   const { html } = render(doc, catalog, { baseDir });
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadCatalog } from './catalog.js';
import { loadFile, parseSource, LoadError } from './load.js';
import { validate } from './validate.js';
import { render, ValidationError } from './render.js';
import { stringify } from 'yaml';
import { DOC_NAME, sourceFromHtml } from './container.js';
import { patchSource } from './patch.js';

export { loadCatalog, loadFile, parseSource, LoadError, validate, render, ValidationError };
export { toMarkdown } from './markdown.js';
export { skim, MAX_POINTS } from './focus.js';
export { tidyBlock } from './tidy.js';
export { parseInline, inlineToHtml } from './inline.js';
export { DOC_NAME, isJhDocHtml, sourceFromHtml, editsFromHtml, applyEditsToDoc, replaceSourceInHtml, textFromHtml, encodeScriptText, decodeScriptText, engineModeOf } from './container.js';
export { checkTokens, builtinThemes, selectableThemes, checkCustomTheme, loadCustomTheme } from './theme.js';
export { diffDocs, diffSummary, wordDiff } from './diff.js';
export { describeChanges, compareValues, alignLists } from './compare.js';
export { listBlueprints, findBlueprint, docFromBlueprint, checkBlueprint } from './blueprints.js';
export { withCustomParts, loadCustomParts, checkCustomPart, customAliases, defaultableKeys, checkPartDefaults } from './custom-parts.js';

/** brand/brand.json を読む (jh-presentation と同じ形: { name, label, logo })。なければ null */
export function loadBrand(dir) {
  const file = path.join(dir, 'brand.json');
  if (!fs.existsSync(file)) return null;
  const conf = JSON.parse(fs.readFileSync(file, 'utf8'));
  let logo = '';
  if (conf.logo) {
    const f = path.join(dir, conf.logo);
    const type = { '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }[path.extname(f).toLowerCase()];
    if (type && fs.existsSync(f)) logo = `data:${type};base64,${fs.readFileSync(f).toString('base64')}`;
  }
  return { name: conf.name || '', label: conf.label || '', logo };
}

/**
 * ワークスペースのフォルダ (themes/ や blueprints/) を探す場所: 文書のフォルダから上へたどった各フォルダと、カレント。
 * 近いものが先 (同じ id は近いほうが使われる)
 */
export function workspaceDirs(file, name) {
  const out = [];
  let dir = path.dirname(path.resolve(file));
  for (;;) {
    const d = path.join(dir, name);
    if (fs.existsSync(d) && !out.includes(d)) out.push(d);
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  const cwd = path.join(process.cwd(), name);
  if (fs.existsSync(cwd) && !out.includes(cwd)) out.push(cwd);
  return out;
}

/**
 * 前の版を読む (仕様 16.3)。spec はファイルのパスか、git の版 (例 HEAD~1:docs/plan.jhdoc / HEAD:./plan.jhdoc)
 * git の版のパスは、リポジトリの最上位から (./ で始めると cwd から)。
 */
export function loadPrevious(spec, { cwd = process.cwd() } = {}) {
  const asFile = path.resolve(cwd, spec);
  if (fs.existsSync(asFile)) return loadFile(asFile);
  if (!/^[^:\\/]+:.+/.test(spec)) throw new Error(`前の版のファイルがありません: ${spec}`);
  let text;
  try {
    text = execFileSync('git', ['show', spec], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error(`git の版を読めません: ${spec} (${String(e.stderr || e.message).trim().split('\n')[0]})`);
  }
  return parseSource(text, { format: /\.json$/i.test(spec) ? 'json' : 'yaml' });
}

/**
 * 文書のファイルの原文 (YAML)。.html なら埋めた原文に、ブラウザで直した文言を当てたもの。
 * 原文を埋める前に書き出した HTML (読んだデータしかない) は、データを YAML にして返す。
 * .jhdoc.json と、原文の入っていない HTML は null
 */
export function readDocText(file, catalog) {
  const src = fs.readFileSync(file, 'utf8');
  if (!/\.html?$/i.test(file)) return /\.json$/i.test(file) ? null : src;
  const s = sourceFromHtml(src);
  if (!s) return null;
  const text = s.format === 'json' ? stringify(JSON.parse(s.text), { lineWidth: 0, flowCollectionPadding: false }) : s.text;
  if (!s.edits.length) return text;
  return patchSource(text, s.edits, catalog, { baseDir: path.dirname(path.resolve(file)), validate: false }).text;
}

/** ファイルを読んで描画する。自作テーマはワークスペースの themes/ から探す。原文の YAML も HTML に埋める */
export async function renderFile(file, opts = {}) {
  const catalog = await loadCatalog();
  const doc = loadFile(file);
  const sourceText = opts.source === false ? null : readDocText(file, catalog);
  return render(doc, catalog, { baseDir: path.dirname(path.resolve(file)), themeDirs: workspaceDirs(file, 'themes'), partDirs: workspaceDirs(file, 'parts'), sourceText, sourceName: DOC_NAME.test(file) ? path.basename(file) : '', ...opts });
}

/**
 * render の engine: 'shared' が返した仕組みのファイルを、HTML の出力先の横に書く。
 * 名前が中身の hash なので、同じ名前のファイルが既にあれば書かない
 * @returns {string[]} 書いたファイル
 */
export function writeEngineFiles(htmlFile, engineFiles = []) {
  const written = [];
  for (const f of engineFiles) {
    const abs = path.join(path.dirname(path.resolve(htmlFile)), f.name);
    if (fs.existsSync(abs)) continue;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.text);
    written.push(abs);
  }
  return written;
}

/** ファイルを読んで検証する (読み込みの誤りも同じ形で返す) */
export async function validateFile(file) {
  const catalog = await loadCatalog();
  let doc;
  try { doc = loadFile(file); } catch (e) {
    if (e instanceof LoadError) return { ok: false, errors: e.errors, warnings: [] };
    throw e;
  }
  return validate(doc, catalog, { baseDir: path.dirname(path.resolve(file)), themeDirs: workspaceDirs(file, 'themes'), partDirs: workspaceDirs(file, 'parts') });
}
