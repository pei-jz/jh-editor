/**
 * JhDocInlineMarks.js — インライン記法 (packages/jhdoc/src/inline.js) の付け外し。書式バーが使う。
 *
 * 原文の文字列と選択範囲だけを見る純粋な関数で、DOM には触らない。プレビューの枠 (iframe) の中でも動かすので、
 * 何も import しない。JhDocBridge.js が、export を外した文字として枠に入れる (marksSource)。
 *
 * 付け外しのあとは必ず読み直し、「文字は同じで、選んだ所の書式だけが変わった」ことを確かめる。
 * 記法には、記号が隣り合うと別の意味に読まれる並びがある (`*a*` の直後の `**b**` など)。
 * 確かめられない書き方は捨て、ほかの書き方もなければ null を返す (原文を壊さない)
 */

// inline.js の ROLES・MARKS・ESCAPABLE と同じ (tests/JhDocInlineMarks.test.js が見比べる)
export const ROLE_NAMES = ['accent', 'accent-2', 'accent-3', 'muted', 'danger', 'success', 'kbd', 'badge'];
export const STATE_NAMES = ['ok', 'doing', 'warn', 'ng', 'todo'];
export const ESCAPES = '\\*`[]{}()_~^<';

const SIGNS = { strong: '**', em: '*', strike: '~~', code: '`' };

// ---- 読む: inline.js と同じ規則で、場所 (from・to) を付けて読む ------------------------------

function closeOf(s, from, sign) {
    for (let j = from; j < s.length; j++) {
        const c = s[j];
        if (c === '\n') return -1;
        if (c === '\\') { j++; continue; }
        if (c === '`') { const e = s.indexOf('`', j + 1); if (e > 0) { j = e; continue; } }
        if (s.startsWith(sign, j)) {
            // ***: 中で開いたままの斜体・太字があれば、初めの記号はその終わり
            const three = s.startsWith('***', j) && s[j + 3] !== '*';
            const endsIn = (to, t) => (scan(s.slice(from, to), 0).at(-1) || {}).t === t;
            if (sign === '*' && three && !endsIn(j + 2, 'strong')) return j;
            if (sign === '*' && s[j + 1] === '*') { j++; continue; }
            return sign === '**' && three && endsIn(j + 1, 'em') ? j + 1 : j;
        }
    }
    return -1;
}

function bracketEnd(s, i) {
    let depth = 0;
    for (let j = i; j < s.length; j++) {
        const c = s[j];
        if (c === '\n') return -1;
        if (c === '\\') { j++; continue; }
        if (c === '[') depth++;
        else if (c === ']' && --depth === 0) return j;
    }
    return -1;
}

function linkTo(url, label) {
    if (url.startsWith('#')) return label ? 'link' : 'ref';
    if (!label) return null;
    if (/^https?:\/\/[^\s"'<>]+$/i.test(url)) return 'link';
    return /^(?:\.{1,2}\/)*(?:[\w.\u3000-\u9fff\uff00-\uffef-]+\/)*[\w.\u3000-\u9fff\uff00-\uffef-]+\.html?(?:#[\w-]+)?$/i.test(url) ? 'link' : null;
}

/** [ で始まる記法。{ t, inTo, to, arg } か null */
function bracketAt(s, i) {
    const j = bracketEnd(s, i);
    if (j < 0) return null;
    const label = s.slice(i + 1, j), open = s[j + 1];
    const end = open === '(' ? s.indexOf(')', j + 2) : open === '{' ? s.indexOf('}', j + 2) : -1;
    if (end < 0) return null;
    const arg = s.slice(j + 2, end).trim();
    if (open === '(') { const t = linkTo(arg, label); return t && { t, inTo: j, to: end + 1, arg }; }
    const m = /^\.([a-z0-9-]+)$/.exec(arg);
    if (!m || !label) return null;
    const t = m[1] === 'math' ? 'math' : ROLE_NAMES.includes(m[1]) ? 'role' : STATE_NAMES.includes(m[1]) ? 'state' : null;
    return t && { t, inTo: j, to: end + 1, arg: m[1] };
}

/** s の from から読む。節は { t, from, to, inFrom, inTo, arg, c }、文字は { t: 'char', v, from, to } */
function scan(s, base) {
    const out = [];
    const span = (t, from, open, end, close, arg) => {
        out.push({ t, from: base + from, to: base + end + close, inFrom: base + from + open, inTo: base + end, arg, c: scan(s.slice(from + open, end), base + from + open) });
        return end + close;
    };
    const atom = (t, from, to) => { out.push({ t, v: s.slice(from, to), from: base + from, to: base + to }); return to; };
    for (let i = 0; i < s.length;) {
        const c = s[i];
        let end;
        if (c === '\\' && i + 1 < s.length && ESCAPES.includes(s[i + 1])) { out.push({ t: 'char', v: s[i + 1], from: base + i, to: base + i + 2 }); i += 2; continue; }
        if (c === '\r') { i++; continue; }
        if (c === '\n') { i = atom('br', i, i + 1); continue; }
        if (c === '`') {
            end = s.indexOf('`', i + 1);
            if (end > i + 1 && !s.slice(i + 1, end).includes('\n')) {
                const kids = [];
                for (let k = i + 1; k < end; k++) kids.push({ t: 'char', v: s[k], from: base + k, to: base + k + 1 });
                out.push({ t: 'code', from: base + i, to: base + end + 1, inFrom: base + i + 1, inTo: base + end, c: kids });
                i = end + 1; continue;
            }
        }
        if (c === '*' && s[i + 1] === '*') { end = closeOf(s, i + 2, '**'); if (end > i + 2) { i = span('strong', i, 2, end, 2); continue; } }
        if (c === '*' && s[i + 1] !== '*' && s[i + 1] !== ' ') { end = closeOf(s, i + 1, '*'); if (end > i + 1) { i = span('em', i, 1, end, 1); continue; } }
        if (c === '~' && s[i + 1] === '~') { end = closeOf(s, i + 2, '~~'); if (end > i + 2) { i = span('strike', i, 2, end, 2); continue; } }
        if (c === '^' && s[i + 1] === '[') { end = bracketEnd(s, i + 1); if (end > i + 2) { i = span('note', i, 2, end, 1); continue; } }
        if (c === '[') {
            const m = bracketAt(s, i);
            if (m) { i = m.t === 'math' || m.t === 'ref' ? atom(m.t, i, m.to) : span(m.t, i, 1, m.inTo, m.to - m.inTo, m.arg); continue; }
        }
        if (c === '{' && s[i + 1] === '{') {
            const m = /^\{\{([a-z][a-z0-9_-]{0,39})\}\}/.exec(s.slice(i));
            if (m) { i = atom('var', i, i + m[0].length); continue; }
        }
        out.push({ t: 'char', v: c, from: base + i, to: base + i + 1 });
        i++;
    }
    return out;
}

/** 原文を場所つきで読む */
export function readMarks(text) {
    return { t: 'root', from: 0, to: text.length, inFrom: 0, inTo: text.length, c: scan(text, 0) };
}

/** 文字 (と、まとまりで 1 つの数式・参照など) の並び。path は外側からの節 */
function leavesOf(text) {
    const out = [];
    const walk = (node, path) => node.c.forEach((k) => {
        if (k.c) walk(k, [...path, k]); else out.push({ node: k, v: k.t === 'char' ? k.v : `${k.t}:${k.v}`, from: k.from, to: k.to, path });
    });
    const root = readMarks(text);
    walk(root, [root]);
    return out;
}

/** 文字にかかっている書式。役割とリンクは、いちばん内側のもの */
function marksOf(path) {
    const m = {};
    for (const n of path) if (n.t !== 'root') m[n.t] = n.arg || true;
    return m;
}
const blank = (leaf) => leaf.node.t === 'br' || /^\s$/.test(leaf.v);
// 空白の書式は見た目にほぼ出ないので、見比べない
const keyOf = (leaf, marks) => leaf.v + (blank(leaf) ? '' : `\u0001${Object.keys(marks).sort().map((k) => `${k}=${marks[k]}`).join('\u0002')}`);

/** 選んだ範囲の文字の番号 [初め, 終わり]。両端の空白は除く。文字がなければ null */
function pick(leaves, a, b) {
    let i = leaves.findIndex((l) => l.to > a && l.from < b), j = leaves.findLastIndex((l) => l.to > a && l.from < b);
    if (i < 0) return null;
    while (i <= j && blank(leaves[i])) i++;
    while (j >= i && blank(leaves[j])) j--;
    return i <= j ? [i, j] : null;
}

// ---- 今の書式 ------------------------------------------------------------------------

/** 選んだ範囲 (a === b ならカーソルの所) にかかっている書式。{ strong, em, strike, code, role, link } */
export function marksAt(text, a, b) {
    const out = { strong: false, em: false, strike: false, code: false, role: null, link: null };
    const leaves = leavesOf(text);
    let all;
    if (a === b) {
        const spans = [];
        const walk = (n) => (n.c || []).forEach((k) => { if (k.c && k.inFrom <= a && a <= k.inTo) { spans.push(k); walk(k); } });
        walk(readMarks(text));
        all = [marksOf(spans)];
    } else {
        all = leaves.filter((l) => l.to > Math.min(a, b) && l.from < Math.max(a, b) && !blank(l)).map((l) => marksOf(l.path));
    }
    if (!all.length) return out;
    for (const k of ['strong', 'em', 'strike', 'code']) out[k] = all.every((m) => m[k]);
    for (const k of ['role', 'link']) if (all[0][k] && all.every((m) => m[k] === all[0][k])) out[k] = all[0][k];
    return out;
}

// ---- 付け外し -------------------------------------------------------------------------

const openOf = (kind) => SIGNS[kind] || '[';
const closeSign = (kind, arg) => SIGNS[kind] || (kind === 'role' ? `]{.${arg}}` : `](${arg})`);
const trimEdits = (text, edits) => [...edits].sort((p, q) => q[0] - p[0] || q[1] - p[1]).reduce((s, [from, to, put]) => s.slice(0, from) + put + s.slice(to), text);

/** node の中で [x, y) に入っている kind の節の、記号の場所を消す書き換え */
function strip(node, x, y, kinds) {
    const out = [];
    const walk = (n) => n.c.forEach((k) => {
        if (!k.c) return;
        if (k.from >= x && k.to <= y && kinds.includes(k.t)) out.push([k.from, k.inFrom, ''], [k.inTo, k.to, '']);
        walk(k);
    });
    walk(node);
    return out;
}

/** 記号に見える文字の前に \ を足す書き換え */
function escapes(leaves, x, y, chars) {
    return leaves.filter((l) => l.node.t === 'char' && l.from >= x && l.to <= y && l.to - l.from === 1 && chars.includes(l.v) && !l.path.some((n) => n.t === 'code')).map((l) => [l.from, l.from, '\\']);
}

/** 2 つの文字を両方含む、いちばん内側の節と、その中での範囲 [x, y) */
function around(first, last, atomic) {
    const cut = (l) => { const i = l.path.findIndex((n) => atomic.includes(n.t)); return i < 0 ? [...l.path, l.node] : l.path.slice(0, i + 1); };
    const p = cut(first), q = cut(last);
    let d = 0;
    while (d + 1 < p.length - 1 && d + 1 < q.length - 1 && p[d + 1] === q[d + 1]) d++;
    return { node: p[d], path: p.slice(0, d + 1), x: p[d + 1].from, y: q[d + 1].to };
}

/** 書き換えた文字列が、思ったとおりに読めるか。want(葉, 番号) は、あるべき書式 */
function check(leaves, next, want) {
    const got = leavesOf(next);
    return got.length === leaves.length && leaves.every((l, i) => keyOf(l, want(l, i)) === keyOf(got[i], marksOf(got[i].path)));
}

/** 1 行の中の選択に書式を付ける。@returns 新しい文字列か null */
function addMark(text, leaves, i, j, kind, arg) {
    const atomic = kind === 'code' ? [] : ['code'];
    const has = (l) => { const m = marksOf(l.path)[kind]; return kind === 'role' || kind === 'link' ? m === arg : !!m; };
    const marked = (l) => {
        const m = marksOf(l.path);
        if (kind === 'code') for (const k of Object.keys(m)) delete m[k];
        return { ...m, [kind]: arg || true };
    };
    const tries = [];

    // 選んだ所だけを包む。もう付いている所は飛ばし、書式の境目をまたぐときは、境目ごとに分けて包む
    const runs = [];
    for (let n = i; n <= j; n++) {
        const l = leaves[n], last = runs[runs.length - 1], own = l.path[l.path.length - 1];
        if (kind !== 'code' && own.t === 'code') { runs.length = 0; break; } // コードの一部だけには付けられない
        if (last && last.own === own && last.end === l.from && !has(l)) last.end = l.to; else if (!has(l)) runs.push({ own, from: l.from, end: l.to });
    }

    let { node, path, x, y } = around(leaves[i], leaves[j], atomic);
    // 中身を全部選んでいるなら、同じ種類の外側の節ごと入れ替える ([[a]{.danger}]{.accent} と重ねない)
    for (let d = path.length - 1, fx = x, fy = y; d > 0 && path[d].inFrom === fx && path[d].inTo === fy; d--) {
        fx = path[d].from; fy = path[d].to;
        if (path[d].t === kind) { node = path[d - 1]; path = path.slice(0, d); x = fx; y = fy; }
    }
    // 隣に同じ書式があれば、つなげて 1 つにする
    const near = (k) => k.t === kind && (SIGNS[kind] || k.arg === arg);
    const prev = node.c.find((k) => k.to === x), next = node.c.find((k) => k.from === y);
    const wide = { x: prev && near(prev) ? prev.from : x, y: next && near(next) ? next.to : y };
    const inside = (l) => l.from >= wide.x && l.to <= wide.y;
    const gone = strip(node, wide.x, wide.y, kind === 'code' ? ['strong', 'em', 'strike', 'role', 'code'] : [kind]);
    const wrap = (more) => trimEdits(text, [...gone, ...more, [wide.y, wide.y, closeSign(kind, arg)], [wide.x, wide.x, openOf(kind)]]);
    const exact = leaves.every((l, n) => !inside(l) || blank(l) || (n >= i && n <= j) || has(l));
    const whole = [() => wrap([]), () => wrap(escapes(leaves, wide.x, wide.y, kind === 'link' || kind === 'role' ? '[]' : SIGNS[kind][0]))];
    const outer = marksOf(path);
    const wantWhole = (l) => (inside(l) ? (kind === 'code' ? { ...outer, code: true } : marked(l)) : marksOf(l.path));
    const pieces = () => trimEdits(text, runs.flatMap((r) => [[r.end, r.end, closeSign(kind, arg)], [r.from, r.from, openOf(kind)]]));
    const wantPick = (l, n) => (n >= i && n <= j && !has(l) ? marked(l) : marksOf(l.path));

    for (const f of whole) tries.push([f, wantWhole]);
    if (!exact && kind !== 'code' && runs.length) tries.unshift([pieces, wantPick]);
    for (const [f, want] of tries) { const s = f(); if (check(leaves, s, want)) return s; }
    return null;
}

/** 1 行の中の選択から書式を外す。一部だけなら、前後に書式を残して分ける。@returns 新しい文字列か null */
function dropMark(text, leaves, i, j, kind) {
    const at = leaves[j].path.findLast((n) => n.t === kind);
    const mine = leaves.map((l, n) => [l, n]).filter(([l]) => l.path.includes(at));
    const sel = mine.filter(([, n]) => n >= i && n <= j);
    const without = (l) => {
        const rest = l.path.filter((n) => n !== at);
        return marksOf(rest);
    };
    const tries = [];
    const some = mine.some(([l, n]) => (n < i || n > j) && !blank(l));
    if (some && kind !== 'link') {
        const inner = { path: [at] };
        const cut = (l) => ({ ...l, path: l.path.slice(l.path.indexOf(at)) });
        let { x, y } = around(cut(sel[0][0]), cut(sel[sel.length - 1][0]), kind === 'code' ? [] : ['code']);
        for (const [l] of [...mine].reverse()) if (l.to === x && blank(l) && l.path[l.path.length - 1] === inner.path[0]) x = l.from;
        for (const [l] of mine) if (l.from === y && blank(l) && l.path[l.path.length - 1] === inner.path[0]) y = l.to;
        const edits = [];
        if (x > at.inFrom) edits.push([x, x, closeSign(kind, at.arg)]); else edits.push([at.from, at.inFrom, '']);
        if (y < at.inTo) edits.push([y, y, openOf(kind)]); else edits.push([at.inTo, at.to, '']);
        const want = (l) => (l.path.includes(at) && l.from >= x && l.to <= y ? without(l) : marksOf(l.path));
        tries.push([edits, want]);
        if (kind === 'code') tries.push([[...edits, ...codeEscapes(mine, x, y)], want]);
    }
    const all = [[at.from, at.inFrom, ''], [at.inTo, at.to, '']], wantAll = (l) => (l.path.includes(at) ? without(l) : marksOf(l.path));
    tries.push([all, wantAll]);
    if (kind === 'code') tries.push([[...all, ...codeEscapes(mine, at.inFrom, at.inTo)], wantAll]);
    for (const [edits, want] of tries) { const s = trimEdits(text, edits); if (check(leaves, s, want)) return s; }
    return null;
}
/** コードの中の記号は、外に出すと記法になるので \ を付ける */
const codeEscapes = (mine, x, y) => mine.filter(([l]) => l.from >= x && l.to <= y && ESCAPES.includes(l.v)).map(([l]) => [l.from, l.from, '\\']);

/** カーソルだけのとき: 書式の中なら、終わりで外へ出るか、その書式を外す。外なら、空の記号の間に入る */
function atCaret(text, at, kind) {
    const sign = SIGNS[kind];
    if (!sign) return null;
    let hit = null;
    const walk = (n) => n.c.forEach((k) => { if (k.c && k.inFrom <= at && at <= k.inTo) { if (k.t === kind) hit = k; walk(k); } });
    const root = readMarks(text);
    walk(root);
    if (hit) {
        if (at === hit.inTo) return { text, from: hit.to, to: hit.to };
        const next = text.slice(0, hit.from) + text.slice(hit.inFrom, hit.inTo) + text.slice(hit.to), p = at - sign.length;
        return { text: next, from: p, to: p };
    }
    const n = sign.length, before = text.slice(0, at), after = text.slice(at), c = sign[0];
    const run = (/(.)\1*$/.exec(before) || [''])[0], runAfter = (/^(.)\1*/.exec(after) || [''])[0];
    if (run === sign && runAfter === sign && run[0] === c) return { text: before.slice(0, -n) + after.slice(n), from: at - n, to: at - n };
    // 打った文字に書式が付かない所 (コードの中など) では、記号を入れない
    if (!marksAt(`${before}${sign}x${sign}${after}`, at + n, at + n + 1)[kind]) return null;
    return { text: before + sign + sign + after, from: at + n, to: at + n };
}

/**
 * 選んだ範囲の書式を切り替える。全部に付いていれば外し、そうでなければ付ける。改行をまたぐときは 1 行ずつ。
 * kind: strong / em / strike / code / role (arg は役割の名前) / link (arg は行き先)。
 * role と link は、arg が null なら外すだけ、違う値なら入れ替える
 * @returns {{ text: string, from: number, to: number } | null} from・to は、書き換えたあとの同じ文字の範囲
 */
export function toggleMark(text, a, b, kind, arg = null) {
    if (a > b) [a, b] = [b, a];
    if (a === b) return atCaret(text, a, kind);
    const named = kind === 'role' || kind === 'link', value = marksAt(text, a, b);
    const on = named ? arg == null || value[kind] === arg : value[kind];
    if (kind === 'link' && arg === value.link && arg != null) return null;
    let leaves = leavesOf(text);
    const span = pick(leaves, a, b);
    if (!span) return null;
    const lines = [];
    for (let n = span[0]; n <= span[1]; n++) {
        if (leaves[n].node.t === 'br') { lines.push(null); continue; }
        const last = lines[lines.length - 1];
        if (last) last[1] = n; else if (!blank(leaves[n])) lines.push([n, n]);
    }
    let out = text;
    for (const line of lines.filter(Boolean)) {
        let [i, j] = line;
        while (blank(leaves[j])) j--;
        if (on) {
            // 同じ書式が別々の所に付いていれば、後ろから 1 つずつ外す
            for (let guard = 0; guard < 200; guard++) {
                let k = j;
                while (k >= i && !leaves[k].path.some((n) => n.t === kind)) k--;
                if (k < i) break;
                const s = dropMark(out, leaves, i, k, kind);
                if (s == null) return null;
                out = s; leaves = leavesOf(out);
            }
        } else {
            const s = addMark(out, leaves, i, j, kind, arg);
            if (s == null) return null;
            out = s; leaves = leavesOf(out);
        }
    }
    return out === text ? null : { text: out, from: leaves[span[0]].from, to: leaves[span[1]].to };
}

// ---- リンク ---------------------------------------------------------------------------

/** 打たれた行き先を、記法に書ける形にする。使えない行き先 (javascript: など) は null */
export function linkTarget(input) {
    const s = String(input || '').trim().replace(/[\s()<>"']/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    if (!s || s === '#') return null;
    if (linkTo(s, 'x')) return s;
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s) || !/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/.test(s)) return null;
    return `https://${s}`;
}

/** カーソルか選んだ所のリンク { from, to, href }。from・to はリンクの文字。なければ null */
export function linkAt(text, a, b) {
    let hit = null;
    const walk = (n) => n.c.forEach((k) => { if (k.c && k.inFrom <= a && b <= k.to && a <= k.inTo) { if (k.t === 'link') hit = k; walk(k); } });
    walk(readMarks(text));
    return hit && { from: hit.inFrom, to: hit.inTo, href: hit.arg };
}

/** リンクを付ける・行き先を変える。文字を選んでいなければ、行き先をそのまま文字にして入れる */
export function setLink(text, a, b, input) {
    const url = linkTarget(input);
    if (!url) return null;
    const old = linkAt(text, a, b);
    if (old) return old.href === url ? null : toggleMark(text, old.from, old.to, 'link', url);
    if (a !== b) return toggleMark(text, a, b, 'link', url);
    const label = url[0] === '#' ? '' : url.replace(/^https?:\/\//i, '').replace(/[\\*`[\]{}()_~^<]/g, '\\$&');
    const put = `[${label}](${url})`;
    return { text: text.slice(0, a) + put + text.slice(a), from: a + put.length, to: a + put.length };
}

// ---- 描いた文字と原文の対応 --------------------------------------------------------------

/**
 * 描いた文字 (記号のない文字) での範囲を、原文での範囲にする。注・数式・参照・変数は、描くと別の文字になるので
 * 1 つのまとまりとして、次の文字が見つかる所まで飛ばす。対応が取れなければ null
 */
export function rawRange(text, shown, a, b) {
    const items = [];
    for (const l of leavesOf(text)) {
        const note = l.path.find((n) => n.t === 'note'), last = items[items.length - 1];
        if (note) { if (!last || last.node !== note) items.push({ node: note, from: note.from, to: note.to }); }
        else if (l.node.t === 'char') items.push({ v: l.v, from: l.from, to: l.to });
        else if (l.node.t !== 'br') items.push({ node: l.node, from: l.from, to: l.to });
    }
    const at = [];
    let j = 0;
    for (let n = 0; n < items.length && j < shown.length; n++) {
        const it = items[n];
        if (!it.node) { if (shown[j] !== it.v) return null; at[j++] = it; continue; }
        let next = '';
        for (let k = n + 1; k < items.length && !items[k].node && next.length < 8; k++) next += items[k].v;
        next = next.replace(/\s+$/, '');
        const end = next ? shown.indexOf(next, j) : n === items.length - 1 ? shown.length : j;
        if (end < 0) return null;
        while (j < end) at[j++] = it;
    }
    if (!at[a] || !at[b - 1]) return null;
    return { from: at[a].from, to: at[b - 1].to };
}
