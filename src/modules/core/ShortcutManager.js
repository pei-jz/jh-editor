import { State } from './Store.js';
import { SHORTCUTS } from './ShortcutDefinitions.js';
import { formatBinding, AI_COMMAND_IDS } from './CommandRegistry.js';
import { aiEnabled } from '../utils/AiPrefs.js';

/**
 * Physical keys that can carry a backslash, and the characters they may report.
 * A JIS keyboard puts it on ¥ (IntlYen) or ろ (IntlRo) and reports '¥' or '_'
 * rather than a backslash, so the code alone is not enough and the key alone is
 * not enough — both have to agree.
 */
const BACKSLASH_CODES = ['Backslash', 'IntlYen', 'IntlRo'];
const BACKSLASH_CHARS = ['\\', '|', '¥', '｜', '_', 'unidentified', 'process'];

/**
 * Keys a list of files in the editor (`data-shortcut-keys="files"`) answers
 * itself: clipboard, select all, new file / folder, rename and delete.
 */
export function isFileListKey(key, e) {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = String(key).toLowerCase();
    if (e.altKey) return false;
    if (ctrl) return ['c', 'x', 'v', 'a', 'n'].includes(k);
    return k === 'delete' || k === 'f2';
}

export class ShortcutManager {
    constructor() {
        this.shortcuts = [];
        this.currentScope = 'GLOBAL';
        this.scopes = Object.keys(SHORTCUTS);

        this.loadShortcuts();
        this.setupListeners();
    }

    /**
     * Load shortcuts, merging defaults with user overrides from localStorage
     */
    loadShortcuts() {
        const defaults = [];
        Object.entries(SHORTCUTS).forEach(([scope, list]) => {
            list.forEach((s, index) => {
                defaults.push({
                    ...s,
                    scope,
                    // Unique ID based on scope and command. 
                    // Note: If multiple shortcuts exist for same command in same scope, index is needed.
                    id: `${scope}:${s.cmd}:${index}`
                });
            });
        });

        const overrides = JSON.parse(localStorage.getItem('user_shortcuts') || '{}');

        this.shortcuts = defaults.map(s => {
            if (overrides[s.id]) {
                return { ...s, ...overrides[s.id] };
            }
            return s;
        });
    }

    /**
     * Update a specific shortcut mapping and persist it
     */
    updateShortcut(id, newMapping) {
        // newMapping: { key, ctrl, shift, alt }
        const overrides = JSON.parse(localStorage.getItem('user_shortcuts') || '{}');
        overrides[id] = newMapping;
        localStorage.setItem('user_shortcuts', JSON.stringify(overrides));
        this.loadShortcuts();

        // Notify UI that shortcuts changed
        window.dispatchEvent(new CustomEvent('shortcutsChanged'));
    }

    /**
     * Restore all shortcuts to their original definitions
     */
    resetToDefaults() {
        localStorage.removeItem('user_shortcuts');
        this.loadShortcuts();
        window.dispatchEvent(new CustomEvent('shortcutsChanged'));
    }

    /**
     * The key that runs a global command right now, as a person reads it. Reads
     * the merged list, so a hint shown on screen follows a rebinding made in
     * Settings. '' when nothing is bound.
     */
    bindingFor(cmd) {
        const match = this.shortcuts.find(s => s.cmd === cmd && s.scope === 'GLOBAL' && s.key);
        return match ? formatBinding(match) : '';
    }

    register(shortcut) {
        // Runtime registration (e.g. by modules/plugins)
        if (!shortcut.scope) shortcut.scope = 'GLOBAL';

        let found = false;
        this.shortcuts.forEach(existing => {
            if (existing.cmd === shortcut.cmd && existing.scope === shortcut.scope) {
                existing.action = shortcut.action;
                if (shortcut.description) existing.description = shortcut.description;
                found = true;
            }
        });

        if (!found) {
            this.shortcuts.push(shortcut);
        }
    }

    unregisterScope(scope) {
        this.shortcuts = this.shortcuts.filter(s => s.scope !== scope);
    }

    setScope(scope) {
        if (this.scopes.includes(scope)) {
            this.currentScope = scope;
        }
    }

    /**
     * Which shortcut scope does focusing/clicking `target` imply?
     *
     * Pure: it reads the DOM ancestry of `target` plus the current scope, and
     * returns the scope to switch to — or `null` meaning "leave it alone",
     * which some contexts deliberately require.
     *
     * @param {Element} target
     * @returns {string|null}
     */
    resolveScope(target) {
        if (!target || typeof target.closest !== 'function') return null;
        // A target that left the document during its own mousedown (the CSV
        // grid redraws the clicked cell) matches no area below and would fall
        // through to GLOBAL, undoing the scope its focus change just set.
        if (target.isConnected === false) return null;

        // The virtualized explorer renders rows inside #file-list (older markup
        // used #explorer-list-container, kept for safety). Without this the
        // scope fell back to GLOBAL while the explorer had focus and F2 hit
        // GLOBAL's md-block:edit instead of EXPLORER's explorer:rename.
        if (target.closest('#file-list') || target.closest('#explorer-list-container') || target.closest('#explorer-files-panel')) return 'EXPLORER';

        // The row-number strip is a SIBLING of the scrolling grid, not a child,
        // so it must be matched explicitly — otherwise clicking a row number
        // dropped the scope to GLOBAL and killed the CSV keyboard nav
        // (Shift+Arrow range selection).
        if (target.closest('.csv-grid-virtual-container') || target.closest('.csv-row-strip')) {
            return (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') ? 'CSV_EDIT' : 'CSV';
        }

        if (target.closest('.md-block')) {
            // In-place table cell: nothing of the block's own keys applies.
            if (target.closest('.md-cell-editing')) return 'GLOBAL';
            if (target.tagName === 'TEXTAREA' || target.isContentEditable) {
                // Block editor: keep the MARKDOWN scope so Ctrl+Enter
                // (save), Escape (cancel) and the formatting shortcuts fire.
                // They are all Ctrl/Escape combos, so typing is unaffected.
                if (this.currentScope === 'MARKDOWN') return null;
                return 'EDITOR';
            }
            return 'MARKDOWN_BLOCK';
        }

        if (target.closest('.plain-text-editor') || target.closest('.block-editor')) {
            if (this.currentScope === 'AI_REVIEW'
                || this.currentScope === 'MARKDOWN') return null;
            return 'EDITOR';
        }

        if (target.closest('#search-panel')) return 'SEARCH';
        if (target.closest('.ai-review-overlay')) return 'AI_REVIEW';
        if (target.closest('.node-source-editor') || target.closest('.structure-editor')) return 'STRUCTURE_EDIT';

        // Main CodeMirror 6 editor. `.plain-text-editor` above is a leftover
        // from the pre-CM6 <textarea> editor and no longer matches anything,
        // which left EDITOR scope unreachable — so Ctrl+Tab / F12 / Ctrl+\
        // silently did nothing while editing.
        if (target.closest('.cm-editor-wrapper')) return 'EDITOR';

        // An AI review owns the keyboard until it is dismissed.
        return this.currentScope === 'AI_REVIEW' ? null : 'GLOBAL';
    }

    setupListeners() {
        window.addEventListener('keydown', (e) => {
            this.handleKeyDown(e);
        }, true);

        // Auto-scope detection based on focus. The DECISION lives in
        // resolveScope() (pure, unit-testable); this only applies it.
        const updateScope = (e) => {
            const target = e.target;
            if (!target) return;
            const scope = this.resolveScope(target);
            if (scope) this.setScope(scope);
        };

        document.addEventListener('focusin', updateScope);
        document.addEventListener('mousedown', updateScope);
    }

    /** Would this key run something? Asked before disturbing what has focus. */
    isBound({ key, ctrl = false, shift = false, alt = false, code = '' }, scope = this.currentScope) {
        const k = String(key || '').toLowerCase();
        const backslash = k === '\\' || (BACKSLASH_CODES.includes(code) && BACKSLASH_CHARS.includes(k));
        return this.shortcuts.some(s => s.key
            && (s.key === '\\' ? backslash : s.key.toLowerCase() === k)
            && !!s.ctrl === !!ctrl && !!s.shift === !!shift && !!s.alt === !!alt
            && (s.scope === 'GLOBAL' || s.scope === scope));
    }

    handleKeyDown(e) {
        // WebView2 on some Windows / Japanese-layout environments reports
        // e.key === 'Unidentified' (or 'Process' while an IME is composing) for
        // the function keys (F1–F12), which made every F-key shortcut dead
        // (F2 rename / F2 edit block) while letters, Enter and arrows kept
        // working. Fall back to e.code (physical key, layout-independent) and
        // then e.keyCode (legacy but reliable in WebView2) for the function
        // keys only.
        let key = e.key;
        if (!key || key === 'Unidentified' || key === 'Process') {
            if (e.code && /^F\d{1,2}$/.test(e.code)) {
                key = e.code;
            } else if (e.keyCode >= 112 && e.keyCode <= 123) {
                // F1=112 … F12=123
                key = 'F' + (e.keyCode - 111);
            }
        }
        if (!key) return;

        // Skip if recording a new shortcut in settings
        if (window._isRecordingShortcut) return;

        // A themed modal dialog (Dialog.js) owns the keyboard while it is open.
        // It cannot stop this listener by itself: this one is on WINDOW in the
        // capture phase and registers at module load, so it always runs first —
        // Escape would close the dialog AND a tab behind it.
        if (document.querySelector('.app-dialog-overlay')) return;

        // Inline rename input (explorer F2) owns Enter/Escape/typing itself:
        // Enter must COMMIT the rename, not match explorer:nav (which would
        // open the file) or any GLOBAL shortcut. Let the keydown reach the
        // input by returning without preventDefault/stopPropagation.
        if (e.target && e.target.classList && e.target.classList.contains('rename-input')) return;

        // A popup that reads its own keys (the workspace menu: arrows, Enter,
        // Escape, Delete) marks itself `data-shortcut-keys="own"`. Without
        // this, focus in the explorer's menu matched explorer:nav and the
        // arrows walked the file tree behind it instead.
        if (e.target && typeof e.target.closest === 'function'
            && e.target.closest('[data-shortcut-keys="own"]')) return;
        // A surface that gives Alt+arrows a meaning of its own (the comparison
        // and merge editors: next change, take this side) marks itself
        // `data-shortcut-keys="alt-arrows"`, and keeps those keys from the tab
        // history and anything else bound to them. Every other key still works.
        if (e.altKey && !e.ctrlKey && !e.metaKey && /^Arrow/.test(key)
            && e.target && typeof e.target.closest === 'function'
            && e.target.closest('[data-shortcut-keys="alt-arrows"]')) return;
        // A list of files in the editor (the folder list) takes the file
        // manager's keys for itself: Ctrl+C/X/V copy files rather than text,
        // Delete, F2 and Ctrl+N act on the folder shown. Everything else
        // (Ctrl+W, Ctrl+Tab, Alt+arrows) still reaches the app.
        if (e.target && typeof e.target.closest === 'function'
            && e.target.closest('[data-shortcut-keys="files"]')
            && isFileListKey(key, e)) return;

        // When focus is inside the search panel, let the modal handle all keys itself.
        // Only allow Ctrl+F / Ctrl+H through (to re-open or toggle the modal).
        if (this.currentScope === 'SEARCH') {
            const ctrl = e.ctrlKey || e.metaKey;
            const k = key.toLowerCase();
            if (ctrl && (k === 'f' || k === 'h')) {
                // fall through — App.js handles app:search / open with replace
            } else {
                return;
            }
        }

        const ctrl = e.ctrlKey || e.metaKey;
        const shift = e.shiftKey;
        const alt = e.altKey;
        const eventKey = key.toLowerCase();

        // The backslash lives on a different physical key per layout, and a JIS
        // keyboard reports the ￥/ろ keys as '¥' or '_' rather than '\'. Match
        // e.code as well so Ctrl+\ (split editor) works on every layout — the
        // same layout-independence the F-key fallback above provides.
        // The character still has to BE a backslash-ish one. Trusting e.code on
        // its own fired the split on any key at those physical positions, which
        // on a JIS layout dropped the editor into a split nobody asked for — and
        // the session then restored that split on every launch.
        const isBackslashKey = eventKey === '\\'
            || (BACKSLASH_CODES.includes(e.code) && BACKSLASH_CHARS.includes(eventKey));

        const matches = this.shortcuts.filter(s => {
            if (!s.key) return false;
            const shortcutKey = s.key.toLowerCase();
            const keyMatches = shortcutKey === '\\' ? isBackslashKey : eventKey === shortcutKey;
            return keyMatches &&
                !!s.ctrl === ctrl &&
                !!s.shift === shift &&
                !!s.alt === alt &&
                (s.scope === 'GLOBAL' || s.scope === this.currentScope);
        });

        const match = matches.find(s => s.scope === this.currentScope) || matches.find(s => s.scope === 'GLOBAL');

        // AI off: an AI key is not this app's key. It is left to whatever
        // else wants it (Ctrl+Space to the editor) instead of opening an AI
        // prompt for someone who never turned AI on (utils/AiPrefs.js).
        if (match && AI_COMMAND_IDS.has(match.cmd) && !aiEnabled()) return;

        if (match) {
            // A markdown table cell being edited in place is a text field.
            const editingCell = e.target && typeof e.target.closest === 'function'
                ? e.target.closest('.md-cell-editing') : null;
            if (editingCell) {
                // Its own text: clipboard and undo stay native, plain keys type.
                if (['app:copy', 'app:cut', 'app:paste', 'app:undo', 'app:redo'].includes(match.cmd)) return;
                if (!ctrl && !alt && !/^f\d{1,2}$/.test(eventKey)) return;
                // Anything else (Ctrl+S, Ctrl+Tab, F2) acts on the document, and
                // has to see the edit. Blurring commits it.
                editingCell.blur();
            }
            // Special case: Allow native clipboard behavior for normal inputs
            // so that 'paste' events (with image data) can fire.
            if (match.cmd === 'app:copy' || match.cmd === 'app:paste' || match.cmd === 'app:cut') {
                const target = e.target;
                if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') && !target.classList.contains('plain-text-editor')) {
                    return; // Let browser handle it naturally
                }
                // The markdown block editor (CodeMirror in the edit modal) is a
                // contenteditable, not a TEXTAREA, so it used to fall through to
                // app:paste — and that is MarkdownView.paste(), which pastes into
                // the DOCUMENT behind the modal as blocks rather than into the
                // editor. Copy read window.getSelection(), which CodeMirror only
                // partly keeps in the DOM. CodeMirror handles the native
                // copy/cut/paste events itself (and the image paste handler
                // hangs off the same paste event), so let the key through.
                if (target && typeof target.closest === 'function' && target.closest('.block-editor')) {
                    return;
                }
            }
            // Undo/redo belong to the focused editor whenever that editor keeps
            // its own history: the CSV cell overlay (<textarea>, native undo)
            // and the markdown block editor (CodeMirror's historyKeymap).
            // Routing them to app:undo instead rolled back the DOCUMENT under
            // the cursor — or, with no view.undo(), did nothing at all.
            if (match.cmd === 'app:undo' || match.cmd === 'app:redo') {
                const target = e.target;
                const isTextField = target
                    && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');
                if (this.currentScope === 'CSV_EDIT' && isTextField) return;
                if (target && typeof target.closest === 'function'
                    && target.closest('.block-editor')) return;
            }

            if (typeof match.action === 'function') {
                if (e.repeat && match.cmd === 'app:toggle-view-mode') return;
                e.preventDefault();
                e.stopPropagation();
                // stopPropagation() cannot stop other capture listeners on
                // window, which run for this same event. They read this.
                e.__shortcutHandled = true;
                match.action(e);
            } else if (match.cmd) {
                if (e.repeat && match.cmd === 'app:toggle-view-mode') return;
                e.preventDefault();
                e.stopPropagation();
                e.__shortcutHandled = true;
                window.dispatchEvent(new CustomEvent('shortcutTriggered', {
                    detail: { command: match.cmd, originalEvent: e }
                }));
            }
        }
    }
}

export const shortcuts = new ShortcutManager();
