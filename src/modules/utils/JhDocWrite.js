/**
 * JhDocWrite.js — プレビューで続けて書いた文を、JH Doc の書き換えの操作 (patch) にする。
 *
 * 書く側 (枠の中。JhDocWriter.frame.js) は、書いた 1 行ごとに「どこに・何を・どんな種類で」だけを送る。
 * 章の入れ子・id・箇条書きの並びのような JH Doc の形は、全部ここで決める (DOM に触らないのでテストできる)。
 *
 * 場所 (place):
 *   { after: id }                        そのブロックの後ろ
 *   { into: id }                         その章の先頭
 *   { item: { id, list, index } }        箇条書き・チェックリストの、その番号の所 (list は items や items.2.items)
 *   { first: true }                      文書の先頭
 *   {}                                   文書の終わり
 */
import { isJoin } from '../../../packages/jhdoc/src/cells.js';
import { parseTsv } from './MarkdownTableCells.js';
import { findBlock, fieldValue, blockPlace } from './JhDocHost.js';

const PREFIX = { section: 's', text: 't', list: 'list', num: 'list', check: 'check', callout: 'note', code: 'code', table: 'table', diagram: 'fig', step: 'proc' };
const ITEM_KINDS = ['list', 'num', 'check', 'step'];
/** 項目が { id, 題 } の部品と、題のキー */
const ROW_KEY = { checklist: 'label', procedure: 'title' };
const MAX_DEPTH = 3;

function usedIds(doc) {
    const out = new Set();
    (function walk(v) {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object') { if (typeof v.id === 'string') out.add(v.id); Object.values(v).forEach(walk); }
    })(doc && doc.body);
    return out;
}

/** 使っていない id (t-1, t-2 …)。used に足して返す */
function newId(used, prefix) {
    let n = 1;
    while (used.has(`${prefix}-${n}`)) n++;
    used.add(`${prefix}-${n}`);
    return `${prefix}-${n}`;
}

const clone = (v) => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------------------
// 図を文字で書く: 「画面 -> API: 送信」
// ---------------------------------------------------------------------------

/** 「A -> B: 説明」の行を、箱と線にする。矢印のない行は箱だけ。読めるものがなければ null */
export function parseFigure(text) {
    const nodes = [], edges = [];
    const idOf = (label) => {
        let n = nodes.find((x) => x.label === label);
        if (!n) { n = { id: `n${nodes.length + 1}`, label }; nodes.push(n); }
        return n.id;
    };
    for (const raw of String(text || '').split('\n')) {
        const line = raw.trim();
        if (!line) continue;
        const parts = line.split(/\s*(<->|<=>|⇔|-->|->|=>|→)\s*/);
        let label = '';
        if (parts.length > 1) {
            const tail = /^(.*?)\s*[:：]\s*(.*)$/.exec(parts[parts.length - 1]);
            if (tail) { parts[parts.length - 1] = tail[1]; label = tail[2]; }
        }
        const names = parts.filter((_, i) => i % 2 === 0).map((s) => s.trim());
        if (names.some((s) => !s)) continue; // 書きかけの行 (「画面 ->」)
        if (names.length === 1) { idOf(names[0]); continue; }
        names.slice(1).forEach((to, i) => {
            const edge = { from: idOf(names[i]), to: idOf(to) };
            if (label && i === names.length - 2) edge.label = label;
            if (/^(<->|<=>|⇔)$/.test(parts[i * 2 + 1])) edge.both = true;
            edges.push(edge);
        });
    }
    return nodes.length ? { nodes, ...(edges.length ? { edges } : {}) } : null;
}

// ---------------------------------------------------------------------------
// 1 行 → ブロック
// ---------------------------------------------------------------------------

const CODE_LANGS = {
    powershell: 'powershell', ps1: 'powershell', cmd: 'cmd', bat: 'cmd', bash: 'bash', sh: 'bash', shell: 'bash', js: 'js', javascript: 'js', ts: 'ts', typescript: 'ts',
    cs: 'cs', csharp: 'cs', java: 'java', go: 'go', rust: 'rust', rs: 'rust', py: 'py', python: 'py', sql: 'sql', html: 'html', css: 'css', json: 'json', yaml: 'yaml', yml: 'yaml',
};

/** 種類と文から、ブロックを 1 つ作る (章は別。sectionOps)。空で意味のないものは null */
function blockOf(kind, value, used, { lang = '', variant = '', rows = null } = {}) {
    const text = String(value ?? '').replace(/\s+$/, '');
    const id = () => newId(used, PREFIX[kind] || 't');
    if (kind === 'table') {
        const all = rows && rows.length ? rows : [['項目', '内容'], ['', '']];
        const width = Math.max(...all.map((r) => r.length));
        const pad = (r) => Array.from({ length: width }, (_, i) => r[i] ?? '');
        return { id: id(), part: 'table', columns: pad(all[0]), rows: all.slice(1).map(pad) };
    }
    if (!text.trim()) return null;
    if (kind === 'list' || kind === 'num') return { id: id(), part: 'list', ...(kind === 'num' ? { ordered: true } : {}), items: [text] };
    if (kind === 'check' || kind === 'step') {
        const own = id(), part = kind === 'check' ? 'checklist' : 'procedure';
        return { id: own, part, items: [{ id: newId(used, own), [ROW_KEY[part]]: text }] };
    }
    if (kind === 'callout') return { id: id(), part: 'callout', ...(variant ? { variant } : {}), text };
    if (kind === 'code') { const l = CODE_LANGS[String(lang).toLowerCase()]; return { id: id(), part: 'code', ...(l ? { lang: l } : {}), code: text }; }
    if (kind === 'diagram') { const d = parseFigure(text); return d ? { id: id(), part: 'diagram', ...d } : null; }
    return { id: id(), part: 'text', text };
}

// ---------------------------------------------------------------------------
// 場所
// ---------------------------------------------------------------------------

/**
 * 場所を、入れる並びと番号にする。chain は外側から順の祖先 (最後が、入れる先のブロック)。見つからなければ null。
 * chain[i].index は、その祖先が 1 つ外の並びの何番目か
 */
function locate(doc, place, slots) {
    const chainTo = (id) => {
        const out = [];
        let p = blockPlace(doc, id, slots);
        while (p && p.parent) {
            const up = blockPlace(doc, p.parent.id, slots);
            out.unshift({ block: p.parent, slot: p.slot, index: up ? up.index : 0 });
            p = up;
        }
        return out;
    };
    const at = place || {};
    const ref = at.after || (at.item && at.item.id);
    if (ref) {
        const p = blockPlace(doc, ref, slots);
        return p ? { chain: chainTo(ref), list: p.list, index: p.index + 1 } : null;
    }
    if (at.into) {
        const p = blockPlace(doc, at.into, slots);
        if (!p) return null;
        const b = p.list[p.index];
        return { chain: [...chainTo(b.id), { block: b, slot: 'children', index: p.index }], list: b.children || [], index: 0 };
    }
    const body = (doc && doc.body) || [];
    return { chain: [], list: body, index: at.first ? 0 : body.length };
}

/** 置き場所を、patch の insert / move に渡す形にする */
function target(chain, list, index) {
    const own = chain[chain.length - 1];
    const where = own ? { parent: own.block.id, slot: own.slot } : {};
    const before = list[index - 1];
    return before ? { ...where, after: before.id } : { ...where, index: 0 };
}

/** 同じ入れ物の中で、id のブロックの後ろ */
function behind(where, id) {
    const { index, after, before, ...rest } = where;
    return { ...rest, after: id };
}

const isSection = (b) => !!b && b.part === 'section';

/**
 * 見出しを足す。Markdown と同じく、その下の内容 (次の同じ深さの見出しまで) が新しい章に入る。
 * depth は 1 (章) から。上の章がなければ浅くする
 * @param {object[]} trees 入れる章 (貼り付けでは、中身も作ってある)
 */
function sectionOps(loc, depth, trees) {
    // 章の中に章以外の入れ物 (カードなど) があれば、その外に出す
    let cut = loc.chain.findIndex((c) => !isSection(c.block));
    if (cut < 0) cut = loc.chain.length;
    const level = Math.max(0, Math.min(depth - 1, cut));
    const tail = [];
    let where;
    if (level === loc.chain.length) {
        // 同じ入れ物の中: 次の章までの内容を中に入れる
        where = target(loc.chain, loc.list, loc.index);
        for (let i = loc.index; i < loc.list.length && !isSection(loc.list[i]); i++) tail.push(loc.list[i].id);
    } else {
        // 深い所から外へ出る: 出てきた章の、残りを中に入れる
        const up = loc.chain[level - 1];
        where = { ...(up ? { parent: up.block.id, slot: 'children' } : {}), after: loc.chain[level].block.id };
        for (let i = loc.chain.length - 1; i >= level; i--) {
            if (!isSection(loc.chain[i].block)) continue;
            const inner = loc.chain[i + 1];
            const rest = inner ? (loc.chain[i].block.children || []).slice(inner.index + 1) : loc.list.slice(loc.index);
            for (const b of rest) tail.push(b.id);
        }
    }
    const ops = [];
    let prev = null;
    for (const s of trees) { ops.push({ op: 'insert', block: s, ...(prev ? behind(where, prev) : where) }); prev = s.id; }
    const kids = trees[trees.length - 1].children || [];
    let last = kids.length ? kids[kids.length - 1].id : null;
    for (const id of tail) { ops.push({ op: 'move', id, parent: prev, slot: 'children', ...(last ? { after: last } : { index: 0 }) }); last = id; }
    return ops;
}

/** 段を下げる・上げるときの行き先 { list, index }。箇条書きだけ。動かせなければ null */
function shiftItem(block, at, dir) {
    if (!block || block.part !== 'list') return null;
    if (dir > 0) {
        if (at.index < 1 || at.list.split('.').length >= 5) return null;
        const prev = fieldValue(block, `${at.list}.${at.index - 1}`);
        const kids = prev && typeof prev === 'object' ? prev.items || [] : [];
        return { list: `${at.list}.${at.index - 1}.items`, index: kids.length };
    }
    const m = /^(.*)\.(\d+)\.items$/.exec(at.list);
    return m ? { list: m[1], index: Number(m[2]) + 1 } : null;
}

/** listPath の並びを rows にした items。文字だけの親は、子を持てる形にする */
function itemsWith(items, listPath, rows) {
    const keys = listPath.split('.').slice(1).filter((k) => k !== 'items').map(Number); // items.2.items.0.items → [2, 0]
    if (!keys.length) return rows;
    const out = clone(items);
    let list = out;
    keys.forEach((n, i) => {
        if (typeof list[n] === 'string') list[n] = { text: list[n] };
        if (i < keys.length - 1) { list = list[n].items; return; }
        if (rows.length) list[n].items = rows; else list[n] = list[n].text;
    });
    return out;
}

// ---------------------------------------------------------------------------
// 書いた 1 行 → 操作
// ---------------------------------------------------------------------------

/**
 * @param {object} doc 今の文書
 * @param {string[]} slots ブロックを入れられるキー (blockSlots)
 * @param {{ place?: object, kind?: string, value?: string, depth?: number, indent?: number, lang?: string, block?: object }} w
 *   block を渡すと、そのブロックをそのまま入れる (見本から作った部品)
 * @returns {{ ops: object[], id: string, next: object, after: object, focus?: { id, field } } | null}
 *   next は続けて同じ種類を書く場所、after は次のブロックの場所。書くものがなければ null
 */
export function writeOps(doc, slots, { place = {}, kind = 'text', value = '', depth = 1, indent = 0, lang = '', block = null }) {
    const used = usedIds(doc);
    const loc = locate(doc, place, slots);
    if (!loc) return null;

    if (kind === 'section' && !block) {
        const title = String(value).replace(/\s+/g, ' ').trim();
        if (!title) return null;
        const id = newId(used, 's');
        const ops = sectionOps(loc, Math.max(1, Math.min(MAX_DEPTH, depth)), [{ id, part: 'section', title }]);
        return { ops, id, next: { into: id }, after: { into: id } };
    }

    if (ITEM_KINDS.includes(kind) && !block) {
        const text = String(value).replace(/\s+$/, '');
        if (!text.trim()) return null;
        let host = place.item ? findBlock(doc, place.item.id) : null;
        let at = place.item ? { list: place.item.list, index: place.item.index } : null;
        // すぐ前が同じ種類の箇条書きなら、その続きにする
        const prev = loc.list[loc.index - 1];
        const same = (b) => !!b && (kind === 'check' ? b.part === 'checklist' : kind === 'step' ? b.part === 'procedure' : b.part === 'list' && !!b.ordered === (kind === 'num'));
        if (!host && place.after && same(prev)) { host = prev; at = { list: 'items', index: prev.items.length }; }
        if (host && (host.part === 'list' || ROW_KEY[host.part])) {
            for (let i = 0; i < Math.abs(indent); i++) at = shiftItem(host, at, indent) || at;
            const rows = (fieldValue(host, at.list) || []).slice();
            at.index = Math.min(at.index, rows.length);
            rows.splice(at.index, 0, ROW_KEY[host.part] ? { id: newId(used, host.id), [ROW_KEY[host.part]]: text } : text);
            return {
                ops: [{ op: 'set', id: host.id, field: 'items', value: itemsWith(host.items, at.list, rows) }],
                id: host.id, next: { item: { id: host.id, list: at.list, index: at.index + 1 } }, after: { after: host.id },
            };
        }
    }

    const made = block || blockOf(kind, value, used, { lang, variant: kind === 'callout' ? 'warn' : '' });
    if (!made) return null;
    const item = ITEM_KINDS.includes(kind) && !block;
    return {
        ops: [{ op: 'insert', block: made, ...target(loc.chain, loc.list, loc.index) }],
        id: made.id,
        next: item ? { item: { id: made.id, list: 'items', index: 1 } } : { after: made.id },
        after: { after: made.id },
        ...(kind === 'table' && !block ? { focus: { id: made.id, field: 'columns.0' } } : {}),
    };
}

// ---------------------------------------------------------------------------
// 今あるブロックの形を変える
// ---------------------------------------------------------------------------

/** ブロックの文を行の並びにする。種類を変えられない部品は null */
function linesOf(block) {
    if (!block) return null;
    const flat = (items) => items.flatMap((it) => (typeof it === 'string' ? [it] : [it.text, ...flat(it.items || [])]));
    if (block.part === 'text' || block.part === 'callout') return [String(block.text || '').replace(/\n+$/, '')];
    if (block.part === 'list') return flat(block.items || []);
    if (block.part === 'checklist') return (block.items || []).map((x) => x.label);
    if (block.part === 'code') return [String(block.code || '').replace(/\n+$/, '')];
    if (block.part === 'section') return [String(block.title || '')];
    return null;
}

/** 種類を変えられる部品 */
export const TURNABLE = ['text', 'callout', 'list', 'checklist', 'code', 'section'];

/** 別の種類に変える操作。変えられなければ null。id は残す (章にするときだけ新しい id) */
export function turnOps(doc, slots, id, kind, depth = 1) {
    const block = findBlock(doc, id);
    const lines = linesOf(block);
    if (!lines || !lines.some((s) => s.trim())) return null;
    if (block.part === 'section') return kind === 'text' ? unsectionOps(doc, slots, block) : null;
    if (kind === 'section') {
        const r = writeOps(doc, slots, { place: { after: id }, kind, value: lines.join(' '), depth });
        return r ? [...r.ops, { op: 'delete', id }] : null;
    }
    const used = usedIds(doc);
    const rows = lines.length > 1 ? lines : lines[0].split('\n').filter((s) => s.trim());
    const all = lines.join('\n');
    const shapes = {
        list: () => ({ part: 'list', items: rows }),
        num: () => ({ part: 'list', ordered: true, items: rows }),
        check: () => ({ part: 'checklist', items: rows.map((label) => ({ id: newId(used, id), label })) }),
        callout: () => ({ part: 'callout', variant: 'warn', text: all }),
        code: () => ({ part: 'code', code: all }),
        text: () => ({ part: 'text', text: all }),
    };
    return shapes[kind] ? [{ op: 'replace', id, block: { id, ...shapes[kind]() } }] : null;
}

/** 章の見出しをふつうの文に戻す。中身は、前の章があればその終わりへ、なければ同じ所に残す */
function unsectionOps(doc, slots, block) {
    const p = blockPlace(doc, block.id, slots);
    if (!p) return null;
    const prev = p.list[p.index - 1];
    const text = { id: newId(usedIds(doc), 't'), part: 'text', text: block.title };
    const ops = [];
    let where = p.parent ? { parent: p.parent.id, slot: p.slot } : {};
    if (isSection(prev)) {
        where = { parent: prev.id, slot: 'children' };
        const kids = prev.children || [];
        ops.push({ op: 'insert', block: text, ...where, ...(kids.length ? { after: kids[kids.length - 1].id } : { index: 0 }) });
    } else ops.push({ op: 'insert', block: text, ...where, before: block.id });
    let last = text.id;
    for (const b of block.children || []) { ops.push({ op: 'move', id: b.id, ...where, after: last }); last = b.id; }
    ops.push({ op: 'delete', id: block.id });
    return ops;
}

const ITEM_FIELD = /^((?:items\.\d+\.)*items)\.(\d+)(?:\.(?:text|label|title))?$/;

/** 箇条書きの項目の段を変える。欄は items.2 か items.2.text */
export function indentOps(doc, id, field, dir) {
    const block = findBlock(doc, id);
    const m = ITEM_FIELD.exec(field || '');
    if (!block || block.part !== 'list' || !m) return null;
    const at = { list: m[1], index: Number(m[2]) };
    const to = shiftItem(block, at, dir);
    if (!to) return null;
    const rows = fieldValue(block, at.list).slice();
    const [moved] = rows.splice(at.index, 1);
    const without = { ...block, items: itemsWith(block.items, at.list, rows) };
    const dest = (fieldValue(without, to.list) || []).slice();
    dest.splice(to.index, 0, moved);
    return {
        ops: [{ op: 'set', id, field: 'items', value: itemsWith(without.items, to.list, dest) }],
        focus: { id, field: `${to.list}.${to.index}${typeof moved === 'string' ? '' : '.text'}` },
    };
}

/** 行頭で Backspace: 前の欄 (to) の終わりに文をつなぎ、元の欄 (from。まだ書いていない行なら null) を消す */
export function joinOps(doc, to, value, from = null) {
    const host = findBlock(doc, to.id);
    const old = host ? fieldValue(host, to.field) : undefined;
    if (typeof old !== 'string') return null;
    const base = old.replace(/\n+$/, '');
    const ops = value ? [{ op: 'set', id: to.id, field: to.field, value: base + value }] : [];
    if (from) {
        const block = findBlock(doc, from.id);
        if (!block) return null;
        const m = ITEM_FIELD.exec(from.field || '');
        if (m) {
            const rows = fieldValue(block, m[1]);
            const own = rows[Number(m[2])];
            // 子や説明のある項目は、その行き場がなくなるのでつながない
            if (own && typeof own === 'object' && Object.keys(own).some((k) => !['id', 'text', 'label', 'title'].includes(k) || (k === 'text' && block.part !== 'list'))) return null;
            if (rows.length > 1) ops.push({ op: 'set', id: from.id, field: `${m[1]}.${m[2]}`, value: null });
            else if (m[1] === 'items') ops.push({ op: 'delete', id: from.id });
            else ops.push({ op: 'set', id: from.id, field: m[1], value: null });
        } else if (block.part === 'text' || block.part === 'callout') ops.push({ op: 'delete', id: from.id });
        else return null;
    }
    return { ops, focus: { id: to.id, field: to.field, offset: base.length } };
}

// ---------------------------------------------------------------------------
// 貼り付け: Markdown・表計算のセルを、部品にする
// ---------------------------------------------------------------------------

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((s) => s.trim().replace(/\\\|/g, '|'));
const ascii = (c) => /[\x21-\x7e]/.test(c || '');
/** 折り返した行をつなぐ。英数字どうしのときだけ空白を入れる */
const joinLines = (a, b) => (ascii(a.slice(-1)) && ascii(b[0]) ? `${a} ${b}` : a + b);

/** 表計算から写した文字を、行とセルに分ける */
const gridOf = (text) => parseTsv(String(text).replace(/\r\n?/g, '\n').replace(/\n+$/, '')).map((l) => l.map((c) => c.trim()));

/** field (rows.行.列 か columns.列) から、縦横 size の範囲の値。見出しの行は -1 行目。つながりの印は空にする */
export function cellsAt(doc, id, field, size) {
    const block = findBlock(doc, id);
    const m = /^(?:rows\.(\d+)|columns)\.(\d+)/.exec(field || '');
    if (!block || block.part !== 'table' || !m) return null;
    const r0 = m[1] == null ? -1 : Number(m[1]), c0 = Number(m[2]);
    const name = (x) => (x && typeof x === 'object' ? x.label : x);
    return Array.from({ length: size[0] }, (_, i) => Array.from({ length: size[1] }, (_x, j) => {
        const v = r0 + i < 0 ? name((block.columns || [])[c0 + j]) : (block.rows[r0 + i] || [])[c0 + j];
        return v == null || isJoin(v) ? '' : v;
    }));
}

/** 範囲のセルを空にする。つながりはそのまま残す */
export function eraseOps(doc, id, field, size) {
    const block = findBlock(doc, id);
    const m = /^(?:rows\.(\d+)|columns)\.(\d+)/.exec(field || '');
    if (!block || block.part !== 'table' || !m) return null;
    const r0 = m[1] == null ? -1 : Number(m[1]), c0 = Number(m[2]), hit = (r, c) => r >= r0 && r < r0 + size[0] && c >= c0 && c < c0 + size[1];
    const ops = [{ op: 'set', id, field: 'rows', value: block.rows.map((row, r) => row.map((v, c) => (hit(r, c) && !isJoin(v) ? '' : v))) }];
    if (r0 < 0 && block.columns) ops.push({ op: 'set', id, field: 'columns', value: block.columns.map((v, c) => (!hit(-1, c) ? v : v && typeof v === 'object' ? { ...v, label: isJoin(v.label) ? v.label : '' } : isJoin(v) ? v : '')) });
    return { ops };
}

/**
 * 表のセルに、写してきた複数のセルを書き込む。足りない行と列は足す。field は rows.行.列 か columns.列
 * size を渡すと範囲への貼り付け: 1 つのセルだけを写してあれば、範囲の全部に入れる。values は、写したときに覚えておいた元の値
 */
export function cellsOps(doc, id, field, text, { size = null, values = null } = {}) {
    const block = findBlock(doc, id);
    const m = /^(?:rows\.(\d+)|columns)\.(\d+)/.exec(field || '');
    if (!block || block.part !== 'table' || !m) return null;
    let grid = values || gridOf(text);
    if (size && grid.length === 1 && grid[0].length === 1) grid = Array.from({ length: size[0] }, () => Array(size[1]).fill(grid[0][0]));
    const c0 = Number(m[2]), head = m[1] == null;
    const cols = block.columns ? block.columns.slice() : null;
    const rows = block.rows.map((r) => r.slice());
    const width = Math.max(cols ? cols.length : 0, ...rows.map((r) => r.length), ...grid.map((g) => c0 + g.length));
    while (cols && cols.length < width) cols.push(typeof cols[0] === 'string' ? '' : { label: '' });
    grid.forEach((line, i) => {
        const r = (head ? -1 : Number(m[1])) + i;
        if (r >= rows.length) rows.push([]);
        line.forEach((v, j) => {
            if (r >= 0) { rows[r][c0 + j] = typeof v === 'string' && isJoin(v) ? `\\${v}` : typeof rows[r][c0 + j] === 'number' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v; return; }
            cols[c0 + j] = typeof cols[c0 + j] === 'object' ? { ...cols[c0 + j], label: String(v) } : String(v);
        });
    });
    for (const r of rows) for (let i = 0; i < width; i++) if (r[i] === undefined) r[i] = '';
    return { ops: [...(cols ? [{ op: 'set', id, field: 'columns', value: cols }] : []), { op: 'set', id, field: 'rows', value: rows }], ...(size ? { range: [grid.length, Math.max(...grid.map((g) => g.length))] } : { focus: { id, field, offset: 1e6 } }) };
}

/** 貼り付けた文字を { kind, value, depth?, rows?, items? } の並びにする */
export function parsePaste(src) {
    const lines = String(src || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
    const solid = lines.filter((l) => l.trim());
    // どの行にもタブがあれば、表計算から写したもの
    if (solid.length && solid.every((l) => l.includes('\t'))) {
        return [{ kind: 'table', rows: gridOf(solid.join('\n')) }];
    }
    const out = [];
    let open = null; // 次の行がつながりうるもの (段落・箇条書きの項目・引用)
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        let m;
        if (!line.trim()) { open = null; continue; }
        if ((m = /^\s*(`{3,}|~{3,})\s*([\w+-]*)/.exec(line))) {
            const body = [];
            for (i++; i < lines.length && !lines[i].trim().startsWith(m[1]); i++) body.push(lines[i]);
            out.push({ kind: 'code', value: body.join('\n'), lang: m[2] });
            open = null;
        } else if ((m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line))) {
            out.push({ kind: 'section', depth: m[1].length, value: m[2] });
            open = null;
        } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
            open = null; // 区切り線
        } else if (/^\s*\|.*\|/.test(line) && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] || '')) {
            const rows = [cells(line)];
            for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(cells(lines[i]));
            i--;
            out.push({ kind: 'table', rows });
            open = null;
        } else if ((m = /^(\s*)(?:([-*+])|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(line))) {
            const kind = m[3] != null ? 'check' : m[2] ? 'list' : 'num';
            const level = Math.floor(m[1].replace(/\t/g, '    ').length / 2);
            let last = out[out.length - 1];
            if (!last || !last.items || (level === 0 && last.kind !== kind)) { last = { kind, items: [] }; out.push(last); }
            open = { item: { level, text: m[4] } };
            last.items.push(open.item);
        } else if ((m = /^\s*>\s?(.*)$/.exec(line))) {
            if (open && open.quote) open.quote.value += `\n${m[1]}`;
            else { open = { quote: { kind: 'callout', value: m[1] } }; out.push(open.quote); }
        } else if (open && open.item) open.item.text = joinLines(open.item.text, line.trim());
        else if (open && open.text) open.text.value = joinLines(open.text.value, line.trim());
        else { open = { text: { kind: 'text', value: line.trim() } }; out.push(open.text); }
    }
    return out.filter((x) => x.rows || (x.items ? x.items.some((i) => i.text.trim()) : String(x.value).trim()));
}

/** 段の付いた項目を、入れ子の並びにする */
function nest(items) {
    const root = [];
    const stack = [{ level: -1, list: root }];
    for (const it of items) {
        while (stack.length > 1 && it.level <= stack[stack.length - 1].level) stack.pop();
        const row = { text: it.text, items: [] };
        stack[stack.length - 1].list.push(row);
        stack.push({ level: it.level, list: row.items });
    }
    const tidy = (list) => list.map((r) => (r.items.length ? { text: r.text, items: tidy(r.items) } : r.text));
    return tidy(root);
}

/** 貼り付けたものを入れる操作。@returns {{ ops: object[], after: object } | null} after は続きを書く場所 */
export function pasteOps(doc, slots, place, src) {
    const tokens = parsePaste(src);
    const loc = tokens.length ? locate(doc, place, slots) : null;
    if (!loc) return null;
    const used = usedIds(doc);
    const ops = [];
    // 「# 題」で始まる文書を空の文書に貼ったら、それを文書の題にする
    const tops = tokens.filter((x) => x.kind === 'section' && x.depth === 1);
    if (!((doc && doc.body) || []).length && tops.length === 1 && tokens[0] === tops[0] && tokens.length > 1) {
        ops.push({ op: 'set-doc', path: 'meta.title', value: tokens.shift().value });
    }
    const make = (x) => {
        if (!x.items) return blockOf(x.kind, x.value, used, { lang: x.lang, rows: x.rows });
        const rows = x.items.filter((i) => i.text.trim());
        if (x.kind !== 'check') return { id: newId(used, 'list'), part: 'list', ...(x.kind === 'num' ? { ordered: true } : {}), items: nest(rows) };
        const id = newId(used, 'check');
        return { id, part: 'checklist', items: rows.map((i) => ({ id: newId(used, id), label: i.text })) };
    };
    const loose = [], trees = [], stack = [];
    for (const x of tokens) {
        const isHead = x.kind === 'section';
        if (isHead) while (stack.length && stack[stack.length - 1].depth >= x.depth) stack.pop();
        const block = isHead ? { id: newId(used, 's'), part: 'section', title: x.value.replace(/\[([^\]]*)\]\([^)]*\)|[*`]/g, '$1') } : make(x);
        if (!block) continue;
        const own = stack[stack.length - 1];
        if (own) (own.node.children = own.node.children || []).push(block);
        else (isHead ? trees : loose).push(block);
        if (isHead) stack.push({ depth: x.depth, node: block });
    }
    let where = target(loc.chain, loc.list, loc.index);
    for (const b of loose) { ops.push({ op: 'insert', block: b, ...where }); where = behind(where, b.id); }
    if (trees.length) {
        const list = loc.list.slice();
        list.splice(loc.index, 0, ...loose);
        ops.push(...sectionOps({ chain: loc.chain, list, index: loc.index + loose.length }, loc.chain.length + 1, trees));
    }
    let end = trees.length ? trees[trees.length - 1] : loose[loose.length - 1];
    while (isSection(end) && end.children && end.children.length) end = end.children[end.children.length - 1];
    return { ops, after: !end ? {} : isSection(end) ? { into: end.id } : { after: end.id } };
}
