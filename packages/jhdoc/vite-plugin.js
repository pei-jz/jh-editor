// エディタ (Vite) にエンジンを組み込むためのプラグイン。
//
// エディタの画面ではファイルを同期的に読めず、CSP で eval も使えない。そこで、ビルドのときに
//   virtual:jhdoc-bundle      パッケージの中のファイル (カタログ・実行部品・テーマ・スキーマ・ひな形) と、
//                             各部品の render.js / check.js
//   virtual:jhdoc-validators  スキーマの検証関数 (ajv の standalone で前もって作ったコード)
// 本文をブラウザで描く束 (render の draw: 'client') も、files の client/jhdoc-client.js として渡す
// (エディタは esbuild を動かせないので、ここで作っておく)
// を作って渡す。画面の側では src/web.js がこれを受け取り、エンジンの環境にする。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import standaloneCodeMod from 'ajv/dist/standalone/index.js';
import { partDataSchema, AJV_OPTIONS, AJV_KEYWORDS } from './src/schema-util.js';
import { buildClientBundle, minifyText } from './src/env-node.js';

const standaloneCode = standaloneCodeMod.default || standaloneCodeMod;
const PKG_ROOT = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE = 'virtual:jhdoc-bundle';
const VALIDATORS = 'virtual:jhdoc-validators';

const readText = (f) => fs.readFileSync(f, 'utf8').split('\r\n').join('\n');
const rel = (f) => path.relative(PKG_ROOT, f).split(path.sep).join('/');
const list = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => re.test(n)).sort().map((n) => path.join(dir, n)) : []);
const importPath = (f) => f.split(path.sep).join('/');

/** 部品の一覧 (catalog.json の parts) */
function partNames() {
  return JSON.parse(readText(path.join(PKG_ROOT, 'catalog', 'catalog.json'))).parts;
}

/** 埋め込むファイル: パッケージの中の相対パス → 文字 */
function bundleFiles() {
  const files = [
    path.join(PKG_ROOT, 'package.json'),
    path.join(PKG_ROOT, 'catalog', 'catalog.json'),
    path.join(PKG_ROOT, 'schema', 'jhdoc.schema.json'),
    ...list(path.join(PKG_ROOT, 'runtime'), /\.(js|css)$/),
    ...list(path.join(PKG_ROOT, 'themes'), /\.css$/),
    ...list(path.join(PKG_ROOT, 'blueprints'), /\.ya?ml$/),
  ];
  for (const name of partNames()) {
    const dir = path.join(PKG_ROOT, 'catalog', 'parts', name);
    for (const f of ['part.json', 'style.css', 'sample.yaml']) if (fs.existsSync(path.join(dir, f))) files.push(path.join(dir, f));
  }
  return files;
}

function bundleModule(watch) {
  const files = bundleFiles();
  const out = {};
  for (const f of files) { watch(f); out[rel(f)] = readText(f); }
  // 書き出す HTML に入れる、詰めた CSS・JS
  for (const f of files) if (/\.(css|js)$/.test(f)) out['min/' + rel(f)] = minifyText(out[rel(f)], f.endsWith('.css') ? 'css' : 'js');
  // 束の元 (src の描く部分と部品の render.js) が変わったら作り直す
  for (const f of list(path.join(PKG_ROOT, 'src'), /\.js$/)) watch(f);
  out['client/jhdoc-client.js'] = buildClientBundle({ kind: 'json' });
  const lines = [];
  const mods = [];
  partNames().forEach((name, i) => {
    const dir = path.join(PKG_ROOT, 'catalog', 'parts', name);
    lines.push(`import r${i} from ${JSON.stringify(importPath(path.join(dir, 'render.js')))};`);
    const check = path.join(dir, 'check.js');
    if (fs.existsSync(check)) lines.push(`import c${i} from ${JSON.stringify(importPath(check))};`);
    mods.push(`${JSON.stringify(name)}: { render: r${i}, check: ${fs.existsSync(check) ? `c${i}` : 'null'} }`);
  });
  lines.push(`export const files = ${JSON.stringify(out)};`);
  lines.push(`export const modules = {\n  ${mods.join(',\n  ')}\n};`);
  return lines.join('\n');
}

// standalone のコードが require する ajv の実行部品を、同じ働きの小さな関数に置き換える
const RUNTIME = {
  'ajv/dist/runtime/ucs2length': `function (str) { let n = 0; for (const _ of String(str)) n++; return n; }`,
  'ajv/dist/runtime/equal': `function equal(a, b) {
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    if (a.constructor !== b.constructor) return false;
    if (Array.isArray(a)) { if (a.length !== b.length) return false; for (let i = a.length; i-- !== 0;) if (!equal(a[i], b[i])) return false; return true; }
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const k of keys) if (!Object.prototype.hasOwnProperty.call(b, k) || !equal(a[k], b[k])) return false;
    return true;
  }
  return a !== a && b !== b;
}`,
};

export function validatorsModule(watch = () => {}) {
  const ajv = new Ajv2020({ ...AJV_OPTIONS, code: { source: true, esm: true } });
  for (const k of AJV_KEYWORDS) ajv.addKeyword(k);
  const schemaFile = path.join(PKG_ROOT, 'schema', 'jhdoc.schema.json');
  watch(schemaFile);
  const schema = JSON.parse(readText(schemaFile));
  ajv.addSchema(schema);
  const refs = { outer: schema.$id, block: `${schema.$id}#/$defs/block` };
  const names = {};
  partNames().forEach((name, i) => {
    const partFile = path.join(PKG_ROOT, 'catalog', 'parts', name, 'part.json');
    watch(partFile);
    const def = JSON.parse(readText(partFile));
    const id = `jhdoc-part:${name}`;
    ajv.addSchema({ ...partDataSchema(def), $id: id });
    refs[`p${i}`] = id;
    names[name] = `p${i}`;
  });
  let code = standaloneCode(ajv, refs);
  code = code.replace(/require\("([^"]+)"\)\.default/g, (m, mod) => {
    if (!RUNTIME[mod]) throw new Error(`jhdoc: 置き換えられない ajv の実行部品です: ${mod}`);
    return `(${RUNTIME[mod]})`;
  });
  if (/\brequire\(/.test(code)) throw new Error('jhdoc: 検証関数のコードに require が残っています');
  return `${code}\nexport const parts = { ${Object.entries(names).map(([n, v]) => `${JSON.stringify(n)}: ${v}`).join(', ')} };\n`;
}

/** Vite のプラグイン */
export function jhdocPlugin() {
  return {
    name: 'jhdoc',
    resolveId(id) {
      if (id === BUNDLE || id === VALIDATORS) return '\0' + id;
      return null;
    },
    load(id) {
      const watch = (f) => this.addWatchFile(f);
      if (id === '\0' + BUNDLE) return bundleModule(watch);
      if (id === '\0' + VALIDATORS) return validatorsModule(watch);
      return null;
    },
    // addWatchFile は今あるファイルしか見ないので、パッケージにファイルを足した・消したときも作り直す
    // (足した実行部品やテーマが、開発サーバーを立ち上げ直すまで「ファイルがありません」にならないように)
    configureServer(server) {
      const dirs = ['runtime', 'themes', 'blueprints', 'catalog', 'schema', 'src'].map((d) => path.join(PKG_ROOT, d) + path.sep);
      const refresh = (file) => {
        const f = path.resolve(file);
        if (!dirs.some((d) => f.startsWith(d))) return;
        for (const id of ['\0' + BUNDLE, '\0' + VALIDATORS]) {
          const mod = server.moduleGraph.getModuleById(id);
          if (mod) server.moduleGraph.invalidateModule(mod);
        }
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.add(dirs);
      server.watcher.on('add', refresh);
      server.watcher.on('unlink', refresh);
    },
  };
}

export default jhdocPlugin;
