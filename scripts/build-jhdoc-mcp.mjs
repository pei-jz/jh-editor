/**
 * JH Doc の CLI と MCP サーバーを兼ねた jhdoc.exe を、配布物 (インストーラ・ポータブル版) に入れる形に組み立てる。
 *
 *   node scripts/build-jhdoc-mcp.mjs        → target/jhdoc-mcp/jhdoc.exe
 *
 * 利用者の PC に Node が要らないよう、外側 (入口・ファイル・ブラウザとのやり取り) は Rust、描画と MCP の道具は
 * 今の JS のまま QuickJS で動かす (packages/jhdoc-exe)。ファイルは exe 1 つで、ほかに置くものはない。
 *
 *   target/jhdoc-exe/files/     exe に埋めるもの (packages/jhdoc-exe/build.rs が読む)
 *     main.js                   packages/jhdoc-exe/js/main.js と、エンジン・部品の JS・MCP の SDK・yaml・zod・ajv をまとめたもの
 *     mcp/package.json          版 (サーバーが自分の版として読む)
 *     pkg/                      エンジンが実行時に読むもの (catalog・runtime・themes・blueprints・schema)
 *       dist/                   esbuild の代わり: 詰めた CSS・JS と、ブラウザで描く束
 *   target/jhdoc-exe/cargo/     cargo の出力
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { buildClientBundle, minifyText } from '../packages/jhdoc/src/env-node.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JHDOC = path.join(repo, 'packages', 'jhdoc');
const MCP = path.join(repo, 'packages', 'jhdoc-mcp');
const EXE = path.join(repo, 'packages', 'jhdoc-exe');
const WORK = path.join(repo, 'target', 'jhdoc-exe');
export const OUT_DIR = path.join(repo, 'target', 'jhdoc-mcp');

/** 実行時に読むフォルダ。ここに無いものは埋めない */
const ASSET_DIRS = ['catalog', 'runtime', 'themes', 'blueprints', 'schema'];
/** main.js にまとめるので、別には埋めないファイル */
const isPartCode = (rel) => /^catalog\/parts\/[^/]+\/(render|check)\.js$/.test(rel);

/** exe の中の場所。import.meta.url はどのモジュールもこれになる (server.mjs が横の package.json を読む) */
const META_URL = 'file:///jhdoc:/mcp/server.mjs';
const PKG_ROOT = 'jhdoc:\\pkg';

/** Node の機能と、Node 用の実装を、exe 用のものに差し替える */
const exeModules = {
  name: 'jhdoc-exe-modules',
  setup(b) {
    const js = (name) => ({ path: path.join(EXE, 'js', name) });
    b.onResolve({ filter: /^node:/ }, ({ path: name }) => js({ 'node:fs': 'node-fs.js', 'node:path': 'node-path.js' }[name] || 'node-misc.js'));
    b.onResolve({ filter: /^(process|buffer)$/ }, () => js('node-misc.js'));
    // zod の誤りの文の、英語以外の訳 (240KB)。使わない
    b.onLoad({ filter: /[\\/]zod[\\/]v4[\\/]locales[\\/]index\.js$/ }, () => ({ contents: '' }));
    b.onResolve({ filter: /\/cdp-launch\.js$/ }, () => js('cdp-launch.js'));
  },
};

/** 束の入口: 全部の部品の JS を名前で引けるようにして (catalog.js の partModules)、main.js を動かす */
function entrySource() {
  const { parts } = JSON.parse(fs.readFileSync(path.join(JHDOC, 'catalog', 'catalog.json'), 'utf8'));
  const load = (name, file) => {
    const f = path.join(JHDOC, 'catalog', 'parts', name, file);
    return fs.existsSync(f) ? `require(${JSON.stringify(f)}).default` : 'null';
  };
  return [
    `require(${JSON.stringify(path.join(EXE, 'js', 'globals.js'))});`,
    `globalThis.__JHDOC_PKG_ROOT__ = ${JSON.stringify(PKG_ROOT)};`,
    'globalThis.__JHDOC_PART_MODULES__ = {',
    ...parts.map((name) => `  ${JSON.stringify(name)}: { render: ${load(name, 'render.js')}, check: ${load(name, 'check.js')} },`),
    '};',
    `require(${JSON.stringify(path.join(EXE, 'js', 'main.js'))});`,
  ].join('\n');
}

/**
 * exe で動かす JS を 1 つにまとめる。metafile は make-third-party-notices.mjs が、
 * 実際に入るパッケージを知るのに使う
 */
export async function bundleJs() {
  const r = await esbuild.build({
    stdin: { contents: entrySource(), resolveDir: repo, sourcefile: 'jhdoc-exe-entry.js', loader: 'js' },
    bundle: true,
    platform: 'neutral',
    mainFields: ['module', 'main'],
    conditions: ['import'],
    format: 'esm',
    target: 'es2023',
    define: { 'import.meta.url': JSON.stringify(META_URL) },
    plugins: [exeModules],
    minifyWhitespace: true,
    minifySyntax: true,
    legalComments: 'none',
    charset: 'utf8',
    metafile: true,
    write: false,
    logLevel: 'warning',
  });
  return { code: r.outputFiles[0].text, metafile: r.metafile };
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

function walkFiles(dir, rel = '') {
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((ent) => {
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    return ent.isDirectory() ? walkFiles(dir, r) : [r];
  });
}

/** exe に埋めるファイル { 場所: 中身 } */
async function embeddedFiles() {
  const read = (...p) => fs.readFileSync(path.join(...p), 'utf8').split('\r\n').join('\n');
  const version = (dir) => {
    const { name, version: v, license } = JSON.parse(read(dir, 'package.json'));
    return `${JSON.stringify({ name, version: v, private: true, license }, null, 2)}\n`;
  };
  const files = {
    'main.js': (await bundleJs()).code,
    'mcp/package.json': version(MCP),
    'pkg/package.json': version(JHDOC),
  };
  for (const kind of ['json', 'yaml']) files[`pkg/dist/client-${kind}.js`] = buildClientBundle({ kind });
  for (const dir of ASSET_DIRS) {
    for (const rel of walkFiles(path.join(JHDOC, dir)).map((r) => `${dir}/${r}`).filter((r) => !isPartCode(r))) {
      const text = files[`pkg/${rel}`] = read(JHDOC, rel);
      if (/\.(css|js)$/.test(rel)) files[`pkg/dist/min/${rel}`] = minifyText(text, rel.endsWith('.css') ? 'css' : 'js');
    }
  }
  return files;
}

/** dir の中身を files と同じにする。変わらないファイルには触らない (cargo が組み直さずに済む) */
function syncDir(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  for (const rel of walkFiles(dir)) if (!(rel in files)) fs.rmSync(path.join(dir, rel));
  for (const [rel, text] of Object.entries(files)) {
    const f = path.join(dir, rel);
    if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === text) continue;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
}

/** 組み立てて、できた exe の場所を返す */
export async function build() {
  if (process.platform !== 'win32') throw new Error('jhdoc.exe は Windows で組み立ててください');
  const files = path.join(WORK, 'files');
  syncDir(files, await embeddedFiles());

  const target = path.join(WORK, 'cargo');
  const cargoHome = process.env.CARGO_HOME || path.join(os.homedir(), '.cargo');
  const flags = [
    // VC++ の実行時ライブラリが入っていない PC でも動くように
    '-Ctarget-feature=+crt-static',
    // 組み立てた PC の利用者名を、exe の中のファイル名に残さない
    `--remap-path-prefix=${os.homedir()}=home`, `--remap-path-prefix=${cargoHome}=cargo`, `--remap-path-prefix=${repo}=jh-editor`,
  ];
  execFileSync('cargo', ['build', '--release', '--locked', '--manifest-path', path.join(EXE, 'Cargo.toml'), '--target-dir', target], {
    stdio: 'inherit',
    env: { ...process.env, JHDOC_EXE_FILES: files, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') },
  });

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const exe = path.join(OUT_DIR, 'jhdoc.exe');
  fs.copyFileSync(path.join(target, 'release', 'jhdoc.exe'), exe);
  return exe;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const exe = await build();
  console.log(`jhdoc: ${path.relative(repo, exe)} (${(fs.statSync(exe).size / 1048576).toFixed(1)} MB)`);
}
