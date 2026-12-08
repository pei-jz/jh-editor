import { BaseView } from './BaseView.js';
import { t } from '../utils/I18n.js';
import { iconEl } from '../ui/Icons.js';
import { isAtSavedState } from '../utils/DirtyState.js';
import { recordDeckEdit, undoDeckEdit } from '../utils/DeckHost.js';
import {
    buildDoc, blockRanges, problemRange, problemText, findBlock, fieldValue,
    minimalChange, applyOps, headVersion, loadEngine, blockSlots, blockPlace, moveOp, partChoices, newBlockFor,
    themeChoices, partDefaultChoices, customThemeText, customPartText, localDate,
} from '../utils/JhDocHost.js';
import { State } from '../core/Store.js';
import { withBridge, BRIDGE_TAG } from '../utils/JhDocBridge.js';
import { hasDataPanel, itemShapes, itemList, itemOp } from '../utils/JhDocData.js';
import { renderDataPanel } from '../ui/JhDocDataPanel.js';

/** 表のセル (rows.行.列) か */
function isCell(block, field) {
    return block.part === 'table' && /^rows\.\d+\.\d+$/.test(String(field));
}

/**
 * JhDocView — JH Doc (.jhdoc.yaml) を描いて表示し、その場で文字を直すビュー。
 *
 * 描画は packages/jhdoc のエンジン (utils/JhDocHost.js)。出力はエンジンが部品から作る HTML なので、
 * Deck View のような実行の許可は求めない (データには HTML / CSS / JS を書けない)。
 * iframe は allow-scripts だけの sandbox で、やり取りは postMessage だけ (utils/JhDocBridge.js)。
 *
 * 画面: 上に操作バー、中央にプレビュー、下に誤り・注意の一覧。
 * - 文字を直す (最初からオン。E で切り替え): 文字をクリックすると原文の値 (インライン記法のまま) で直せる。Enter で確定、Esc で取り消し。
 *   確定すると patchSource の set で原文の該当範囲だけを書き換え、ソース表示の Undo 履歴に積む
 * - 文字を直すモードでブロックにマウスを載せると取っ手が出る: 上へ・下へ・後ろに足す (部品を選ぶ)・AI に頼む・消す
 * - 「頼み」: AI (と人) への頼み (文書の requests) の一覧。ブロックへ飛ぶ・済みにする・消す
 * - 「見た目」: テーマ・スタイルの選択肢・部品ごとの既定を選ぶ (文書の theme に書く)。自作テーマ・自作部品のファイルを作る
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
        // 文字は最初からクリックで直せる (Markdown 表示と同じ)。E で読むだけの表示に切り替える
        if (!file._jhdocState) file._jhdocState = { y: 0, slide: 0, edit: true, compare: false };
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
        this.requestsBtn = this._button(t('Requests'), 'sparkles', () => this._openRequests(this.requestsPanel.hidden),
            t('Requests to AI left in this document (not shown in the output)'));

        this.lookBtn = this._button(t('Look'), 'settings', () => this._openLook(this.lookPanel.hidden),
            t('Theme, style options, part defaults and custom parts'));

        head.append(this.statusBtn, undoBtn, redoBtn, this.editBtn, this.requestsBtn, this.lookBtn, this.compareBtn, exportBtn, sourceBtn);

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

        this.requestsPanel = document.createElement('div');
        this.requestsPanel.className = 'jhdoc-view-problems jhdoc-view-requests';
        this.requestsPanel.hidden = true;

        this.lookPanel = document.createElement('div');
        this.lookPanel.className = 'jhdoc-view-problems jhdoc-view-look';
        this.lookPanel.hidden = true;

        this.dataPanel = document.createElement('div');
        this.dataPanel.className = 'jhdoc-view-problems jhdoc-view-data';
        this.dataPanel.hidden = true;

        this.root.append(head, this.banner, stage, this.problems, this.requestsPanel, this.lookPanel, this.dataPanel);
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

    /** 誤り・注意の一覧に出す注意 (頼みは「頼み」の一覧に出すので除く) */
    _warnings() {
        return ((this.result && this.result.warnings) || []).filter((w) => w.code !== 'request');
    }

    _showResult() {
        const r = this.result;
        const nErr = r.errors.length, nWarn = this._warnings().length;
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
        this._renderRequests();
        if (!this.lookPanel.hidden) this._renderLook();
        if (!this.dataPanel.hidden) this._renderData();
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
        const { errors, src } = this.result;
        const warnings = this._warnings();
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
                this._post({
                    type: 'labels', up: t('Move up'), down: t('Move down'), add: t('Add a block after this'), request: t('Ask AI to change this block'), delete: t('Delete this block'),
                    'row-add': t('Add a row below'), 'row-del': t('Delete this row'), 'col-add': t('Add a column to the right'), 'col-del': t('Delete this column'),
                    'row-add.s': t('Row+'), 'row-del.s': t('Row−'), 'col-add.s': t('Col+'), 'col-del.s': t('Col−'),
                    'cover-add': t('Add this to the cover'),
                data: t('Edit the data of this figure in a table'), 'data.s': t('Data'),
                dataParts: this._dataParts(),
                    items: this._itemShapes(),
                    grip: t('Drag to move this block'), igrip: t('Drag to move within this part. Click for more.'),
                    'item-add': t('Add an item below'), 'item-del': t('Delete this item'), flag: t('Turn on / off'),
                    'flag.required': t('Required'), 'flag.accent': t('Accent'),
                    ask: t('Ask AI about the selected words'), 'ask.s': t('Ask AI about this'),
                    'meta.subtitle': t('+ Subtitle'), 'meta.docNo': t('+ Document number'), 'meta.date': t('+ Cover date'), 'meta.author': t('+ Cover author'),
                });
                this._postRequests();
                if (this._pendingHighlight) { this._post({ type: 'highlight', id: this._pendingHighlight }); this._pendingHighlight = null; }
                break;
            case 'scroll':
                this.state.y = d.y || 0;
                break;
            case 'slide':
                this.state.slide = d.index || 0;
                break;
            case 'edit-start':
                if (d.doc) this._docEditStart(d.doc);
                else this._editStart(d.id, d.field, this._alias(d.id, d.field));
                break;
            case 'edit-commit':
                if (d.doc) this._docEditCommit(d.doc, d.value);
                else this._editCommit(d.id, d.field, d.value, this._alias(d.id, d.field));
                break;
            case 'reveal':
                this._showSource({ id: d.id });
                break;
            case 'key':
                this._onFrameKey(d);
                break;
            case 'block-action':
                if (/^(row|col)-(add|del)$/.test(d.action)) this._tableAction(d.id, d.action, d.cell);
                else if (d.action === 'move-to') this._moveTo(d.id, d.target, d.pos);
                else this._blockAction(d.id, d.action);
                break;
            case 'item-action':
                this._itemAction(d);
                break;
            case 'ask-ai':
                this._askAi(d.id, d.field, d.quote);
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

    /**
     * 自作部品の中の欄: 展開した id と欄 → 使う側のブロックの値 ({ id, field })。自作部品の外なら null
     */
    _alias(id, field) {
        const aliases = this.result && this.result.aliases;
        return (aliases && aliases.get(`${id}|${field}`)) || null;
    }

    /** 自作部品の中のブロック (d1--box) なら、使う側のブロックの id (d1) にする */
    _realBlockId(id) {
        const doc = this.result && this.result.doc;
        if (!doc || findBlock(doc, id)) return id;
        let cut = id.lastIndexOf('--');
        while (cut > 0) {
            const head = id.slice(0, cut);
            if (findBlock(doc, head)) return head;
            cut = head.lastIndexOf('--');
        }
        return id;
    }

    _editStart(id, field, alias = null) {
        if (alias) {
            // 自作部品の中の欄は、使う側のブロックの値として直す (送り返す id と欄は、枠のもののまま)
            const block = findBlock(this.result.doc, alias.id);
            const v = block ? fieldValue(block, alias.field) : undefined;
            this._post({ type: 'edit-value', id, field, value: typeof v === 'string' ? v : '' });
            return;
        }
        if (this._realBlockId(id) !== id) {
            // 自作部品の中で、値を差し込んでいない欄 (骨組みに書いた文字)
            this._post({ type: 'edit-refused' });
            if (window.showToast) window.showToast(t('This text is part of a custom part. Change it in the part file.'));
            return;
        }
        const doc = this.result && this.result.doc;
        const block = doc && findBlock(doc, id);
        // 未記入の場所 (placeholder): 空の枠で書き始め、確定すると本文 (text) に置き換える
        if (block && block.part === 'placeholder' && field === 'intent') {
            this._post({ type: 'edit-value', id, field, value: '', hint: block.intent });
            return;
        }
        const value = block ? fieldValue(block, field) : undefined;
        // 表のセル: 数は文字にして直し、空のセル (null) は空の枠で書き始める
        if (typeof value === 'number' || (value == null && block && isCell(block, field))) {
            this._post({ type: 'edit-value', id, field, value: value == null ? '' : String(value) });
            return;
        }
        if (typeof value !== 'string') {
            this._post({ type: 'edit-refused' });
            if (window.showToast) window.showToast(t('This text cannot be changed here. Change it in the source.'));
            return;
        }
        this._post({ type: 'edit-value', id, field, value });
    }

    async _editCommit(id, field, value, alias = null) {
        if (alias) { id = alias.id; field = alias.field; }
        const before = this.file.content || '';
        const doc = this.result && this.result.doc;
        const block = doc && findBlock(doc, id);
        let next = value;
        const old = block ? fieldValue(block, field) : undefined;
        // 数だったセルは、数のまま直したら数で書く (12 → 15)。数でない文字になったら文字で書く
        if (typeof old === 'number' && /^-?\d+(\.\d+)?$/.test(value.trim())) next = Number(value.trim());
        // 最後に改行を持つ値 (コードの | ブロック) は、直したあとも最後の改行を残す
        if (typeof old === 'string' && old.endsWith('\n') && typeof next === 'string' && next && !next.endsWith('\n')) next += '\n';
        // 空だったセルに何も書かなかったときは、何もしない
        if (old == null && value === '') { this._rebuild(); return; }
        const op = block && block.part === 'placeholder' && field === 'intent'
            ? { op: 'replace', id, block: { id, part: 'text', text: value } }
            : { op: 'set', id, field, value: next };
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

    // -----------------------------------------------------------------
    // ブロックの操作
    // -----------------------------------------------------------------

    /** patch の操作を当てて、原文の書き換えにする (誤りなら知らせて false) */
    async _applyOps(ops) {
        const before = this.file.content || '';
        const r = await applyOps(before, ops, this.file.path || null);
        if (r.error) {
            if (window.showToast) window.showToast(t('Not applied: {reason}', { reason: r.error }));
            return false;
        }
        if ((this.file.content || '') !== before) { this._rebuild(); return false; }
        this._commit(minimalChange(before, r.text));
        return true;
    }

    async _blockAction(id, action) {
        const doc = this.result && this.result.doc;
        if (!doc || !id) return;
        // 自作部品の中のブロックの取っ手は、自作部品のブロックそのものに当てる
        id = this._realBlockId(id);
        if (action === 'up' || action === 'down') {
            const { catalog } = await loadEngine();
            const op = moveOp(doc, id, action === 'up' ? -1 : 1, blockSlots(catalog));
            if (!op) { if (window.showToast) window.showToast(t('It cannot move further.')); return; }
            await this._applyOps([op]);
        } else if (action === 'delete') {
            if (await this._applyOps([{ op: 'delete', id }]) && window.showToast) window.showToast(t('Deleted {id}. Ctrl+Z brings it back.', { id }));
        } else if (action === 'add') {
            const { parts, place } = await partChoices(doc, id, this.result.catalog || null);
            if (!place || !parts.length) { if (window.showToast) window.showToast(t('No part can be added here.')); return; }
            const { JhDocPartPicker } = await import('../ui/JhDocPartPicker.js');
            JhDocPartPicker.show({
                parts,
                onPick: async (name) => {
                    const cur = (this.result && this.result.doc) || doc;
                    const block = await newBlockFor(name, cur, (this.result && this.result.catalog) || null);
                    const where = place.parent ? { parent: place.parent.id, slot: place.slot } : {};
                    // 描き直したプレビューが ready を返したところで、足したブロックを見せる
                    this._pendingHighlight = block.id;
                    if (!await this._applyOps([{ op: 'insert', block, ...where, after: id }])) this._pendingHighlight = null;
                },
            });
        } else if (action === 'data') {
            this._openData(id);
        } else if (action === 'request') {
            const { showPrompt } = await import('../ui/Dialog.js');
            const text = await showPrompt(t('What should be changed in {id}, and how? AI reads this through MCP and marks it done.', { id }), {
                title: t('Ask AI'), placeholder: t('e.g. Make this shorter, in three bullet points'), okLabel: t('Add'), cancelLabel: t('Cancel'),
            });
            if (text == null || !String(text).trim()) return;
            if (await this._applyOps([{ op: 'request', target: id, text: String(text).trim() }])) this._openRequests(true);
        }
    }

    /** 左の取っ手のドラッグ: target のブロックの前 (before) か後 (after) へ移す。置けない所なら検証が理由を知らせる */
    async _moveTo(id, target, pos) {
        const doc = this.result && this.result.doc;
        if (!doc || !id || !target) return;
        id = this._realBlockId(id);
        target = this._realBlockId(target);
        if (id === target) return;
        const { catalog } = await loadEngine();
        const place = blockPlace(doc, target, blockSlots(catalog));
        if (!place) return;
        const where = place.parent ? { parent: place.parent.id, slot: place.slot } : {};
        await this._applyOps([{ op: 'move', id, ...where, [pos === 'after' ? 'after' : 'before']: target }]);
    }

    /** 部品の中の項目 (チェックリストの行・数字・箇条書きの項目など) を、その並びの中で足す・消す・動かす */
    async _itemAction({ id, list, index, action, to = null, key = null }) {
        const doc = this.result && this.result.doc;
        const catalog = this.result && this.result.catalog;
        if (!doc || !catalog || !id || typeof list !== 'string') return;
        if (this._realBlockId(id) !== id) {
            if (window.showToast) window.showToast(t('This text is part of a custom part. Change it in the part file.'));
            return;
        }
        const block = findBlock(doc, id);
        const def = block && catalog.parts.get(block.part);
        const l = def && itemList(def, block, list);
        if (!l) return;
        const op = itemOp(id, l, action, Number(index), { block, label: t('New item'), to: to == null ? null : Number(to), key });
        if (!op) { if (window.showToast) window.showToast(t('It cannot move further.')); return; }
        await this._applyOps([op]);
    }

    /** 選んだ文言について AI に頼む (頼みに field と quote を残す) */
    async _askAi(id, field, quote) {
        if (!id) return;
        const alias = this._alias(id, field);
        if (alias) { id = alias.id; field = alias.field; } else if (this._realBlockId(id) !== id) { id = this._realBlockId(id); field = null; }
        const q = String(quote || '').trim();
        const shown = q.length > 40 ? `${q.slice(0, 40)}…` : q;
        const { showPrompt } = await import('../ui/Dialog.js');
        const text = await showPrompt(t('What should AI do with "{quote}"? AI reads this through MCP and marks it done.', { quote: shown }), {
            title: t('Ask AI'), placeholder: t('e.g. Say this more plainly'), okLabel: t('Add'), cancelLabel: t('Cancel'),
        });
        if (text == null || !String(text).trim()) return;
        const op = { op: 'request', target: id, text: String(text).trim(), ...(field ? { field, ...(q ? { quote: q } : {}) } : {}) };
        if (await this._applyOps([op])) this._openRequests(true);
    }

    /** 項目として動かせる並び。プレビューへは「部品/並びの形/真偽の欄,…」を ; でつないで渡す */
    _itemShapes() {
        const catalog = this.result && this.result.catalog;
        if (!catalog || !catalog.parts) return '';
        const out = [];
        for (const p of catalog.parts.values()) {
            if (p.custom) continue;
            for (const [shape, flags] of Object.entries(itemShapes(p))) out.push(`${p.name}/${shape}/${flags.join(',')}`);
        }
        return out.join(';');
    }

    /**
     * 表の行・列を足す・消す。cell はマウスを載せていたセルの欄 (rows.行.列 / columns.列 / columns.列.label)。
     * セルを指していなければ、行は最後に、列は右端に足す
     */
    async _tableAction(id, action, cell) {
        const block = findBlock((this.result && this.result.doc) || {}, id);
        if (!block || block.part !== 'table') return;
        const m = /^rows\.(\d+)\.(\d+)$/.exec(cell || '') || null;
        const h = /^columns\.(\d+)/.exec(cell || '') || null;
        const cols = block.columns.slice();
        const rows = block.rows.map((r) => r.slice());
        const row = m ? Number(m[1]) : -1;               // -1: 見出しの行
        const col = m ? Number(m[2]) : h ? Number(h[1]) : cols.length - 1;
        const ops = [];
        let accent = Array.isArray(block.accentRows) ? block.accentRows.slice() : null;
        if (action === 'row-add') {
            const at = m ? row + 1 : (h ? 0 : rows.length);
            rows.splice(at, 0, cols.map(() => ''));
            if (accent) accent = accent.map((n) => (n > at ? n + 1 : n));
        } else if (action === 'row-del') {
            if (!m) { if (window.showToast) window.showToast(t('Point at a cell of the row to delete.')); return; }
            rows.splice(row, 1);
            if (accent) accent = accent.filter((n) => n !== row + 1).map((n) => (n > row + 1 ? n - 1 : n));
        } else if (action === 'col-add') {
            const at = col + 1;
            const label = t('New column');
            cols.splice(at, 0, typeof cols[0] === 'string' || !cols.length ? label : { label });
            rows.forEach((r) => r.splice(at, 0, ''));
        } else if (action === 'col-del') {
            if (cols.length <= 1) { if (window.showToast) window.showToast(t('A table needs at least one column.')); return; }
            cols.splice(col, 1);
            rows.forEach((r) => r.splice(col, 1));
        }
        if (action.startsWith('col')) ops.push({ op: 'set', id, field: 'columns', value: cols });
        ops.push({ op: 'set', id, field: 'rows', value: rows });
        if (accent && JSON.stringify(accent) !== JSON.stringify(block.accentRows)) ops.push({ op: 'set', id, field: 'accentRows', value: accent.length ? accent : null });
        await this._applyOps(ops);
    }

    // -----------------------------------------------------------------
    // 図・グラフのデータ (ノード・矢印・レーン・系列などを表で直す)
    // -----------------------------------------------------------------

    /** データの表で直せる部品の名前 (取っ手に「データ」を出す部品)。プレビューへは , 区切りで渡す */
    _dataParts() {
        const catalog = this.result && this.result.catalog;
        if (!catalog || !catalog.parts) return '';
        return [...catalog.parts.values()].filter((p) => !p.custom && hasDataPanel(p)).map((p) => p.name).join(',');
    }

    _openData(id) {
        if (!this.dataPanel) return;
        this._dataId = id || null;
        this.dataPanel.hidden = !id;
        if (id) this._renderData();
    }

    _renderData() {
        const doc = this.result && this.result.doc;
        const catalog = this.result && this.result.catalog;
        const block = doc && this._dataId ? findBlock(doc, this._dataId) : null;
        const def = block && catalog && catalog.parts ? catalog.parts.get(block.part) : null;
        // 文書に誤りがある間 (doc がない) は、前の表を残す。ブロックが消えたら閉じる
        if (!doc) return;
        if (!block || !def || !hasDataPanel(def)) { this._openData(null); return; }
        const head = document.createElement('div');
        head.className = 'jhdoc-problems-head';
        head.textContent = t('Data of {id}', { id: `${block.id} (${block.part})` });
        const close = this._button('', 'close', () => this._openData(null), t('Close'));
        close.classList.add('icon-only');
        head.append(close);
        // 表の枠は作り直さずに中身だけ入れ替える (入力していた枠へフォーカスを戻すため、枠を外さない)
        let body = this.dataPanel.querySelector('.jhdoc-data-body');
        if (body) this.dataPanel.replaceChild(head, this.dataPanel.firstChild);
        else {
            body = document.createElement('div');
            body.className = 'jhdoc-data-body';
            this.dataPanel.replaceChildren(head, body);
        }
        renderDataPanel(body, {
            // 当たらなかったら (検証の誤りなど)、枠を今の値に戻す
            block, def, onOps: async (ops) => { if (!await this._applyOps(ops)) this._renderData(); },
            all: !!this._dataAll, onToggleAll: () => { this._dataAll = !this._dataAll; this._renderData(); },
        });
    }

    // -----------------------------------------------------------------
    // 見た目 (テーマ・スタイル・部品ごとの既定・自作テーマ・自作部品)
    // -----------------------------------------------------------------

    _openLook(on) {
        this.lookPanel.hidden = !on;
        this.lookBtn.classList.toggle('active', !!on);
        if (on) this._renderLook();
    }

    async _renderLook() {
        const doc = this.result && this.result.doc;
        if (!doc || !this.lookPanel) return;
        const seq = (this._lookSeq = (this._lookSeq || 0) + 1);
        const choices = await themeChoices(this.file.path || null);
        if (seq !== this._lookSeq || !this.lookPanel) return;
        const theme = doc.theme || {};
        const base = theme.base || 'default';
        const style = theme.style || {};
        const catalog = this.result.catalog || (await loadEngine()).catalog;

        const select = (value, options, onChange) => {
            const el = document.createElement('select');
            el.className = 'jhdoc-look-select';
            for (const [v, label] of options) {
                const o = document.createElement('option');
                o.value = v;
                o.textContent = label;
                el.append(o);
            }
            el.value = value;
            el.onchange = () => onChange(el.value);
            return el;
        };
        const row = (label, control, hint) => {
            const r = document.createElement('label');
            r.className = 'jhdoc-look-row';
            const l = document.createElement('span');
            l.className = 'jhdoc-look-label';
            l.textContent = label;
            r.append(l, control);
            if (hint) { const h = document.createElement('span'); h.className = 'jhdoc-look-hint'; h.textContent = hint; r.append(h); }
            return r;
        };
        const section = (title) => {
            const sec = document.createElement('div');
            sec.className = 'jhdoc-look-section';
            const h = document.createElement('div');
            h.className = 'jhdoc-look-title';
            h.textContent = title;
            sec.append(h);
            return sec;
        };

        // テーマ
        const themeSec = section(t('Theme'));
        const themeOpts = [...choices.builtin.map((id) => [id, id]), ...choices.custom.map((c) => [c.id, `${c.id} (${t('custom')})`])];
        if (!themeOpts.some(([v]) => v === base)) themeOpts.push([base, `${base} (${t('not found')})`]);
        themeSec.append(row(t('Theme'), select(base, themeOpts, (v) => this._applyLook([{ op: 'set-doc', path: 'theme.base', value: v === 'default' && !theme.base ? null : v }]))));
        const saveTheme = this._button(t('Save this look as a custom theme…'), 'file-plus', () => this._saveCustomTheme(choices));
        themeSec.append(saveTheme);

        // スタイルの選択肢 (書かなければテーマの既定)
        const styleSec = section(t('Style options'));
        const defaults = choices.styleDefaults[choices.builtin.includes(base) ? base : 'default'] || {};
        const STYLE_LABELS = { heading: t('Headings'), card: t('Cards'), table: t('Tables'), density: t('Spacing'), radius: t('Corners'), cover: t('Cover'), numbering: t('Chapter numbers'), width: t('Width') };
        for (const [key, values] of Object.entries(choices.styleValues)) {
            const opts = [['', `${t('Theme default')} (${defaults[key] || '-'})`], ...values.map((v) => [v, v])];
            styleSec.append(row(STYLE_LABELS[key] || key, select(style[key] || '', opts, (v) => this._applyLook([{ op: 'set-doc', path: `theme.style.${key}`, value: v || null }]))));
        }

        // 部品ごとの既定
        const partSec = section(t('Part defaults'));
        const hint = document.createElement('div');
        hint.className = 'jhdoc-look-hint';
        hint.textContent = t('Applied to every block of the part that does not set the value itself.');
        partSec.append(hint);
        const own = theme.parts || {};
        const forbid = (catalog.types && catalog.types[doc.type] && catalog.types[doc.type].forbid) || [];
        for (const [name, keys] of Object.entries(partDefaultChoices(catalog))) {
            if (forbid.includes(name)) continue;
            for (const [key, values] of Object.entries(keys)) {
                const list = values === 'boolean' ? ['true', 'false'] : values;
                const cur = own[name] && own[name][key] !== undefined ? String(own[name][key]) : '';
                const opts = [['', t('(not set)')], ...list.map((v) => [String(v), String(v)])];
                partSec.append(row(`${name} · ${key}`, select(cur, opts, (v) => {
                    const value = v === '' ? null : values === 'boolean' ? v === 'true' : v;
                    this._applyLook([{ op: 'set-doc', path: `theme.parts.${name}.${key}`, value }]);
                })));
            }
        }

        // 自作部品
        const customSec = section(t('Custom parts'));
        const mine = [...catalog.parts.values()].filter((p) => p.custom);
        if (mine.length) {
            for (const p of mine) {
                const open = this._button(`${p.name} — ${p.label}`, 'file-code', () => window.app && window.app.openFile && window.app.openFile(p.file), p.file);
                customSec.append(open);
            }
        } else {
            const none = document.createElement('div');
            none.className = 'jhdoc-look-hint';
            none.textContent = t('No custom parts yet. A custom part arranges built-in parts and fills in values; it goes in parts/ next to the document or the workspace.');
            customSec.append(none);
        }
        customSec.append(this._button(t('Create a custom part…'), 'file-plus', () => this._createCustomPart()));

        const head = document.createElement('div');
        head.className = 'jhdoc-problems-head';
        head.textContent = t('Look of this document');
        const close = this._button('', 'close', () => this._openLook(false), t('Close'));
        close.classList.add('icon-only');
        head.append(close);
        const body = document.createElement('div');
        body.className = 'jhdoc-look-body';
        body.append(themeSec, styleSec, partSec, customSec);
        this.lookPanel.replaceChildren(head, body);
    }

    async _applyLook(ops) {
        await this._applyOps(ops);
    }

    /** 自作テーマ・自作部品を置くフォルダ (開いているワークスペース、なければ文書のフォルダ) */
    _customRoot() {
        const p = this.file && this.file.path;
        if (!p) return null;
        const dir = String(p).replace(/[\\/][^\\/]*$/, '');
        const ws = State && State.currentDir ? String(State.currentDir) : null;
        const norm = (x) => x.replace(/\\/g, '/').toLowerCase();
        return ws && norm(dir).startsWith(norm(ws)) ? ws : dir;
    }

    async _saveCustomTheme(choices) {
        const root = this._customRoot();
        if (!root) { if (window.showToast) window.showToast(t('Save the file first.')); return; }
        const { showPrompt, showConfirm } = await import('../ui/Dialog.js');
        const id = await showPrompt(t('Name of the custom theme (lowercase letters, digits and -). The current theme, style options and part defaults go into it.'), {
            title: t('Save as a custom theme'), placeholder: 'acme', okLabel: t('Save'), cancelLabel: t('Cancel'),
        });
        if (id == null) return;
        const name = String(id).trim();
        if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name) || choices.builtin.includes(name)) {
            if (window.showToast) window.showToast(t('Use lowercase letters, digits and - (not a built-in theme name).'));
            return;
        }
        const file = `${root}/themes/${name}.theme.yaml`;
        const { exists, writeFile, createDirectory } = await import('../utils/FileSystem.js');
        if (await exists(file) && !(await showConfirm(t('{name} already exists. Overwrite it?', { name: `${name}.theme.yaml` }), { title: t('Save as a custom theme'), okLabel: t('Overwrite'), cancelLabel: t('Cancel') }))) return;
        try {
            await createDirectory(`${root}/themes`);
            await writeFile(file, await customThemeText(name, name, this.result.doc, choices.builtin));
        } catch (err) {
            if (window.showToast) window.showToast(String((err && err.message) || err));
            return;
        }
        // 文書はそのテーマを使い、文書に書いていた style と parts はテーマに移す
        await this._applyOps([
            { op: 'set-doc', path: 'theme.base', value: name },
            { op: 'set-doc', path: 'theme.style', value: null },
            { op: 'set-doc', path: 'theme.parts', value: null },
        ]);
        if (window.showToast) window.showToast(t('Saved {name}. This document now uses it.', { name: `themes/${name}.theme.yaml` }));
    }

    async _createCustomPart() {
        const root = this._customRoot();
        if (!root) { if (window.showToast) window.showToast(t('Save the file first.')); return; }
        const { showPrompt } = await import('../ui/Dialog.js');
        const id = await showPrompt(t('Name of the custom part (lowercase letters, digits and -). Documents use it as x-<name>.'), {
            title: t('Create a custom part'), placeholder: 'decision', okLabel: t('Create'), cancelLabel: t('Cancel'),
        });
        if (id == null) return;
        const name = String(id).trim();
        if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(name)) { if (window.showToast) window.showToast(t('Use lowercase letters, digits and -.')); return; }
        const file = `${root}/parts/${name}.part.yaml`;
        const { exists, writeFile, createDirectory } = await import('../utils/FileSystem.js');
        try {
            if (!(await exists(file))) {
                await createDirectory(`${root}/parts`);
                await writeFile(file, customPartText(name, name));
            }
        } catch (err) {
            if (window.showToast) window.showToast(String((err && err.message) || err));
            return;
        }
        if (window.app && window.app.openFile) await window.app.openFile(file);
        if (window.showToast) window.showToast(t('Created {name}. Edit the template, then add it from + on a block.', { name: `parts/${name}.part.yaml` }));
    }

    // -----------------------------------------------------------------
    // 頼み (requests)
    // -----------------------------------------------------------------

    _requests() {
        const doc = this.result && this.result.doc;
        return doc && Array.isArray(doc.requests) ? doc.requests.filter((q) => q && typeof q === 'object') : [];
    }

    _postRequests() {
        const byTarget = new Map();
        const fields = [];
        for (const q of this._requests()) {
            if (q.status !== 'open') continue;
            // 欄への頼み (選んだ文言への頼み) は、その欄・その文言に印を付ける
            if (q.field) { fields.push({ target: q.target, field: q.field, quote: q.quote || null, n: 1, text: q.text }); continue; }
            const e = byTarget.get(q.target) || { target: q.target, n: 0, text: [] };
            e.n++;
            e.text.push(q.text);
            byTarget.set(q.target, e);
        }
        this._post({ type: 'requests', items: [...byTarget.values()].map((e) => ({ ...e, text: e.text.join('\n') })).concat(fields) });
    }

    _openRequests(on) {
        this.requestsPanel.hidden = !on;
        this._renderRequests();
    }

    _renderRequests() {
        if (!this.requestsBtn) return;
        const all = this._requests();
        const open = all.filter((q) => q.status === 'open').length;
        this.requestsBtn.lastChild.textContent = open ? `${t('Requests')} (${open})` : t('Requests');
        this.requestsBtn.classList.toggle('has-warnings', open > 0);
        if (this.ready) this._postRequests();
        if (this.requestsPanel.hidden) return;
        const head = document.createElement('div');
        head.className = 'jhdoc-problems-head';
        head.textContent = all.length ? t('Requests to AI') : t('No requests. Select words and press Ask AI, or press AI on a block handle.');
        const close = this._button('', 'close', () => this._openRequests(false), t('Close'));
        close.classList.add('icon-only');
        head.append(close);
        const list = document.createElement('ul');
        for (const q of all) {
            const li = document.createElement('li');
            li.className = `jhdoc-problem jhdoc-request is-${q.status === 'open' ? 'open' : 'done'}`;
            const msg = document.createElement('span');
            msg.className = 'jhdoc-problem-msg';
            msg.textContent = (q.quote ? `「${q.quote}」 ` : '') + q.text + (q.reply ? `  →  ${q.reply}` : '');
            const where = document.createElement('span');
            where.className = 'jhdoc-problem-where';
            where.textContent = `${q.target}${q.field ? '.' + q.field : ''} · ${q.status === 'open' ? t('open') : t('done')}`;
            const acts = document.createElement('span');
            acts.className = 'jhdoc-request-acts';
            if (q.status === 'open') acts.append(this._button(t('Done'), null, (e) => { e.stopPropagation(); this._applyOps([{ op: 'resolve-request', id: q.id }]); }, t('Mark this request as done')));
            const del = this._button('', 'close', (e) => { e.stopPropagation(); this._applyOps([{ op: 'delete-request', id: q.id }]); }, t('Delete this request'));
            del.classList.add('icon-only');
            acts.append(del);
            li.append(iconEl(q.status === 'open' ? 'sparkles' : 'check', { size: 12 }), msg, where, acts);
            li.title = t('Show the block');
            li.onclick = () => this.highlight(q.target);
            list.append(li);
        }
        this.requestsPanel.replaceChildren(head, list);
    }

    // -----------------------------------------------------------------
    // ブロックの外の値 (表紙の題・文書番号・日付・作成者、改訂履歴の日付・作成者・内容)
    // -----------------------------------------------------------------

    _docEditStart(path) {
        const doc = this.result && this.result.doc;
        const value = doc ? fieldValue(doc, path) : undefined;
        if (typeof value !== 'string' && value != null) {
            this._post({ type: 'edit-refused' });
            if (window.showToast) window.showToast(t('This text cannot be changed here. Change it in the source.'));
            return;
        }
        // 日付は書き方を空の枠に薄く出す (今日の日付を例に)
        const hint = /(^|\.)date$/.test(path) ? `YYYY-MM-DD (${localDate()})` : '';
        this._post({ type: 'edit-value', doc: path, value: value == null ? '' : value, hint });
    }

    async _docEditCommit(path, value) {
        const doc = this.result && this.result.doc;
        const old = doc ? fieldValue(doc, path) : undefined;
        if (old == null && value === '') { this._rebuild(); return; }
        // 空にしたら、そのキーを消す (作成者・副題など書かなくてよい値)。題のように必要な値は検証が止める
        // 当たらなかったら (検証の誤りなど)、直す前の表示に戻す
        if (!await this._applyOps([{ op: 'set-doc', path, value: value === '' ? null : value }])) this._rebuild();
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
        this.requestsPanel = null;
        this.requestsBtn = null;
        this.lookPanel = null;
        this.lookBtn = null;
        this.dataPanel = null;
        this.banner = null;
    }
}
