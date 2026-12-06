import { BaseView } from './BaseView.js';
import { t } from '../utils/I18n.js';
import { iconEl } from '../ui/Icons.js';
import { isAtSavedState } from '../utils/DirtyState.js';
import { recordDeckEdit, undoDeckEdit } from '../utils/DeckHost.js';
import {
    buildDoc, blockRanges, problemRange, problemText, findBlock, fieldValue,
    minimalChange, applyOps, headVersion,
} from '../utils/JhDocHost.js';
import { withBridge, BRIDGE_TAG } from '../utils/JhDocBridge.js';

/**
 * JhDocView — JH Doc (.jhdoc.yaml) を描いて表示し、その場で文字を直すビュー。
 *
 * 描画は packages/jhdoc のエンジン (utils/JhDocHost.js)。出力はエンジンが部品から作る HTML なので、
 * Deck View のような実行の許可は求めない (データには HTML / CSS / JS を書けない)。
 * iframe は allow-scripts だけの sandbox で、やり取りは postMessage だけ (utils/JhDocBridge.js)。
 *
 * 画面: 上に操作バー、中央にプレビュー、下に誤り・注意の一覧。
 * - 「文字を直す」(E): 枠をクリックすると原文の値 (インライン記法のまま) で直せる。Enter で確定、Esc で取り消し。
 *   確定すると patchSource の set で原文の該当範囲だけを書き換え、ソース表示の Undo 履歴に積む
 * - ダブルクリック (文字を直すモードでないとき): そのブロックの原文の行へ
 * - 「変更点」: git の HEAD の版と比べ、追加・変更・削除の印と一覧を出す
 * - 「HTML に書き出す」: 同じフォルダに .html を書く
 * もう一方のペインで同じファイルをテキストで開いていれば、そちらの入力に合わせて描き直す。
 */
export class JhDocView extends BaseView {
    constructor(container, options = {}) {
        super(container);
        this.options = options;
        this.pane = options.pane || 'left';
        this.frame = null;
        this.result = null;
        this._seq = 0;
        this._onMessage = this._onMessage.bind(this);
    }

    render(content, file) {
        this.destroy();
        this.file = file;
        if (!file._jhdocState) file._jhdocState = { y: 0, slide: 0, edit: false, compare: false };
        this.state = file._jhdocState;
        this.container.innerHTML = '';
        this.root = document.createElement('div');
        this.root.className = 'jhdoc-view';
        this.container.appendChild(this.root);
        this._renderChrome();
        window.addEventListener('message', this._onMessage);
        this._rebuild();
    }

    // -----------------------------------------------------------------
    // 画面
    // -----------------------------------------------------------------

    _button(label, icon, onClick, title) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'deck-view-btn';
        if (icon) b.append(iconEl(icon, { size: 12 }));
        if (label) b.append(document.createTextNode(label));
        if (title) b.title = title;
        b.onclick = onClick;
        return b;
    }

    _renderChrome() {
        const head = document.createElement('div');
        head.className = 'deck-view-head jhdoc-view-head';

        this.statusBtn = this._button('', null, () => this._toggleProblems(), t('Show the errors and warnings'));
        this.statusBtn.classList.add('jhdoc-view-status');

        const undoBtn = this._button('↶', null, () => this.undo(), t('Undo') + ' (Ctrl+Z)');
        const redoBtn = this._button('↷', null, () => this.redo(), t('Redo') + ' (Ctrl+Y)');
        undoBtn.classList.add('icon-only');
        redoBtn.classList.add('icon-only');

        this.editBtn = this._button(t('Edit text'), 'pencil', () => this._setEdit(!this.state.edit),
            t('Click a text to change it. Enter to apply, Esc to cancel') + ' (E)');
        this.compareBtn = this._button(t('Changes'), 'compare', () => this._setCompare(!this.state.compare),
            t('Mark what changed since the last commit (git HEAD)'));
        const exportBtn = this._button(t('Export HTML'), 'export', () => this._exportHtml(),
            t('Write the rendered HTML next to this file'));
        const sourceBtn = this._button(t('Source'), 'file-code', () => this._showSource(), 'Ctrl+Shift+E');

        head.append(this.statusBtn, undoBtn, redoBtn, this.editBtn, this.compareBtn, exportBtn, sourceBtn);

        this.banner = document.createElement('div');
        this.banner.className = 'jhdoc-view-banner';
        this.banner.hidden = true;

        const stage = document.createElement('div');
        stage.className = 'jhdoc-view-stage';
        this.frame = document.createElement('iframe');
        this.frame.className = 'jhdoc-view-frame';
        this.frame.title = t('JH Doc preview');
        this.frame.setAttribute('sandbox', 'allow-scripts');
        this.placeholder = document.createElement('div');
        this.placeholder.className = 'jhdoc-view-placeholder';
        this.placeholder.textContent = t('Rendering…');
        stage.append(this.frame, this.placeholder);

        this.problems = document.createElement('div');
        this.problems.className = 'jhdoc-view-problems';
        this.problems.hidden = true;

        this.root.append(head, this.banner, stage, this.problems);
        this._syncButtons();
    }

    _syncButtons() {
        if (this.editBtn) this.editBtn.classList.toggle('active', !!this.state.edit);
        if (this.compareBtn) this.compareBtn.classList.toggle('active', !!this.state.compare);
    }

    // -----------------------------------------------------------------
    // 描画
    // -----------------------------------------------------------------

    /** 今のバッファで描き直す (古い結果が後から届いても捨てる) */
    async _rebuild() {
        const seq = ++this._seq;
        const file = this.file;
        const src = file.content || '';
        let previous = null;
        if (this.state.compare) {
            previous = await this._previous();
            if (seq !== this._seq) return;
        }
        let r;
        try {
            r = await buildDoc(src, file.path || file.name || null, { previous });
        } catch (err) {
            console.error('JhDocView: render failed', err);
            r = { doc: null, html: null, errors: [{ code: 'engine', message: String((err && err.message) || err) }], warnings: [], diff: null };
        }
        if (seq !== this._seq || !this.frame) return;
        this.result = { ...r, src };
        this._showResult();
    }

    async _previous() {
        const file = this.file;
        if (!file.path) return null;
        if (file._jhdocHead === undefined) file._jhdocHead = await headVersion(file.path);
        if (file._jhdocHead == null && window.showToast && !this._warnedNoHead) {
            this._warnedNoHead = true;
            window.showToast(t('No earlier version in git (the file is not committed yet).'));
        }
        return file._jhdocHead;
    }

    _showResult() {
        const r = this.result;
        const nErr = r.errors.length, nWarn = r.warnings.length;
        this.statusBtn.replaceChildren(
            iconEl(nErr ? 'error' : nWarn ? 'warning' : 'check', { size: 12 }),
            document.createTextNode(nErr ? t('{n} error(s)', { n: nErr }) + (nWarn ? ' / ' + t('{n} warning(s)', { n: nWarn }) : '')
                : nWarn ? t('{n} warning(s)', { n: nWarn }) : t('No problems')),
        );
        this.statusBtn.classList.toggle('has-errors', nErr > 0);
        this.statusBtn.classList.toggle('has-warnings', !nErr && nWarn > 0);
        if (r.html) {
            this.banner.hidden = true;
            this.placeholder.hidden = true;
            this._lastHtml = r.html;
            this._load(r.html);
        } else {
            // 誤りがある間は、前に描けた内容を残す (打っている途中で画面が消えないように)
            this.banner.hidden = false;
            this.banner.textContent = this._lastHtml
                ? t('The document has errors. Showing the last version that rendered.')
                : t('The document has errors, so it cannot be shown yet.');
            if (!this._lastHtml) { this.placeholder.hidden = false; this.placeholder.textContent = t('Fix the errors below to see the document.'); }
            if (nErr) this._openProblems(true);
        }
        this._renderProblems();
    }

    _load(html) {
        if (!this.frame) return;
        this.ready = false;
        const slides = this.result && this.result.doc && this.result.doc.type === 'slides';
        this.frame.srcdoc = withBridge(html, { slide: slides ? this.state.slide || 0 : null });
    }

    // -----------------------------------------------------------------
    // 誤り・注意の一覧
    // -----------------------------------------------------------------

    _toggleProblems() { this._openProblems(this.problems.hidden); }

    _openProblems(on) {
        this.problems.hidden = !on;
        this._renderProblems();
    }

    _renderProblems() {
        if (!this.problems || this.problems.hidden || !this.result) return;
        const { errors, warnings, src } = this.result;
        const ranges = blockRanges(src);
        const rows = [];
        const add = (p, severity) => {
            const li = document.createElement('li');
            li.className = `jhdoc-problem is-${severity}`;
            const r = problemRange(src, p, ranges);
            const line = src.slice(0, r.from).split('\n').length;
            const where = document.createElement('span');
            where.className = 'jhdoc-problem-where';
            where.textContent = p.id ? `${p.id} · ${t('line {n}', { n: line })}` : t('line {n}', { n: line });
            const msg = document.createElement('span');
            msg.className = 'jhdoc-problem-msg';
            msg.textContent = p.message || '';
            li.append(iconEl(severity === 'error' ? 'error' : 'warning', { size: 12 }), msg, where);
            li.title = t('Go to the line in the source');
            li.onclick = () => this._showSource({ line });
            rows.push(li);
        };
        errors.forEach((p) => add(p, 'error'));
        warnings.forEach((p) => add(p, 'warning'));
        const head = document.createElement('div');
        head.className = 'jhdoc-problems-head';
        head.textContent = rows.length ? t('Errors and warnings') : t('No problems');
        const close = this._button('', 'close', () => this._openProblems(false), t('Close'));
        close.classList.add('icon-only');
        head.append(close);
        const list = document.createElement('ul');
        list.append(...rows);
        this.problems.replaceChildren(head, list);
    }

    // -----------------------------------------------------------------
    // プレビュー (iframe) とのやり取り
    // -----------------------------------------------------------------

    _post(msg) {
        if (!this.frame || !this.frame.contentWindow) return;
        this.frame.contentWindow.postMessage({ ...msg, [BRIDGE_TAG]: 1 }, '*');
    }

    _onMessage(ev) {
        if (!this.frame || ev.source !== this.frame.contentWindow) return;
        const d = ev.data;
        if (!d) return;
        // スライドのエンジン (jh-presentation 由来) からの知らせ
        if (d.jhdeck) {
            if (d.type === 'state' && typeof d.index === 'number' && this.ready) this.state.slide = d.index;
            else if (d.type === 'save') this._save();
            else if (d.type === 'undo') this.undo();
            else if (d.type === 'redo') this.redo();
            return;
        }
        if (!d[BRIDGE_TAG]) return;
        switch (d.type) {
            case 'ready':
                this.ready = true;
                this.kind = d.kind;
                if (d.kind === 'slides') {
                    // 開く位置は #番号 で渡してある。ここではエンジンにエディタの中だと知らせる (Ctrl+S などを受け取るため)
                    this.frame.contentWindow.postMessage({ jhdeck: 1, type: 'goto', index: this.state.slide || 0, step: Infinity }, '*');
                } else {
                    this._post({ type: 'scroll-to', y: this.state.y || 0 });
                }
                if (this.state.edit) this._post({ type: 'edit', on: true });
                if (this.state.compare && this.result && this.result.diff) this._post({ type: 'show-changes' });
                if (this._pendingHighlight) { this._post({ type: 'highlight', id: this._pendingHighlight }); this._pendingHighlight = null; }
                break;
            case 'scroll':
                this.state.y = d.y || 0;
                break;
            case 'slide':
                this.state.slide = d.index || 0;
                break;
            case 'edit-start':
                this._editStart(d.id, d.field);
                break;
            case 'edit-commit':
                this._editCommit(d.id, d.field, d.value);
                break;
            case 'reveal':
                this._showSource({ id: d.id });
                break;
            case 'key':
                this._onFrameKey(d);
                break;
            default:
                break;
        }
    }

    _onFrameKey(d) {
        const k = String(d.key || '').toLowerCase();
        if (d.ctrl && d.shift && k === 'e') this._showSource();
        else if (d.ctrl && k === 's') this._save();
        else if (d.ctrl && k === 'z') { if (d.shift) this.redo(); else this.undo(); }
        else if (d.ctrl && k === 'y') this.redo();
        else if (!d.ctrl && k === 'e') this._setEdit(!this.state.edit);
    }

    // -----------------------------------------------------------------
    // 文字を直す
    // -----------------------------------------------------------------

    _setEdit(on) {
        this.state.edit = !!on;
        this._syncButtons();
        this._post({ type: 'edit', on: this.state.edit });
    }

    _editStart(id, field) {
        const doc = this.result && this.result.doc;
        const block = doc && findBlock(doc, id);
        // 未記入の場所 (placeholder): 空の枠で書き始め、確定すると本文 (text) に置き換える
        if (block && block.part === 'placeholder' && field === 'intent') {
            this._post({ type: 'edit-value', id, field, value: '', hint: block.intent });
            return;
        }
        const value = block ? fieldValue(block, field) : undefined;
        if (typeof value !== 'string') {
            this._post({ type: 'edit-refused' });
            if (window.showToast) window.showToast(t('This text cannot be changed here. Change it in the source.'));
            return;
        }
        this._post({ type: 'edit-value', id, field, value });
    }

    async _editCommit(id, field, value) {
        const before = this.file.content || '';
        const doc = this.result && this.result.doc;
        const block = doc && findBlock(doc, id);
        const op = block && block.part === 'placeholder' && field === 'intent'
            ? { op: 'replace', id, block: { id, part: 'text', text: value } }
            : { op: 'set', id, field, value };
        const r = await applyOps(before, [op], this.file.path || null);
        if (r.error) {
            if (window.showToast) window.showToast(t('Not applied: {reason}', { reason: r.error }));
            this._rebuild();
            return;
        }
        // 書き換えを待つ間にバッファが変わっていたら当てない (古い原文への書き換えになるため)
        if ((this.file.content || '') !== before) { this._rebuild(); return; }
        this._commit(minimalChange(before, r.text));
    }

    /** 原文の書き換えを Undo 履歴に積み、バッファともう一方のペインに反映して描き直す */
    _commit(change) {
        if (!change) { this._rebuild(); return; }
        this.file.content = recordDeckEdit(this.file, this.pane, change);
        if (this.options.onDocChanged) this.options.onDocChanged(this.file, change, this);
        this._markDirty();
        this._rebuild();
    }

    undo() { this._undo(false); }

    redo() { this._undo(true); }

    _undo(redoIt) {
        const before = this.file.content || '';
        const r = undoDeckEdit(this.file, this.pane, redoIt);
        if (!r) return;
        this.file.content = r.source;
        const change = minimalChange(before, r.source);
        if (change && this.options.onDocChanged) this.options.onDocChanged(this.file, change, this);
        this._markDirty();
        this._rebuild();
    }

    _markDirty() {
        const dirty = !isAtSavedState(this.file);
        if (this.file.isDirty !== dirty) {
            this.file.isDirty = dirty;
            if (this.options.renderTabs) this.options.renderTabs();
        }
        if (this.options.updateStatusBar) this.options.updateStatusBar();
    }

    async _save() {
        if (this.options.saveFile) await this.options.saveFile();
    }

    /** もう一方のペイン (同じファイルのテキスト表示) での入力 */
    applyRemoteChanges() {
        clearTimeout(this._remoteTimer);
        this._remoteTimer = setTimeout(() => this._rebuild(), 300);
    }

    // -----------------------------------------------------------------
    // 変更点
    // -----------------------------------------------------------------

    _setCompare(on) {
        this.state.compare = !!on;
        // HEAD は開くたびに読み直す (コミットしたあとで比べ直せるように)
        if (on) this.file._jhdocHead = undefined;
        this._warnedNoHead = false;
        this._syncButtons();
        this._rebuild();
    }

    // -----------------------------------------------------------------
    // 書き出し
    // -----------------------------------------------------------------

    async _exportHtml() {
        const file = this.file;
        if (!file.path) {
            if (window.showToast) window.showToast(t('Save the file first.'));
            return;
        }
        const r = await buildDoc(file.content || '', file.path);
        if (!r.html) {
            this._openProblems(true);
            if (window.showToast) window.showToast(t('The document has errors, so it was not exported.'));
            return;
        }
        const out = file.path.replace(/\.jhdoc\.(ya?ml|json)$/i, '.html');
        try {
            const { exists, writeFile } = await import('../utils/FileSystem.js');
            if (await exists(out)) {
                const { showConfirm } = await import('../ui/Dialog.js');
                const ok = await showConfirm(t('{name} already exists. Overwrite it?', { name: out.split(/[\\/]/).pop() }), {
                    title: t('Export HTML'), okLabel: t('Overwrite'), cancelLabel: t('Cancel'),
                });
                if (!ok) return;
            }
            await writeFile(out, r.html);
            if (window.showToast) window.showToast(t('Exported {name}', { name: out.split(/[\\/]/).pop() }));
        } catch (err) {
            if (window.showToast) window.showToast(String((err && err.message) || err));
        }
    }

    // -----------------------------------------------------------------
    // ソース表示との行き来
    // -----------------------------------------------------------------

    /**
     * ソース表示に切り替える。id を渡すとそのブロックの行へ、line を渡すとその行へ
     */
    _showSource({ id = null, line = null } = {}) {
        let target = line;
        if (target == null && id) {
            const src = this.file.content || '';
            const r = blockRanges(src).get(id);
            if (r) target = src.slice(0, r.from).split('\n').length;
        }
        this.file.viewMode = 'text';
        if (this.options.renderEditor) this.options.renderEditor();
        if (this.options.renderTabs) this.options.renderTabs();
        if (target != null && window.app && typeof window.app.goToLine === 'function') window.app.goToLine(target);
    }

    /** ソース表示から来たとき: そのブロックを目立たせる */
    highlight(id) {
        if (!id) return;
        if (this.ready) this._post({ type: 'highlight', id });
        else this._pendingHighlight = id;
    }

    focus() {
        if (this.frame) this.frame.focus();
    }

    getDiagnostics() {
        if (!this.result) return [];
        const { errors, warnings, src } = this.result;
        const ranges = blockRanges(src);
        const toDiag = (p, severity) => {
            const r = problemRange(src, p, ranges);
            const before = src.slice(0, r.from).split('\n');
            return { line: before.length - 1, character: before[before.length - 1].length, severity, message: problemText(p), source: 'JH Doc' };
        };
        return [...errors.map((p) => toDiag(p, 1)), ...warnings.map((p) => toDiag(p, 2))];
    }

    destroy() {
        this._seq++;
        clearTimeout(this._remoteTimer);
        window.removeEventListener('message', this._onMessage);
        this.frame = null;
        this.editBtn = null;
        this.compareBtn = null;
        this.statusBtn = null;
        this.problems = null;
        this.banner = null;
    }
}
