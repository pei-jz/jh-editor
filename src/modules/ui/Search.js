import { firstMatchAtOrAfter, searchMatchLimit } from '../utils/SearchRanges.js';
import { EL } from '../core/Constants.js';
import { t } from '../utils/I18n.js';
import { State } from '../core/Store.js';
import { writeText, readText } from '@tauri-apps/plugin-clipboard-manager';
import { shortcuts } from '../core/ShortcutManager.js';
import { ContextMenu } from './ContextMenu.js';
import { Toast } from './Toast.js';
import { showRegexPicker } from './RegexPicker.js';
import { getCurrentView } from '../core/Editor.js';
import { iconEl } from './Icons.js';
import { getSheetSearchScope, setSheetSearchScope } from '../utils/SheetSearchScope.js';

// Read an option's state from the BUTTON the user actually sees (its `.active`
// class), so "display" and "behavior" can never disagree. The hidden checkboxes
// are kept in sync but are no longer the source of truth for reads.
const _optOn = (btnId) => !!document.getElementById(btnId)?.classList.contains('active');
const isRegexOn = () => _optOn('regex-toggle-btn');
const isCaseOn = () => _optOn('case-toggle-btn');
const isWordOn = () => _optOn('word-toggle-btn');

// ─── Modal open / close ───────────────────────────────────────────────────────

function isModalOpen() {
    return EL.searchPanel.style.display !== 'none';
}

// ─── ドック ─────────────────────────────────────────────────────────────────
//
// 検索はモーダルではなく、アクティブなペインのエディタの下に付くドックになった。
// 開いている間もエディタはそのまま使える。Enter / Shift+Enter は次・前の
// ヒットへ移って閉じる (置換の行が出ている間は閉じない)。Esc で閉じてヒット位置の
// エディタへ戻る。Ctrl+F はドックとエディタの間を行き来する。

/** ドックからの移動中は、ヒットへ移ってもエディタにフォーカスを渡さない。 */
let _keepDockFocus = false;
// 打っている間のライブ検索がヒットを見せたが、まだそこへ行っていない。
let _liveLanded = false;
/** 最後に検索した語。Enter で「検索し直す」か「次へ進む」かを決める。 */
let _lastQuery = null;
/**
 * 選択範囲内だけを検索するときの範囲 (CodeMirror のオフセット)。null なら全体。
 * ドックを閉じても残り (状態バーにも出る)、検索を消したとき・別のファイルへ
 * 移ったときに外れる。`file` はその範囲を取ったファイル。
 */
let _selRange = null;
const _currentFile = () => State.openFiles[State.activeTabIndex] || null;
/**
 * ドックを開いたときのエディタの選択範囲。打っている間にライブ検索が選択を
 * ヒットへ動かすので、Alt+L はその前の (利用者が選んだ) 範囲を使う。
 */
let _selAtOpen = null;

/** ドックと検索状態バーを、アクティブなペインのエディタの下へ移す。 */
function _dockIntoActivePane() {
    const pane = document.querySelector('#editor-wrapper .editor-pane.active')
        || document.getElementById('editor-container');
    const content = pane && pane.querySelector('#editor-content, [id^="editor-content-"]');
    if (!content) return;
    if (content.nextElementSibling !== EL.searchPanel) content.after(EL.searchPanel);
    if (EL.searchStatusBar && EL.searchPanel.nextElementSibling !== EL.searchStatusBar) {
        EL.searchPanel.after(EL.searchStatusBar);
    }
}

/**
 * 入力欄の選択部分を text に置き換える (空なら削除)。元に戻せる編集として。
 *
 * `input.value = ...` で書き換えると、ブラウザは入力欄の編集履歴を捨てる。
 * そのため貼り付け・切り取り・選択文字の取り込みの後で Ctrl+Z が効かなかった。
 * insertText / delete で入れれば、ふつうの入力と同じく Ctrl+Z / Ctrl+Y で戻せる。
 * 使えない環境 (テストの jsdom など) では従来どおり value を書き換える。
 */
function _insertUndoable(input, text) {
    let done = false;
    if (document.activeElement === input && typeof document.execCommand === 'function') {
        try {
            done = text ? document.execCommand('insertText', false, text) : document.execCommand('delete');
        } catch (_) { done = false; }
    }
    if (done) return;
    const { selectionStart: s, selectionEnd: end, value } = input;
    input.value = value.substring(0, s) + text + value.substring(end);
    input.selectionStart = input.selectionEnd = s + text.length;
    input.dispatchEvent(new Event('input'));
}

/** 入力欄の中身を丸ごと text にする (元に戻せる編集として)。 */
function _setInputValue(input, text) {
    input.select();
    _insertUndoable(input, text);
}

// ─── 検索履歴 (↑ / ↓) ────────────────────────────────────────────────────────

const HISTORY_KEY = 'settings_searchHistory';
const HISTORY_MAX = 30;
let _historyIndex = -1;     // -1: 履歴を辿っていない
let _historyDraft = '';     // 辿り始める前に打っていた語

function _readHistory() {
    try {
        const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
        return Array.isArray(list) ? list.filter((q) => typeof q === 'string' && q) : [];
    } catch (_) { return []; }
}

/** 使った語を先頭へ。同じ語は 1 つにまとめる。 */
function _rememberQuery(q) {
    if (!q) return;
    const list = [q, ..._readHistory().filter((x) => x !== q)].slice(0, HISTORY_MAX);
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list)); } catch (_) { /* ignore */ }
    _historyIndex = -1;
}

/** ↑ (dir = 1) で古い語へ、↓ (dir = -1) で新しい語へ。 */
function _stepHistory(dir) {
    const list = _readHistory();
    if (!list.length) return;
    if (_historyIndex === -1) _historyDraft = EL.findInput.value;
    const next = Math.max(-1, Math.min(list.length - 1, _historyIndex + dir));
    if (next === _historyIndex) return;
    _historyIndex = next;
    const keep = _historyIndex;
    _setInputValue(EL.findInput, next === -1 ? _historyDraft : list[next]);
    _historyIndex = keep;   // input イベントで -1 に戻されないように
}

// ─── 選択範囲内 ──────────────────────────────────────────────────────────────

/** CodeMirror のときだけボタンを出し、表示を今の状態に合わせる。 */
function _syncInSelectionButton() {
    const group = document.getElementById('in-selection-group');
    const view = getCurrentView();
    const cm = !!(view && typeof view.isCodeMirrorMode === 'function' && view.isCodeMirrorMode());
    if (!cm || (_selRange && _selRange.file !== _currentFile())) _selRange = null;
    if (group) group.style.display = cm ? '' : 'none';
    document.getElementById('in-selection-btn')?.classList.toggle('active', !!_selRange);
    _renderOptionChips();
}

/** 選択範囲内だけの検索を切り替える。入れたときの選択範囲を覚えておく。 */
function _toggleInSelection() {
    if (_selRange) {
        _selRange = null;
    } else {
        const view = getCurrentView();
        const sel = _selAtOpen
            || (view && typeof view.getSelectionOffsets === 'function' ? view.getSelectionOffsets() : null);
        if (!sel || sel.from === sel.to) {
            _showToast(t('Select the text to search in first.'));
            return;
        }
        _selRange = { from: Math.min(sel.from, sel.to), to: Math.max(sel.from, sel.to), file: _currentFile() };
    }
    _syncInSelectionButton();
    if (EL.findInput.value) _performSearch(true);
}

/** 置換の行が開いているか。置換のキーはこのときだけ効かせる。 */
function _isReplaceRowShown() {
    const rr = document.getElementById('search-replace-row');
    return !!rr && rr.style.display !== 'none';
}

function openSearchModal(replaceMode = false) {
    const replaceRow = document.getElementById('search-replace-row');
    const mb = document.getElementById('replace-mode-toggle-btn');

    if (replaceMode && replaceRow && replaceRow.style.display === 'none') {
        replaceRow.style.display = 'flex';
        mb?.classList.add('active');
    }

    _dockIntoActivePane();
    _hideStatusBar();
    {
        // 開いたとき、またはエディタから Ctrl+F で戻ったとき。今の選択が
        // ヒットそのもの (検索が動かした選択) なら、利用者が選んだ範囲ではない。
        const view = getCurrentView();
        const sel = view && typeof view.getSelectionOffsets === 'function' ? view.getSelectionOffsets() : null;
        const hit = State.searchMatches[State.currentMatchIndex];
        const isHit = !!(sel && hit && hit.start === sel.from && hit.end === sel.to);
        if (sel && sel.from !== sel.to && !isHit) _selAtOpen = sel;
        else if (!isModalOpen()) _selAtOpen = null;
    }
    EL.searchPanel.style.display = 'flex';
    _syncSheetScopeButton();
    _syncInSelectionButton();

    // Pre-fill with selected text. The editor view is asked first: CodeMirror
    // draws its own selection, so the DOM selection doesn't reliably carry it.
    const active = document.activeElement;
    let textToSearch = _editorSelectionText();
    if (textToSearch) {
        // already have it
    } else if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') && !active.classList.contains('plain-text-editor')) {
        textToSearch = active.value.substring(active.selectionStart, active.selectionEnd);
    } else {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && EL.editorContent && EL.editorContent.contains(sel.anchorNode)) {
            textToSearch = sel.toString();
        } else if (active && active.classList.contains('plain-text-editor')) {
            textToSearch = active.value.substring(active.selectionStart, active.selectionEnd);
        }
    }

    // 先にフォーカスを入れる: 選択文字の取り込みを、元に戻せる編集にするため。
    EL.findInput.focus();
    if (textToSearch && !/[\r\n]/.test(textToSearch)) {
        const q = _asQuery(textToSearch);
        if (q !== EL.findInput.value || !State.searchMatches.length) {
            _setInputValue(EL.findInput, q);
            _performSearch(true);
        }
    }

    if (replaceMode && replaceRow && replaceRow.style.display !== 'none') {
        EL.replaceInput.focus();
    } else {
        EL.findInput.focus();
        EL.findInput.select();
    }
}

// ─── Excel: ブック / シート ───────────────────────────────────────────────────

/** Excel を開いているときだけ範囲ボタンを出し、表示を今の設定に合わせる。 */
function _syncSheetScopeButton() {
    const group = document.getElementById('sheet-scope-group');
    if (!group) return;
    const view = getCurrentView();
    const sheets = !!(view && typeof view.isSheetPreview === 'function' && view.isSheetPreview());
    group.style.display = sheets ? '' : 'none';
    // 行は「このシートだけを検索」のチェック。既定のブック全体ではオフ。
    document.getElementById('sheet-scope-btn')?.classList.toggle('active', sheets && getSheetSearchScope() === 'sheet');
    _renderOptionChips();
}

// ─── オプションのメニューと札 ─────────────────────────────────────────────────
//
// オプションは「オプション」ボタンのメニューにまとめ、オンになっているものだけを
// 入力欄の横に札として出す。札を押すとそのオプションが切れる。どの項目も、
// メニューを開かずに Alt のキーで切り替えられる (キーは各行に書いてある)。

/** 札の中身: 何がオンか、押したら何で切るか。表示されている項目だけを見る。 */
function _activeOptions() {
    // 「選択範囲内」「このシートだけ」は、使えるファイルのときだけグループが出る。
    // ドック自体が閉じていても札 (状態バー) には出すので、見るのはグループだけ。
    const shown = (id) => {
        const el = document.getElementById(id);
        if (!el) return false;
        const group = el.closest('#in-selection-group, #sheet-scope-group');
        return !group || group.style.display !== 'none';
    };
    const on = (id) => shown(id) && _optOn(id);
    const list = [];
    if (on('regex-toggle-btn')) list.push({ id: 'regex-toggle-btn', label: t('Regular Expression'), key: 'Alt+E' });
    if (on('case-toggle-btn')) list.push({ id: 'case-toggle-btn', label: t('Match Case'), key: 'Alt+C' });
    if (on('word-toggle-btn')) list.push({ id: 'word-toggle-btn', label: t('Whole Word'), key: 'Alt+W' });
    if (on('in-selection-btn')) list.push({ id: 'in-selection-btn', label: t('In selection'), key: 'Alt+L' });
    if (on('sheet-scope-btn')) list.push({ id: 'sheet-scope-btn', label: t('This sheet only'), key: 'Alt+B' });
    return list;
}

function _renderOptionChips() {
    const box = document.getElementById('search-opt-chips');
    if (!box) return;
    box.replaceChildren();
    for (const o of _activeOptions()) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'search-opt-chip';
        chip.dataset.option = o.id;
        chip.title = `${t('Click to turn off')} (${o.key})`;
        const label = document.createElement('span');
        label.textContent = o.label;
        chip.append(label, iconEl('close', { size: 11 }));
        box.appendChild(chip);
    }
    // メニューの行のチェック表示も合わせる。
    document.querySelectorAll('#search-opts-menu .search-opts-item[role="menuitemcheckbox"]').forEach((el) => {
        el.setAttribute('aria-checked', el.classList.contains('active') ? 'true' : 'false');
    });
    document.getElementById('search-opts-btn')?.classList.toggle('has-active', box.childElementCount > 0);
    _renderStatusOptions();
}

/** ドックを閉じた後の状態バーにも、オンのオプションを出す (見るだけ。切るのはドックで)。 */
function _renderStatusOptions() {
    const box = document.getElementById('search-status-opts');
    if (!box) return;
    box.replaceChildren();
    for (const o of _activeOptions()) {
        const tag = document.createElement('span');
        tag.className = 'search-status-opt';
        tag.textContent = o.label;
        tag.title = o.key;
        box.appendChild(tag);
    }
}

function _isOptsMenuOpen() {
    const menu = document.getElementById('search-opts-menu');
    return !!menu && !menu.hidden;
}

function _visibleMenuItems() {
    const menu = document.getElementById('search-opts-menu');
    if (!menu) return [];
    return [...menu.querySelectorAll('.search-opts-item')].filter((el) => el.offsetParent !== null);
}

/** @param {boolean} [focusFirst] キーボードで開いたら、最初の行にフォーカスを置く */
function _openOptsMenu(focusFirst = false) {
    const menu = document.getElementById('search-opts-menu');
    const btn = document.getElementById('search-opts-btn');
    if (!menu || !btn) return;
    _syncInSelectionButton();
    _syncSheetScopeButton();
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    btn.classList.add('open');
    if (focusFirst) _visibleMenuItems()[0]?.focus();
}

/** @param {boolean} [refocus] 検索欄へフォーカスを戻す */
function _closeOptsMenu(refocus = false) {
    const menu = document.getElementById('search-opts-menu');
    const btn = document.getElementById('search-opts-btn');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    btn?.setAttribute('aria-expanded', 'false');
    btn?.classList.remove('open');
    if (refocus) EL.findInput.focus();
}

/** ブック ⇔ シートを切り替えて、入力中の語で検索し直す。 */
function _toggleSheetScope() {
    const view = getCurrentView();
    if (!view || typeof view.isSheetPreview !== 'function' || !view.isSheetPreview()) return;
    setSheetSearchScope(getSheetSearchScope() === 'book' ? 'sheet' : 'book');
    _syncSheetScopeButton();
    if (EL.findInput.value) _performSearch(true);
}

function closeSearchModal() {
    _closeOptsMenu();
    _rememberQuery(EL.findInput.value);
    EL.searchPanel.style.display = 'none';
    // The panel was focused, so scope is stuck on 'SEARCH'. Hiding it does not
    // fire a focusin elsewhere, so reset scope to GLOBAL — otherwise global
    // shortcuts (Ctrl+K / Shift+Ctrl+K / F3 find-next/prev) get swallowed.
    try { shortcuts.setScope('GLOBAL'); } catch (e) { /* ignore */ }
    // Show status bar if search is still active
    if (State.searchMatches.length > 0) {
        _showStatusBar();
    }
    _returnFocusToEditor();
}

/**
 * 検索パネルを閉じたら、編集カーソルを今のヒット位置に戻す。
 *
 * パネルが閉じると入力欄のフォーカスは行き場を失い、どこにもカーソルが無い状態に
 * なっていた。ヒット位置で続けて選択・編集できるよう、エディタへフォーカスを返す。
 * CodeMirror は scrollToMatch がヒットを選択済みなので、フォーカスを渡すだけでよい。
 */
function _returnFocusToEditor() {
    const view = getCurrentView();
    if (!view) return;
    const m = State.searchMatches[State.currentMatchIndex];
    try {
        if (m && m.isCodeMirror && view.editorView) {
            if (typeof view.scrollToMatch === 'function') view.scrollToMatch(State.currentMatchIndex);
            view.editorView.focus();
            return;
        }
        if (m && m.isPlainText) {
            const { textarea } = _getActiveEditorDetails();
            if (textarea) { textarea.focus(); textarea.setSelectionRange(m.start, m.start); }
            return;
        }
        // ヒットが無い・Markdown のブロック表示など: CodeMirror ならそのまま戻す。
        if (!m && typeof view.isCodeMirrorMode === 'function' && view.isCodeMirrorMode() && view.editorView) {
            view.editorView.focus();
        }
    } catch (_) { /* フォーカスを戻せなくても検索自体は済んでいる */ }
}

/**
 * Ctrl+F. ドックの中にいればエディタへ戻る (ドックは開いたまま)。
 * エディタにいれば、ドックを開くかドックへ移る。閉じるのは Esc。
 */
function toggleSearch() {
    if (isModalOpen() && EL.searchPanel.contains(document.activeElement)) {
        try { shortcuts.setScope('GLOBAL'); } catch (e) { /* ignore */ }
        _returnFocusToEditor();
    } else {
        openSearchModal(false);
    }
}

// ─── Selection → query ───────────────────────────────────────────────────────

// The active editor's selected text, or '' (also '' for a multi-line one).
function _editorSelectionText() {
    const view = getCurrentView();
    if (!view) return '';
    // 検索語として拾う選択を別に持つビュー (Markdown のブロック表示) はそちらを使う。
    // ブロック全体の選択 (getSelectedText) を拾うと、F3 のたびに検索語が
    // 選ばれているブロックの Markdown に置き換わっていた。
    const read = typeof view.getSearchSelectionText === 'function' ? 'getSearchSelectionText'
        : typeof view.getSelectedText === 'function' ? 'getSelectedText' : null;
    if (!read) return '';
    let text = '';
    try { text = view[read]() || ''; } catch (_) { return ''; }
    return /[\r\n]/.test(text) ? '' : text;
}

// Selected text as a query: escaped when regex is on, so it is found as typed.
function _asQuery(text) {
    return isRegexOn() ? text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : text;
}

/**
 * A selection Ctrl+K / Shift+Ctrl+K should search for instead of the current
 * query, or '' to carry on with the current one. A selection that IS a hit of
 * the current search (find-next selects each hit it lands on) is not new.
 */
function _newSelectionQuery() {
    const text = _editorSelectionText();
    if (!text) return '';
    const view = getCurrentView();
    const sel = view && typeof view.getSelectionOffsets === 'function' ? view.getSelectionOffsets() : null;
    if (sel && State.searchMatches.length && State.searchMatches[0].start != null) {
        const i = firstMatchAtOrAfter(State.searchMatches, sel.from);
        const m = i === -1 ? null : State.searchMatches[i];
        if (m && m.start === sel.from && m.end === sel.to) return '';
    }
    const q = _asQuery(text);
    return q === EL.findInput.value && State.searchMatches.length ? '' : q;
}

// ─── Status bar ───────────────────────────────────────────────────────────────

function _showStatusBar() {
    if (!EL.searchStatusBar) return;
    // ドックが開いている間は、ドックが同じことを示す。
    if (isModalOpen()) return;
    _dockIntoActivePane();
    const q = EL.findInput.value;
    if (EL.searchStatusQuery) {
        EL.searchStatusQuery.textContent = `"${q.length > 40 ? q.slice(0, 40) + '…' : q}"`;
    }
    _updateStatusBarCount();
    _renderStatusOptions();
    EL.searchStatusBar.style.display = 'flex';
}

function _hideStatusBar() {
    if (EL.searchStatusBar) EL.searchStatusBar.style.display = 'none';
}

// A search that takes longer than this shows a progress bar and Cancel.
const PROGRESS_DELAY_MS = 300;
let _progressTimer = null;
let _progressFraction = 0;

function _showProgress(on) {
    const box = document.getElementById('search-status-progress');
    if (box) box.style.display = on ? 'flex' : 'none';
}

function _startProgress() {
    _stopProgress();
    _progressFraction = 0;
    _progressTimer = setTimeout(() => {
        _progressTimer = null;
        _showProgress(true);
        _paintProgress();
    }, PROGRESS_DELAY_MS);
}

function _stopProgress() {
    clearTimeout(_progressTimer);
    _progressTimer = null;
    _showProgress(false);
}

function _paintProgress() {
    const fill = document.getElementById('search-progress-fill');
    if (fill) fill.style.width = `${Math.round(_progressFraction * 100)}%`;
}

// What the running worker job is, for the progress label and the message
// Cancel shows: 'search' or 'replace'.
let _runningOp = 'search';

/** Stop a search (or replace-all) still running. Returns true if one was. */
function _cancelRunningSearch() {
    _stopProgress();
    const view = getCurrentView();
    return !!(view && typeof view.cancelSearch === 'function' && view.cancelSearch());
}

// Show a live "Searching… N hits" indicator while an async search runs.
function _setSearchingStatus(n, fraction) {
    if (fraction != null) { _progressFraction = fraction; _paintProgress(); }
    const pct = fraction != null && fraction < 1 ? ` ${Math.floor(fraction * 100)}%` : '';
    const verb = _runningOp === 'replace' ? 'Replacing…' : 'Searching…';
    const label = (n > 0 ? `${verb} ${n.toLocaleString()} hits` : verb) + pct;
    const countEl = document.getElementById('search-match-count');
    if (countEl) countEl.textContent = label;
    if (EL.searchStatusBar) EL.searchStatusBar.style.display = 'flex';
    if (EL.searchStatusQuery) {
        const q = EL.findInput.value;
        EL.searchStatusQuery.textContent = `"${q.length > 40 ? q.slice(0, 40) + '…' : q}"`;
    }
    if (EL.searchStatusCount) EL.searchStatusCount.textContent = label;
}

function _updateStatusBarCount() {
    if (!EL.searchStatusCount) return;
    if (State.searchMatches.length === 0) {
        EL.searchStatusCount.textContent = '0 / 0';
    } else {
        EL.searchStatusCount.textContent = `${State.currentMatchIndex + 1} / ${State.searchMatches.length}`;
    }
}

// ─── Match count (modal badge) ────────────────────────────────────────────────

const _updateMatchCount = () => {
    const countEl = document.getElementById('search-match-count');
    if (countEl) {
        if (State.searchMatches.length === 0) {
            countEl.textContent = EL.findInput.value ? '0 hits' : '';
        } else {
            countEl.textContent = `${State.currentMatchIndex + 1} / ${State.searchMatches.length}`;
        }
    }
    _updateStatusBarCount();
};

// ─── Editor helpers ───────────────────────────────────────────────────────────

const _getActiveEditorDetails = () => {
    const currentView = getCurrentView();
    let textarea = null;
    let highlights = null;

    if (currentView) {
        if (currentView.container) {
            const activeTextarea = currentView.container.querySelector('textarea.block-editor');
            if (activeTextarea && activeTextarea.offsetParent !== null) {
                return { textarea: activeTextarea, highlights: null };
            }
        }
        if (currentView.textarea) {
            textarea = currentView.textarea;
            highlights = currentView.layers ? currentView.layers.highlights : null;
        } else if (currentView.sourceTextarea) {
            textarea = currentView.sourceTextarea;
            highlights = currentView.container.querySelector('.node-source-highlights');
        }
    }

    if (!textarea && currentView && currentView.container) {
        textarea = currentView.container.querySelector('.plain-text-editor, .node-source-editor');
        highlights = currentView.container.querySelector('.plain-text-highlights, .node-source-highlights');
    }

    return { textarea, highlights, currentView };
};

// ─── Cleanup ──────────────────────────────────────────────────────────────────

const _restoreMap = new Map();

const _cleanupSearch = () => {
    State.searchMatches = [];
    State.currentMatchIndex = 0;
    const currentView = getCurrentView();
    if (currentView && currentView.renderSearchHighlights) {
        currentView.renderSearchHighlights([], 0);
    }
    // Only restore blocks that are still attached to the live DOM. After a
    // tab switch or view re-render, the original elements are detached (or, in
    // pooled views, recycled to hold a *different* file's content) — writing the
    // saved innerHTML back into them would leak one file's content into another.
    _restoreMap.forEach((html, block) => {
        if (block && block.isConnected) block.innerHTML = html;
    });
    _restoreMap.clear();
    document.querySelectorAll('.plain-text-editor, .source-layer-edit, .node-source-editor').forEach(el => {
        el.classList.remove('searching-active');
    });
    _updateMatchCount();
    _hideStatusBar();
};

window.cleanupSearch = _cleanupSearch;

/**
 * Fully dismiss the search: drop the highlights AND the query itself.
 *
 * _cleanupSearch() alone only clears the matches/highlights — it deliberately
 * keeps the term because _performSearch() calls it on every run. Escape,
 * however, means "I'm done searching", so the term must go too; otherwise
 * find-next (Ctrl+K / F3) sees a non-empty box and silently re-runs the search
 * the user just dismissed.
 */
const _clearSearchState = () => {
    _cancelRunningSearch();
    _runningOp = 'search';
    _cleanupSearch();
    if (EL.findInput) EL.findInput.value = '';
    if (_selRange) { _selRange = null; _syncInSelectionButton(); }
};

window.clearSearch = _clearSearchState;

// ─── Core search logic ────────────────────────────────────────────────────────

/**
 * @param {boolean} noFocus      don't steal focus from the editor
 * @param {boolean} keepPosition don't jump to the first hit — keep the caret /
 *        viewport where they are and just paint the highlights.
 * @param {'next'|'prev'|null} step land on the first hit AFTER the selection
 *        ('next') or the last one before it ('prev') instead of the one at the
 *        caret — Ctrl+K on a selection should move, not re-select it.
 */
const _performSearch = (noFocus = false, keepPosition = false, step = null) => {
    if (State.activeTabIndex < 0) return;
    _cleanupSearch();

    // Finish a search run: either navigate to a match (normal) or stay put and
    // just refresh the highlights (keepPosition).
    const _settle = () => {
        if (!keepPosition) { _scrollToMatch(noFocus); return; }
        const view = getCurrentView();
        // Point "current match" at the occurrence under the cursor so a
        // subsequent Ctrl+K continues from here rather than from the top.
        try {
            const sel = view && typeof view.getSelectionOffsets === 'function'
                ? view.getSelectionOffsets() : null;
            if (sel) {
                const idx = State.searchMatches.findIndex(m => m.start != null && m.start >= sel.from);
                State.currentMatchIndex = idx === -1 ? 0 : idx;
            }
        } catch (_) { /* ignore */ }
        if (view && view.renderSearchHighlights) {
            view.renderSearchHighlights(State.searchMatches, State.currentMatchIndex);
        }
        _updateMatchCount();
    };

    const query = EL.findInput.value;
    _lastQuery = query;
    if (!query) return;

    document.querySelectorAll('.plain-text-editor, .source-layer-edit, .node-source-editor').forEach(el => {
        el.classList.add('searching-active');
    });

    const isRegex = isRegexOn();
    const isCaseSensitive = isCaseOn();
    const isWord = isWordOn();
    const flags = isCaseSensitive ? 'g' : 'gi';

    // ── Book mode (PlainTextView) ────────────────────────────────────────────
    // No textarea exists; content is rendered as .pt-book-line divs across flip
    // pages. Treat each line like a markdown block: wrap matches in <mark> and
    // flip to the matched line's page on navigation.
    const _bookView = getCurrentView();
    if (_bookView && typeof _bookView.isBookMode === 'function' && _bookView.isBookMode()) {
        let bregex;
        try {
            const pattern = isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            bregex = new RegExp(`(${isWord ? '\\b' + pattern + '\\b' : pattern})(?![^<]+>)`, flags);
            EL.findInput.style.borderColor = '';
            EL.findInput.title = '';
        } catch (e) {
            EL.findInput.style.borderColor = 'red';
            EL.findInput.title = t('Invalid Regular Expression');
            _updateMatchCount();
            return;
        }

        const lineEls = _bookView.container.querySelectorAll('.pt-book-line');
        lineEls.forEach((lineEl) => {
            if (bregex.test(lineEl.textContent)) {
                if (!_restoreMap.has(lineEl)) _restoreMap.set(lineEl, lineEl.innerHTML);
                const newHTML = lineEl.innerHTML.replace(bregex, '<mark>$1</mark>');
                if (newHTML !== lineEl.innerHTML) {
                    lineEl.innerHTML = newHTML;
                    const lineIndex = parseInt(lineEl.getAttribute('data-line-index'), 10);
                    State.searchMatches.push({ block: lineEl, lineIndex, isPlainText: false, isBook: true });
                }
            }
            bregex.lastIndex = 0;
        });

        if (State.searchMatches.length > 0) {
            State.currentMatchIndex = 0;
            _settle();
        }
        _updateMatchCount();
        return;
    }

    // ── Cell-grid mode ───────────────────────────────────────────────────────
    // Views with no textarea behind them — the CSV grid and the Office preview
    // — find their own matches and are told where to go. They share one
    // protocol rather than one implementation: what a "cell" is differs, and
    // only the view knows how to put one on screen.
    const _gridView = getCurrentView();
    if (_gridView && typeof _gridView.isCellGrid === 'function' && _gridView.isCellGrid()) {
        let regex;
        try {
            if (!isRegex) {
                const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                regex = new RegExp(isWord ? `\\b${escaped}\\b` : escaped, flags);
            } else {
                regex = new RegExp(query, flags);
            }
            EL.findInput.style.borderColor = '';
            EL.findInput.title = '';
        } catch (e) {
            EL.findInput.style.borderColor = 'red';
            EL.findInput.title = t('Invalid Regular Expression');
            _updateMatchCount();
            return;
        }

        // ページが枠の中にあるビュー (JH Doc のプレビュー) は、探した結果を後で返す。
        if (typeof _gridView.findInPage === 'function') {
            _gridView.findInPage(regex).then((found) => {
                if (!found || getCurrentView() !== _gridView) return;
                const { count, index } = found;
                _setPageHits(count, step === 'prev' && count ? (index + count - 1) % count : index);
                if (count) _settle();
                _updateMatchCount();
                if (!isModalOpen() && count) _showStatusBar();
            });
            return;
        }

        const test = (s) => { regex.lastIndex = 0; return regex.test(s); };
        // The regex goes along too, for a view whose cell is a run of text
        // rather than a value (the PDF preview): it marks each occurrence
        // inside the run, not the whole run, and that needs where they are.
        // Whatever else the view put on a match is kept for the way back.
        const matches = _gridView.collectCellMatches(test, regex);
        matches.forEach(mm => State.searchMatches.push({ ...mm, isCell: true }));

        if (State.searchMatches.length > 0) {
            State.currentMatchIndex = 0;
            _settle();
        }
        _updateMatchCount();
        return;
    }

    // ── CodeMirror mode (async, chunked so large files don't freeze) ──────────
    const _cmView = getCurrentView();
    if (_cmView && typeof _cmView.isCodeMirrorMode === 'function' && _cmView.isCodeMirrorMode()) {
        _runningOp = 'search';
        _setSearchingStatus(0);
        _startProgress();
        _cmView.performSearch(query, isRegex, isCaseSensitive, isWord, (n, f) => _setSearchingStatus(n, f))
            .then((finished) => {
                // Superseded or cancelled: whoever did that owns the UI now.
                if (finished === false) return;
                _stopProgress();
                // 選択範囲内: 範囲の外のヒットを落とす。配列はビューも持っているので
                // 入れ替えずに、その場で詰める。
                if (_selRange && _selRange.file !== _currentFile()) { _selRange = null; _syncInSelectionButton(); }
                if (_selRange) {
                    const { from, to } = _selRange;
                    const kept = State.searchMatches.filter((m) => m.start >= from && m.end <= to);
                    State.searchMatches.length = 0;
                    State.searchMatches.push(...kept);
                    _cmView.renderSearchHighlights(State.searchMatches, 0);
                    if (typeof _cmView._updateSearchScrollbarMarks === 'function') _cmView._updateSearchScrollbarMarks();
                }
                if (State.searchMatches.length > 0) {
                    State.currentMatchIndex = _matchIndexFromCursor(step);
                    _settle();
                }
                _updateMatchCount();
                if (_cmView.lastSearchTruncated) {
                    _showToast(`Too many matches — showing the first ${_cmView.lastSearchTruncated}. Search for a longer term to see them all.`);
                }
                // ドックが開いていれば、進み具合のために出した状態バーは役目を終えた。
                if (!isModalOpen() && State.searchMatches.length > 0) _showStatusBar();
                else if (isModalOpen() || State.searchMatches.length === 0) _hideStatusBar();
                // Enter で閉じたとき、ヒットはパネルが閉じた後に揃う。そのときフォーカスが
                // どこにも無ければ (パネルの入力欄が消えて body に落ちた)、ヒット位置へ戻す。
                if (!isModalOpen() && State.searchMatches.length > 0) {
                    const a = document.activeElement;
                    if (!a || a === document.body || EL.searchPanel.contains(a)) _returnFocusToEditor();
                }
            })
            .catch((e) => {
                _stopProgress();
                console.warn('search failed', e);
                _updateMatchCount();
                _hideStatusBar();
                _showToast(`Search failed: ${e && e.message || e}`, 'error');
            });
        return;
    }

    const { textarea, highlights } = _getActiveEditorDetails();

    // Plain-text mode
    if (textarea && highlights) {
        const content = textarea.value;
        let regex;
        try {
            if (!isRegex) {
                const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                regex = new RegExp(isWord ? `\\b${escaped}\\b` : escaped, flags);
            } else {
                regex = new RegExp(query, flags);
            }
            EL.findInput.style.borderColor = '';
            EL.findInput.title = '';
        } catch (e) {
            EL.findInput.style.borderColor = 'red';
            EL.findInput.title = t('Invalid Regular Expression');
            _updateMatchCount();
            return;
        }

        let match;
        const MAX_MATCHES = searchMatchLimit(query);
        let limitReached = false;
        while ((match = regex.exec(content)) !== null) {
            State.searchMatches.push({ start: match.index, end: regex.lastIndex, text: match[0], isPlainText: true });
            if (match[0].length === 0) regex.lastIndex++;
            if (State.searchMatches.length >= MAX_MATCHES) {
                limitReached = true;
                break;
            }
        }

        const currentView = getCurrentView();
        if (currentView && currentView.renderSearchHighlights) {
            currentView.renderSearchHighlights(State.searchMatches, State.currentMatchIndex);
        }
        if (State.searchMatches.length > 0) {
            State.currentMatchIndex = _matchIndexFromCursor(step);
            _settle();
        }
        _updateMatchCount();
        if (limitReached) {
            _showToast(`Too many matches — showing the first ${MAX_MATCHES}.`);
        }
        return;
    }

    // Markdown block mode
    let regex;
    try {
        const pattern = isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        regex = new RegExp(`(${isWord ? '\\b' + pattern + '\\b' : pattern})(?![^<]+>)`, flags);
        EL.findInput.style.borderColor = '';
        EL.findInput.title = '';
    } catch (e) {
        EL.findInput.style.borderColor = 'red';
        EL.findInput.title = t('Invalid Regular Expression');
        _updateMatchCount();
        return;
    }

    const currentView = getCurrentView();
    const targetContainer = (currentView && currentView.container) ? currentView.container : document;
    const blocks = targetContainer.querySelectorAll('.md-block:not(.phantom)');

    blocks.forEach((block, idx) => {
        if (regex.test(block.textContent)) {
            if (!_restoreMap.has(block)) _restoreMap.set(block, block.innerHTML);
            const newHTML = block.innerHTML.replace(regex, '<mark>$1</mark>');
            if (newHTML !== block.innerHTML) {
                block.innerHTML = newHTML;
                State.searchMatches.push({ blockIndex: idx, block, isPlainText: false });
            }
        }
        regex.lastIndex = 0;
    });

    if (State.searchMatches.length > 0) {
        // 選んでいるブロックから先の最初のヒットへ。いつも先頭へ戻すと、
        // ブック表示の 18 ページ目で検索しても 1 ページ目へめくられていた。
        const cur = State.vimState ? State.vimState.selectedIndex : -1;
        let first = 0;
        if (cur > 0) {
            const i = State.searchMatches.findIndex(mm => parseInt(mm.block.dataset.index, 10) >= cur);
            if (i !== -1) first = i;
        }
        State.currentMatchIndex = first;
        _settle();
    }
    _updateMatchCount();
};

window.performSearchInternal = _performSearch;

/** 枠の中のヒット。どこにあるかは枠が知っているので、番号だけを持つ。 */
function _setPageHits(count, index) {
    State.searchMatches = Array.from({ length: count }, (_, page) => ({ isCell: true, page }));
    State.currentMatchIndex = Math.max(0, Math.min(index, count - 1));
}

/** 枠の中の文書が変わって、ヒットの数が変わった。画面は動かさない。 */
window.updatePageHits = (view, count, index) => {
    if (getCurrentView() !== view || !EL.findInput.value) return;
    _setPageHits(count, index);
    _updateMatchCount();
};

// Re-apply the active search highlights after a view re-renders its DOM (e.g.
// book-mode ResizeObserver rebuilds the .pt-book-line / .md-block elements from
// source HTML, which does not contain the injected <mark> tags). Without this,
// search highlights silently vanish whenever the book layout is recomputed.
// Preserves the current match index where possible.
window.reapplyActiveSearch = () => {
    if (!EL.findInput || !EL.findInput.value) return;
    if (State.searchMatches.length === 0) return;
    const prevIndex = State.currentMatchIndex;
    // _performSearch rebuilds searchMatches and resets currentMatchIndex to 0.
    _performSearch(true);
    if (prevIndex > 0 && prevIndex < State.searchMatches.length) {
        State.currentMatchIndex = prevIndex;
        _scrollToMatch(true);
        _updateMatchCount();
    }
    // 検索し直しの _cleanupSearch が状態バーを隠す。ドックを閉じた後 (Enter で
    // 閉じるとエディタの高さが変わり、ブック表示が組み直される) は、出し直す。
    if (!isModalOpen() && State.searchMatches.length > 0) _showStatusBar();
};

window.setSearchMatchIndexByOffset = (offset) => {
    if (State.searchMatches.length === 0) return;
    const index = State.searchMatches.findIndex(m => m.start === offset);
    if (index !== -1) {
        State.currentMatchIndex = index;
        const currentView = getCurrentView();
        if (currentView && currentView.renderSearchHighlights) {
            currentView.renderSearchHighlights(State.searchMatches, State.currentMatchIndex);
        }
        _updateMatchCount();
    }
};

// ─── Navigation ───────────────────────────────────────────────────────────────

/**
 * The first match at or after the cursor, so a new search lands on the next
 * occurrence from where you are instead of jumping back to the top of the file.
 * Falls back to the first match (wrapping) when the cursor is past them all.
 */
function _matchIndexFromCursor(step = null) {
    const matches = State.searchMatches;
    if (!matches.length || matches[0].start == null) return 0;
    let sel = null;
    const view = getCurrentView();
    if (view && typeof view.getSelectionOffsets === 'function') {
        sel = view.getSelectionOffsets();
    } else {
        const { textarea } = _getActiveEditorDetails();
        if (textarea) sel = { from: textarea.selectionStart, to: textarea.selectionEnd };
    }
    if (!sel) return 0;
    if (step === 'prev') {
        // Last hit starting before the selection, wrapping to the bottom.
        const index = firstMatchAtOrAfter(matches, sel.from);
        if (index === 0) { _showToast('Wrapped to the bottom'); return matches.length - 1; }
        return index === -1 ? matches.length - 1 : index - 1;
    }
    const index = firstMatchAtOrAfter(matches, step === 'next' ? sel.to : sel.from);
    if (index === -1 && step === 'next') _showToast('Wrapped to the top');
    return index === -1 ? 0 : index;
}

// Current selection range of the active editor view (CM6), or null.
function _viewSelectionOffsets() {
    const view = getCurrentView();
    if (view && typeof view.getSelectionOffsets === 'function' && State.searchMatches[0] && State.searchMatches[0].start != null) {
        return view.getSelectionOffsets();
    }
    return null;
}

// Ctrl+K / Shift+Ctrl+K on a selection: search for the selection instead.
function _searchSelection(step) {
    const q = _newSelectionQuery();
    if (!q) return false;
    _cancelRunningSearch();
    EL.findInput.value = q;
    _performSearch(false, false, step);
    return true;
}

/**
 * ドックの Enter / Shift+Enter と ↑↓ ボタン。フォーカスはドックに置いたまま。
 * 語が変わっていれば (打ち終えてすぐの Enter) 検索し直し、同じなら次へ進む。
 * エディタの選択を新しい語として拾い直すこと (Ctrl+K の動き) はしない:
 * ドックで打った語が、前のヒットの選択に置き換わってしまうため。
 */
function _stepFromDock(dir) {
    const q = EL.findInput.value;
    if (!q) return;
    _rememberQuery(q);
    _liveLanded = false;
    _keepDockFocus = true;
    try {
        if (q !== _lastQuery || State.searchMatches.length === 0) {
            _cancelRunningSearch();
            _performSearch(true, false, dir === 'prev' ? 'prev' : null);
        } else if (dir === 'prev') {
            _findPrevMatch();
        } else {
            _findNextMatch();
        }
    } finally {
        _keepDockFocus = false;
    }
}

/**
 * ドックの Enter / Shift+Enter。ヒットへ移り、ドックを閉じて編集カーソルを
 * エディタへ渡す。検索は状態バーに残り、続きは F3 / Ctrl+K、直すのは Ctrl+F。
 *
 * 打っている間にライブ検索が見せたヒットがあれば、Enter はまずそのヒットへ行く。
 * 次へ進めてしまうと、件数に「1 / 12」と出ていたのに 2 件目へ飛ぶことになる。
 */
function _stepToEditor(dir) {
    const q = EL.findInput.value;
    if (!q) return;
    _rememberQuery(q);
    try { shortcuts.setScope('GLOBAL'); } catch (e) { /* ignore */ }
    const landed = _liveLanded;
    _liveLanded = false;
    if (q !== _lastQuery || State.searchMatches.length === 0) {
        _cancelRunningSearch();
        _performSearch(false, false, dir === 'prev' ? 'prev' : null);
    } else if (landed && dir !== 'prev') {
        _returnFocusToEditor();
    } else if (dir === 'prev') {
        _findPrevMatch();
    } else {
        _findNextMatch();
    }
    // 語が変わっていた (検索がまだ走っている) ときも閉じてよい: 結果が揃えば
    // 検索の側が状態バーを出し、フォーカスをヒットへ戻す。
    closeSearchModal();
}

function findNext() {
    if (_searchSelection('next')) return;
    _findNextMatch();
}

function _findNextMatch() {
    if (State.searchMatches.length === 0) {
        if (EL.findInput.value) _performSearch();
    } else {
        // First hit at/after the END of the current selection, so moving the
        // cursor then find-next continues from where you are.
        const sel = _viewSelectionOffsets();
        let next;
        if (sel != null) {
            next = State.searchMatches.findIndex(m => m.start >= sel.to);
            if (next === -1) { _showToast('Wrapped to the top'); next = 0; }
        } else {
            next = State.currentMatchIndex + 1;
            if (next >= State.searchMatches.length) { _showToast('Wrapped to the top'); next = 0; }
        }
        State.currentMatchIndex = next;
        _scrollToMatch();
        _updateMatchCount();
    }
}

function findPrev() {
    if (_searchSelection('prev')) return;
    _findPrevMatch();
}

function _findPrevMatch() {
    if (State.searchMatches.length === 0) {
        if (EL.findInput.value) _performSearch();
    } else {
        // Last hit that starts BEFORE the current selection start (so the current
        // match isn't re-selected).
        const sel = _viewSelectionOffsets();
        let prev;
        if (sel != null) {
            prev = -1;
            for (let i = 0; i < State.searchMatches.length; i++) {
                if (State.searchMatches[i].start < sel.from) prev = i; else break;
            }
            if (prev === -1) { _showToast('Wrapped to the bottom'); prev = State.searchMatches.length - 1; }
        } else {
            prev = State.currentMatchIndex - 1;
            if (prev < 0) { _showToast('Wrapped to the bottom'); prev = State.searchMatches.length - 1; }
        }
        State.currentMatchIndex = prev;
        _scrollToMatch();
        _updateMatchCount();
    }
}

// Replace the current match and advance — usable while the modal is closed via a
// global shortcut (mirrors how Find-Next works after the search modal closes).
function replaceNext() {
    // 置換の行が見えていないとき (ドックが閉じている・置換を開いていない) は何もしない。
    // エディタで押した Alt+Enter が、見えない置換語で本文を書き換えないように。
    if (!isModalOpen() || !_isReplaceRowShown()) return;
    if (State.searchMatches.length === 0) {
        if (EL.findInput.value) _performSearch(true);
        return;
    }
    _doReplace();
}

function _scrollToMatch(noFocus = false) {
    noFocus = noFocus || _keepDockFocus;
    const m = State.searchMatches[State.currentMatchIndex];
    if (!m) return;
    const currentView = getCurrentView();
    if (m.isCell) {
        if (currentView && typeof currentView.gotoCellMatch === 'function') currentView.gotoCellMatch(m);
        return;
    }
    if (currentView && currentView.renderSearchHighlights) {
        currentView.renderSearchHighlights(State.searchMatches, State.currentMatchIndex);
    }
    if (m.isBook) {
        // Mark the active occurrence distinctly across all book lines
        document.querySelectorAll('.pt-book-line mark.search-active').forEach(el => el.classList.remove('search-active'));
        if (m.block) m.block.querySelectorAll('mark').forEach(mk => mk.classList.add('search-active'));
        // Flip to the page containing this line
        if (currentView && typeof currentView.jumpToLine === 'function') {
            currentView.jumpToLine(m.lineIndex);
        }
        return;
    }
    if (m.isCodeMirror) {
        const currentView = getCurrentView();
        if (currentView && typeof currentView.scrollToMatch === 'function') {
            currentView.scrollToMatch(State.currentMatchIndex);
            if (!noFocus && currentView.editorView) {
                currentView.editorView.focus();
            }
        }
        return;
    }
    if (m.isPlainText) {
        const { textarea } = _getActiveEditorDetails();
        if (textarea) {
            // Place a collapsed caret (not a range) at the match so the active
            // highlight always comes from the search overlay layer — selecting the
            // range would paint the native textarea selection on top, making the
            // first hit (overlay only) and find-next/prev (overlay + selection)
            // look different.
            if (!noFocus) { textarea.focus(); textarea.setSelectionRange(m.start, m.start); }
            const lines = textarea.value.substring(0, m.start).split('\n').length;
            const lineHeight = 21;
            textarea.scrollTop = ((lines - 1) * lineHeight) - (textarea.clientHeight / 2);
        }
    } else {
        // ブック表示の Markdown: ヒットのあるページへめくる。scrollIntoView では
        // 別のページのブロックへは行けない (ページは折り畳まれて重なっている)。
        // ブロックを選ぶと、そのブロックへめくって見える位置まで送ってくれる。
        const idx = m.block && m.block.dataset ? parseInt(m.block.dataset.index, 10) : NaN;
        if (State.markdownViewMode === 'book' && currentView && typeof currentView.selectBlock === 'function' && !Number.isNaN(idx)) {
            currentView.selectBlock(idx, { reveal: 'center', focus: !noFocus });
        } else {
            m.block.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        m.block.style.border = '2px solid orange';
        setTimeout(() => { m.block.style.border = '1px solid transparent'; }, 1000);
    }
}

// ─── Toast ────────────────────────────────────────────────────────────────────

/**
 * Search's own notifications.
 *
 * This used to be a private box with its own colours and a 2-second life — two
 * notification systems in one app, and the shorter one carried the messages
 * with numbers in them. It delegates now, so there is one look and one timing
 * policy.
 */
function _showToast(message, type = 'info') {
    Toast.show(message, type);
}

// ─── Replace logic ────────────────────────────────────────────────────────────

// After a single replace, rebuild the match list and land on the *next*
// remaining occurrence (the one that took the replaced match's place), so the
// user can keep firing the replace shortcut to walk through every hit.
function _advanceAfterReplace(prevIndex) {
    setTimeout(() => {
        _performSearch(true);
        if (State.searchMatches.length > 0) {
            State.currentMatchIndex = Math.min(prevIndex, State.searchMatches.length - 1);
            _scrollToMatch(true);
            _updateMatchCount();
        }
    }, 50);
}

/**
 * カーソルが今のヒットから離れていたら (本文をクリックした後など)、カーソルから先の
 * 最初のヒットへ移る。移ったら true: 置き換えるのは、それを見てからの次の 1 回。
 */
function _goToHitAtCursor() {
    const sel = _viewSelectionOffsets();
    const hit = State.searchMatches[State.currentMatchIndex];
    if (!sel || (hit && hit.start === sel.from && hit.end === sel.to)) return false;
    const i = firstMatchAtOrAfter(State.searchMatches, sel.from);
    State.currentMatchIndex = i === -1 ? 0 : i;
    _scrollToMatch(true);
    _updateMatchCount();
    return true;
}

function _doReplace() {
    if (State.activeTabIndex < 0 || !EL.findInput.value) return;
    // まだ探していない語 (打った直後・大きなファイル) は、まずヒットを見せる。
    // 見ていない所を置き換えないため、置換は次の 1 回から。
    if (State.searchMatches.length === 0 || EL.findInput.value !== _lastQuery) {
        _cancelRunningSearch();
        _performSearch(true);
        return;
    }
    if (_goToHitAtCursor()) return;
    const match = State.searchMatches[State.currentMatchIndex];
    if (!match) return;
    const prevIndex = State.currentMatchIndex;

    // A cell-grid match has no character offsets to splice, and the Office
    // preview has nothing to write to at all. Left to fall through, it reached
    // the Markdown branch below, indexed the block list with `undefined` and
    // threw — so Replace in the CSV grid has never worked either.
    if (match.isCell) {
        const inSource = typeof getCurrentView()?.findInPage === 'function';
        _showToast(inSource ? t('To replace, switch to the source (Ctrl+Shift+E).') : t('Replace is not available here.'));
        return;
    }

    const currentView = getCurrentView();
    if (currentView && typeof currentView.isCodeMirrorMode === 'function' && currentView.isCodeMirrorMode()) {
        const r = EL.replaceInput.value;
        const isRegex = isRegexOn();
        const isCaseSensitive = isCaseOn();
        const isWord = isWordOn();
        // Replaces the hit the user is looking at, and updates the hit list
        // itself — no fresh search, which on a large file is a full scan.
        const index = currentView.replaceNext(EL.findInput.value, r, isRegex, isCaseSensitive, isWord, match);
        if (index === -1) return;
        if (State.searchMatches.length > 0) {
            // 最後のヒットの次は、飛ばしてきたものがあれば先頭から。
            if (index >= State.searchMatches.length) _showToast('Wrapped to the top');
            State.currentMatchIndex = index % State.searchMatches.length;
            _scrollToMatch(true);
        }
        _updateMatchCount();
        if (State.searchMatches.length === 0) _hideStatusBar();
        return;
    }

    if (match.isPlainText) {
        const { textarea } = _getActiveEditorDetails();
        if (!textarea) return;
        const r = EL.replaceInput.value;
        let replacement = r;
        if (isRegexOn()) {
            const finalR = r.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t');
            const flags = isCaseOn() ? '' : 'i';
            replacement = match.text.replace(new RegExp(EL.findInput.value, flags), finalR);
        }
        if (window.editorSaveHistory) window.editorSaveHistory();
        textarea.value = textarea.value.substring(0, match.start) + replacement + textarea.value.substring(match.end);
        const currentView = getCurrentView();
        if (currentView && typeof currentView.applyChanges === 'function') {
            currentView.applyChanges(textarea.value);
        } else {
            State.openFiles[State.activeTabIndex].content = textarea.value;
            State.openFiles[State.activeTabIndex].isDirty = true;
        }
        if (window.editorSaveHistory) window.editorSaveHistory();
        textarea.dispatchEvent(new Event('input'));
        _advanceAfterReplace(prevIndex);
        return;
    }

    // Markdown block replace
    const originalText = State.openFiles[State.activeTabIndex].content;
    const blocks = originalText.split(/\n\s*\n/);
    if (match.blockIndex >= blocks.length) return;
    const q = EL.findInput.value;
    const r = EL.replaceInput.value;
    const isRegex = isRegexOn();
    const flags = isCaseOn() ? '' : 'i';
    let regex = isRegex ? new RegExp(q, flags) : new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
    const finalR = isRegex ? r.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t') : r;
    blocks[match.blockIndex] = blocks[match.blockIndex].replace(regex, finalR);
    if (window.editorSaveHistory) window.editorSaveHistory();
    State.openFiles[State.activeTabIndex].content = blocks.join('\n\n');
    State.openFiles[State.activeTabIndex].isDirty = true;
    const textarea = document.querySelector('.plain-text-editor');
    if (textarea) { textarea.value = State.openFiles[State.activeTabIndex].content; textarea.dispatchEvent(new Event('input')); }
    _advanceAfterReplace(prevIndex);
}

/**
 * What the toast says after Replace All.
 *
 * Zero gets its own sentence: "Replaced 0" reads like something went wrong,
 * when the honest meaning is that nothing matched.
 */
export function _replacedMessage(count, query) {
    const q = String(query || '');
    const shown = q.length > 30 ? `${q.slice(0, 30)}…` : q;
    if (!count) return `No matches for "${shown}" — nothing replaced.`;
    return `Replaced ${count} ${count === 1 ? 'occurrence' : 'occurrences'} of "${shown}".`;
}

function _doReplaceAll() {
    if (State.activeTabIndex < 0) return;
    let content = State.openFiles[State.activeTabIndex].content;
    const q = EL.findInput.value;
    const r = EL.replaceInput.value;
    const isRegex = isRegexOn();
    const isCase = isCaseOn();
    const isWord = isWordOn();
    const flags = isCase ? 'g' : 'gi';

    const currentView = getCurrentView();
    // プレビューで見えている文字だけのつもりで、原文の項目名や id まで書き換えないように。
    if (currentView && typeof currentView.findInPage === 'function') {
        _showToast(t('To replace, switch to the source (Ctrl+Shift+E).'));
        return;
    }
    if (currentView && typeof currentView.isCodeMirrorMode === 'function' && currentView.isCodeMirrorMode()) {
        // Large files run in a worker: progress and Cancel as for a search.
        _cancelRunningSearch();
        _cleanupSearch();
        _runningOp = 'replace';
        _setSearchingStatus(0);
        _startProgress();
        currentView.replaceAll(q, r, isRegex, isCase, isWord, (n, f) => _setSearchingStatus(n, f))
            .then((n) => {
                // Cancelled or superseded: nothing was changed.
                if (n == null) return;
                _stopProgress();
                _runningOp = 'search';
                _showToast(_replacedMessage(n, q));
                _performSearch(true);
            })
            .catch((e) => {
                _stopProgress();
                _runningOp = 'search';
                _hideStatusBar();
                _updateMatchCount();
                _showToast(`Replace failed: ${e && e.message || e}`, 'error');
            });
        return;
    }

    let regex;
    if (!isRegex) {
        const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        regex = new RegExp(isWord ? `\\b${escaped}\\b` : escaped, flags);
    } else {
        regex = new RegExp(q, flags);
    }
    const finalR = isRegex ? r.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t') : r;
    if (window.editorSaveHistory) window.editorSaveHistory();
    // Count before replacing: `String.replace` does not report how many it hit,
    // and comparing before/after only answers "did anything change".
    const replaced = (content.match(regex) || []).length;
    const newContent = content.replace(regex, finalR);
    if (newContent !== content) {
        State.openFiles[State.activeTabIndex].content = newContent;
        State.openFiles[State.activeTabIndex].isDirty = true;
        const { textarea } = _getActiveEditorDetails();
        const currentView = getCurrentView();
        if (currentView && typeof currentView.render === 'function') {
            if (currentView.currentType) {
                currentView.render(newContent, State.openFiles[State.activeTabIndex], currentView.currentType);
            } else {
                currentView.render(newContent, State.openFiles[State.activeTabIndex]);
            }
        } else if (textarea) {
            textarea.value = newContent;
            textarea.dispatchEvent(new Event('input'));
        }
        if (window.editorSaveHistory) window.editorSaveHistory();
        setTimeout(_performSearch, 50);
        _showToast(_replacedMessage(replaced, q));
    } else {
        _showToast(_replacedMessage(0, q));
    }
}

// ─── Init ─────────────────────────────────────────────────────────────────────

function initSearch() {
    // ── Option button sync ──────────────────────────────────────────────────
    const _syncBtnStates = () => {
        document.getElementById('regex-toggle-btn')?.classList.toggle('active', EL.regexToggle.checked);
        document.getElementById('case-toggle-btn')?.classList.toggle('active', EL.caseToggle.checked);
        document.getElementById('word-toggle-btn')?.classList.toggle('active', document.getElementById('word-toggle')?.checked ?? false);
        _renderOptionChips();
    };

    EL.regexToggle.addEventListener('change', _syncBtnStates);
    EL.caseToggle.addEventListener('change', _syncBtnStates);
    document.getElementById('word-toggle')?.addEventListener('change', _syncBtnStates);

    // Deterministic initial state. Browsers can restore hidden-checkbox `checked`
    // across reloads (incl. dev HMR); without this the button visuals wouldn't
    // reflect it, so the toggle looked ON while behaving OFF (or vice versa).
    EL.regexToggle.checked = false;
    EL.caseToggle.checked = false;
    const _wt0 = document.getElementById('word-toggle');
    if (_wt0) _wt0.checked = false;
    _syncBtnStates();

    // ── Option buttons ──────────────────────────────────────────────────────
    document.getElementById('regex-toggle-btn')?.addEventListener('click', (e) => {
        e.preventDefault();
        EL.regexToggle.checked = !EL.regexToggle.checked;
        EL.regexToggle.dispatchEvent(new Event('change'));
        _performSearch(true);
    });
    document.getElementById('case-toggle-btn')?.addEventListener('click', (e) => {
        e.preventDefault();
        EL.caseToggle.checked = !EL.caseToggle.checked;
        EL.caseToggle.dispatchEvent(new Event('change'));
        _performSearch(true);
    });
    document.getElementById('word-toggle-btn')?.addEventListener('click', (e) => {
        e.preventDefault();
        const wt = document.getElementById('word-toggle');
        if (wt) { wt.checked = !wt.checked; wt.dispatchEvent(new Event('change')); }
        _performSearch(true);
    });

    // ── Close button ────────────────────────────────────────────────────────
    EL.closeSearchBtn?.addEventListener('click', () => {
        closeSearchModal();
    });

    // ── Toolbar launch button ────────────────────────────────────────────────
    EL.searchLaunchBtn?.addEventListener('click', toggleSearch);

    // ── Dock: prev / next, and "only in the selection" ──────────────────────
    // (No click-outside-to-close any more: the dock is not a modal, and a click
    // in the editor beside it is someone carrying on with their work.)
    document.getElementById('dock-find-prev-btn')?.addEventListener('click', () => {
        _stepFromDock('prev');
        EL.findInput.focus();
    });
    document.getElementById('dock-find-next-btn')?.addEventListener('click', () => {
        _stepFromDock('next');
        EL.findInput.focus();
    });
    document.getElementById('in-selection-btn')?.addEventListener('click', (e) => {
        e.preventDefault();
        _toggleInSelection();
        EL.findInput.focus();
    });

    // ── Live search on typing ────────────────────────────────────────────────
    // Above this size, don't search on every keystroke (it makes typing lag) —
    // the user searches explicitly with Enter instead.
    const LIVE_SEARCH_MAX = 200 * 1024;
    const _isLargeFile = () => {
        const f = State.openFiles[State.activeTabIndex];
        return !!(f && typeof f.content === 'string' && f.content.length > LIVE_SEARCH_MAX);
    };
    let _debounce;
    EL.findInput.addEventListener('input', () => {
        clearTimeout(_debounce);
        // 打ち直したら、履歴を辿るのはやめる (↑ はまた最新から)。
        if (_historyIndex !== -1) _historyIndex = -1;
        if (_isLargeFile()) {
            // Large file: skip live search; hint that Enter runs it.
            const countEl = document.getElementById('search-match-count');
            if (countEl) countEl.textContent = EL.findInput.value ? 'Press Enter to search' : '';
            return;
        }
        _debounce = setTimeout(() => {
            // 同じ語ですでにヒットが出ているなら、検索し直さない (位置が飛ぶため)。
            if (EL.findInput.value === _lastQuery && State.searchMatches.length) return;
            if (isModalOpen()) { _liveLanded = true; _performSearch(true); }
        }, 200);
    });

    // ── Regex sample picker (button click + Alt+T shortcut) ────────────────
    // The library itself lives in RegexPresets.js (user-editable, in Settings),
    // and the panel that shows it in RegexPicker.js. Both used to be a single
    // flat array rendered into a context menu taller than the window.
    const _applyPreset = (pattern) => {
        EL.regexToggle.checked = true;
        EL.regexToggle.dispatchEvent(new Event('change'));
        EL.findInput.value = pattern;
        EL.findInput.focus();
        _performSearch(true);
    };

    // テンプレートの行はメニューの中にあり、メニューを閉じると消える。
    // ピッカーは常に「オプション」ボタンに寄せて開く。
    const _showRegexPresets = () => {
        _closeOptsMenu();
        const anchor = document.getElementById('search-opts-btn');
        if (anchor) showRegexPicker(anchor, _applyPreset);
    };

    document.getElementById('regex-preset-btn')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        _showRegexPresets();
    });

    // ── Replace buttons ───────────────────────────────────────────────────────
    // ドックは開いたまま: 続けて置換できるように。
    EL.replaceBtn.onclick   = () => { _doReplace(); EL.replaceInput.focus(); };
    EL.replaceAllBtn.onclick = () => { _doReplaceAll(); EL.replaceInput.focus(); };

    // ── Prev / Next buttons (in status bar) ───────────────────────────────────
    EL.findPrevBtn?.addEventListener('click', () => findPrev());
    EL.findNextBtn?.addEventListener('click', () => findNext());

    // ── Status bar buttons ────────────────────────────────────────────────────
    document.getElementById('search-status-reopen-btn')?.addEventListener('click', () => {
        openSearchModal(false);
    });
    document.getElementById('search-status-clear-btn')?.addEventListener('click', () => {
        _cancelRunningSearch();
        _cleanupSearch();
        if (_selRange) { _selRange = null; _syncInSelectionButton(); }
    });
    document.getElementById('search-cancel-btn')?.addEventListener('click', () => {
        const op = _runningOp;
        if (_cancelRunningSearch()) {
            _cleanupSearch();
            _runningOp = 'search';
            _showToast(op === 'replace' ? 'Replace cancelled — nothing was replaced.' : 'Search cancelled');
        }
    });

    // ── onchange: re-search (noFocus=true to keep modal focus) ───────────────
    EL.regexToggle.onchange = () => { State.searchMatches = []; _performSearch(true); };
    EL.caseToggle.onchange  = () => { State.searchMatches = []; _performSearch(true); };
    document.getElementById('word-toggle')?.addEventListener('change', () => { State.searchMatches = []; _performSearch(true); });

    // ── Clipboard support (Tauri) ─────────────────────────────────────────────
    EL.searchPanel.addEventListener('keydown', async (e) => {
        if (e.ctrlKey || e.metaKey) {
            const isInput = e.target.tagName === 'INPUT';
            if (e.key === 'c' && isInput) {
                const { selectionStart: s, selectionEnd: end, value } = e.target;
                if (s !== end) await writeText(value.substring(s, end));
                e.stopPropagation(); return;
            }
            if (e.key === 'v' && isInput) {
                e.preventDefault(); e.stopPropagation();
                try {
                    // 1 行の入力欄なので、改行は空白にする。
                    const text = ((await readText()) || '').replace(/\r?\n/g, ' ');
                    if (text) _insertUndoable(e.target, text);
                } catch (err) { console.warn('Search: paste failed', err); }
                return;
            }
            if (e.key === 'x' && isInput) {
                e.preventDefault(); e.stopPropagation();
                const { selectionStart: s, selectionEnd: end, value } = e.target;
                if (s !== end) {
                    await writeText(value.substring(s, end));
                    _insertUndoable(e.target, '');
                }
                return;
            }
        }
    });

    // ── Unified search-panel key handler ─────────────────────────────────────
    // ShortcutManager yields when scope=SEARCH, so all search-specific keys
    // are handled here exclusively. This avoids capture-phase conflicts.
    const _toggleOpt = (checkbox) => {
        checkbox.checked = !checkbox.checked;
        checkbox.dispatchEvent(new Event('change'));
    };

    const _toggleReplaceRow = () => {
        const rr = document.getElementById('search-replace-row');
        const mb = document.getElementById('replace-mode-toggle-btn');
        if (!rr) return;
        const showing = rr.style.display !== 'none';
        rr.style.display = showing ? 'none' : 'flex';
        mb?.classList.toggle('active', !showing);
        // 探す語がまだなければ、先に検索欄へ。
        const next = !showing && EL.findInput.value ? EL.replaceInput : EL.findInput;
        setTimeout(() => next.focus(), 0);
    };

    // Called by both findInput and replaceInput keydown listeners
    function _handleSearchPanelKey(e) {
        const isReplace = e.target === EL.replaceInput;
        const alt  = e.altKey;
        const ctrl = e.ctrlKey || e.metaKey;
        const shift = e.shiftKey;
        const k = e.key;

        // 置換の行が隠れている間は、置換のキー (Alt+Enter / Alt+A) を効かせない。
        // 見えていない置換語で書き換えてしまう誤操作になるため。
        const replaceShown = _isReplaceRowShown();

        // ── Alt+Enter → Replace current match (separate from plain Enter to
        //    avoid accidental replacement) ──
        if (k === 'Enter' && alt && !ctrl && !shift) {
            e.preventDefault();
            if (!replaceShown) return;
            // The dock stays open, so the next Alt+Enter replaces the next hit.
            _doReplace();
            return;
        }

        // ── Alt shortcuts (option toggles / actions) ──
        if (alt && !ctrl && !shift) {
            switch (k.toLowerCase()) {
                case 'e': e.preventDefault(); _toggleOpt(EL.regexToggle); return;
                case 'c': e.preventDefault(); _toggleOpt(EL.caseToggle); return;
                case 'w': e.preventDefault(); { const wt = document.getElementById('word-toggle'); if (wt) _toggleOpt(wt); } return;
                case 'p': e.preventDefault(); _toggleReplaceRow(); return;
                case 'b': e.preventDefault(); _toggleSheetScope(); return;
                case 'l': e.preventDefault(); _toggleInSelection(); return;
                case 'o': e.preventDefault(); _isOptsMenuOpen() ? _closeOptsMenu(true) : _openOptsMenu(true); return;
                case 'a': e.preventDefault(); if (replaceShown) _doReplaceAll(); return;
                case 't': {
                    e.preventDefault();
                    _showRegexPresets();
                    return;
                }
            }
        }

        // ── Tab navigation between find and replace ──
        if (k === 'Tab' && !ctrl && !alt) {
            const rr = document.getElementById('search-replace-row');
            if (rr && rr.style.display !== 'none') {
                e.preventDefault();
                if (shift) { EL.findInput.focus(); }
                else       { isReplace ? EL.findInput.focus() : EL.replaceInput.focus(); }
            }
            return;
        }

        // ── ↑ / ↓ in the find box → earlier / later queries ──
        if (!isReplace && !ctrl && !alt && !shift && (k === 'ArrowUp' || k === 'ArrowDown')) {
            e.preventDefault();
            _stepHistory(k === 'ArrowUp' ? 1 : -1);
            return;
        }

        // ── 置換の行が出ているときの Enter: ドックを閉じない ──
        // 検索欄では探すだけ (次 / 前のヒットへ)、置換欄では今のヒットを
        // 1 つ置き換えて次へ。閉じると、1 件ごとに開き直すことになる。
        if (k === 'Enter' && !ctrl && !alt && replaceShown) {
            e.preventDefault();
            clearTimeout(_debounce);
            if (isReplace && !shift) { _doReplace(); return; }
            // 打っている間に見せたヒットには、最初の Enter では留まる (_stepToEditor と同じ)。
            if (_liveLanded && !shift && EL.findInput.value === _lastQuery) { _liveLanded = false; return; }
            _stepFromDock(shift ? 'prev' : 'next');
            return;
        }

        // ── Enter / Shift+Enter → go to the hit, cursor into the editor ──
        // (F3 / Ctrl+K carry on, Ctrl+F comes back here.)
        if (k === 'Enter' && !ctrl && !alt) {
            e.preventDefault();
            clearTimeout(_debounce);
            _stepToEditor(shift ? 'prev' : 'next');
            return;
        }

        // ── Escape ──
        if (k === 'Escape' && !ctrl && !alt && !shift) {
            e.preventDefault();
            // First Esc closes the dock and puts the cursor at the hit (the
            // search stays active, shown in the status bar); a second Esc
            // dismisses the search entirely — term included, so find-next
            // won't resurrect it.
            if (isModalOpen()) { closeSearchModal(); } else { _clearSearchState(); }
            return;
        }
    }

    // Wire the key handler to both inputs
    EL.findInput.addEventListener('keydown', _handleSearchPanelKey);
    EL.replaceInput.addEventListener('keydown', _handleSearchPanelKey);

    document.getElementById('sheet-scope-btn')?.addEventListener('click', () => {
        _toggleSheetScope();
        EL.findInput.focus();
    });

    // ── ドックを閉じた後の Esc: 検索を解除する ──────────────────────────────
    // 状態バーが出ている (ドックは閉じている) とき、本文で Esc を押せば
    // ハイライトと検索語を消す。Esc を自分で使う所では何もしない:
    // Vim (コードエディタの Vim、ブロック表示の挿入モード)、Markdown の
    // ブロック編集、ダイアログ・メニュー・ピッカー。
    // capture で見るのは、CodeMirror が Esc で選択を畳む (preventDefault する)
    // より先に判断するため。伝播は止めないので、選択を畳む動きもそのまま残る。
    window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
        if (isModalOpen() || !EL.searchStatusBar || EL.searchStatusBar.style.display === 'none') return;
        const a = document.activeElement;
        const inEditor = !a || a === document.body || !!a.closest('.editor-pane');
        if (!inEditor) return;
        if (a && a.closest && a.closest('.block-cm, [role="dialog"], .modal-overlay')) return;
        if (document.querySelector('.regex-picker')) return;
        const menu = document.getElementById('context-menu');
        if (menu && menu.style.display !== 'none') return;
        if (State.vimState && State.vimState.mode === 'insert') return;
        const view = getCurrentView();
        if (view && view.vimEnabled && a && a.closest && a.closest('.cm-editor')) return;
        _clearSearchState();
    }, true);

    // ── Alt だけを押して離すと、オプションのメニューを開閉する ─────────────────
    // 間に他のキーを押した (Alt+E など)・マウスを押した・ウィンドウを離れた
    // (Alt+Tab) ときは数えない。ドックの中にフォーカスがあるときだけ。
    let _altAlone = false;
    EL.searchPanel.addEventListener('keydown', (e) => {
        _altAlone = e.key === 'Alt' && !e.ctrlKey && !e.shiftKey && !e.metaKey && !e.repeat;
    }, true);
    EL.searchPanel.addEventListener('keyup', (e) => {
        if (e.key !== 'Alt' || !_altAlone) { _altAlone = false; return; }
        _altAlone = false;
        e.preventDefault();
        _isOptsMenuOpen() ? _closeOptsMenu(true) : _openOptsMenu(true);
    }, true);
    EL.searchPanel.addEventListener('mousedown', () => { _altAlone = false; }, true);
    window.addEventListener('blur', () => { _altAlone = false; });

    // ── Options menu and chips ───────────────────────────────────────────────
    const optsBtn = document.getElementById('search-opts-btn');
    const optsMenu = document.getElementById('search-opts-menu');
    optsBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        // キーボード (Enter / Space) で開いたときだけ、行へフォーカスを移す。
        _isOptsMenuOpen() ? _closeOptsMenu() : _openOptsMenu(e.detail === 0);
    });
    // メニューの外を押したら閉じる。行を押しても閉じない (続けて切り替えられるように)。
    document.addEventListener('mousedown', (e) => {
        if (!_isOptsMenuOpen()) return;
        if (optsMenu.contains(e.target) || optsBtn.contains(e.target)) return;
        _closeOptsMenu();
    }, true);
    optsMenu?.addEventListener('keydown', (e) => {
        const items = _visibleMenuItems();
        const i = items.indexOf(document.activeElement);
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); _closeOptsMenu(true); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const step = e.key === 'ArrowDown' ? 1 : -1;
            items[(i + step + items.length) % items.length]?.focus();
            return;
        }
        if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); return; }
        if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); return; }
        if (e.key === 'Tab') { _closeOptsMenu(); return; }
        // Alt のキーは、メニューの中でも検索欄と同じに効かせる。
        if (e.altKey && !e.ctrlKey && !e.metaKey) _handleSearchPanelKey(e);
    });
    // 札を押すと、そのオプションを切る。
    document.getElementById('search-opt-chips')?.addEventListener('click', (e) => {
        const chip = e.target.closest('.search-opt-chip');
        if (!chip) return;
        e.preventDefault();
        const id = chip.dataset.option;
        if (id === 'in-selection-btn') _toggleInSelection();
        else if (id === 'sheet-scope-btn') _toggleSheetScope();
        else document.getElementById(id)?.click();
        EL.findInput.focus();
    });

    // ── Replace mode toggle button ────────────────────────────────────────────
    document.getElementById('replace-mode-toggle-btn')?.addEventListener('click', () => {
        _toggleReplaceRow();
    });
}

export { initSearch, toggleSearch, findNext, findPrev, replaceNext };
