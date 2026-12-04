// JH Doc の描画エンジン (入口)
//
//   const catalog = await loadCatalog();
//   const doc = loadFile('proposal.jhdoc.yaml');
//   const { errors } = validate(doc, catalog, { baseDir });
//   const { html } = render(doc, catalog, { baseDir });
import fs from 'node:fs';
import path from 'node:path';
import { loadCatalog } from './catalog.js';
import { loadFile, parseSource, LoadError } from './load.js';
import { validate } from './validate.js';
import { render, ValidationError } from './render.js';

export { loadCatalog, loadFile, parseSource, LoadError, validate, render, ValidationError };
export { parseInline, inlineToHtml } from './inline.js';
export { checkTokens, builtinThemes } from './theme.js';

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

/** ファイルを読んで描画する */
export async function renderFile(file, opts = {}) {
  const catalog = await loadCatalog();
  const doc = loadFile(file);
  return render(doc, catalog, { baseDir: path.dirname(path.resolve(file)), ...opts });
}

/** ファイルを読んで検証する (読み込みの誤りも同じ形で返す) */
export async function validateFile(file) {
  const catalog = await loadCatalog();
  let doc;
  try { doc = loadFile(file); } catch (e) {
    if (e instanceof LoadError) return { ok: false, errors: e.errors, warnings: [] };
    throw e;
  }
  return validate(doc, catalog, { baseDir: path.dirname(path.resolve(file)) });
}
