/**
 * JhDocHost.js — JH Doc (.jhdoc) をエディタで扱うための共通処理。
 *
 * 描画エンジンは packages/jhdoc にあり、画面の側では packages/jhdoc/src/web.js を使う。
 * パッケージの中のファイル (部品・テーマ・実行部品) と検証関数は、ビルドのときに
 * packages/jhdoc/vite-plugin.js が埋め込む (virtual:jhdoc-bundle / virtual:jhdoc-validators)。
 * 文書の側のファイル (assets の画像・自作テーマ) は画面では同期的に読めないので、
 * 描画の前にここで非同期に読み、エンジンのファイルの入れ物 (store) に入れておく。
 *
 * エンジンは大きいので、最初に JH Doc を開いたときに読み込む (起動を遅くしない)。
 */
import { fitsInside } from './JhDocSlideParts.js';
import { invoke } from '@tauri-apps/api/core';
import { parseDocument, isMap, isSeq, isScalar } from 'yaml';
import { settingKeys } from './JhDocPartSettings.js';
import { DOC_NAME, isJhDocHtml, sourceFromHtml } from '../../../packages/jhdoc/src/container.js';

// ---------------------------------------------------------------------------
// 書き出した HTML から、元の文書 (YAML) に戻す
// ---------------------------------------------------------------------------

const SOURCE_RE = /<script type="application\/jhdoc\+json" id="jhdoc-source">([\s\S]*?)<\/script>/;

/** JH Doc から書き出した HTML で、原文 (script#jhdoc-yaml) か元データ (script#jhdoc-source) を埋め込んでいるか */
export function hasJhDocSource(html) {
    return isJhDocHtml(html);
}

/**
 * 書き出した HTML から取り出した原文。埋めた YAML (なければ元データから作った YAML) に、
 * ブラウザで直した文言 (script#jhdoc-edits) を当てたもの。JH Doc の HTML でなければ null
 * @returns {Promise<{ text: string, edits: number } | null>}
 */
export async function jhdocTextFromHtml(html, filePath = '') {
    const s = sourceFromHtml(html);
    if (!s) return null;
    const name = String(filePath || '').replace(/^.*[\\/]/, '');
    const text = s.format === 'yaml' ? s.text : await yamlFromHtml(html, name);
    if (text == null) return null;
    if (!s.edits.length) return { text, edits: 0 };
    const m = await mergeHtmlEdits(text, html);
    return { text: m.text, edits: m.applied };
}

/** 直した記録 1 つが指す値 */
function valueAt(doc, op) {
    const at = op.op === 'set-doc' ? doc : findBlock(doc, op.id);
    const keys = String(op.op === 'set-doc' ? op.path : op.field).split('.');
    return keys.reduce((o, k) => (o == null ? undefined : o[/^\d+$/.test(k) ? Number(k) : k]), at);
}

/**
 * 書き出した HTML でブラウザから直した文言を、今の原文 (.jhdoc) に取り込む。
 * 書き出したあとで原文の同じ所も変わっていたら、原文を残して取り込まない (skipped)。もう同じ値なら何もしない
 * @returns {Promise<{ text: string, applied: number, skipped: object[] }>}
 */
export async function mergeHtmlEdits(text, html) {
    const s = sourceFromHtml(html);
    if (!s || !s.edits.length) return { text, applied: 0, skipped: [] };
    return serial(async () => {
        const { engine, catalog } = await loadEngine();
        const read = (src, format) => { try { return engine.parseSource(src, { format }); } catch (_) { return null; } };
        const now = read(text, 'yaml'), then = read(s.text, s.format);
        if (!now) return { text, applied: 0, skipped: s.edits };
        const ops = [], skipped = [];
        for (const op of s.edits) {
            const cur = valueAt(now, op);
            if (cur === op.value) continue;
            // 元データ (JSON) だけの HTML は直した値がもう入っていて、直す前の値が分からない
            const base = then && s.format === 'yaml' ? valueAt(then, op) : cur;
            if (cur === undefined || cur !== base) skipped.push(op); else ops.push(op);
        }
        if (!ops.length) return { text, applied: 0, skipped };
        try { return { text: engine.patchSource(text, ops, catalog, { validate: false }).text, applied: ops.length, skipped }; }
        catch (_) { return { text, applied: 0, skipped: s.edits }; }
    });
}

/** 書き出した HTML の元の文書がありそうな場所 (HTML と同じフォルダ)。書き出したときの名前を先に見る */
export function jhdocPathsForHtml(htmlPath, html) {
    const path = String(htmlPath || '').replace(/\\/g, '/');
    const dir = path.replace(/[^/]*$/, ''), base = path.slice(dir.length).replace(/\.html?$/i, '');
    const m = /<meta name="jhdoc-file" content="([^"]*)">/.exec(String(html || ''));
    const own = m ? m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : '';
    const names = [own && !/[\\/]/.test(own) && DOC_NAME.test(own) ? own : '', `${base}.jhdoc`, `${base}.jhdoc.yaml`, `${base}.jhdoc.yml`];
    return [...new Set(names.filter(Boolean))].map((n) => dir + n);
}

/** 文書の名前から、書き出す先の名前 (report.jhdoc → report.html) */
export function exportPath(filePath, ext) {
    return String(filePath).replace(DOC_NAME, '') + '.' + ext;
}

/**
 * 人に渡す 1 ファイルの HTML にする。原文の YAML も埋める (ブラウザで文言を直し、エディタで取り込める)。
 * 表示の仕組み (CSS・JS) は詰めて入れる
 */
export function buildExport(text, filePath) {
    const name = String(filePath || '').replace(/^.*[\\/]/, '');
    return buildDoc(text, filePath, { sourceText: /\.json$/i.test(name) ? null : text, minify: true, sourceName: name });
}

/**
 * 横にある書き出し済みの HTML と、今の原文の関係。
 * @returns {{ stale: boolean, edits: number } | null} JH Doc の HTML でなければ null。edits はブラウザで直した文言の数
 */
export function exportState(text, html) {
    const s = sourceFromHtml(html);
    if (!s) return null;
    const lf = (x) => String(x).replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    return { stale: s.format === 'yaml' ? lf(s.text) !== lf(text) : true, edits: s.edits.length };
}

/**
 * HTML に埋め込んだ元データを、.jhdoc の原文にする。元データがない・読めないときは null。
 * 埋め込んであるのはデータだけなので、元の原文のコメントと書き方 (流れの [a, b] など) は戻らない。
 * 頼み (requests) は書き出すときに外しているので入らない
 */
export async function yamlFromHtml(html, name = '') {
    // 原文をそのまま埋めた HTML なら、その原文 (コメントも書き方も頼みもそのまま)
    const own = sourceFromHtml(html);
    if (own && own.format === 'yaml') return own.text;
    const m = SOURCE_RE.exec(String(html || ''));
    if (!m) return null;
    let doc;
    try { doc = JSON.parse(m[1]); } catch (_) { return null; }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc) || doc.jhdoc == null) return null;
    const { Document, visit, isSeq: seqNode, isScalar: scalarNode } = await import('yaml');
    const ydoc = new Document(doc);
    // 手で書く JH Doc と同じく、短い値の並び ([a, 1]) と、並びの中の小さな組 ({ id: a, text: … }) は 1 行で書く
    const short = (node) => JSON.stringify(node.toJSON()).length <= 100;
    visit(ydoc, {
        Seq(_, node) { if (node.items.length && node.items.every((i) => scalarNode(i)) && short(node)) node.flow = true; },
        Map(_, node, path) {
            const parent = path[path.length - 1];
            if (seqNode(parent) && node.items.every((p) => scalarNode(p.value) || (seqNode(p.value) && p.value.flow)) && short(node)) node.flow = true;
        },
    });
    const from = name ? ` ${name}` : '';
    const head = `# JH Doc (${doc.type || 'document'})。書き出した HTML${from} に埋め込まれた元データから作成。データだけを書く (HTML / CSS は書けない)\n`;
    return head + ydoc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

/** HTML の名前から、戻した文書の名前 (report.html → report.jhdoc) */
export function jhdocNameForHtml(name) {
    const base = String(name || 'document').replace(/^.*[\\/]/, '').replace(/\.html?$/i, '');
    return `${base || 'document'}.jhdoc`;
}

/** JH Doc か (名前で決める)。.jhdoc と、前の名前 .jhdoc.yaml / .yml / .json */
export function isJhDocFile(file) {
    return DOC_NAME.test((file && (file.path || file.name)) || '');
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
            return { engine, catalog, store, files: bundle.files };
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

/**
 * フォルダの中のファイル名 (なければ null)。描き直すたびに上のフォルダまで調べるので、数秒は覚えておく
 */
const dirCache = new Map();
async function listDirCached(dir) {
    const key = norm(dir).toLowerCase();
    const hit = dirCache.get(key);
    if (hit && Date.now() - hit.at < 3000) return hit.names;
    let names = null;
    try {
        const entries = await invoke('read_dir', { path: dir });
        names = entries.filter((e) => !e.is_directory).map((e) => e.name);
    } catch (_) { names = null; }
    dirCache.set(key, { at: Date.now(), names });
    return names;
}

/** 読んだフォルダの一覧を忘れる (自作テーマのファイルを足した・消したすぐ後に、一覧を正しく出すため) */
export function forgetDirs() { dirCache.clear(); }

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
 * @returns {Promise<{ themeDirs: string[], partDirs: string[] }>} エンジンに渡す自作テーマ・自作部品の場所
 */
export async function preloadFiles(doc, filePath, store, engine) {
    store.clear();
    const baseDir = dirOf(filePath);
    const themeDirs = [];
    const partDirs = [];
    if (!doc || typeof doc !== 'object' || !baseDir) return { themeDirs, partDirs };

    // 自作部品: 上へたどった各フォルダの parts/<名前>.part.yaml (近いフォルダが優先)
    for (const dir of ancestorDirs(filePath)) {
        const partsDir = `${dir}/parts`;
        const names = await listDirCached(partsDir);
        if (!names) continue;
        const files = names.filter((n) => /\.part\.ya?ml$/i.test(n));
        if (!files.length) continue;
        store.putDir(partsDir, files);
        for (const n of files) {
            const text = await readCached(`${partsDir}/${n}`, 'text');
            if (text != null) store.putText(`${partsDir}/${n}`, text);
        }
        partDirs.push(partsDir);
    }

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
    return { themeDirs, partDirs };
}

// ---------------------------------------------------------------------------
// 検証と描画
// ---------------------------------------------------------------------------

/**
 * 原文を読み、検証し、描画する。
 * @param {string} src 原文
 * @param {string|null} filePath
 * @param {{ previous?: string|null, allParts?: boolean }} [opts] previous: 比べる前の版の原文 (変更点の表示)。
 *   allParts: 使っていない部品の見た目も入れる (新しい部品を、読み直さずに差し込むプレビュー用)
 * @returns {Promise<{ doc: object|null, html: string|null, errors: object[], warnings: object[], diff: object|null }>}
 */
export function buildDoc(src, filePath, opts = {}) {
    return serial(() => buildDocNow(src, filePath, opts));
}

async function buildDocNow(src, filePath, { previous = null, sourceText = null, minify = false, sourceName = '', allParts = false } = {}) {
    const { engine, catalog, store } = await loadEngine();
    let doc;
    try {
        doc = engine.parseSource(src, { format: /\.json$/i.test(filePath || '') ? 'json' : 'yaml' });
    } catch (e) {
        return { doc: null, html: null, errors: loadErrors(e), warnings: [], diff: null };
    }
    const { themeDirs, partDirs } = await preloadFiles(doc, filePath, store, engine);
    const baseDir = dirOf(filePath) || undefined;
    let compare = null;
    if (previous) {
        // 比べる版が書き出した HTML なら、埋めた原文を比べる
        const own = isJhDocHtml(previous) ? sourceFromHtml(previous) : null;
        try { compare = own ? engine.parseSource(own.text, { format: own.format }) : engine.parseSource(previous); } catch (_) { compare = null; }
    }
    // 自作部品を足したカタログ (部品の一覧と、自作部品の中の文字を直すときの対応に使う)
    let full = catalog;
    let aliases = new Map();
    try {
        full = engine.withCustomParts(catalog, partDirs).catalog;
        aliases = engine.customAliases(doc, full);
    } catch (_) { /* 自作部品の誤りは検証が知らせる */ }
    try {
        const r = engine.render(doc, catalog, { baseDir, themeDirs, partDirs, compare: compare || undefined, ...(sourceText != null ? { sourceText } : {}), minify, sourceName, allParts });
        return { doc, html: r.html, errors: [], warnings: r.warnings || [], diff: r.diff || null, catalog: full, aliases };
    } catch (e) {
        // 検証の誤り (render は描く前に検証する) と、描画の途中の誤り
        const list = e && Array.isArray(e.errors) ? e.errors : [{ code: 'render', message: String((e && e.message) || e) }];
        return { doc, html: null, errors: list, warnings: (e && e.warnings) || [], diff: null, catalog: full, aliases };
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
// ブロックの操作 (上へ・下へ・足す・消す)
// ---------------------------------------------------------------------------

/** ブロックを入れられるキーの名前 (children と、部品の slots) */
export function blockSlots(catalog) {
    return ['children', ...new Set([...catalog.parts.values()].flatMap((p) => p.slots || []))];
}

/**
 * ブロックの置き場所。{ parent (ブロック or null), slot, list (同じ場所のブロック), index }。なければ null
 */
export function blockPlace(doc, id, slots) {
    let found = null;
    const visit = (list, parent, slot) => {
        if (!Array.isArray(list) || found) return;
        list.forEach((b, i) => {
            if (found || !b || typeof b !== 'object') return;
            if (b.id === id) { found = { parent, slot, list, index: i }; return; }
            for (const s of slots) visit(b[s], b, s);
        });
    };
    visit(doc && doc.body, null, 'body');
    return found;
}

/** 上へ・下へ (同じ場所の中で 1 つずらす) の patch の操作。端なら null */
export function moveOp(doc, id, dir, slots) {
    const place = blockPlace(doc, id, slots);
    if (!place) return null;
    const j = place.index + (dir < 0 ? -1 : 1);
    const other = place.list[j];
    if (!other || !other.id) return null;
    const where = place.parent ? { parent: place.parent.id, slot: place.slot } : {};
    return { op: 'move', id, ...where, ...(dir < 0 ? { before: other.id } : { after: other.id }) };
}

/**
 * id のブロックの後ろに置ける部品。{ parts: [{ name, use, into? }], place }
 * スライドを選んでいるときは、そのスライドの中に入れる部品も並べる (into: true)
 * (型の規則・最上位だけの部品・親を選ぶ部品で絞る。残りの細かい規則は書き込む前の検証が見る)
 */
export async function partChoices(doc, id, full = null) {
    const catalog = full || (await loadEngine()).catalog;
    const place = blockPlace(doc, id, blockSlots(catalog));
    if (!place) return { parts: [], place: null };
    const rules = (catalog.types && catalog.types[doc.type]) || {};
    const top = !place.parent;
    const self = top && rules.top ? place.list[place.index] : null;
    const host = self && (catalog.parts.get(self.part) || {}).children !== 'none' ? self : null;
    const parts = [];
    for (const [name, def] of catalog.parts) {
        if ((rules.forbid || []).includes(name)) continue;
        const beside = top ? !rules.top || rules.top.includes(name) : fitsInside(def, place.parent);
        if (!beside && !(host && fitsInside(def, host))) continue;
        parts.push({ name, ...(beside ? {} : { into: true }), use: (def.custom ? `${def.label || name} — ` : '') + ((def.guide && def.guide.use) || '') });
    }
    return { parts, place };
}

/** 部品のデータで assets の名前を書くキー (x-jh-asset)。{ all, required } */
function assetKeys(def) {
    const props = (def && def.schema && def.schema.properties) || {};
    const all = Object.keys(props).filter((k) => props[k] && props[k]['x-jh-asset']);
    const req = (def && def.schema && def.schema.required) || [];
    return { all, required: all.filter((k) => req.includes(k)) };
}

/** 文書の中の id (ブロックと項目) をすべて集める */
function allIds(v, out = new Set()) {
    if (Array.isArray(v)) v.forEach((x) => allIds(x, out));
    else if (v && typeof v === 'object') {
        if (typeof v.id === 'string') out.add(v.id);
        Object.values(v).forEach((x) => allIds(x, out));
    }
    return out;
}

/**
 * 部品の見本 (sample.yaml の最初のブロック。slide は表紙でなく、本文のある 1 枚) から、文書に足すブロックを作る。
 * 文書全体で一意でなければならない id (ブロックの id と、手順・チェック項目の id = x-jh-id) を、
 * 文書と重ならない名前に付け直す。文の中の参照 [..](#id) も合わせて直す。
 * 図の中の id (レーン・ノード) は図の中だけの名前なので変えない。
 * 入れ子の同じ部品 (章の中の節など) は外して、小さい骨組みにする
 */
export async function newBlockFor(name, doc, full = null) {
    const { files, catalog: builtin } = await loadEngine();
    const catalog = full || builtin;
    const def = catalog.parts.get(name);
    if (def && def.custom) {
        // 自作部品: 見本はないので、値の名前 (label) を仮の文字にして入れる
        const used = allIds(doc);
        let n = 1;
        while (used.has(`${name.slice(2)}-${n}`)) n++;
        const block = { id: `${name.slice(2)}-${n}`.slice(0, 40), part: name };
        for (const [k, p] of Object.entries(def.params || {})) block[k] = `(${(p && p.label) || k})`;
        return block;
    }
    const text = files[`catalog/parts/${name}/sample.yaml`];
    let block = null;
    if (text) {
        try {
            const list = parseDocument(text).toJS();
            block = Array.isArray(list) ? (name === 'slide' && list.find((b) => !b.layout)) || list[0] : null;
        } catch (_) { block = null; }
    }
    if (!block || typeof block !== 'object') block = { id: name, part: name };
    if (name === 'slide') delete block.notes; // 見本の発表者ノートは画面に出ず、残っていても気づけない
    if (Array.isArray(block.children)) {
        const kids = block.children.filter((c) => !(c && c.part === name));
        if (kids.length) block.children = kids;
    }
    // 見本の assets の名前は文書にないので、文書の最初の assets にする (なければ消す)
    const firstAsset = doc && doc.assets ? Object.keys(doc.assets)[0] : undefined;
    for (const k of assetKeys(catalog.parts.get(name)).all) {
        if (!(k in block)) continue;
        if (firstAsset) block[k] = firstAsset;
        else delete block[k];
    }
    const used = allIds(doc);
    const rename = new Map();
    const fresh = (old) => {
        const base = (String(old).replace(/^sample-?/, '') || name).slice(0, 34);
        let n = 1;
        let id = `${base}-${n}`;
        while (used.has(id)) { n++; id = `${base}-${n}`; }
        used.add(id);
        return id;
    };
    // 付け直す id を集める: ブロック (part を持つもの) と、x-jh-id を持つ部品の項目
    const hasItemIds = (part) => {
        const def = catalog.parts.get(part);
        return !!def && JSON.stringify(def.schema || {}).includes('"x-jh-id"');
    };
    const collect = (v, inItems) => {
        if (Array.isArray(v)) { v.forEach((x) => collect(x, inItems)); return; }
        if (!v || typeof v !== 'object') return;
        const isBlock = typeof v.part === 'string';
        if (typeof v.id === 'string' && (isBlock || inItems) && !rename.has(v.id)) rename.set(v.id, fresh(v.id));
        const items = isBlock ? hasItemIds(v.part) : inItems;
        for (const x of Object.values(v)) collect(x, items);
    };
    collect(block, false);
    const remap = (v, inItems) => {
        if (Array.isArray(v)) return v.map((x) => remap(x, inItems));
        if (v && typeof v === 'object') {
            const isBlock = typeof v.part === 'string';
            const items = isBlock ? hasItemIds(v.part) : inItems;
            const o = {};
            for (const [k, x] of Object.entries(v)) {
                o[k] = k === 'id' && typeof x === 'string' && (isBlock || inItems) && rename.has(x) ? rename.get(x) : remap(x, items);
            }
            return o;
        }
        if (typeof v === 'string' && v.includes('(#')) {
            return v.replace(/\(#([a-z0-9-]+)\)/g, (m, id) => (rename.has(id) ? `(#${rename.get(id)})` : m));
        }
        return v;
    };
    return remap(block, false);
}

// ---------------------------------------------------------------------------
// 見た目 (テーマ・スタイル・部品ごとの既定・自作部品)
// ---------------------------------------------------------------------------

/**
 * 選べるテーマ: 同梱のものと、文書から上へたどった themes/ の自作テーマ
 * @returns {Promise<{ builtin: string[], selectable: string[], custom: Array<{ id: string, dir: string, file: string }>, styleValues: object, styleDefaults: object }>}
 */
export async function themeChoices(filePath) {
    const { engine } = await loadEngine();
    const custom = [];
    if (filePath) {
        for (const dir of ancestorDirs(filePath)) {
            const names = await listDirCached(`${dir}/themes`);
            for (const n of names || []) {
                const m = /^([a-z0-9][a-z0-9-]*)\.theme\.ya?ml$/.exec(n);
                if (m && !custom.some((c) => c.id === m[1])) custom.push({ id: m[1], dir: `${dir}/themes`, file: `${dir}/themes/${n}` });
            }
        }
    }
    return { builtin: engine.builtinThemes(), selectable: engine.selectableThemes(), custom, styleValues: engine.STYLE_VALUES, styleDefaults: engine.THEME_STYLE_DEFAULTS };
}

/** 部品ごとの既定にできるキー ({ 部品: { キー: 値の一覧 | 'boolean' } })。既定にできるキーのない部品は除く */
export function partDefaultChoices(catalog) {
    const out = {};
    for (const [name, def] of catalog.parts) {
        if (def.custom) continue;
        const keys = settingKeys(def);
        if (Object.keys(keys).length) out[name] = keys;
    }
    return out;
}

/** 自作テーマのファイルの中身 (今の文書の見た目から) */
export function customThemeText(id, label, doc, builtin) {
    const theme = doc && doc.theme ? doc.theme : {};
    const base = builtin.includes(theme.base) ? theme.base : 'default';
    const t = { id, label: label || id, base };
    if (theme.style && Object.keys(theme.style).length) t.style = theme.style;
    if (theme.tokens && Object.keys(theme.tokens).length) t.tokens = theme.tokens;
    if (theme.parts && Object.keys(theme.parts).length) t.parts = theme.parts;
    return import('yaml').then(({ stringify }) => `# JH Doc の自作テーマ。CSS は書けない。文書からは theme.base: ${id} で使う
`
        + `# style: 見出し・カード・表・余白・角・表紙・章番号・幅 / tokens: 色・フォント・長さ / parts: 部品ごとの既定 (variant など)
`
        + stringify(t, { lineWidth: 0, flowCollectionPadding: true }));
}

/** 自作部品のひな形のファイルの中身 */
export function customPartText(name, label) {
    return `# JH Doc の自作部品。文書からは part: x-${name} で使う。HTML / CSS は書けない
# params: 文書の側で書く値 (文字だけ)。template: 同梱の部品の並び。文字の中の {{値の名前}} に値が入る
# template に使えない部品: section / slide / toc / revision-history / placeholder。caption (番号付きの題) も使えない
name: ${name}
label: ${label || name}
use: (使いどころを 1 行で。AI も読む)
params:
  title: { label: 題, required: true }
  text: { label: 説明 }
template:
  - id: box
    part: card
    variant: accent
    title: "{{title}}"
    text: "{{text}}"
`;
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
    // この操作で登録する画像も読んでおく (読まないと、ファイルがないと判断される)
    const added = ops.filter((o) => o && o.op === 'set-doc' && /^assets\./.test(o.path) && typeof o.value === 'string');
    const seen = doc && added.length ? { ...doc, assets: { ...(doc.assets || {}), ...Object.fromEntries(added.map((o) => [o.path.slice(7), o.value])) } } : doc;
    const { themeDirs, partDirs } = await preloadFiles(seen, filePath, store, engine);
    try {
        const r = engine.patchSource(src, ops, catalog, { baseDir: dirOf(filePath) || undefined, themeDirs, partDirs });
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
