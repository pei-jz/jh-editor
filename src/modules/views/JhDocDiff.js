import { t } from '../utils/I18n.js';
import { State } from '../core/Store.js';
import { buildDoc, loadEngine, blockRanges, findBlock } from '../utils/JhDocHost.js';
import { withFrameKeys } from '../utils/FrameKeys.js';
import { lookCss, withLook } from '../utils/JhDocLook.js';
import { withDiffFrame, DIFF_TAG } from '../utils/JhDocDiffFrame.js';

/**
 * JhDocDiff — JH Doc の 2 つの版を、描いた結果で並べて比べる (見た目の差分)。
 *
 * YAML の差分だけを見ても、描いた文書のどこが変わったのかはつながらない。ここでは
 * - 左に前の版、右に今の版を描いて並べ、変わった所に同じ番号の印を付ける (右にしかないものは追加、左だけなら削除)
 * - 番号ごとに、何がどう変わったかを文で並べる。押すと両方の版がその場所へ動く
 * - 「データ」に切り替えると、同じ変更の行が文字の差分で開く。戻ると、カーソルのある所の変更が選ばれる
 *
 * 文字の比較 (editors/MergeEditor.js) の上に重なる画面で、Git・AI の差分・2 つの版の比較の、どれから開いても出る。
 * 保存・行の取り込みなどは、文字の比較の側がそのまま持つ。
 */

const MODE_KEY = 'jhdoc_diff_mode';
const MAX_LINES = 6;

const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
};
const bare = (s) => String(s).replace(/\*\*|`/g, ''); // 一覧では記法の印を見せない
const clip = (s, n = 70) => { const v = bare(s).replace(/\s+/g, ' ').trim(); return v.length > n ? `${v.slice(0, n)}…` : v; };

/** 値の中の文字をつなぐ (足した行・箱の説明) */
function plain(v) {
    if (v == null) return '';
    if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(' / ');
    if (typeof v === 'object') return Object.entries(v).filter(([k]) => !['id', 'part', 'children', 'at'].includes(k)).map(([, x]) => plain(x)).filter(Boolean).join(' / ');
    return String(v);
}

/** 並びの名前 (rows.1 → 行 2) */
function listNames() {
    return {
        rows: t('Row'), columns: t('Column'), items: t('Item'), nodes: t('Box'), edges: t('Arrow'), steps: t('Step'), layers: t('Layer'),
        series: t('Series'), flows: t('Flow'), messages: t('Message'), groups: t('Frame'), points: t('Key point'),
    };
}
function keyNames() {
    return {
        title: t('Title'), text: t('Text'), caption: t('Caption'), lead: t('Lead line'), label: t('Name'), sub: t('Small label'), note: t('Note'),
        owner: t('Owner'), due: t('Due'), theme: t('Theme'), base: t('Theme'), version: t('Version'), date: t('Date'), status: t('Status'), subtitle: t('Subtitle'),
    };
}

/** 欄の場所を人の言葉にする: rows.1.0 → 行 2・列 1、nodes.2.label → 箱「利用者」・名前 (block があれば名前で呼ぶ) */
export function fieldWords(path, block = null) {
    const lists = listNames(), keys = keyNames(), out = [];
    const segs = String(path || '').split('.');
    for (let i = 0; i < segs.length; i++) {
        const s = segs[i], next = segs[i + 1];
        if (s === 'children' || s === 'meta') continue;
        if (/^\d+$/.test(s)) { if (segs[i - 2] === 'rows') out.push(`${lists.columns} ${Number(s) + 1}`); continue; }
        if (next != null && /^\d+$/.test(next)) {
            const at = segs.slice(0, i + 2).reduce((v, k) => (v == null ? v : v[k]), block);
            const name = at && typeof at === 'object' && !Array.isArray(at) && (at.label || at.name || at.title);
            out.push(typeof name === 'string' && name.length <= 24 ? `${lists[s] || s}「${name.replace(/\s+/g, ' ')}」` : `${lists[s] || s} ${Number(next) + 1}`);
        }
        else out.push(keys[s] || s);
    }
    return out.join('・');
}

/** 並びの要素の呼び名 (edges.3 → 線) */
function itemName(path) {
    const segs = String(path || '').split('.');
    for (let i = segs.length - 1; i > 0; i--) if (/^\d+$/.test(segs[i]) && !/^\d+$/.test(segs[i - 1])) return listNames()[segs[i - 1]] || segs[i - 1];
    return t('Item');
}

/** 文字の差分 → 左右それぞれの、変わった文字の範囲 */
export function sideRanges(words) {
    const left = [], right = [];
    let a = 0, b = 0;
    for (const w of words) {
        if (w.t !== 'ins') { if (w.t === 'del') left.push([a, a + w.v.length]); a += w.v.length; }
        if (w.t !== 'del') { if (w.t === 'ins') right.push([b, b + w.v.length]); b += w.v.length; }
    }
    return { left, right };
}

/** 図の線は、箱の名前でつなぐ (利用者 → 受付: 承認する) */
function itemWords(v, block) {
    if (!v || typeof v !== 'object' || typeof v.from !== 'string' || typeof v.to !== 'string') return plain(v);
    const names = {};
    const walk = (x) => {
        if (Array.isArray(x)) x.forEach(walk);
        else if (x && typeof x === 'object') { if (typeof x.id === 'string' && typeof x.label === 'string') names[x.id] = x.label; Object.values(x).forEach(walk); }
    };
    walk(block);
    return `${names[v.from] || v.from} → ${names[v.to] || v.to}${v.label ? `: ${v.label}` : ''}`;
}

export class JhDocDiff {
    /** @param {import('../editors/MergeEditor.js').MergeEditor} editor */
    constructor(editor) {
        this.editor = editor;
        this.merge = editor.merge;
        this.changes = [];
        this.selected = 0;
        this._seq = 0;
        this._onMessage = this._onMessage.bind(this);
        window.addEventListener('message', this._onMessage);
        this._onThemeChanged = () => { if (this._shown) { const s = this._shown; this._render(s.left, s.right); } };
        window.addEventListener('themeChanged', this._onThemeChanged);
        window.addEventListener('jhdoc:look', this._onThemeChanged);
        this._build();
        let mode = null;
        try { mode = localStorage.getItem(MODE_KEY); } catch (_) { /* 使えなくても見た目で始める */ }
        this.setMode(mode === 'data' ? 'data' : 'visual', { remember: false });
    }

    get on() { return this.mode === 'visual'; }

    _build() {
        const c = this.editor.container;
        const seg = el('div', 'diff-seg jhdiff-mode');
        this.visualBtn = this.editor._button(t('Looks'), t('Compare the two versions as rendered documents'), () => this.setMode('visual'));
        this.dataBtn = this.editor._button(t('Data'), t('Compare the text of the file line by line'), () => this.setMode('data'));
        seg.append(this.visualBtn, this.dataBtn);
        c.querySelector('.diff-toolbar-title').after(seg);

        this.root = el('div', 'jhdiff');
        this.list = el('div', 'jhdiff-list');
        this.list.setAttribute('role', 'listbox');
        this.list.setAttribute('aria-label', t('Changes'));
        const panes = el('div', 'jhdiff-panes');
        this.sides = {};
        for (const key of ['left', 'right']) {
            const pane = el('div', 'jhdiff-pane');
            const head = el('div', 'jhdiff-pane-head', this.merge[key].label || '');
            head.title = this.merge[key].label || '';
            const stage = el('div', 'jhdiff-stage');
            const note = el('div', 'jhdiff-note', t('Rendering…'));
            stage.append(note);
            pane.append(head, stage);
            panes.append(pane);
            this.sides[key] = { stage, note, frame: null, ready: false, texts: null };
        }
        this.root.append(this.list, panes);
        c.append(this.root);
    }

    setMode(mode, { remember = true } = {}) {
        if (mode === this.mode) return;
        const from = this.mode;
        this.mode = mode;
        if (remember) { try { localStorage.setItem(MODE_KEY, mode); } catch (_) { /* 次は既定で開く */ } }
        this.editor.container.classList.toggle('is-jhdiff', this.on);
        this.visualBtn.classList.toggle('active', this.on);
        this.dataBtn.classList.toggle('active', !this.on);
        this.visualBtn.setAttribute('aria-pressed', String(this.on));
        this.dataBtn.setAttribute('aria-pressed', String(!this.on));
        if (this.on) {
            const no = from === 'data' ? this._changeAtCursor() : 0;
            if (no) this.selected = no;
            this.sync();
            if (no && this.changes.length) this.select(no);
        } else if (from === 'visual' && this.selected) this._showData(this.selected);
        else if (from === 'visual') this.editor._scheduleControlLayout();
    }

    // -----------------------------------------------------------------
    // 描く
    // -----------------------------------------------------------------

    /** 比べる 2 つの原文が変わっていれば描き直す (文字の比較で直した・読み直した) */
    sync() {
        if (!this.on) return;
        const left = this.merge.left.text, right = this.merge.right.text;
        if (this._shown && this._shown.left === left && this._shown.right === right) return;
        clearTimeout(this._timer);
        this._timer = setTimeout(() => this._render(left, right), this._shown ? 400 : 0);
    }

    /** 画像と自作テーマを探す場所。Git の一覧のパスは、リポジトリの中の相対パス */
    _basePath() {
        for (const key of ['right', 'left']) {
            const target = this.merge[key].target;
            if (target && target.path) return target.path;
            if (target && target.file && target.file.path) return target.file.path;
        }
        const p = String(this.merge.path || '').replace(/\\/g, '/');
        return /^([a-zA-Z]:)?\//.test(p) || !State.gitRoot ? p : `${String(State.gitRoot).replace(/\\/g, '/')}/${p}`;
    }

    async _render(left, right) {
        const seq = ++this._seq;
        this._shown = { left, right };
        const path = this._basePath();
        const build = async (text) => (text.trim() ? buildDoc(text, path) : null);
        const a = await build(left), b = await build(right);
        const { engine, catalog } = await loadEngine();
        if (seq !== this._seq || !this.root) return;
        this.engine = engine;
        this.docs = { left: a && a.doc, right: b && b.doc };
        let error = null;
        try {
            const empty = (d) => ({ ...d, body: [], meta: { title: (d.meta && d.meta.title) || '' } });
            const before = this.docs.left || (this.docs.right && empty(this.docs.right));
            const after = this.docs.right || (this.docs.left && empty(this.docs.left));
            this.changes = before && after ? engine.describeChanges(before, after, (b && b.catalog) || (a && a.catalog) || catalog) : [];
            if (!this.docs.left || !this.docs.right) this.changes = this.changes.filter((c) => c.kind !== 'meta');
        } catch (e) { error = e; this.changes = []; }
        this.selected = Math.min(this.selected || 0, this.changes.length);
        this._renderList(a, b, error);
        this._load('left', a, left.trim() ? null : t('This file is new. There is no earlier version.'));
        this._load('right', b, right.trim() ? null : t('This file was deleted.'));
    }

    _load(key, result, empty) {
        const s = this.sides[key];
        s.ready = false;
        s.texts = null;
        if (s.frame) { s.frame.remove(); s.frame = null; }
        const html = result && result.html;
        s.note.hidden = !!html;
        if (!html) {
            s.note.replaceChildren();
            if (empty) { s.note.textContent = empty; return; }
            s.note.append(el('div', null, t('This version has errors, so it cannot be drawn. See the Data tab.')));
            for (const e of ((result && result.errors) || []).slice(0, 4)) s.note.append(el('div', 'jhdiff-error', e.message || ''));
            return;
        }
        s.frame = el('iframe', 'jhdiff-frame');
        s.frame.title = this.merge[key].label || key;
        s.frame.setAttribute('sandbox', 'allow-scripts');
        s.frame.jhShortcuts = true;
        s.frame.srcdoc = withFrameKeys(withDiffFrame(withLook(html, lookCss(result.doc))), { shortcuts: true });
        s.stage.append(s.frame);
    }

    _post(key, msg) {
        const f = this.sides[key].frame;
        if (f && f.contentWindow) f.contentWindow.postMessage({ [DIFF_TAG]: true, ...msg }, '*');
    }

    _onMessage(ev) {
        const key = ['left', 'right'].find((k) => this.sides[k].frame && this.sides[k].frame.contentWindow === ev.source);
        const d = ev.data;
        if (!key || !d || d[DIFF_TAG] !== true) return;
        const other = key === 'left' ? 'right' : 'left';
        if (d.type === 'ready') { this.sides[key].ready = true; this._mark(key); if (this.selected) this._show(this.selected, key); } else if (d.type === 'texts') { this.sides[key].texts = new Map(d.list.map((x) => [x.key, x.text])); this._markWords(); } else if (d.type === 'scroll') { if (Array.isArray(d.anchors)) this._post(other, { type: 'align', anchors: d.anchors }); } else if (d.type === 'pick') this.select(Number(d.no));
        else if (d.type === 'key') {
            const dir = d.key === 'ArrowDown' ? 1 : -1;
            if (d.alt) this.navigate(dir);
            else if (this.merge.nav) (dir > 0 ? this.merge.nav.onNextFile : this.merge.nav.onPrevFile)();
        }
    }

    /** この版で印を付ける変更 (追加は今の版だけ、削除は前の版だけ) */
    _on(c, key) { return key === 'left' ? c.kind !== 'added' : c.kind !== 'removed'; }

    _mark(key) {
        const path = key === 'left' ? 'a' : 'b';
        const blocks = [], texts = [];
        this.changes.forEach((c, i) => {
            if (!this._on(c, key)) return;
            const no = i + 1;
            if (c.kind === 'meta') {
                // 題や日付のように画面に出るものだけ。テーマなどは一覧で伝える
                const shown = c.edits.filter((e) => /^meta\.(title|subtitle|docNo|date|author)$/.test(e[path] || ''));
                shown.forEach((e, k) => {
                    if (!k) blocks.push({ no, doc: e[path], kind: 'meta' });
                    texts.push({ key: `${i}:${c.edits.indexOf(e)}`, doc: e[path], mode: e.a && e.b ? 'words' : 'all' });
                });
                return;
            }
            blocks.push({ no, id: c.id, kind: c.kind, figure: c.figure ? c.figure[key] : null });
            c.edits.forEach((e, k) => {
                if (e[path]) texts.push({ key: `${i}:${k}`, id: c.id, field: e[path], mode: e.op === 'set' && typeof e.before === 'string' && typeof e.after === 'string' ? 'words' : 'all' });
            });
        });
        this._post(key, { type: 'marks', side: key, blocks, texts });
    }

    /** 両方の版の、画面に出ている文字どうしを比べて、変わった所だけに印を付ける (原文の記法 ** などは数えない) */
    _markWords() {
        const { left, right } = this.sides;
        if (!left.texts || !right.texts) return;
        const out = { left: [], right: [] };
        for (const [key, a] of left.texts) {
            const b = right.texts.get(key);
            if (a == null || b == null) continue;
            const r = sideRanges(this.engine.wordDiff(a, b));
            out.left.push({ key, ranges: r.left });
            out.right.push({ key, ranges: r.right });
        }
        for (const k of ['left', 'right']) this._post(k, { type: 'ranges', list: out[k] });
    }

    // -----------------------------------------------------------------
    // 変更の一覧
    // -----------------------------------------------------------------

    _renderList(a, b, error) {
        const kinds = { added: t('Added'), removed: t('Removed'), changed: t('Changed'), moved: t('Moved'), meta: t('Settings') };
        const head = el('div', 'jhdiff-list-head');
        if (error || (a && !a.doc) || (b && !b.doc)) head.textContent = t('The changes cannot be listed because a version cannot be read.');
        else head.textContent = this.changes.length ? t('{n} change(s)', { n: this.changes.length }) : t('Nothing that shows has changed.');
        const cards = this.changes.map((c, i) => {
            const card = el('button', `jhdiff-card is-${c.kind}`);
            card.type = 'button';
            card.setAttribute('role', 'option');
            const top = el('div', 'jhdiff-card-top');
            top.append(el('span', 'jhdiff-no', String(i + 1)), el('span', 'jhdiff-kind', kinds[c.kind]), el('span', 'jhdiff-card-title', c.kind === 'meta' ? t('Document settings') : c.label === c.id ? c.part : bare(c.label)));
            card.append(top);
            const where = [c.where && `${c.where.no} ${c.where.title}`.trim(), c.label === c.id ? null : c.part].filter(Boolean);
            if (where.length) card.append(el('div', 'jhdiff-where', where.join(' · ')));
            c.edits.slice(0, MAX_LINES).forEach((e) => card.append(this._line(e, c)));
            if (c.edits.length > MAX_LINES) card.append(el('div', 'jhdiff-more', t('and {n} more', { n: c.edits.length - MAX_LINES })));
            const data = el('span', 'jhdiff-data', t('See the data'));
            data.title = t('Open the lines of this change in the text comparison');
            data.addEventListener('click', (ev) => { ev.stopPropagation(); this.selected = i + 1; this.setMode('data'); });
            card.append(data);
            card.addEventListener('click', () => this.select(i + 1));
            return card;
        });
        this.list.replaceChildren(head, ...cards);
        this.cards = cards;
        this._paintSelected();
    }

    /** その版のブロック (文書の設定なら文書そのもの) */
    _block(c, key) {
        const doc = this.docs && this.docs[key];
        return !doc ? null : c.kind === 'meta' ? doc : findBlock(doc, c.id);
    }

    /** 1 つの小さな変更を文にする */
    _line(e, c) {
        const line = el('div', 'jhdiff-line');
        const ins = (v) => el('ins', null, clip(v)), del = (v) => el('del', null, clip(v));
        if (e.op === 'add') { line.append(t('{what} added: ', { what: itemName(e.b) }), ins(itemWords(e.after, this._block(c, 'right')))); return line; }
        if (e.op === 'del') { line.append(t('{what} removed: ', { what: itemName(e.a) }), del(itemWords(e.before, this._block(c, 'left')))); return line; }
        const name = fieldWords(e.b || e.a, e.b ? this._block(c, 'right') : this._block(c, 'left'));
        if (name) line.append(el('span', 'jhdiff-field', `${name}: `));
        if (e.before === undefined) line.append(ins(plain(e.after)));
        else if (e.after === undefined) line.append(del(plain(e.before)));
        else if (typeof e.before === 'string' && typeof e.after === 'string' && this.engine) {
            const marked = bare(e.before) === bare(e.after); // 太字にしただけ、のような変更では印も見せる
            for (const w of this.engine.wordDiff(marked ? e.before : bare(e.before), marked ? e.after : bare(e.after))) {
                if (w.t === 'same') line.append(w.v.length > 24 ? `${w.v.slice(0, 10)}…${w.v.slice(-10)}` : w.v);
                else line.append(w.t === 'ins' ? ins(w.v) : del(w.v));
            }
        } else line.append(del(plain(e.before)), ' → ', ins(plain(e.after)));
        return line;
    }

    _paintSelected() {
        (this.cards || []).forEach((c, i) => {
            const on = i + 1 === this.selected;
            c.classList.toggle('is-on', on);
            c.setAttribute('aria-selected', String(on));
            if (on && c.scrollIntoView) c.scrollIntoView({ block: 'nearest' });
        });
    }

    _show(no, only = null) {
        const c = this.changes[no - 1];
        if (!c) return;
        for (const key of ['left', 'right']) {
            if (only && only !== key) continue;
            const path = key === 'left' ? 'a' : 'b';
            if (!this._on(c, key)) { this._post(key, { type: 'show', no, quiet: true }); continue; }
            const doc = c.kind === 'meta' ? (c.edits.find((e) => /^meta\.(title|subtitle|docNo|date|author)$/.test(e[path] || '')) || {})[path] || null : null;
            // 片方にしかない変更は、ある側だけを動かす。もう片方は、動いた側の目印に合わせて付いてくる
            const lone = c.kind === 'added' || c.kind === 'removed';
            this._post(key, { type: 'show', no, id: c.id, doc, fields: c.edits.map((e) => e[path]).filter(Boolean).slice(0, 8), quiet: !lone });
        }
    }

    select(no) {
        if (!this.changes[no - 1]) return;
        this.selected = no;
        this._paintSelected();
        this._show(no);
    }

    navigate(direction) {
        const n = this.changes.length;
        if (!n) return;
        this.select(this.selected ? ((this.selected - 1 + direction + n) % n) + 1 : (direction > 0 ? 1 : n));
    }

    // -----------------------------------------------------------------
    // データ (文字の比較) とのつながり
    // -----------------------------------------------------------------

    /** 原文の中で、変更のある範囲。欄まで分かればその欄、なければブロック */
    _rangeOf(c, key) {
        const text = this.merge[key].text;
        if (c.kind === 'meta') { const m = /^(meta|theme):/m.exec(text); return m ? { from: m.index, to: m.index } : null; }
        const r = blockRanges(text).get(c.id);
        if (!r) return null;
        const first = c.edits.map((e) => (key === 'left' ? e.before : e.after)).find((v) => typeof v === 'string' && v.length > 1);
        const at = first ? text.indexOf(first.split('\n')[0], r.from) : -1;
        return at >= 0 && at < r.to ? { from: at, to: at } : r;
    }

    _showData(no) {
        const c = this.changes[no - 1];
        const mv = this.editor.mergeView;
        if (!c || !mv) return;
        const key = c.kind === 'removed' ? 'left' : 'right';
        const r = this._rangeOf(c, key);
        if (r) this.editor.revealAt(key, r.from);
    }

    /** 文字の比較でカーソルのある所の変更の番号 (なければ 0) */
    _changeAtCursor() {
        const mv = this.editor.mergeView;
        const ed = mv && this.editor._activeEditor();
        if (!ed) return 0;
        const key = ed === mv.a ? 'left' : 'right';
        const pos = ed.state.selection.main.head;
        const inside = [...blockRanges(this.merge[key].text)].map(([id, r]) => ({ id, ...r })).filter((r) => r.from <= pos && pos <= r.to).sort((x, y) => (x.to - x.from) - (y.to - y.from));
        for (const r of inside) {
            const i = this.changes.findIndex((c) => c.id === r.id);
            if (i >= 0) return i + 1;
        }
        return 0;
    }

    destroy() {
        this._seq++;
        clearTimeout(this._timer);
        window.removeEventListener('message', this._onMessage);
        window.removeEventListener('themeChanged', this._onThemeChanged);
        window.removeEventListener('jhdoc:look', this._onThemeChanged);
        this.editor.container.classList.remove('is-jhdiff');
        if (this.root) this.root.remove();
        this.root = null;
    }
}
