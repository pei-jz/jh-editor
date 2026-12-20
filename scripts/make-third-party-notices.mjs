#!/usr/bin/env node
/**
 * 配布物に同梱している第三者コードの著作権表示を集めて
 * `THIRD-PARTY-NOTICES.md` を作る。
 *
 * MIT と BSD は「著作権表示と許諾文を複製物に含めること」を条件にしていて、
 * これはソース配布だけの話ではない。インストーラの中にライブラリのコードが
 * 入っている以上、バイナリ配布にも同じ条件がかかる。守らなければライセンス
 * 違反になる。自分のコードを何で出すかとは別の話で、選べる余地はない。
 *
 * 手で書かない。依存は増えるし版も上がるので、手書きの一覧は必ず古くなる。
 * 古くなった時点で、それは表記があるだけで条件を満たしていない。
 *
 *   node scripts/make-third-party-notices.mjs
 *
 * 対象は 3 つある。どれも成果物に入る。
 *   - npm の依存      … Vite が dist へバンドルする
 *   - jhdoc.exe       … jhdoc-mcp/ に同梱する (scripts/build-jhdoc-mcp.mjs)。束ねた npm のパッケージと、
 *                       QuickJS とそれを包むクレート (packages/jhdoc-exe)
 *   - Rust のクレート … exe にリンクされる
 *
 * `public/lib/` に直接置いてあるものは node_modules に無いので、手で
 * VENDORED に足す。ここだけは自動で拾えない。
 */

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');

/** ライセンス本文が入っていそうなファイル名。 */
const LICENSE_FILES = /^(LICEN[CS]E|COPYING|NOTICE)([-.].*)?$/i;

/**
 * `public/lib/` へ直接置いているものと、ビルドが node_modules から直接コピーする
 * もの。どちらも依存グラフに現れず、放っておくと表記から漏れる。
 */
const VENDORED = [
    {
        name: 'marked',
        file: 'public/lib/marked.min.js',
        license: 'MIT',
        homepage: 'https://github.com/markedjs/marked',
    },
    {
        name: 'mermaid',
        file: 'public/lib/mermaid.min.js',
        license: 'MIT',
        homepage: 'https://github.com/mermaid-js/mermaid',
    },
    // pdf.js のデータファイル。scripts/pdfjs-assets.js が node_modules から
    // dist/pdfjs/ へ出す。pdfjs-dist 本体とは別の権利者・別のライセンスで、
    // 本文はそれぞれのファイルにしか無いので、ここで拾う。
    {
        name: 'Adobe CMap resources (pdfjs-dist/cmaps)',
        file: 'node_modules/pdfjs-dist/cmaps/LICENSE',
        licenseFile: 'node_modules/pdfjs-dist/cmaps/LICENSE',
        license: 'BSD-3-Clause',
        homepage: 'https://github.com/adobe-type-tools/cmap-resources',
    },
    {
        name: 'Foxit standard fonts (pdfjs-dist/standard_fonts)',
        file: 'node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT',
        licenseFile: 'node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT',
        license: 'BSD-3-Clause',
        homepage: 'https://pdfium.googlesource.com/pdfium/',
    },
    {
        name: 'PDFium JBIG2 decoder (pdfjs-dist/wasm)',
        file: 'node_modules/pdfjs-dist/wasm/LICENSE_JBIG2',
        licenseFile: 'node_modules/pdfjs-dist/wasm/LICENSE_JBIG2',
        license: 'BSD-3-Clause',
        homepage: 'https://pdfium.googlesource.com/pdfium/',
    },
    {
        name: 'pdf.js JBIG2 decoder build (pdfjs-dist/wasm)',
        file: 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_JBIG2',
        licenseFile: 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_JBIG2',
        license: 'Apache-2.0',
        homepage: 'https://github.com/mozilla/pdf.js',
    },
    {
        name: 'OpenJPEG (pdfjs-dist/wasm)',
        file: 'node_modules/pdfjs-dist/wasm/LICENSE_OPENJPEG',
        licenseFile: 'node_modules/pdfjs-dist/wasm/LICENSE_OPENJPEG',
        license: 'BSD-2-Clause',
        homepage: 'https://github.com/uclouvain/openjpeg',
    },
    {
        name: 'pdf.js OpenJPEG decoder build (pdfjs-dist/wasm)',
        file: 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_OPENJPEG',
        licenseFile: 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_OPENJPEG',
        license: 'BSD-2-Clause',
        homepage: 'https://github.com/mozilla/pdf.js',
    },
];

const die = (msg) => { console.error('error: ' + msg); process.exit(1); };

/** ディレクトリ直下からライセンス本文を読む。 */
function licenseTextFrom(dir) {
    if (!dir || !existsSync(dir)) return null;
    let names;
    try { names = readdirSync(dir); } catch { return null; }
    const hits = names.filter((n) => LICENSE_FILES.test(n)).sort();
    if (!hits.length) return null;
    const parts = [];
    for (const n of hits) {
        try {
            const body = readFileSync(join(dir, n), 'utf8').trim();
            if (body) parts.push(hits.length > 1 ? `--- ${n} ---\n${body}` : body);
        } catch { /* 読めないものは飛ばす */ }
    }
    return parts.length ? parts.join('\n\n') : null;
}

// ---------------------------------------------------------------- npm

/**
 * package.json の dependencies から推移的にたどる。devDependencies は
 * 成果物に入らないので追わない。
 */
function collectNpm() {
    const seen = new Map();
    const rootPkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));

    const resolve = (name, fromDir) => {
        let dir = fromDir;
        for (;;) {
            const cand = join(dir, 'node_modules', name);
            if (existsSync(join(cand, 'package.json'))) return cand;
            const up = dirname(dir);
            if (up === dir) return null;
            dir = up;
        }
    };

    const walk = (name, fromDir) => {
        const dir = resolve(name, fromDir);
        if (!dir) return;                       // 任意依存が入っていない等
        let pkg;
        try { pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')); }
        catch { return; }

        const key = `${pkg.name}@${pkg.version}`;
        if (seen.has(key)) return;
        seen.set(key, {
            name: pkg.name,
            version: pkg.version,
            license: pkg.license || pkg.licenses?.[0]?.type || null,
            homepage: pkg.homepage || pkg.repository?.url || pkg.repository || null,
            text: licenseTextFrom(dir),
        });

        for (const dep of Object.keys(pkg.dependencies || {})) walk(dep, dir);
    };

    for (const dep of Object.keys(rootPkg.dependencies || {})) walk(dep, repo);
    return [...seen.values()];
}

// ------------------------------------------------------- jhdoc.exe の JS

/**
 * jhdoc.exe に埋めた JS に入るもの。依存を package.json からたどると、MCP の SDK が
 * 持っている HTTP のサーバー部品 (使っていない) まで並ぶので、esbuild が
 * 実際に束ねたパッケージ (metafile) を取る。
 */
async function collectMcp() {
    const { bundleJs, bundledPackageDirs } = await import('./build-jhdoc-mcp.mjs');
    const { metafile } = await bundleJs();
    const dirs = bundledPackageDirs(metafile);
    const seen = new Map();
    for (const rel of dirs) {
        const dir = join(repo, rel);
        let pkg;
        try { pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')); }
        catch { die(`${rel}/package.json を読めない`); }
        const key = `${pkg.name}@${pkg.version}`;
        if (seen.has(key)) continue;
        seen.set(key, {
            name: pkg.name,
            version: pkg.version,
            license: pkg.license || pkg.licenses?.[0]?.type || null,
            homepage: pkg.homepage || pkg.repository?.url || pkg.repository || null,
            text: licenseTextFrom(dir),
        });
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// --------------------------------------------------------------- cargo

/**
 * cargo metadata から、実際にリンクされるクレートだけを取る。
 *
 * --filter-platform を付けないと、Android や Linux でしか使われないものまで
 * 並ぶ。配っていないプラットフォームの依存を載せた表記は、正確ではなく
 * ただ長いだけで、本当に同梱しているものを探しにくくする。
 */
const TARGET = process.env.NOTICES_TARGET || 'x86_64-pc-windows-msvc';

/** @param {string} dir Cargo.toml のあるフォルダ */
function collectCargo(dir) {
    let meta;
    try {
        const out = execFileSync(
            'cargo',
            ['metadata', '--format-version', '1', '--locked',
             '--filter-platform', TARGET],
            { cwd: join(repo, dir), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
        );
        meta = JSON.parse(out);
    } catch (e) {
        console.warn('warn: cargo metadata を実行できないので Rust 側を飛ばす');
        console.warn('      ' + (e.message || e).split('\n')[0]);
        return [];
    }

    // resolve.nodes に出るのが依存グラフ。ワークスペース自身は除く。
    const members = new Set(meta.workspace_members || []);
    const byId = new Map(meta.packages.map((p) => [p.id, p]));
    const ids = (meta.resolve?.nodes || []).map((n) => n.id).filter((id) => !members.has(id));

    return ids
        .map((id) => byId.get(id))
        .filter(Boolean)
        .map((p) => ({
            name: p.name,
            version: p.version,
            license: p.license || (p.license_file ? 'see license file' : null),
            homepage: p.repository || p.homepage || null,
            // manifest_path は <crate>/Cargo.toml を指す。
            text: licenseTextFrom(p.manifest_path ? dirname(p.manifest_path) : null),
            dir: dirname(p.manifest_path),
        }));
}

/**
 * jhdoc.exe にリンクされるクレート。rquickjs-sys は QuickJS-NG の C のソースを
 * 抱えていて、それは別の権利者のものなので 1 件として立てる。
 */
function collectExe() {
    const crates = collectCargo('packages/jhdoc-exe');
    const sys = crates.find((c) => c.name === 'rquickjs-sys');
    if (!sys) die('packages/jhdoc-exe のクレートを調べられない');
    const text = licenseTextFrom(join(sys.dir, 'quickjs'));
    if (!text) die('QuickJS-NG のライセンス本文が見つからない');
    return [...crates, { name: 'QuickJS-NG (rquickjs-sys に同梱)', version: '', license: 'MIT', homepage: 'https://github.com/quickjs-ng/quickjs', text }];
}

// -------------------------------------------------------------- output

/**
 * 本文が一字一句同じものはまとめて 1 回だけ載せる。
 *
 * Apache-2.0 の本文はどのクレートでも同一で、windows-sys 系だけで 400 回
 * 近く繰り返される。並べても情報は増えず、MIT の著作権者行のように本当に
 * 固有のものが埋もれる。求められているのは著作権表示と許諾文を含めること
 * であって、パッケージごとに別々の写しを置くことではない。どのパッケージ
 * がどの本文に対応するかが辿れればよい。
 */
function section(title, items) {
    const lines = [`## ${title}`, ''];
    if (!items.length) {
        lines.push('（なし）', '');
        return lines.join('\n');
    }

    const groups = new Map();
    for (const it of [...items].sort((a, b) => a.name.localeCompare(b.name))) {
        const key = it.text || `\u0000no-text:${it.license || 'unknown'}`;
        if (!groups.has(key)) groups.set(key, { text: it.text, members: [] });
        groups.get(key).members.push(it);
    }

    lines.push(`${items.length} 件（本文 ${groups.size} 種）。`, '');

    let n = 0;
    for (const g of groups.values()) {
        n += 1;
        const label = g.members.length === 1
            ? `${g.members[0].name} ${g.members[0].version || ''}`.trim()
            : `${g.members[0].name} ほか ${g.members.length - 1} 件`;
        lines.push(`### ${n}. ${label}`, '');

        for (const m of g.members) {
            const url = m.homepage ? ` — ${String(m.homepage).replace(/^git\+|\.git$/g, '')}` : '';
            lines.push(`- \`${m.name}${m.version ? ' ' + m.version : ''}\` （${m.license || 'ライセンス不明'}）${url}`);
        }
        lines.push('');

        if (g.text) {
            lines.push('```text', g.text, '```', '');
        } else {
            lines.push(
                '> 配布物にライセンス本文が同梱されていなかった。上記の URL を参照のこと。',
                '',
            );
        }
    }
    return lines.join('\n');
}

const npm = collectNpm();
const mcp = await collectMcp();
const exe = collectExe();
const cargo = collectCargo('src-tauri');
const vendored = VENDORED.map((v) => {
    if (!existsSync(join(repo, v.file))) die(`${v.file} が無い。VENDORED の記述が古い`);
    const text = v.licenseFile
        ? readFileSync(join(repo, v.licenseFile), 'utf8').replace(/\r\n/g, '\n').trim()
        : null;
    return { ...v, version: '', text };
});

if (!npm.length) die('npm の依存を 1 件も拾えなかった。node_modules はあるか');

const header = `# 第三者ライセンス表記

J.H Editor には以下の第三者ソフトウェアが含まれています。それぞれの著作権は
各権利者に帰属し、以下に示す条件のもとで再配布しています。

J.H Editor 自体のライセンスは同梱の \`LICENSE\`（MIT）を参照してください。

このファイルは \`scripts/make-third-party-notices.mjs\` で生成しています。
依存を追加・更新したら再生成してください。手で編集しないこと。

生成日時: ${new Date().toISOString()}

`;

const body = [
    header,
    section('npm パッケージ', npm),
    section('直接同梱しているライブラリ', vendored),
    section('jhdoc-mcp/jhdoc.exe に埋めた JS', mcp),
    section('jhdoc-mcp/jhdoc.exe の QuickJS と Rust クレート', exe),
    section(`Rust クレート (${TARGET})`, cargo),
].join('\n');

const out = join(repo, 'THIRD-PARTY-NOTICES.md');
writeFileSync(out, body, 'utf8');

console.log('THIRD-PARTY-NOTICES.md を生成しました:');
console.log('  ' + out);
console.log('');
console.log(`  npm パッケージ   ${npm.length} 件 (本文あり ${npm.filter((x) => x.text).length})`);
console.log(`  直接同梱         ${vendored.length} 件`);
console.log(`  jhdoc.exe の JS  ${mcp.length} 件 (本文あり ${mcp.filter((x) => x.text).length})`);
console.log(`  jhdoc.exe の外側 ${exe.length} 件 (本文あり ${exe.filter((x) => x.text).length})`);
console.log(`  Rust クレート    ${cargo.length} 件 (本文あり ${cargo.filter((x) => x.text).length}) [${TARGET}]`);
