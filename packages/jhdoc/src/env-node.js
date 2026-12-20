// Node の環境 (CLI・MCP サーバー・テスト)。ファイルはその場で読み、スキーマは ajv でその場で組み立てる
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import Ajv2020 from 'ajv/dist/2020.js';
import { partDataSchema, AJV_OPTIONS, AJV_KEYWORDS } from './schema-util.js';

// 配布版の jhdoc.exe (scripts/build-jhdoc-mcp.mjs) は 1 ファイルにまとめてあり、import.meta.url は
// exe を指す。束の頭で globalThis.__JHDOC_PKG_ROOT__ に、横に置いたパッケージのフォルダを入れてある
export const PKG_ROOT = globalThis.__JHDOC_PKG_ROOT__
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 配布版は esbuild を持たない。詰めた CSS・JS とブラウザで描く束は、ビルドのときに dist/ へ作っておく
const PREBUILT = path.join(PKG_ROOT, 'dist');
// 改行は LF にそろえる (git の autocrlf で CRLF になっても、出力のバイトが変わらないように)
const readText = (file) => fs.readFileSync(file, 'utf8').split('\r\n').join('\n');

let validators = null;

function buildValidators() {
  const ajv = new Ajv2020(AJV_OPTIONS);
  for (const k of AJV_KEYWORDS) ajv.addKeyword(k);
  const schema = JSON.parse(readText(path.join(PKG_ROOT, 'schema', 'jhdoc.schema.json')));
  const outer = ajv.compile(schema);
  const block = ajv.getSchema(`${schema.$id}#/$defs/block`);
  const parts = new Map();
  return {
    outer,
    block,
    part(p) {
      if (!parts.has(p.name)) parts.set(p.name, ajv.compile(partDataSchema(p)));
      return parts.get(p.name);
    },
  };
}

export const nodeEnv = {
  path,
  pkgText: (...p) => readText(path.join(PKG_ROOT, ...p)),
  pkgMin: (...p) => minified(p.join('/')),
  pkgPath: (...p) => path.join(PKG_ROOT, ...p),
  pkgList: (dir) => {
    const d = path.join(PKG_ROOT, dir);
    return fs.existsSync(d) ? fs.readdirSync(d).sort() : [];
  },
  pkgVersion: () => JSON.parse(readText(path.join(PKG_ROOT, 'package.json'))).version,
  exists: (file) => fs.existsSync(file),
  readText,
  readBase64: (file) => fs.readFileSync(file).toString('base64'),
  listDir: (dir) => (fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? fs.readdirSync(dir).sort() : []),
  validators: () => (validators ||= buildValidators()),
  clientBundle: (kind = 'json') => (clientBundleText[kind] ??= buildClientBundle({ kind })),
};

const clientBundleText = {};
const minText = new Map();

/** CSS・JS の空白とコメントを詰める。esbuild がない所では、そのまま返す (大きいだけで、働きは同じ) */
export function minifyText(text, loader) {
  let esbuild;
  try { esbuild = createRequire(import.meta.url)('esbuild'); } catch (e) { return text; }
  return esbuild.transformSync(text, { loader, minify: true, charset: 'utf8', legalComments: 'none', target: 'es2019', ...(loader === 'css' ? { target: 'chrome111' } : {}) }).code.trim();
}
function minified(rel) {
  if (!minText.has(rel)) {
    const pre = path.join(PREBUILT, 'min', rel);
    minText.set(rel, fs.existsSync(pre)
      ? readText(pre)
      : minifyText(readText(path.join(PKG_ROOT, rel)), rel.endsWith('.css') ? 'css' : 'js'));
  }
  return minText.get(rel);
}


/**
 * 本文をブラウザで描く束 (render の draw: 'client')。src/client.js と、カタログの全部の部品の render.js を
 * esbuild で 1 つの script にする。部品の part.json は描くのに使う値だけを入れる (スキーマやガイドは入れない)。
 * kind: 'json' は読んだデータ (JSON) から描く束、'yaml' は原文の YAML も読める束 (YAML の読み込みが入り 100KB ほど大きい)。
 * 1 プロセスで種類ごとに 1 回だけ作る。esbuild は開発用の依存なので、無ければ分かる言葉で止める
 */
export function buildClientBundle({ kind = 'json' } = {}) {
  const pre = path.join(PREBUILT, `client-${kind}.js`);
  if (fs.existsSync(pre)) return readText(pre);
  let esbuild;
  try { esbuild = createRequire(import.meta.url)('esbuild'); } catch (e) {
    throw new Error('本文をブラウザで描く (draw: client) には esbuild が要ります (npm install で入ります)');
  }
  const conf = JSON.parse(readText(path.join(PKG_ROOT, 'catalog', 'catalog.json')));
  const KEEP = ['name', 'children', 'caption', 'numberItems', 'slots', 'uses', 'variants'];
  const entry = kind === 'yaml'
    ? `import { bootYaml as boot } from ${JSON.stringify(path.join(PKG_ROOT, 'src', 'client-yaml.js'))};`
    : `import { boot } from ${JSON.stringify(path.join(PKG_ROOT, 'src', 'client.js'))};`;
  const lines = [entry, 'const parts = new Map();'];
  conf.parts.forEach((name, i) => {
    const dir = path.join(PKG_ROOT, 'catalog', 'parts', name);
    const def = JSON.parse(readText(path.join(dir, 'part.json')));
    const meta = Object.fromEntries(KEEP.filter((k) => k in def).map((k) => [k, def[k]]));
    lines.push(`import r${i} from ${JSON.stringify(path.join(dir, 'render.js'))};`);
    lines.push(`parts.set(${JSON.stringify(name)}, Object.assign(${JSON.stringify(meta)}, { render: r${i} }));`);
  });
  lines.push('boot(parts);');
  const out = esbuild.buildSync({
    stdin: { contents: lines.join('\n'), resolveDir: PKG_ROOT, sourcefile: 'jhdoc-client-entry.js', loader: 'js' },
    bundle: true, write: false, format: 'iife', target: 'es2019', minify: true, legalComments: 'none', charset: 'utf8',
  });
  return out.outputFiles[0].text;
}
