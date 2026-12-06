/**
 * JhDocHost.js — JH Doc (.jhdoc.yaml) をエディタで扱うための共通処理。
 *
 * 描画エンジンは packages/jhdoc にあり、画面の側では packages/jhdoc/src/web.js を使う。
 * パッケージの中のファイル (部品・テーマ・実行部品) と検証関数は、ビルドのときに
 * packages/jhdoc/vite-plugin.js が埋め込む (virtual:jhdoc-bundle / virtual:jhdoc-validators)。
 * 文書の側のファイル (assets の画像・自作テーマ) は画面では同期的に読めないので、
 * 描画の前にここで非同期に読み、エンジンのファイルの入れ物 (store) に入れておく。
 *
 * エンジンは大きいので、最初に JH Doc を開いたときに読み込む (起動を遅くしない)。
 */
import { invoke } from '@tauri-apps/api/core';
import { parseDocument, isMap, isSeq, isScalar } from 'yaml';

/** .jhdoc.yaml / .jhdoc.yml / .jhdoc.json か (名前で決める) */
export function isJhDocFile(file) {
    const name = ((file && (file.path || file.name)) || '').toLowerCase();
    return /\.jhdoc\.(ya?ml|json)$/.test(name);
}

// ---------------------------------------------------------------------------
// エンジンの読み込み
// ---------------------------------------------------------------------------

let enginePromise = null;

/**
 * エンジンを読み込む (1 回だけ)。
 * @returns {Promise<{ engine: object, catalog: object, store: object }>}
 */
export function loadEngine() {
    if (!enginePromise) {
        enginePromise = Promise.all([
            import('../../../packages/jhdoc/src/web.js'),
            import('virtual:jhdoc-bundle'),
            import('virtual:jhdoc-validators'),
        ]).then(([engine, bundle, validators]) => {
            const store = engine.createFileStore();
            const catalog = engine.createWebCatalog({ files: bundle.files, modules: bundle.modules, validators, store });
            return { engine, catalog, store };
        });
        enginePromise.catch(() => { enginePromise = null; });
    }
    return enginePromise;
}

/**
 * エンジンを使う処理を 1 つずつ順に動かす。
 * ファイルの入れ物 (store) とエンジンの環境は 1 つなので、テキスト表示の検証と JH Doc View の描画が
 * 重なると、片方の読み込みがもう片方の入れ物を空にしてしまう
 */
let queue = Promise.resolve();
function serial(fn) {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
}

// ---------------------------------------------------------------------------
// 文書の側のファイルを読む
// ---------------------------------------------------------------------------

const norm = (p) => String(p || '').replace(/\\/g, '/');
const dirOf = (p) => { const s = norm(p); const i = s.lastIndexOf('/'); return i < 0 ? '' : s.slice(0, i); };
const isAbs = (p) => /^([a-zA-Z]:)?\//.test(norm(p));

/** バイト列 → base64 */
export function bytesToBase64(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
}

/** 読んだファイルの覚え (パス → { mtime, value })。変わっていなければ読み直さない */
const cache = new Map();

async function statOf(path) {
    try { return await invoke('file_stats', { path }); } catch (_) { return null; }
}

async function readCached(path, kind) {
    const st = await statOf(path);
    if (!st) return null;
    const key = `${kind}:${norm(path).toLowerCase()}`;
    const hit = cache.get(key);
    if (hit && hit.mtime === st.mtime && hit.size === st.size) return hit.value;
    let value;
    try {
        const bytes = await invoke('read_file', { path });
        value = kind === 'text' ? new TextDecoder().decode(new Uint8Array(bytes)) : bytesToBase64(bytes);
    } catch (_) { return null; }
    cache.set(key, { mtime: st.mtime, size: st.size, value });
    return value;
}

/** 文書のフォルダから上へたどったフォルダ (自作テーマ・ひな形を探す場所)。近いものが先 */
export function ancestorDirs(filePath, max = 12) {
    const out = [];
    let d = dirOf(filePath);
    while (d && out.length < max) {
        out.push(d);
        const up = dirOf(d);
        if (!up || up === d || /^[a-zA-Z]:$/.test(d)) break;
        d = up;
    }
    return out;
}

/**
 * 描画の前に、文書が使うファイルを store に入れる。
 * @returns {Promise<{ themeDirs: string[] }>} エンジンに渡す自作テーマの場所
 */
export async function preloadFiles(doc, filePath, store, engine) {
    store.clear();
    const baseDir = dirOf(filePath);
    const themeDirs = [];
    if (!doc || typeof doc !== 'object' || !baseDir) return { themeDirs };

    // assets の画像 (文書からの相対パス)
    const assets = doc.assets && typeof doc.assets === 'object' ? Object.values(doc.assets) : [];
    await Promise.all(assets.filter((v) => typeof v === 'string' && !isAbs(v) && !/^[a-z]+:/i.test(v)).map(async (rel) => {
        const abs = `${baseDir}/${rel}`;
        const b64 = await readCached(abs, 'bin');
        if (b64 != null) store.putBase64(abs, b64);
    }));

    // 自作テーマ: 同梱テーマでない base を、上へたどった各フォルダの themes/ で探す
    const base = doc.theme && doc.theme.base;
    if (typeof base === 'string' && !engine.builtinThemes().includes(base) && /^[a-z0-9][a-z0-9-]{0,39}$/.test(base)) {
        for (const dir of ancestorDirs(filePath)) {
            const themesDir = `${dir}/themes`;
            const file = `${themesDir}/${base}.theme.yaml`;
            const text = await readCached(file, 'text');
            if (text == null) continue;
            themeDirs.push(themesDir);
            store.putText(file, text);
            // テーマのロゴなど (テーマのファイルからの相対パス)
            try {
                const t = engine.parseSource(text);
                const list = t && t.assets && typeof t.assets === 'object' ? Object.values(t.assets) : [];
                for (const rel of list) {
                    if (typeof rel !== 'string' || isAbs(rel)) continue;
                    const b64 = await readCached(`${themesDir}/${rel}`, 'bin');
                    if (b64 != null) store.putBase64(`${themesDir}/${rel}`, b64);
                }
            } catch (_) { /* テーマの誤りはエンジンの検証が知らせる */ }
            break;
        }
    }
    return { themeDirs };
}

// ---------------------------------------------------------------------------
// 検証と描画
// ---------------------------------------------------------------------------

/**
 * 原文を読み、検証し、描画する。
 * @param {string} src 原文
 * @param {string|null} filePath
 * @param {{ previous?: string|null }} [opts] previous: 比べる前の版の原文 (変更点の表示)
 * @returns {Promise<{ doc: object|null, html: string|null, errors: object[], warnings: object[], diff: object|null }>}
 */
export function buildDoc(src, filePath, opts = {}) {
    return serial(() => buildDocNow(src, filePath, opts));
}

async function buildDocNow(src, filePath, { previous = null } = {}) {
    const { engine, catalog, store } = await loadEngine();
    let doc;
    try {
        doc = engine.parseSource(src, { format: /\.json$/i.test(filePath || '') ? 'json' : 'yaml' });
    } catch (e) {
        return { doc: null, html: null, errors: loadErrors(e), warnings: [], diff: null };
    }
    const { themeDirs } = await preloadFiles(doc, filePath, store, engine);
    const baseDir = dirOf(filePath) || undefined;
    let compare = null;
    if (previous) {
        try { compare = engine.parseSource(previous); } catch (_) { compare = null; }
    }
    try {
        const r = engine.render(doc, catalog, { baseDir, themeDirs, compare: compare || undefined });
        return { doc, html: r.html, errors: [], warnings: r.warnings || [], diff: r.diff || null };
    } catch (e) {
        // 検証の誤り (render は描く前に検証する) と、描画の途中の誤り
        const list = e && Array.isArray(e.errors) ? e.errors : [{ code: 'render', message: String((e && e.message) || e) }];
        return { doc, html: null, errors: list, warnings: (e && e.warnings) || [], diff: null };
    }
}

/** 読み込みの誤り (YAML の書き方) を、エンジンの誤りと同じ形にする */
function loadErrors(e) {
    if (e && Array.isArray(e.errors)) {
        return e.errors.map((x) => (typeof x === 'string' ? { code: 'yaml', message: x } : { code: 'yaml', ...x }));
    }
    return [{ code: 'yaml', message: String((e && e.message) || e) }];
}

// ---------------------------------------------------------------------------
// 原文の中の位置
// ---------------------------------------------------------------------------

/**
 * ブロックの id → 原文の位置 { from, to } (その id: の行から、ブロックの終わりまで)。
 * YAML として読めなければ空の Map
 */
export function blockRanges(src) {
    const out = new Map();
    let ydoc;
    try { ydoc = parseDocument(src, { keepSourceTokens: false }); } catch (_) { return out; }
    const walk = (node) => {
        if (isMap(node)) {
            const idPair = node.items.find((p) => isScalar(p.key) && p.key.value === 'id');
            const partPair = node.items.find((p) => isScalar(p.key) && p.key.value === 'part');
            if (idPair && partPair && isScalar(idPair.value) && typeof idPair.value.value === 'string' && node.range) {
                const start = idPair.key.range ? idPair.key.range[0] : node.range[0];
                if (!out.has(idPair.value.value)) out.set(idPair.value.value, { from: start, to: node.range[1] });
            }
            for (const p of node.items) walk(p.value);
        } else if (isSeq(node)) {
            for (const it of node.items) walk(it);
        }
    };
    walk(ydoc.contents);
    return out;
}

/** JSON ポインタ (/body/1/title) の場所。いちばん深く たどれたノードの範囲 */
export function pointerRange(src, pointer) {
    let ydoc;
    try { ydoc = parseDocument(src); } catch (_) { return null; }
    const keys = String(pointer || '').split('/').slice(1).map((k) => k.replace(/~1/g, '/').replace(/~0/g, '~'));
    let node = ydoc.contents;
    let best = node && node.range ? { from: node.range[0], to: node.range[0] } : null;
    for (const k of keys) {
        if (isMap(node)) {
            const pair = node.items.find((p) => isScalar(p.key) && String(p.key.value) === k);
            if (!pair) break;
            if (pair.key && pair.key.range) best = { from: pair.key.range[0], to: pair.key.range[1] };
            node = pair.value;
            if (node && node.range && isScalar(node)) best = { from: best ? best.from : node.range[0], to: node.range[1] };
        } else if (isSeq(node)) {
            const it = node.items[Number(k)];
            if (!it) break;
            node = it;
            if (node.range) best = { from: node.range[0], to: node.range[0] };
        } else break;
    }
    return best;
}

/** 誤りの原文での位置 (ブロック id → その行、なければ path、なければ先頭) */
export function problemRange(src, problem, ranges = blockRanges(src)) {
    if (problem && typeof problem.line === 'number') {
        // YAML の読み込みの誤り (行は 1 始まり)
        const lines = src.split('\n');
        let from = 0;
        for (let i = 0; i < Math.min(problem.line - 1, lines.length); i++) from += lines[i].length + 1;
        return { from, to: from + (lines[problem.line - 1] || '').length };
    }
    if (problem && problem.path) {
        const r = pointerRange(src, problem.path);
        if (r && (r.from !== 0 || !problem.id)) {
            // 配列の要素 (ブロック) の先頭を指すと幅がないので、その行の終わりまで広げる
            if (r.to <= r.from) {
                const end = src.indexOf('\n', r.from);
                return { from: r.from, to: end < 0 ? src.length : end };
            }
            return r;
        }
    }
    if (problem && problem.id && ranges.has(problem.id)) {
        const r = ranges.get(problem.id);
        // 部品・バリエーションの誤りは、そのキーの行を指す
        const key = { 'unknown-part': 'part', variant: 'variant' }[problem.code];
        if (key) {
            const m = new RegExp(`(^|\\n)([ \\t-]*)${key}:`).exec(src.slice(r.from, r.to));
            if (m) {
                const from = r.from + m.index + m[1].length + m[2].length;
                const end = src.indexOf('\n', from);
                return { from, to: end < 0 ? src.length : end };
            }
        }
        const end = src.indexOf('\n', r.from);
        return { from: r.from, to: end < 0 ? src.length : end };
    }
    const end = src.indexOf('\n');
    return { from: 0, to: end < 0 ? src.length : end };
}

/**
 * CodeMirror の波線にする誤りと注意 (テキスト表示で使う)。
 * @returns {Promise<Array<{ from, to, severity, message, source }>>}
 */
export async function lintDoc(src, filePath) {
    const { errors, warnings } = await buildDoc(src, filePath);
    const ranges = blockRanges(src);
    const out = [];
    for (const [list, severity] of [[errors, 'error'], [warnings, 'warning']]) {
        for (const p of list) {
            const r = problemRange(src, p, ranges);
            out.push({ from: r.from, to: Math.max(r.to, r.from), severity, message: problemText(p), source: 'JH Doc' });
        }
    }
    return out;
}

/** 誤り・注意の 1 行 (ブロック id があれば添える) */
export function problemText(p) {
    const id = p && p.id ? ` [${p.id}]` : '';
    return `${(p && p.message) || ''}${id}`;
}

// ---------------------------------------------------------------------------
// ブロックの中の値
// ---------------------------------------------------------------------------

/** 文書の中から id のブロックを探す (children とスロットもたどる) */
export function findBlock(doc, id) {
    let found = null;
    const visit = (v) => {
        if (found || v == null || typeof v !== 'object') return;
        if (Array.isArray(v)) { v.forEach(visit); return; }
        if (v.id === id && typeof v.part === 'string') { found = v; return; }
        Object.values(v).forEach(visit);
    };
    visit(doc && doc.body);
    return found;
}

/** ブロックの中の値 (field は items.0.text のような . 区切り) */
export function fieldValue(block, field) {
    let cur = block;
    for (const k of String(field).split('.')) {
        if (cur == null || typeof cur !== 'object') return undefined;
        cur = cur[/^\d+$/.test(k) && Array.isArray(cur) ? Number(k) : k];
    }
    return cur;
}

// ---------------------------------------------------------------------------
// 前の版 (git)
// ---------------------------------------------------------------------------

/**
 * git の HEAD にある、このファイルの原文。git の外・まだコミットしていないファイルなら null
 */
export async function headVersion(filePath) {
    const dir = dirOf(filePath);
    const name = norm(filePath).slice(dir.length + 1);
    if (!dir || !name) return null;
    try {
        const text = await invoke('git_show', { path: dir, revision: 'HEAD', file: `./${name}` });
        return text ? text.replace(/\r\n/g, '\n') : null;
    } catch (_) {
        return null;
    }
}

// ---------------------------------------------------------------------------
// 書き換え
// ---------------------------------------------------------------------------

/**
 * 2 つの文字列の違う範囲だけを、1 つの書き換えにする (Undo 履歴とカーソルを荒らさないため)
 * @returns {{ from: number, to: number, insert: string } | null}
 */
export function minimalChange(before, after) {
    if (before === after) return null;
    let start = 0;
    const n = Math.min(before.length, after.length);
    while (start < n && before.charCodeAt(start) === after.charCodeAt(start)) start++;
    let endA = before.length, endB = after.length;
    while (endA > start && endB > start && before.charCodeAt(endA - 1) === after.charCodeAt(endB - 1)) { endA--; endB--; }
    return { from: start, to: endA, insert: after.slice(start, endB) };
}

/**
 * patch の操作を原文に当てる。
 * @returns {Promise<{ text: string } | { error: string }>}
 */
export function applyOps(src, ops, filePath) {
    return serial(() => applyOpsNow(src, ops, filePath));
}

async function applyOpsNow(src, ops, filePath) {
    const { engine, catalog, store } = await loadEngine();
    let doc = null;
    try { doc = engine.parseSource(src); } catch (_) { /* patchSource が知らせる */ }
    const { themeDirs } = await preloadFiles(doc, filePath, store, engine);
    try {
        const r = engine.patchSource(src, ops, catalog, { baseDir: dirOf(filePath) || undefined, themeDirs });
        return { text: r.text };
    } catch (e) {
        const detail = e && Array.isArray(e.errors) && e.errors.length ? `\n${e.errors.slice(0, 3).map(problemText).join('\n')}` : '';
        return { error: String((e && e.message) || e) + detail };
    }
}

// ---------------------------------------------------------------------------
// ひな形から新しい文書を作る
// ---------------------------------------------------------------------------

/**
 * ひな形の一覧。同梱のものと、ワークスペースの blueprints/ (同じ id はワークスペースが優先)
 * @returns {Promise<object[]>}
 */
export function listBlueprintsFor(workspaceDir) {
    return serial(() => listBlueprintsNow(workspaceDir));
}

async function listBlueprintsNow(workspaceDir) {
    const { engine, store } = await loadEngine();
    store.clear();
    const dirs = [];
    if (workspaceDir) {
        const dir = `${norm(workspaceDir).replace(/\/+$/, '')}/blueprints`;
        try {
            const entries = await invoke('read_dir', { path: dir });
            const names = entries.filter((e) => !e.is_directory && /\.ya?ml$/i.test(e.name)).map((e) => e.name);
            store.putDir(dir, names);
            for (const n of names) {
                const text = await readCached(`${dir}/${n}`, 'text');
                if (text != null) store.putText(`${dir}/${n}`, text);
            }
            dirs.push(dir);
        } catch (_) { /* blueprints/ がない */ }
    }
    return engine.listBlueprints({ dirs }).blueprints;
}

/** 今日の日付 (YYYY-MM-DD、この端末の暦で) */
export function localDate(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * ひな形から作った文書の原文 (MCP の create_doc と同じ形)
 * @param {object} bp listBlueprintsFor の要素
 * @param {{ title: string, subtitle?: string, author?: string, docNo?: string }} info
 */
export async function newDocText(bp, info) {
    const { engine } = await loadEngine();
    const { stringify } = await import('yaml');
    const doc = engine.docFromBlueprint(bp, { ...info, date: localDate() });
    const head = `# JH Doc (${doc.type})。ひな形 ${bp.id} から作成。データだけを書く (HTML / CSS は書けない)。書き方は MCP の get_guide を参照\n`;
    return head + stringify(doc, { lineWidth: 0, flowCollectionPadding: false });
}
