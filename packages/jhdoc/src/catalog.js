// 部品カタログ (仕様 7 章) を読む。
//
//   catalog/catalog.json        カタログの版・型ごとの規則・部品の一覧・共有の実行部品 (runtimes)
//   catalog/parts/<名前>/
//     part.json                 名前・スキーマ・バリエーション・子の扱い・AI 向けの説明
//     render.js                 データ → HTML (純粋な関数)
//     style.css                 トークンだけを参照する CSS
//     sample.yaml               プレビューとテストに使うデータ
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PKG_ROOT, readText } from './paths.js';

export const CATALOG_DIR = path.join(PKG_ROOT, 'catalog');

let cached = null;

/**
 * カタログを読む (1 プロセスで 1 回)。
 * @returns {Promise<{ version: number, types: object, runtimes: object, parts: Map<string, object> }>}
 */
export async function loadCatalog() {
  if (cached) return cached;
  const conf = JSON.parse(fs.readFileSync(path.join(CATALOG_DIR, 'catalog.json'), 'utf8'));
  const parts = new Map();
  for (const name of conf.parts) {
    const dir = path.join(CATALOG_DIR, 'parts', name);
    const def = JSON.parse(fs.readFileSync(path.join(dir, 'part.json'), 'utf8'));
    if (def.name !== name) throw new Error(`part.json の name が置き場所と違います: ${name}`);
    const cssFile = path.join(dir, 'style.css');
    const mod = await import(pathToFileURL(path.join(dir, 'render.js')).href);
    // check.js (任意): 図の部品の data の中の参照を調べる。スキーマに合った data を受け取り、誤りの文の配列を返す
    const checkFile = path.join(dir, 'check.js');
    const check = fs.existsSync(checkFile) ? (await import(pathToFileURL(checkFile).href)).default : null;
    parts.set(name, {
      ...def,
      dir,
      css: fs.existsSync(cssFile) ? readText(cssFile).trim() : '',
      render: mod.default,
      check,
    });
  }
  cached = { version: conf.catalog, types: conf.types, runtimes: conf.runtimes || {}, parts };
  return cached;
}

/** 部品のデータを検証するスキーマ (caption を宣言した部品には caption を足す) */
export function partDataSchema(part) {
  const schema = structuredClone(part.schema || { type: 'object', properties: {}, additionalProperties: false });
  schema.properties = schema.properties || {};
  if (part.caption) schema.properties.caption = { type: 'string', minLength: 1, 'x-jh-edit': 'inline', 'x-jh-format': 'inline-markup' };
  if (part.children && part.children !== 'none') schema.properties.children = { type: 'array' };
  for (const slot of part.slots || []) schema.properties[slot] = { type: 'array', minItems: 1 };
  return schema;
}
