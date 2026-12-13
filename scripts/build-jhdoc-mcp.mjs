/**
 * JH Doc の MCP サーバーを、配布物 (インストーラ・ポータブル版) に入れる形に組み立てる。
 *
 *   node scripts/build-jhdoc-mcp.mjs        → target/jhdoc-mcp/
 *
 * 動かすのは利用者の Node (node server.mjs)。node_modules を丸ごと配らずに済むよう、
 * サーバーと JH Doc のエンジン、MCP の SDK・yaml・zod・ajv を esbuild で 1 ファイルにまとめる。
 *
 *   target/jhdoc-mcp/
 *     server.mjs              まとめたサーバー
 *     package.json            版 (サーバーが自分の版として読む) と "type": "module"
 *     jhdoc/                  エンジンが実行時に読むもの (catalog・runtime・themes・blueprints・schema)
 *       dist/                 esbuild の代わり: 詰めた CSS・JS と、ブラウザで描く束
 *     node_modules/playwright-core/   画面写真・PDF・監査で使う。中身が多く、まとめられない
 *
 * 部品の render.js は実行時に読み込む (catalog.js)。catalog/ のまま置き、jhdoc/package.json の
 * "type": "module" で ES モジュールとして読ませる。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JHDOC = path.join(repo, 'packages', 'jhdoc');
const MCP = path.join(repo, 'packages', 'jhdoc-mcp');
export const OUT_DIR = path.join(repo, 'target', 'jhdoc-mcp');

/** 実行時に読むフォルダ。ここに無いものは配らない */
const ASSET_DIRS = ['catalog', 'runtime', 'themes', 'blueprints', 'schema'];

/** 束の頭。エンジンに、横に置いたパッケージの場所を教える (env-node.js の PKG_ROOT) */
const BANNER = [
  "import { createRequire as __jhRequire } from 'node:module';",
  "import { fileURLToPath as __jhPath } from 'node:url';",
  "import { dirname as __jhDir, join as __jhJoin } from 'node:path';",
  'const require = __jhRequire(import.meta.url);',
  "globalThis.__JHDOC_PKG_ROOT__ = __jhJoin(__jhDir(__jhPath(import.meta.url)), 'jhdoc');",
].join('\n');

/**
 * サーバーを 1 ファイルにまとめる。write: false なら書かずに metafile だけ返す
 * (make-third-party-notices.mjs が、実際に入るパッケージを知るのに使う)。
 */
export async function bundleServer({ write = true } = {}) {
  return esbuild.build({
    entryPoints: [path.join(MCP, 'server.mjs')],
    outfile: path.join(OUT_DIR, 'server.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    // playwright-core は node_modules ごと置く。esbuild は無い前提で、要る物は dist/ に作っておく
    external: ['playwright-core', 'esbuild'],
    banner: { js: BANNER },
    legalComments: 'none',
    charset: 'utf8',
    metafile: true,
    write,
    logLevel: 'warning',
  });
}

/** 束に入った npm パッケージの置き場所 (repo からの相対、node_modules/<名前> まで) */
export function bundledPackageDirs(metafile) {
  const out = new Set();
  for (const input of Object.keys(metafile.inputs)) {
    const m = input.replace(/\\/g, '/').match(/^(.*?node_modules\/(?:@[^/]+\/)?[^/]+)\//);
    if (m) out.add(m[1]);
  }
  return [...out];
}

function copyDir(from, to, filter = () => true) {
  fs.mkdirSync(to, { recursive: true });
  for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, ent.name);
    const b = path.join(to, ent.name);
    if (ent.isDirectory()) copyDir(a, b, filter);
    else if (filter(a)) fs.copyFileSync(a, b);
  }
}

function walkFiles(dir, rel = '') {
  const out = [];
  for (const ent of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...walkFiles(dir, r));
    else out.push(r);
  }
  return out;
}

export async function build() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  await bundleServer();
  const mcpPkg = JSON.parse(fs.readFileSync(path.join(MCP, 'package.json'), 'utf8'));
  fs.writeFileSync(path.join(OUT_DIR, 'package.json'), JSON.stringify({
    name: mcpPkg.name, version: mcpPkg.version, private: true, type: 'module', license: mcpPkg.license,
  }, null, 2) + '\n');

  // エンジンの実行時のファイル。テスト用の sample.yaml などは要らないが、部品の見本として
  // get_guide が読むので、catalog は丸ごと置く
  const pkgDir = path.join(OUT_DIR, 'jhdoc');
  for (const d of ASSET_DIRS) copyDir(path.join(JHDOC, d), path.join(pkgDir, d));
  const jhPkg = JSON.parse(fs.readFileSync(path.join(JHDOC, 'package.json'), 'utf8'));
  fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({
    name: jhPkg.name, version: jhPkg.version, private: true, type: 'module', license: jhPkg.license,
  }, null, 2) + '\n');

  // esbuild の代わりに、ここで作っておく (env-node.js が dist/ を先に見る)
  const { buildClientBundle, minifyText } = await import(pathToFileURL(path.join(JHDOC, 'src', 'env-node.js')).href);
  const dist = path.join(pkgDir, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  for (const kind of ['json', 'yaml']) fs.writeFileSync(path.join(dist, `client-${kind}.js`), buildClientBundle({ kind }));
  for (const d of ['runtime', 'catalog', 'themes']) {
    for (const rel of walkFiles(path.join(JHDOC, d))) {
      if (!/\.(css|js)$/.test(rel)) continue;
      const text = fs.readFileSync(path.join(JHDOC, d, rel), 'utf8').split('\r\n').join('\n');
      const target = path.join(dist, 'min', d, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, minifyText(text, rel.endsWith('.css') ? 'css' : 'js'));
    }
  }

  // playwright-core は依存を持たない。中身ごと置く
  const pw = path.join(repo, 'node_modules', 'playwright-core');
  copyDir(pw, path.join(OUT_DIR, 'node_modules', 'playwright-core'));

  return OUT_DIR;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = await build();
  const files = walkFiles(out);
  const bytes = files.reduce((n, f) => n + fs.statSync(path.join(out, f)).size, 0);
  console.log(`jhdoc-mcp: ${path.relative(repo, out)} (${files.length} files, ${(bytes / 1048576).toFixed(1)} MB)`);
}
