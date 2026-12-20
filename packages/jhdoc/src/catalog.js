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
import { PKG_ROOT, nodeEnv } from './env-node.js';
import { setEnv } from './env.js';
import { partDataSchema } from './schema-util.js';

// Node で使うときは、このモジュールを読んだ時点で Node の環境にする
setEnv(nodeEnv);
const readText = nodeEnv.readText;
export { partDataSchema };

export const CATALOG_DIR = path.join(PKG_ROOT, 'catalog');

let cached = null;

/**
 * 部品の JS (render.js・check.js)。Windows 用の jhdoc.exe は外のファイルを import() できないので、ビルドのときに
 * 全部の部品を束ね、globalThis.__JHDOC_PART_MODULES__ ({ 名前: { render, check } }) に入れてある (scripts/build-jhdoc-mcp.mjs)
 */
async function partModules(name, dir) {
  const bundled = globalThis.__JHDOC_PART_MODULES__;
  if (bundled) {
    if (!bundled[name]) throw new Error(`部品の JS が束に入っていません: ${name}`);
    return bundled[name];
  }
  const load = async (file) => (await import(pathToFileURL(path.join(dir, file)).href)).default;
  // check.js (任意): 図の部品の data の中の参照を調べる。スキーマに合った data を受け取り、誤りの文の配列を返す
  return { render: await load('render.js'), check: fs.existsSync(path.join(dir, 'check.js')) ? await load('check.js') : null };
}

/**
 * カタログを読む (1 プロセスで 1 回)。
 * @returns {Promise<{ version: number, types: object, runtimes: object, parts: Map<string, object> }>}
 */
export async function loadCatalog() {
  setEnv(nodeEnv);
  if (cached) return cached;
  const conf = JSON.parse(fs.readFileSync(path.join(CATALOG_DIR, 'catalog.json'), 'utf8'));
  const parts = new Map();
  for (const name of conf.parts) {
    const dir = path.join(CATALOG_DIR, 'parts', name);
    const def = JSON.parse(fs.readFileSync(path.join(dir, 'part.json'), 'utf8'));
    if (def.name !== name) throw new Error(`part.json の name が置き場所と違います: ${name}`);
    const cssFile = path.join(dir, 'style.css');
    const { render, check } = await partModules(name, dir);
    parts.set(name, {
      ...def,
      dir,
      css: fs.existsSync(cssFile) ? readText(cssFile).trim() : '',
      render,
      check,
    });
  }
  cached = { version: conf.catalog, types: conf.types, runtimes: conf.runtimes || {}, parts };
  return cached;
}
