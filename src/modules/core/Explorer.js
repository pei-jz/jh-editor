import { EL } from './Constants.js';
import { t } from '../utils/I18n.js';
import { State } from './Store.js';
import { allOpenFiles } from './Panes.js';
import { iconEl, iconForFile, setIcon } from '../ui/Icons.js';
import * as FS from '../utils/FileSystem.js';
import { VirtualScroll } from '../utils/VirtualScroll.js';
import { explorerListsFolders, explorerOpensOn, explorerShowsExternal, setExplorerShowsExternal, SHOW_EXTERNAL_KEY } from '../utils/ExplorerPrefs.js';
import { externalKind, opensWithDefaultApp } from '../utils/ExternalFiles.js';
import { ContextMenu } from '../ui/ContextMenu.js';
import { GrepModal } from '../ui/GrepModal.js';
import { showCustomInput, showCustomConfirm, showNewFileModal } from '../ui/Modal.js';
import { shortcuts } from './ShortcutManager.js';
import { SHORTCUTS } from './ShortcutDefinitions.js';
import { save } from '@tauri-apps/plugin-dialog';
import { showAlert, showDialog } from '../ui/Dialog.js';
import { invoke } from '@tauri-apps/api/core';
import { isExternalFileDrag, resolveDroppedPaths } from '../utils/DroppedFiles.js';
import { escapeHtml } from '../utils/SanitizeHtml.js';
import { nativeDragAvailable, startNativeDrag } from '../utils/NativeDrag.js';
import { typeAheadIndex } from '../utils/ExplorerTree.js';

let openFileCallback = null;
// { type: 'copy' | 'cut', paths, seq }. `seq` is the OS clipboard's change
// counter right after we put the same files there: if it has moved on by the
// time of a paste, something newer was copied (in Explorer, say) and that wins.
let clipboardAction = null;
// Rows being dragged out of this explorer. dataTransfer cannot be read during
// dragover, and dragover is where a drop onto the dragged folder itself has to
// be refused.
let dragPaths = null;
// True while those rows are in an OS drag rather than the browser's.
let nativeDragRunning = false;
// Folder the tree is narrowed to, inside the workspace. Null shows all of it.
let viewRoot = null;

// Virtual Explorer Instance
let vExplorer = null;

/**
 * May the tree put focus back on one of its rows?
 *
 * Yes when focus is already inside it, or has fallen to <body> (which is
 * where a re-render leaves it once the focused row is detached). No when it
 * is anywhere else: the user is typing in the editor, a dialog, the terminal.
 */
export function focusIsFree(container, doc = document) {
    const active = doc.activeElement;
    if (!active || active === doc.body || active === doc.documentElement) return true;
    return !!container && container.contains(active);
}

class VirtualExplorer {
    constructor(container) {
        this.container = container;
        this.flatItems = [];
        this.dirCache = new Map(); // path -> entries[]
        this.selectedPaths = new Set();
        // Where a Shift+click / Shift+arrow range starts. A path rather than an
        // index: opening a folder shifts every index below it.
        this.anchorPath = null;
        // Folder a drag is currently over, drawn as the drop target.
        this.dropTargetDir = null;
        this.rowHeight = 26; // px
        this.gitStatus = { staged: new Set(), modified: new Set(), untracked: new Set() };

        this._onGitStatus = (e) => {
            if (!State.currentDir) return; // Guard against null currentDir when workspace is not open
            const status = e.detail;
            // git reports an untracked directory with a trailing slash ("docs/");
            // strip it so the directory's own tree item matches by path.
            const norm = (f) => {
                let p = FS.joinPath(State.currentDir, f);
                if (p.endsWith('/')) p = p.slice(0, -1);
                return p;
            };
            this.gitStatus.staged = new Set((status.staged || []).map(norm));
            this.gitStatus.modified = new Set((status.modified || []).map(norm));
            this.gitStatus.untracked = new Set((status.untracked || []).map(norm));

            // Propagate CHANGES (staged/modified) up to parent folders so a
            // collapsed folder shows it contains edits.
            const addParents = (fileSet, folderSet) => {
                fileSet.forEach(filePath => {
                    let p = FS.getParentDir(filePath);
                    while (p && p.length >= State.currentDir.length) {
                        folderSet.add(p);
                        p = FS.getParentDir(p);
                    }
                });
            };

            this.gitStatus.folderStaged = new Set();
            this.gitStatus.folderModified = new Set();
            // Untracked is intentionally NOT propagated to parents: a tracked
            // folder must not look "new" (green U) just because it holds a
            // nested untracked file. Only a folder git itself reports as
            // untracked is coloured (matched directly via the untracked set).
            this.gitStatus.folderUntracked = new Set();

            addParents(this.gitStatus.staged, this.gitStatus.folderStaged);
            addParents(this.gitStatus.modified, this.gitStatus.folderModified);

            this.scroller.onScroll(); // Force re-render
        };
        window.addEventListener('git-status-updated', this._onGitStatus);

        this.focusedIndex = -1;

        // Ensure container is scrollable and relative
        this.container.style.position = 'relative';
        this.container.style.overflowY = 'auto'; // VirtualScroll handles this scroll
        this.container.style.overflowX = 'hidden';
        this.container.tabIndex = 0; // Make container focusable
        this.container.style.outline = 'none';

        // Content Host (Height Spacer)
        this.contentHost = document.createElement('div');
        this.contentHost.className = 'virtual-explorer-host';
        this.contentHost.style.position = 'relative';
        this.contentHost.style.minHeight = '100%';
        this.container.innerHTML = '';
        this.container.appendChild(this.contentHost);

        this.scroller = new VirtualScroll(this.container, 0, this.rowHeight, this.render.bind(this));

        this._bindNamePeek();

        // Key Navigation
        this._onKeyDown = this.handleKeyDown.bind(this);
        this.container.addEventListener('keydown', this._onKeyDown);

        // Focus Logic
        this.container.addEventListener('focus', () => {
            const header = document.getElementById('explorer-header');
            if (header) header.classList.add('active');
            // Clear Editor Headers
            document.querySelectorAll('#editor-container .pane-header').forEach(h => h.classList.remove('active'));
        });
        this.container.addEventListener('blur', () => {
            const header = document.getElementById('explorer-header');
            if (header) header.classList.remove('active');
        });

        // A click on the empty space below the rows clears the selection, as
        // in every file manager.
        this.container.addEventListener('click', (e) => {
            if (e.target.closest && e.target.closest('.tree-item')) return;
            if (this.selectedPaths.size === 0) return;
            this.selectedPaths.clear();
            this.redraw();
        });

        // The empty space is the workspace root as a drop target. Rows handle
        // their own drops and stop them, so whatever reaches here missed a row.
        this.container.addEventListener('dragover', (e) => {
            this.autoScrollWhileDragging(e);
            if (e.target.closest && e.target.closest('.tree-item')) return;
            if (!this.rootPath || !acceptsDrop(e, this.rootPath)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = dropEffectFor(e);
            this.setDropTarget(this.rootPath);
        });
        this.container.addEventListener('dragleave', (e) => {
            if (!this.container.contains(e.relatedTarget)) this.setDropTarget(null);
        });
        this.container.addEventListener('drop', (e) => {
            if (e.target.closest && e.target.closest('.tree-item')) return;
            if (!this.rootPath || !acceptsDrop(e, this.rootPath)) return;
            e.preventDefault();
            this.setDropTarget(null);
            handleDropEvent(e, this.rootPath);
        });
    }

    /** Redraw the visible rows (selection, focus, drop target) without re-reading the tree. */
    redraw() {
        this.scroller.onScroll();
    }

    /** The selected paths that are rows right now, top to bottom. */
    selectionInOrder() {
        return this.flatItems.filter(it => this.selectedPaths.has(it.path)).map(it => it.path);
    }

    /**
     * What a command acts on: the whole selection when the cursor is part of
     * it, otherwise the row under the cursor. A path inside another selected
     * folder is dropped — deleting or moving the folder already covers it.
     */
    targetPaths() {
        const item = this.flatItems[this.focusedIndex];
        let paths = (item && !this.selectedPaths.has(item.path))
            ? [item.path]
            : this.selectionInOrder();
        if (!paths.length && item) paths = [item.path];
        return outermostPaths(paths);
    }

    selectOnly(index) {
        const item = this.flatItems[index];
        this.selectedPaths.clear();
        if (item) {
            this.selectedPaths.add(item.path);
            this.anchorPath = item.path;
        }
    }

    /** Select every row between the anchor and `index`; `additive` keeps what was selected. */
    selectRangeTo(index, additive = false) {
        let anchor = this.anchorPath ? this.flatItems.findIndex(x => x.path === this.anchorPath) : -1;
        if (anchor < 0) anchor = this.focusedIndex >= 0 ? this.focusedIndex : index;
        if (!additive) this.selectedPaths.clear();
        const [from, to] = anchor < index ? [anchor, index] : [index, anchor];
        for (let i = from; i <= to; i++) {
            if (this.flatItems[i]) this.selectedPaths.add(this.flatItems[i].path);
        }
        if (!this.anchorPath && this.flatItems[anchor]) this.anchorPath = this.flatItems[anchor].path;
    }

    /**
     * Move the cursor the way a keyboard does in a file manager: plain moves
     * the selection with it, Shift extends from the anchor, Ctrl moves the
     * cursor alone (Ctrl+Space then picks rows one by one).
     */
    moveCursor(index, e) {
        if (index < 0 || index >= this.flatItems.length) return;
        const ctrl = e.ctrlKey || e.metaKey;
        if (e.shiftKey) this.selectRangeTo(index, ctrl);
        else if (!ctrl) this.selectOnly(index);
        this.setFocus(index);
        this._followFolder(this.flatItems[index]);
    }

    /** With the setting on, the folder list tab shows the folder under the cursor. */
    _followFolder(item) {
        if (!item || item.type !== 'DIRECTORY' || !explorerListsFolders()) return;
        clearTimeout(this._followTimer);
        // Walking down the tree with the arrows lists the folder it stops on.
        this._followTimer = setTimeout(() => {
            if (window.app && window.app.showFolderList) window.app.showFolderList(item.path, { follow: true });
        }, 150);
    }

    setDropTarget(dir) {
        if (this.dropTargetDir === dir) return;
        this.dropTargetDir = dir;
        this.container.classList.toggle('drop-target-root', !!dir && dir === this.rootPath);
        // On the rows in place, not through redraw(): rebuilding them mid-drag
        // detaches the row being dragged and the row under the pointer, and the
        // next event on the new row is a dragenter nobody accepts — a drop
        // landing on it is refused.
        this.contentHost.querySelectorAll('.tree-item').forEach((row) => {
            row.classList.toggle('drop-target', !!dir && row.dataset.path === dir);
        });
    }

    /** Scroll when a drag hovers near the top or bottom edge. */
    autoScrollWhileDragging(e) {
        const rect = this.container.getBoundingClientRect();
        const edge = Math.min(32, rect.height / 4);
        if (e.clientY < rect.top + edge) this.container.scrollTop -= this.rowHeight / 2;
        else if (e.clientY > rect.bottom - edge) this.container.scrollTop += this.rowHeight / 2;
    }

    /**
     * Show a cut-off name in full while the mouse is on its row. The tree cannot
     * wrap (its rows are one fixed height) and a tooltip would make you wait, so
     * the name is drawn over the row and past the panel's edge. It takes no
     * clicks: whatever is under it behaves as if it were not there.
     */
    _bindNamePeek() {
        this.contentHost.addEventListener('mouseover', (e) => {
            const row = e.target.closest && e.target.closest('.tree-item');
            const label = row && row.querySelector('.tree-label');
            if (!label || label.scrollWidth <= label.clientWidth) {
                this._hideNamePeek();
                return;
            }
            this._showNamePeek(row, label);
        });
        this.container.addEventListener('mouseleave', () => this._hideNamePeek());
        this.container.addEventListener('dragstart', () => this._hideNamePeek());
    }

    _showNamePeek(row, label) {
        if (!this._namePeek) {
            this._namePeek = document.createElement('div');
            this._namePeek.className = 'tree-name-peek';
        }
        const peek = this._namePeek;
        const box = label.getBoundingClientRect();
        peek.textContent = label.textContent;
        peek.style.left = `${Math.max(0, box.left - 5)}px`;
        peek.style.top = `${row.getBoundingClientRect().top + 1}px`;
        document.body.appendChild(peek);
    }

    _hideNamePeek() {
        if (this._namePeek) this._namePeek.remove();
    }

    /** Tear down listeners so a re-init can't leave ghost handlers behind. */
    destroy() {
        this._hideNamePeek();
        if (this.scroller) this.scroller.destroy();
        if (this._onGitStatus) window.removeEventListener('git-status-updated', this._onGitStatus);
        if (this._onKeyDown) this.container.removeEventListener('keydown', this._onKeyDown);
        this.container.innerHTML = '';
    }

    handleKeyDown(e) {
        // Stamp the event so the markdown views' window-level CAPTURE handlers
        // (which run AFTER ShortcutManager dispatched us, on the SAME window
        // node) can detect "the explorer already owns this key". Their old
        // e.target-based guard is unreliable here: setFocus() →
        // scroller.onScroll() → render() synchronously wipes
        // contentHost.innerHTML, detaching the focused row before the later
        // handlers run — so e.target.closest('#explorer') is null and
        // document.activeElement has already dropped to <body>.
        e.__explorerKeyDown = true;
        // Before the empty-list return: an empty folder still has a parent.
        if (e.altKey && e.key === 'ArrowUp' && !this._renaming) {
            e.preventDefault();
            showParentOfViewRoot();
            return;
        }
        if (this.flatItems.length === 0) return;
        // While an inline rename is active the input owns all keys
        // (Enter commits, Escape cancels, arrows type). Never navigate,
        // open or delete from here during a rename.
        if (this._renaming) return;

        const ctrl = e.ctrlKey || e.metaKey;
        const last = this.flatItems.length - 1;
        const page = Math.max(1, Math.floor(this.container.clientHeight / this.rowHeight) - 1);

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            this.moveCursor(this.focusedIndex < 0 ? 0 : Math.min(last, this.focusedIndex + 1), e);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            this.moveCursor(Math.max(0, this.focusedIndex - 1), e);
        } else if (e.key === 'Home') {
            e.preventDefault();
            this.moveCursor(0, e);
        } else if (e.key === 'End') {
            e.preventDefault();
            this.moveCursor(last, e);
        } else if (e.key === 'PageDown') {
            e.preventDefault();
            this.moveCursor(Math.min(last, Math.max(0, this.focusedIndex) + page), e);
        } else if (e.key === 'PageUp') {
            e.preventDefault();
            this.moveCursor(Math.max(0, this.focusedIndex - page), e);
        } else if (e.key === 'ArrowRight') {
            // Expand
            e.preventDefault();
            const item = this.flatItems[this.focusedIndex];
            if (item) {
                if (item.type === 'DIRECTORY') {
                    if (!item.expanded) {
                        this.toggle(item);
                    } else {
                        // If expanded, go to first child
                        if (this.focusedIndex + 1 < this.flatItems.length) {
                            const next = this.flatItems[this.focusedIndex + 1];
                            if (next.level > item.level) {
                                this.moveCursor(this.focusedIndex + 1, {});
                            }
                        }
                    }
                } else if (openFileCallback && !item.external) {
                    // → on a file opens it, like Enter: with a single click
                    // only selecting, the keyboard needs a way in that does
                    // not leave the arrow keys. Not one that starts another
                    // application, though: → is for walking the tree.
                    openFileCallback(item.path);
                }
            }
        } else if (e.key === 'ArrowLeft') {
            // Collapse or Go Parent
            e.preventDefault();
            const item = this.flatItems[this.focusedIndex];
            if (item) {
                if (item.type === 'DIRECTORY' && item.expanded) {
                    this.toggle(item);
                } else if (item.parent) {
                    // Find parent index
                    const parentIndex = this.flatItems.findIndex(x => x.path === item.parent);
                    if (parentIndex >= 0) this.moveCursor(parentIndex, {});
                }
            }
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const item = this.flatItems[this.focusedIndex];
            if (item) {
                if (item.type === 'DIRECTORY') this.toggle(item);
                // Holding Enter must not start a viewer per key repeat.
                else if (item.external) { if (!e.repeat) openExternalItem(item); }
                else if (openFileCallback) openFileCallback(item.path);
            }
        } else if (e.key === 'Delete') {
            // The whole selection, not just the row under the cursor — the
            // context menu always did this, the key did not. Shift+Delete
            // skips the Recycle Bin, as it does in Explorer.
            e.preventDefault();
            const paths = this.targetPaths();
            if (paths.length) handleDelete(paths, { permanent: e.shiftKey });
        } else if (e.key === 'Escape') {
            if (this.focusedIndex >= 0 && this.selectedPaths.size > 1) {
                e.preventDefault();
                this.selectOnly(this.focusedIndex);
                this.redraw();
            }
        } else if (ctrl && e.key === ' ') {
            e.preventDefault();
            const item = this.flatItems[this.focusedIndex];
            if (item) {
                if (this.selectedPaths.has(item.path)) this.selectedPaths.delete(item.path);
                else this.selectedPaths.add(item.path);
                this.anchorPath = item.path;
                this.redraw();
            }
        } else if (ctrl && !e.altKey) {
            const item = this.flatItems[this.focusedIndex];
            if (e.key === 'a' || e.key === 'A') {
                e.preventDefault();
                this.flatItems.forEach(it => this.selectedPaths.add(it.path));
                this.redraw();
            } else if (e.key === 'c' || e.key === 'C') {
                const paths = this.targetPaths();
                if (paths.length) handleCopy(paths);
            } else if (e.key === 'x' || e.key === 'X') {
                const paths = this.targetPaths();
                if (paths.length) handleCut(paths);
            } else if (e.key === 'v' || e.key === 'V') {
                // Paste into current dir (if dir) or parent (if file)
                if (item) {
                    const target = item.type === 'DIRECTORY' ? item.path : FS.getParentDir(item.path);
                    handlePaste(target);
                } else if (this.rootPath) {
                    handlePaste(this.rootPath);
                }
            } else if (e.key === 'n' || e.key === 'N') {
                // New File in current focus dir or root
                e.preventDefault();
                const dir = (item && item.type === 'DIRECTORY') ? item.path : (item ? FS.getParentDir(item.path) : treeRoot());
                handleNewFile(dir);
            }
        } else if (e.key === 'Tab') {
            e.preventDefault();
            if (e.shiftKey) {
                // Explorer (Shift+Tab) -> Right Editor (Source) or Main
                const sourceEdit = document.querySelector('.source-layer-edit'); // The textarea I added
                if (sourceEdit) {
                    sourceEdit.focus();
                } else {
                    // Try plain editor
                    const editor = document.querySelector('.plain-text-editor, textarea.csv-text-editor, .cm-content');
                    if (editor) editor.focus();
                }
            } else {
                // Explorer (Tab) -> Left Editor (Tree) or Main
                const structureEditor = document.querySelector('.structure-editor');
                if (structureEditor) {
                    structureEditor.focus();
                } else {
                    const editor = document.querySelector('.plain-text-editor, textarea.csv-text-editor, .cm-content');
                    if (editor) editor.focus();
                }
            }
        } else {
            this.typeAhead(e);
        }
    }

    /** Typing a name walks to it, as in a file manager. */
    typeAhead(e) {
        if (e.key.length !== 1 || e.altKey || e.isComposing) return;
        // Vim mode has its own use for letters in the tree (Vim.js).
        if (localStorage.getItem('settings_vimMode') === 'true') return;
        const now = Date.now();
        const typed = now - (this._typedAt || 0) < 800 ? (this._typed || '') : '';
        // A space only continues a name; it starts nothing.
        if (e.key === ' ' && !typed) return;
        e.preventDefault();
        this._typed = typed + e.key;
        this._typedAt = now;
        const index = typeAheadIndex(this.flatItems.map(it => it.name), this._typed, this.focusedIndex);
        if (index >= 0) this.moveCursor(index, {});
    }


    /** Is keyboard focus inside the tree right now? */
    ownsFocus() {
        const active = document.activeElement;
        return !!active && this.container.contains(active);
    }

    /**
     * Move the tree's cursor to `index`.
     *
     * The cursor and keyboard focus are separate things. The tree takes focus
     * only when it already had it (moving between its own rows, or re-rendering
     * a row it was focused on), or when the caller asks with `{ takeFocus: true }`
     * because the user has just acted in the tree.
     *
     * It used to focus the row every time. refresh() restores the cursor through
     * here, and the tree is refreshed by things unrelated to where the user is
     * typing — a save, a git update, a file operation, a refresh still running
     * from an earlier click — so focus left the editor mid-edit. Shift+arrows then
     * selected rows in the tree, and Delete offered to delete files.
     */
    setFocus(index, { takeFocus = false } = {}) {
        if (index < 0 || index >= this.flatItems.length) return;
        // Asked before the re-render below: it detaches the focused row, and
        // focus drops to <body> until the timeout puts it back.
        const mayFocus = takeFocus || this.ownsFocus();
        this.focusedIndex = index;

        // Ensure visible
        // VirtualScroll usually assumes uniform height? 
        // "scrollTo" isn't strictly on my VirtualScroll implementation unless I added it?
        // Let's check VirtualScroll implementation or just set scrollTop.
        const top = index * this.rowHeight;
        const bottom = top + this.rowHeight;

        if (top < this.container.scrollTop) {
            this.container.scrollTop = top;
        } else if (bottom > this.container.scrollTop + this.container.clientHeight) {
            this.container.scrollTop = bottom - this.container.clientHeight;
        }

        // Trigger render update for class
        this.scroller.onScroll();

        // Force focus on DOM element if visible
        if (!mayFocus) return;
        setTimeout(() => {
            // Don't steal focus while an inline rename is active.
            if (this._renaming) return;
            // Nor from wherever the user went in the meantime: only from the
            // tree itself, or from <body> where the detached row left it.
            if (!focusIsFree(this.container)) return;
            const row = this.container.querySelector(`[data-index="${index}"]`);
            if (row) row.focus();
        }, 0);
    }

    async setRoot(rootPath) {
        this.rootPath = rootPath;
        await this.refresh();
    }

    setData(flatItems) {
        // Invalidate any in-flight buildFlatList so it cannot append to the
        // freshly assigned list (e.g. search results replacing the tree while
        // a folder-toggle refresh is still awaiting a directory read).
        this._refreshGen = (this._refreshGen || 0) + 1;
        this.flatItems = flatItems;
        this.focusedIndex = -1; // Reset focus when data completely changes (e.g. search)
        this.scroller.update(this.flatItems.length);
    }

    async refresh() {
        // Generation guard. refresh() is async (it awaits directory reads), so
        // two overlapping refreshes — quick expand/collapse, git status
        // updates, multi-select clicks — used to INTERLEAVE their
        // buildFlatList pushes into the same flatItems array, doubling rows.
        // A stale build must stop as soon as a newer refresh takes over.
        const gen = (this._refreshGen || 0) + 1;
        this._refreshGen = gen;

        // Rebuild flat items based on Root + Expanded State. Into a list of its
        // own, swapped in only when complete: a row clicked while directories
        // were still being read used to index a half-built flatItems, so
        // setFocus() refused it and the cursor stayed on the row before —
        // which is where F2 then opened the rename.
        const built = [];
        if (this.rootPath) {
            await this.buildFlatList(this.rootPath, 0, gen, built);
        }

        // A newer refresh superseded us — leave the UI to it.
        if (gen !== this._refreshGen) return;

        // Capture Focus. Now rather than before the reads: a click during them
        // has moved the cursor since, and restoring the older row would undo it.
        let focusedPath = null;
        if (this.focusedIndex >= 0 && this.flatItems[this.focusedIndex]) {
            focusedPath = this.flatItems[this.focusedIndex].path;
        }
        this.flatItems = built;

        // Rows deleted, moved or hidden by a collapse are no longer selectable.
        if (this.selectedPaths.size) {
            const present = new Set(this.flatItems.map(x => x.path));
            for (const p of [...this.selectedPaths]) {
                if (!present.has(p)) this.selectedPaths.delete(p);
            }
        }

        this.scroller.update(this.flatItems.length);

        // Restore Focus
        if (focusedPath) {
            const newIndex = this.flatItems.findIndex(x => x.path === focusedPath);
            if (newIndex >= 0) {
                // Determine if we should scroll?
                // If it was visible, keep it visible. 
                // setFocus handles visibility check.
                this.setFocus(newIndex);
            } else {
                this.focusedIndex = -1; // Lost
            }
        }
    }

    async buildFlatList(dirPath, level, gen, out) {
        // Abort as soon as a newer refresh superseded this build.
        if (gen !== this._refreshGen) return false;
        let entries = this.dirCache.get(dirPath);
        if (!entries) {
            try {
                entries = await FS.readDirectory(dirPath);
                entries = this.sortEntries(entries);
                this.dirCache.set(dirPath, entries);
            } catch (e) {
                console.error('Explorer: readDirectory failed', dirPath, e);
                return false;
            }
        }

        const showExternal = explorerShowsExternal();
        for (const entry of entries) {
            if (entry.entry === '.' || entry.entry === '..') continue;

            // Abort mid-loop once a newer refresh has taken over.
            if (gen !== this._refreshGen) return false;

            const fullPath = FS.joinPath(dirPath, entry.entry);
            const isDir = entry.type === 'DIRECTORY';
            const isExpanded = State.expandedFolders.has(fullPath);
            const external = isDir ? null : externalKind(entry.entry);
            if (external && !showExternal) continue;

            out.push({
                path: fullPath,
                name: entry.entry,
                type: entry.type,
                level: level,
                expanded: isExpanded,
                parent: dirPath,
                external
            });

            if (isDir && isExpanded) {
                const ok = await this.buildFlatList(fullPath, level + 1, gen, out);
                if (!ok) return false;
            }
        }
        return true;
    }

    sortEntries(entries) {
        // Pre-compute lowercase names for O(1) comparison in sort loop
        for (let i = 0; i < entries.length; i++) {
            entries[i]._low = entries[i].entry.toLowerCase();
        }
        
        entries.sort((a, b) => {
            if (a.type === b.type) {
                if (a._low < b._low) return -1;
                if (a._low > b._low) return 1;
                return 0;
            }
            return a.type === 'DIRECTORY' ? -1 : 1;
        });
        
        // Clean up memory
        for (let i = 0; i < entries.length; i++) {
            delete entries[i]._low;
        }
        return entries;
    }

    render({ startIndex, endIndex, offsetY, totalHeight }) {
        // The rows are about to be replaced, and a removed row sends no mouseout.
        this._hideNamePeek();
        this.contentHost.style.height = totalHeight + 'px';
        this.contentHost.innerHTML = '';

        // The contentHost is attached exactly once in the constructor and must
        // NEVER be re-appended here: a stale VirtualScroll from a superseded
        // VirtualExplorer instance re-attaches its own (still-dangling) host on
        // every scroll, leaving TWO hosts inside #file-list and making the tree
        // appear duplicated.

        // Chunk Container
        const chunk = document.createElement('div');
        chunk.style.position = 'absolute';
        chunk.style.top = offsetY + 'px';
        chunk.style.left = '0';
        chunk.style.width = '100%';

        const slice = this.flatItems.slice(startIndex, endIndex + 1);
        slice.forEach((item, i) => {
            const row = this.createRow(item, startIndex + i);
            chunk.appendChild(row);
        });

        this.contentHost.appendChild(chunk);
    }

    showMessage(text) {
        this.contentHost.style.opacity = '0.3';
        const parent = this.container.parentElement || this.container;
        let msg = parent.querySelector('.explorer-message');
        if (!msg) {
            msg = document.createElement('div');
            msg.className = 'explorer-message';
            msg.style.position = 'absolute';
            msg.style.bottom = '0';
            msg.style.left = '0';
            msg.style.right = '0';
            msg.style.background = 'var(--bg-active)';
            msg.style.padding = '8px 12px';
            msg.style.fontSize = '12px';
            msg.style.borderTop = '1px solid var(--border-color)';
            msg.style.zIndex = '9999';
            parent.appendChild(msg);
        }
        msg.textContent = text;
        msg.style.display = 'block';
    }

    showProgress(scanned, total, found, currentPath, percent) {
        this.contentHost.style.opacity = '0.3';
        const parent = this.container.parentElement || this.container;
        let container = parent.querySelector('.explorer-message');
        if (!container) {
            container = document.createElement('div');
            container.className = 'explorer-message';
            container.style.position = 'absolute';
            container.style.bottom = '0';
            container.style.left = '0';
            container.style.right = '0';
            container.style.background = 'var(--bg-active)';
            container.style.padding = '8px 12px';
            container.style.fontSize = '12px';
            container.style.borderTop = '1px solid var(--border-color)';
            container.style.zIndex = '9999';
            parent.appendChild(container);
        }
        container.style.display = 'block';
        container.style.zIndex = '9999';

        container.innerHTML = `
            <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
                <span style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 70%; font-weight: 500;">Scanning: ${escapeHtml(currentPath)}</span>
                <span style="font-weight: 600; color: var(--primary-color);">${percent}%</span>
            </div>
            <div class="explorer-progress-container" style="background: rgba(255,255,255,0.08); height: 4px; border-radius: 2px; overflow: hidden; margin-bottom: 4px;">
                <div class="explorer-progress-bar" style="width: ${percent}%; height: 100%; background: var(--primary-color); border-radius: 2px; transition: width 0.1s ease;"></div>
            </div>
            <div style="font-size: 11px; opacity: 0.8; color: var(--text-color);">
                Scanned: ${scanned} / ${total} | Found: ${found}
            </div>
        `;
    }

    clearMessage() {
        this.contentHost.style.opacity = '1';
        const parent = this.container.parentElement || this.container;
        const msg = parent.querySelector('.explorer-message');
        if (msg) msg.style.display = 'none';
    }

    createRow(item, index) {
        const div = document.createElement('div');
        div.className = 'tree-item';
        div.style.paddingLeft = `${item.level * 15 + 10}px`;
        div.style.height = `${this.rowHeight}px`;
        div.style.display = 'flex';
        div.style.alignItems = 'center';
        div.tabIndex = -1; // Managed via Arrow Keys now
        div.dataset.path = item.path;
        div.dataset.index = index;

        // Icon Logic
        const isDir = item.type === 'DIRECTORY';
        const arrow = document.createElement('span');
        arrow.className = 'tree-arrow';
        if (isDir) {
            // `.tree-arrow.expanded` already rotates this 90°, so one
            // chevron covers both states instead of swapping glyphs.
            arrow.replaceChildren(iconEl('chevron-right', { size: 11 }));
            arrow.style.visibility = 'visible';
            if (item.expanded) {
                arrow.classList.add('expanded');
                div.classList.add('expanded');
            }
            arrow.onclick = (e) => {
                e.stopPropagation();
                this.toggle(item);
                this.setFocus(index, { takeFocus: true });
            };
        } else {
            arrow.style.visibility = 'hidden';
        }

        const icon = document.createElement('span');
        icon.className = isDir ? 'tree-icon is-folder' : 'tree-icon';
        icon.replaceChildren(iconEl(iconForFile(item.name, isDir, item.expanded), { size: 14 }));

        const label = document.createElement('span');
        label.textContent = item.name;
        label.className = 'tree-label';

        if (item.external) {
            div.classList.add('tree-external');
            div.title = item.external === 'program'
                ? t('Programs are not started from the editor')
                : t('Opens in the default app');
        }

        // Git Status Styling
        if (this.gitStatus.staged.has(item.path) || this.gitStatus.folderStaged?.has(item.path)) div.classList.add('git-staged');
        else if (this.gitStatus.modified.has(item.path) || this.gitStatus.folderModified?.has(item.path)) div.classList.add('git-modified');
        else if (this.gitStatus.untracked.has(item.path) || this.gitStatus.folderUntracked?.has(item.path)) div.classList.add('git-untracked');

        // Active Selection Styling
        if (this.focusedIndex === index) {
            div.classList.add('focused'); // Keyboard Focus
        }

        if (this.selectedPaths.has(item.path)) {
            div.classList.add('selected');
        }

        if (clipboardAction && clipboardAction.type === 'cut' && clipboardAction.paths.includes(item.path)) {
            div.classList.add('cut');
        }

        if (this.dropTargetDir && item.path === this.dropTargetDir) {
            div.classList.add('drop-target');
        }

        if (State.activeTabIndex >= 0 && State.openFiles[State.activeTabIndex]) {
            const activePath = State.openFiles[State.activeTabIndex].path;
            if (activePath === item.path) {
                div.classList.add('selected-active');
            }
        }

        div.appendChild(arrow);
        div.appendChild(icon);
        div.appendChild(label);

        // Colour alone would not do: a git status recolours the same label.
        if (item.external) {
            const mark = document.createElement('span');
            mark.className = 'tree-external-mark';
            mark.replaceChildren(iconEl(item.external === 'program' ? 'lock' : 'external-link', { size: 11 }));
            div.appendChild(mark);
        }

        div.onclick = (e) => {
            e.stopPropagation();
            const ctrl = e.ctrlKey || e.metaKey;
            if (e.shiftKey) {
                // Shift: range from the anchor; Ctrl+Shift adds the range.
                this.selectRangeTo(index, ctrl);
                this.setFocus(index, { takeFocus: true });
            } else if (ctrl) {
                if (this.selectedPaths.has(item.path)) {
                    this.selectedPaths.delete(item.path);
                } else {
                    this.selectedPaths.add(item.path);
                }
                this.anchorPath = item.path;
                this.setFocus(index, { takeFocus: true });
            } else {
                this.selectOnly(index);
                // A file opens on a single click. A folder, or a file that goes
                // to another application, by default only gets selected —
                // opening it is a double-click, Enter or, for a folder, ← / →
                // or its chevron (settings: ExplorerPrefs).
                //
                // The second click of a double-click is recognised here rather
                // than with a dblclick listener: refresh() rebuilds every row,
                // so the two clicks land on two different elements and the
                // browser's own dblclick cannot be relied on.
                if (!isDir && !item.external) {
                    if (openFileCallback) openFileCallback(item.path);
                } else {
                    const now = Date.now();
                    const last = this._lastRowClick;
                    const isDouble = !!last && last.path === item.path && now - last.time < 400;
                    this._lastRowClick = isDouble ? null : { path: item.path, time: now };
                    const onSingle = explorerOpensOn() === 'single';
                    if (isDir) {
                        if (onSingle || isDouble) this.toggle(item);
                    } else if (onSingle ? !isDouble : isDouble) {
                        // Single-click mode still swallows the second click of
                        // a double-click: people double-click files out of
                        // habit, and that would start the viewer twice.
                        openExternalItem(item);
                    }
                }
                // Re-focus explorer so keyboard shortcuts (Delete, etc.) still work
                this.setFocus(index, { takeFocus: true });
                this.refresh();
                this._followFolder(item);
            }
            // Ensure explorer retains focus after click so Delete/F2/etc. work.
            // At once as well as later: the re-render above detached the row
            // that was clicked, which drops focus to <body> until then, and a
            // key pressed in that gap went nowhere.
            if (!this._renaming) this.container.focus({ preventScroll: true });
            setTimeout(() => this.container.focus(), 50);
        };

        div.onkeydown = (e) => {
            // F2 (rename) is intentionally NOT handled here: the EXPLORER-scoped
            // shortcut (explorer:rename) owns it. A row-level handler would race
            // it (capture-phase ShortcutManager runs first) and could open the
            // rename input twice. Ctrl+N stays local for convenience.
            if (e.ctrlKey && (e.key === 'n' || e.key === 'N')) {
                e.preventDefault();
                e.stopPropagation();
                handleNewFile(isDir ? item.path : FS.getParentDir(item.path));
            }
        };

        this.attachEvents(div, item);

        return div;
    }

    startRenaming(div, item, labelSpan) {
        // Renaming guard: setFocus() schedules a setTimeout that re-focuses the
        // row. Without this flag that timer would steal focus from the rename
        // input right after we .focus() it (blur → commit → input disappears
        // instantly), which is exactly why the inline rename never appeared.
        this._renaming = true;
        labelSpan.style.display = 'none';
        const input = document.createElement('input');
        input.type = 'text';
        input.value = item.name;
        input.className = 'rename-input';
        input.style.flex = '1';
        input.style.background = 'var(--bg-color)';
        input.style.color = 'var(--text-color)';
        input.style.border = '1px solid var(--accent-color)';
        input.style.height = '20px';
        input.style.marginLeft = '5px';
        input.style.outline = 'none';

        div.appendChild(input);
        input.focus();
        input.select();

        let commited = false;

        const commit = async () => {
            if (commited) return;
            commited = true;
            this._renaming = false;
            const newName = input.value.trim();

            if (input.parentNode) input.parentNode.removeChild(input);
            labelSpan.style.display = 'inline';
            div.focus();

            if (newName && newName !== item.name) await renamePath(item.path, newName);
        };

        const cancel = () => {
            if (commited) return;
            commited = true;
            this._renaming = false;
            if (input.parentNode) input.parentNode.removeChild(input);
            labelSpan.style.display = 'inline';
            div.focus();
        };

        input.onblur = commit;
        input.onkeydown = (e) => {
            e.stopPropagation(); // STOP PROPAGATION (Fix Delete/Shortcuts firing)
            if (e.key === 'Enter') { commit(); }
            if (e.key === 'Escape') { cancel(); }
        };

        input.onclick = (e) => e.stopPropagation();
    }

    async toggle(item) {
        if (item.type !== 'DIRECTORY') return;

        if (item.expanded) {
            State.expandedFolders.delete(item.path);
        } else {
            State.expandedFolders.add(item.path);
        }

        // If searching, we need to re-render the filtered tree with updated expansion
        if (State.explorerSearchTerm && State.explorerSearchTerm.trim()) {
            await loadExplorer();
        } else {
            if (!item.expanded && !this.dirCache.has(item.path)) {
                this.showMessage('Loading directory...');
                // Give browser 10ms to paint the "Loading..." message before blocking
                await new Promise(resolve => setTimeout(resolve, 10));
            }
            await this.refresh();
            this.clearMessage();
        }
    }

    attachEvents(div, item) {
        div.draggable = true;
        div.addEventListener('dragstart', (e) => {
            e.stopPropagation();
            // Dragging an unselected row drags that row alone, and selects it,
            // as in Explorer. Dragging a selected one takes the whole selection.
            if (!this.selectedPaths.has(item.path)) {
                this.selectOnly(parseInt(div.dataset.index, 10));
            }
            const paths = this.selectionInOrder();
            beginRowDrag(e, paths.length ? paths : [item.path], () => this.setDropTarget(null));
            // No redraw here: replacing the row being dragged would leave the
            // drag without a source element.
            div.classList.add('selected');
        });
        div.addEventListener('dragend', () => {
            dragPaths = null;
            this.setDropTarget(null);
        });

        div.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const index = parseInt(div.dataset.index, 10);

            // Right-clicking outside the selection selects that row instead;
            // inside it keeps the selection, so the menu acts on all of it.
            if (!this.selectedPaths.has(item.path)) this.selectOnly(index);
            this.setFocus(index, { takeFocus: true }); // Focus on right click

            const paths = this.targetPaths();
            const isDir = item.type === 'DIRECTORY';
            const hereDir = isDir ? item.path : FS.getParentDir(item.path);
            const count = paths.length > 1 ? ` (${paths.length})` : '';
            const one = paths.length === 1;
            // Grouped by what they are for, with as few rules between as reads
            // well: the menu had grown taller than a laptop screen.
            const menuItems = [
                ...(one ? [{ label: t('Show in Folder List'), icon: 'list', hint: shortcuts.bindingFor('app:show-folder-list'), action: () => window.app.showFolderList(
                    isDir ? item.path : FS.getParentDir(item.path), { select: isDir ? null : item.path }) }] : []),
                ...(one && isDir ? [{ label: t('Show Only This Folder'), icon: 'filter', action: () => setViewRoot(item.path) }] : []),
                // Grep within this folder (a file → its parent folder).
                { label: t('Find in Folder'), icon: 'search', action: () => GrepModal.show(hereDir) },
                { type: 'separator' },
                { label: t('New File'), icon: 'file-plus', hint: 'Ctrl+N', action: () => handleNewFile(hereDir) },
                { label: t('New Folder'), icon: 'folder-plus', action: () => handleNewFolder(hereDir) },
                { type: 'separator' },
                { label: t('Cut') + count, icon: 'scissors', hint: 'Ctrl+X', action: () => handleCut(paths) },
                { label: t('Copy') + count, icon: 'copy', hint: 'Ctrl+C', action: () => handleCopy(paths) },
                { label: t('Paste'), icon: 'clipboard', hint: 'Ctrl+V', action: () => handlePaste(hereDir) },
                { label: t('Rename'), icon: 'pencil', hint: 'F2', action: () => handleRename(item.path) },
                { label: t('Delete') + count, icon: 'trash', hint: 'Delete', action: () => handleDelete(paths) },
                { type: 'separator' },
                { label: t('Copy Path'), icon: 'link', action: () => copyPathsAsText(paths, false) },
                { label: t('Copy Relative Path'), icon: 'link', action: () => copyPathsAsText(paths, true) },
                { label: t('Reveal in File Manager'), icon: 'folder-open',
                  action: async () => {
                      try {
                          await invoke('reveal_in_file_manager', { path: item.path });
                      } catch (e) {
                          console.error('reveal_in_file_manager failed', e);
                          if (window.showToast) window.showToast(t('Could not open the file manager'));
                      }
                  } },
                { label: t('Refresh'), icon: 'refresh', action: () => { paths.forEach(p => this.dirCache.delete(p)); this.refresh(); } },
            ];

            // Exactly two items of the SAME kind selected → offer a comparison.
            // Selection order isn't tracked, so use tree order: the upper one is
            // "left" (original) and the lower one "right" (modified).
            // Via window.app: Editor.js already imports this module, so
            // importing it back here would be a circular dependency.
            const picked = (kind) => this.flatItems
                .filter(it => it.type === kind && this.selectedPaths.has(it.path))
                .map(it => it.path);
            const selectedFiles = picked('FILE');
            const selectedDirs = picked('DIRECTORY');
            // Comparing reads both sides as text, which these would refuse.
            const anyExternal = this.flatItems.some(it => it.external && this.selectedPaths.has(it.path));

            if (selectedFiles.length === 2 && selectedDirs.length === 0 && !anyExternal) {
                const [leftPath, rightPath] = selectedFiles;
                menuItems.unshift(
                    { label: `Compare: ${FS.getBasename(leftPath)} / ${FS.getBasename(rightPath)}`, icon: 'compare',
                      action: () => window.app.compareTwoFiles(leftPath, rightPath) },
                    { type: 'separator' },
                );
            } else if (selectedDirs.length === 2 && selectedFiles.length === 0) {
                const [leftDir, rightDir] = selectedDirs;
                menuItems.unshift(
                    { label: `Compare Folders: ${FS.getBasename(leftDir)} / ${FS.getBasename(rightDir)}`, icon: 'compare',
                      action: () => window.app.compareTwoFolders(leftDir, rightDir) },
                    { type: 'separator' },
                );
            }
            // One row only: this starts an application per file.
            if (item.type !== 'DIRECTORY' && opensWithDefaultApp(item.name) && paths.length === 1) {
                menuItems.unshift(
                    { label: t('Open with Default App'), icon: 'external-link', action: () => openExternalItem(item) },
                    { type: 'separator' },
                );
            }
            ContextMenu.show(e, menuItems);
        });

        // Drop target: a folder takes the drop itself, a file passes it to the
        // folder it sits in — and the folder is what gets highlighted.
        const targetDir = item.type === 'DIRECTORY' ? item.path : FS.getParentDir(item.path);

        div.addEventListener('dragover', (e) => {
            this.autoScrollWhileDragging(e);
            if (!acceptsDrop(e, targetDir)) {
                // Still ours to answer: letting it bubble would make the empty
                // area offer the workspace root instead.
                e.stopPropagation();
                if (dragPaths) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'none';
                }
                this.setDropTarget(null);
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = dropEffectFor(e);
            this.setDropTarget(targetDir);

            // Hovering on a closed folder for a moment opens it, so a drop can
            // go deeper than what is already expanded.
            if (item.type === 'DIRECTORY' && !item.expanded) {
                const now = Date.now();
                if (this._hoverOpen && this._hoverOpen.path === item.path) {
                    if (now - this._hoverOpen.since > 700) {
                        this._hoverOpen = null;
                        this.toggle(item);
                    }
                } else {
                    this._hoverOpen = { path: item.path, since: now };
                }
            } else {
                this._hoverOpen = null;
            }
        });
        div.addEventListener('drop', async (e) => {
            if (!acceptsDrop(e, targetDir)) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            this._hoverOpen = null;
            this.setDropTarget(null);
            await handleDropEvent(e, targetDir);
        });
    }
}

/** Hand a row to the OS, or, for a program, explain why not (utils/ExternalFiles.js). */
async function openExternalItem(item) {
    if (item.external === 'program') {
        // After the click handler's own focus timers: they would otherwise pull
        // the keyboard out of the dialog and back to the tree.
        await new Promise(resolve => setTimeout(resolve, 60));
        const reveal = await showDialog({
            title: t('Not opened'),
            kind: 'warning',
            message: t('Opening {name} would run it, so the editor does not start it. To run it, use the file manager.', { name: item.name }),
            buttons: [
                { label: t('Cancel'), value: false, cancel: true },
                { label: t('Reveal in File Manager'), value: true, primary: true },
            ],
        });
        if (!reveal) return;
        try {
            await invoke('reveal_in_file_manager', { path: item.path });
        } catch (e) {
            console.error('reveal_in_file_manager failed', e);
            if (window.showToast) window.showToast(t('Could not open the file manager'));
        }
        return;
    }
    try {
        await invoke('open_with_default_app', { path: item.path });
    } catch (e) {
        console.error('open_with_default_app failed', e);
        if (window.showToast) window.showToast(t('Could not open the file'));
    }
}

/** Draw the button beside the filter box in the state the setting is in. */
function syncExternalToggle(btn) {
    const on = explorerShowsExternal();
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.classList.toggle('active', on);
    const label = on ? t('Hide files the editor cannot open') : t('Show files the editor cannot open');
    btn.title = label;
    btn.setAttribute('aria-label', label);
    setIcon(btn, on ? 'eye' : 'eye-off', { size: 16 });
}

let externalSyncBound = false;

/** Normalised for comparison: forward slashes, no trailing slash, case-folded (Windows). */
function normPath(p) {
    return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/** `inner` is `outer` or somewhere beneath it. */
function isSameOrInside(outer, inner) {
    const o = normPath(outer);
    const i = normPath(inner);
    return i === o || i.startsWith(o + '/');
}

/** Drop duplicates and paths that sit inside another path of the list. Order is kept. */
export function outermostPaths(paths) {
    const out = [];
    for (const p of paths) {
        if (out.some(q => normPath(q) === normPath(p))) continue;
        if (paths.some(q => normPath(q) !== normPath(p) && isSameOrInside(q, p))) continue;
        out.push(p);
    }
    return out;
}

/**
 * A name for a copy landing in `dir` that overwrites nothing: `name.txt` if
 * it is free, then `name copy.txt`, `name copy 2.txt`, … Folders are not split
 * at a dot.
 */
export async function freeCopyName(dir, name, isDir, exists = FS.exists) {
    if (!(await exists(FS.joinPath(dir, name)))) return name;
    const dot = isDir ? -1 : name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let n = 1; n < 1000; n++) {
        const candidate = `${stem} copy${n === 1 ? '' : ' ' + n}${ext}`;
        if (!(await exists(FS.joinPath(dir, candidate)))) return candidate;
    }
    throw new Error(`no free name for ${name}`);
}

/** Whether what is being dragged over `targetDir` can be dropped there. */
function acceptsDrop(e, targetDir) {
    const dt = e.dataTransfer;
    if (!dt) return false;
    if (dragPaths) {
        // A folder cannot go into itself or anything beneath it.
        return !dragPaths.some(src => isSameOrInside(src, targetDir));
    }
    const types = Array.from(dt.types || []);
    if (types.includes('application/x-editor-item')) return true;
    return isExternalFileDrag(dt);
}

/** Ctrl copies, plain moves — Explorer's rule. Files from outside the app are copied. */
function dropEffectFor(e) {
    // An OS drag offers only a copy (file_drag.rs), and any other answer is
    // refused. What the drop then does is still decided in handleDropEvent.
    if (!dragPaths || nativeDragRunning) return 'copy';
    return (e.ctrlKey || e.metaKey) ? 'copy' : 'move';
}

/**
 * Start dragging `paths` from a tree row. Where the OS drag is
 * available it takes over from the browser's, so that the files can leave the
 * app; `onEnd` runs once it is over, as no dragend comes for it.
 */
function beginRowDrag(e, paths, onEnd) {
    dragPaths = outermostPaths(paths);
    if (nativeDragAvailable()) {
        e.preventDefault();
        nativeDragRunning = true;
        startNativeDrag(dragPaths)
            .catch((err) => console.error('start_file_drag failed', err))
            .finally(() => {
                nativeDragRunning = false;
                dragPaths = null;
                onEnd();
            });
        return;
    }
    e.dataTransfer.setData('text/plain', dragPaths.join('\n'));
    e.dataTransfer.setData('application/x-editor-item', 'true');
    e.dataTransfer.effectAllowed = 'copyMove';
}

// --- Init & Exports ---

let closeFileCallback = null;
let closeFilesUnderDirCallback = null;
let retargetOpenFileCallback = null;

const explorerActions = {
    'explorer:nav': (e) => {
        // Nav is handled by VirtualExplorer internal listener for performance
        // but it could be dispatched here.
    },
    'explorer:rename': () => {
        if (!vExplorer) return;
        const item = vExplorer.flatItems[vExplorer.focusedIndex];
        if (item) handleRename(item.path);
    },
    'explorer:new-file': () => {
        if (!vExplorer) return handleNewFile(State.currentDir);
        const item = vExplorer.flatItems[vExplorer.focusedIndex];
        const dir = (item && item.type === 'DIRECTORY') ? item.path : (item ? FS.getParentDir(item.path) : State.currentDir);
        handleNewFile(dir);
    }
};

export function initExplorer(openCallback, cbObj) {
    openFileCallback = openCallback;
    if (cbObj) {
        if (cbObj.closeFileByPath) closeFileCallback = cbObj.closeFileByPath;
        if (cbObj.closeFilesUnderDir) closeFilesUnderDirCallback = cbObj.closeFilesUnderDir;
        if (cbObj.retargetOpenFile) retargetOpenFileCallback = cbObj.retargetOpenFile;
    }

    const container = document.getElementById('file-list');
    if (container) {
        // A re-init must first tear down the previous instance: its VirtualScroll
        // keeps listening to the same container's scroll/resize and, if left
        // alive, its render() re-appends a dangling contentHost → duplicated
        // tree rows on scroll.
        if (vExplorer) vExplorer.destroy();
        vExplorer = new VirtualExplorer(container);
    }

    // Register Explorer Shortcuts
    SHORTCUTS.EXPLORER.forEach(s => {
        if (explorerActions[s.cmd]) {
            shortcuts.register({ ...s, action: explorerActions[s.cmd], scope: 'EXPLORER' });
        }
    });

    const searchInput = EL.explorer.querySelector('#explorer-search');
    let timeout;
    searchInput.addEventListener('input', (e) => {
        clearTimeout(timeout);
        timeout = setTimeout(() => {
            State.explorerSearchTerm = e.target.value;
            loadExplorer();
        }, 800);
    });

    // Keydown for search input wrapping?
    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            vExplorer.setFocus(0, { takeFocus: true });
            vExplorer.container.focus();
        }
    });

    const externalToggle = EL.explorer.querySelector('#explorer-show-external');
    if (externalToggle) {
        syncExternalToggle(externalToggle);
        externalToggle.onclick = () => {
            setExplorerShowsExternal(!explorerShowsExternal());
            syncExternalToggle(externalToggle);
            loadExplorer();
        };
    }
    // The setting is shared between windows, and each draws its tree from it on
    // every refresh: without this another window's button would go stale.
    if (!externalSyncBound) {
        externalSyncBound = true;
        window.addEventListener('storage', (e) => {
            if (e.key !== SHOW_EXTERNAL_KEY) return;
            const btn = EL.explorer.querySelector('#explorer-show-external');
            if (btn) syncExternalToggle(btn);
            loadExplorer();
        });
    }

    // (Content search is handled by the workspace Grep — Ctrl+G / "Find in
    // Folder" — so the old "Txt" filter-content checkbox was removed.)

    EL.explorer.addEventListener('contextmenu', (e) => {
        if (e.target.closest('.tree-item')) return;
        e.preventDefault();
        ContextMenu.show(e, [
            { icon: 'file-plus', label: t('New File'), action: () => handleNewFile(treeRoot()) },
            { icon: 'folder-plus', label: t('New Folder'), action: () => handleNewFolder(treeRoot()) },
            { type: 'separator' },
            { icon: 'clipboard', label: t('Paste'), action: () => handlePaste(treeRoot()) },
            { type: 'separator' },
            { icon: 'folder-open', label: t('Reveal in File Manager'), action: async () => {
                try {
                    await invoke('reveal_in_file_manager', { path: treeRoot() });
                } catch (err) { console.error('reveal_in_file_manager failed', err); }
            } },
            { type: 'separator' },
            { icon: 'refresh', label: t('Refresh All'), action: () => loadExplorer(true) }
        ]);
    });

    // Register Explorer Shortcuts
    registerExplorerShortcuts();
}

function registerExplorerShortcuts() {
    const scope = 'EXPLORER';

    const explorerActions = {
        'explorer:nav': (e) => vExplorer && vExplorer.handleKeyDown(e),
        'explorer:rename': (e) => {
            // Single path into the inline rename (same as the context menu's
            // Rename item), so the behaviour can't drift between entry points.
            if (!vExplorer) return;
            const item = vExplorer.flatItems[vExplorer.focusedIndex];
            if (item) handleRename(item.path);
        },
        'explorer:new-file': (e) => {
            if (!vExplorer) return;
            const item = vExplorer.flatItems[vExplorer.focusedIndex];
            handleNewFile(item && item.type === 'DIRECTORY' ? item.path : (item ? FS.getParentDir(item.path) : treeRoot()));
        }
    };

    SHORTCUTS.EXPLORER.forEach(s => {
        if (explorerActions[s.cmd]) {
            shortcuts.register({ ...s, action: explorerActions[s.cmd], scope });
        }
    });
}

export async function loadExplorer(forceRefresh = false) {
    if (!vExplorer) return;

    if (forceRefresh) vExplorer.dirCache.clear();

    const root = treeRoot();
    syncRootBar();
    const term = State.explorerSearchTerm ? State.explorerSearchTerm.trim() : '';

    if (term) {
        // Name-only filter (content search moved to workspace Grep).
        await renderFilteredTree(root, term, false);
    } else {
        vExplorer.clearMessage();
        lastSearchTerm = '';
        cachedMatches = null;
        await vExplorer.setRoot(root);
    }
}

/** Where the tree starts. A narrowed folder outside the workspace is stale: forget it. */
function treeRoot() {
    if (viewRoot && (!isInsideWorkspace(viewRoot) || normPath(viewRoot) === normPath(State.currentDir))) {
        viewRoot = null;
    }
    return viewRoot || State.currentDir;
}

/** Narrow the tree to `dir`; the workspace root, or null, shows all of it. */
async function setViewRoot(dir, focusPath = null) {
    viewRoot = dir;
    // The filter's cache holds matches for the previous root.
    lastSearchTerm = '';
    cachedMatches = null;
    if (!vExplorer) return;
    vExplorer.container.scrollTop = 0;
    await loadExplorer();
    const index = focusPath ? vExplorer.flatItems.findIndex(x => normPath(x.path) === normPath(focusPath)) : -1;
    if (index >= 0) vExplorer.moveCursor(index, {});
    vExplorer.container.focus({ preventScroll: true });
}

/** One level up from the narrowed folder, keeping the cursor on where it was. */
function showParentOfViewRoot() {
    if (!viewRoot) return;
    setViewRoot(FS.getParentDir(viewRoot), viewRoot);
}

/** The line above the tree that says it is narrowed, and the way back out. */
function syncRootBar() {
    const list = document.getElementById('file-list');
    if (!list) return;
    let bar = document.getElementById('explorer-root-bar');
    if (!viewRoot) {
        if (bar) bar.hidden = true;
        return;
    }
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'explorer-root-bar';
        const button = (icon, label, onClick) => {
            const btn = document.createElement('button');
            btn.className = 'explorer-root-btn';
            btn.title = label;
            btn.setAttribute('aria-label', label);
            btn.appendChild(iconEl(icon, { size: 13 }));
            btn.addEventListener('click', onClick);
            return btn;
        };
        const label = document.createElement('span');
        label.className = 'explorer-root-path';
        bar.append(
            button('arrow-up', t('Up one folder'), showParentOfViewRoot),
            label,
            button('close', t('Show Whole Workspace'), () => setViewRoot(null, viewRoot)),
        );
        list.parentNode.insertBefore(bar, list);
    }
    bar.hidden = false;
    const label = bar.querySelector('.explorer-root-path');
    label.textContent = viewRoot.slice(State.currentDir.length).replace(/^[\\/]+/, '').replace(/\\/g, '/');
    label.title = viewRoot;
}

/** Put the tree's cursor on `path`, file or folder, opening what leads to it. */
export async function revealInTree(path) {
    if (!(await revealDirectory(FS.getParentDir(path)))) return false;
    const index = vExplorer ? vExplorer.flatItems.findIndex(x => normPath(x.path) === normPath(path)) : -1;
    if (index >= 0) {
        vExplorer.moveCursor(index, {});
        vExplorer.container.focus({ preventScroll: true });
    }
    return true;
}

/**
 * Ctrl+Alt+E: the folder list, for the tree's cursor when the tree has the
 * keyboard, else for the file being edited, else the workspace.
 */
export function showInFolderList() {
    if (!window.app || !window.app.showFolderList) return;
    const item = vExplorer && shortcuts.currentScope === 'EXPLORER' ? vExplorer.flatItems[vExplorer.focusedIndex] : null;
    if (item) {
        const isDir = item.type === 'DIRECTORY';
        window.app.showFolderList(isDir ? item.path : FS.getParentDir(item.path), { select: isDir ? null : item.path });
        return;
    }
    const file = window.app.getActiveFile && window.app.getActiveFile();
    if (file && file.type === 'folder-list') return;
    if (file && file.path && isInsideWorkspace(file.path)) {
        window.app.showFolderList(FS.getParentDir(file.path), { select: file.path.replace(/\\/g, '/') });
        return;
    }
    window.app.showFolderList(treeRoot());
}

export function focusExplorer() {
    EL.explorerList.focus();
}

/**
 * Is `path` somewhere the explorer could show?
 *
 * Compared segment by segment, not as a string prefix: "C:/project-backup" and
 * "C:/proj" share their first seven characters and are different folders, and
 * a plain startsWith would send the first one to a tree it is not in.
 */
export function isInsideWorkspace(path) {
    const root = State.currentDir;
    if (!root || !path) return false;
    const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const r = norm(root);
    const t = norm(path);
    return t === r || t.startsWith(r + '/');
}

/**
 * Open the tree down to `dirPath` and put the cursor on it.
 *
 * Every folder between the workspace root and the target is expanded first —
 * a row that is inside a collapsed parent is not in `flatItems` at all, so
 * there would be nothing to focus. The refresh is awaited for the same reason:
 * the rows do not exist until it has run.
 *
 * Returns false when the path is not under the current workspace, which is the
 * caller's cue to hand it to the OS file manager instead.
 */
export async function revealDirectory(dirPath) {
    if (!isInsideWorkspace(dirPath)) return false;
    // Asked for something the narrowed tree does not contain.
    if (viewRoot && !isSameOrInside(viewRoot, dirPath)) await setViewRoot(null);
    const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const target = String(dirPath).replace(/\\/g, '/').replace(/\/+$/, '');
    const r = norm(State.currentDir);
    const tgt = norm(target);

    // Expand from the target up to (but not including) the root: the root row
    // is the tree itself and has no expander of its own.
    let curr = target;
    for (let guard = 0; guard < 64 && norm(curr) !== r; guard++) {
        State.expandedFolders.add(curr);
        const parent = FS.getParentDir(curr);
        if (!parent || parent === curr) break;
        curr = parent;
    }

    // Already true, and still true with no tree built yet: the answer is about
    // whose path this is, not about whether the panel happens to be up.
    if (!vExplorer) return true;
    await vExplorer.refresh();
    const index = vExplorer.flatItems.findIndex((x) => norm(x.path) === tgt);
    // The root itself has no row; showing the top of the tree is the honest
    // answer to "take me to the workspace root".
    if (index < 0) {
        if (tgt === r) vExplorer.container.scrollTop = 0;
        return true;
    }
    vExplorer.setFocus(index, { takeFocus: true });
    return true;
}

// Search Caching
let lastSearchTerm = '';
let lastSearchContentFlag = false;
let cachedMatches = null;

// --- Search Mode (Filtered) ---
async function renderFilteredTree(rootDir, term, searchContent = false) {
    let matches = [];

    // Check Cache
    if (term === lastSearchTerm && searchContent === lastSearchContentFlag && cachedMatches) {
        matches = cachedMatches;
    } else {
        vExplorer.showMessage('Searching...');
        let unlisten = null;
        const currentSearchId = Date.now();
        try {
            unlisten = await FS.onSearchProgress((event) => {
                const { scanned, found, current_path, total, search_id } = event.payload;

                if (search_id && search_id !== currentSearchId) return;

                // Truncate path for display
                let displayPath = current_path || '';
                if (displayPath.length > 30) displayPath = '...' + displayPath.slice(-30);

                let percent = 0;
                if (total > 0) {
                    percent = Math.floor((scanned / total) * 100);
                }

                vExplorer.showProgress(scanned, total, found, displayPath, percent);
            });
            matches = await FS.searchFiles(rootDir, term, searchContent, currentSearchId);

            // Update Cache
            lastSearchTerm = term;
            lastSearchContentFlag = searchContent;
            cachedMatches = matches;
        } catch (e) {
            console.error("Search failed", e);
            vExplorer.showMessage('Search failed: ' + e);
            // Reset Cache on failure
            lastSearchTerm = '';
            cachedMatches = null;
            return;
        } finally {
            if (unlisten) unlisten();
        }
    }

    // The backend's name search looks at every file, so the switch is applied
    // here, on the cached matches too: flipping it needs no new search.
    if (!explorerShowsExternal()) {
        matches = matches.filter(m => m.type === 'DIRECTORY' || !externalKind(m.entry));
    }

    if (matches.length === 0) {
        vExplorer.setData([]); // <--- Clear the old list!
        vExplorer.focusedIndex = -1; // Reset focus
        vExplorer.showMessage('No matches found');
        return;
    }

    vExplorer.clearMessage();

    // Reconstruct Tree Structure (Case Insensitive)
    const nodeMap = new Map();
    const normalize = (p) => p.replace(/\\/g, '/').toLowerCase();
    const rootKey = normalize(rootDir);

    // Auto-expand directories that contain matches
    // We do this by ensuring every node in the path is expanded if we are building a fresh tree
    // But since `State.expandedFolders` is persistent, we might want to just rely on that OR force expansion for search results?
    // UX: For search results, improved behavior is usually to expand everything to show matches.
    // Let's force expand all parent directories of matches in the transient structure logic below.

    const getNode = (path, type = 'DIRECTORY') => {
        const key = normalize(path);
        if (!nodeMap.has(key)) {
            let name = path.split(/[/\\]/).pop();
            if (key === rootKey) name = '';

            nodeMap.set(key, {
                path,
                name,
                type,
                children: []
            });
        }
        return nodeMap.get(key);
    };

    getNode(rootDir, 'DIRECTORY');

    for (const m of matches) {
        const node = getNode(m.path, m.type);

        let curr = m.path;
        let safeCounter = 0;

        while (normalize(curr) !== rootKey) {
            if (safeCounter++ > 50) break;

            const parentPath = FS.getParentDir(curr);
            const parentKey = normalize(parentPath);

            if (parentKey.length < rootKey.length && !rootKey.startsWith(parentKey)) {
                break;
            }

            const parentNode = getNode(parentPath, 'DIRECTORY');
            const currNode = getNode(curr);

            if (!parentNode.children.includes(currNode)) {
                parentNode.children.push(currNode);
            }

            curr = parentPath;
        }
    }

    const flatItems = [];

    const flatten = (node, level) => {
        node.children.sort((a, b) => {
            if (a.type === b.type) return a.name.localeCompare(b.name);
            return a.type === 'DIRECTORY' ? -1 : 1;
        });

        for (const child of node.children) {
            const isExpanded = State.expandedFolders.has(child.path);

            flatItems.push({
                path: child.path,
                name: child.name,
                type: child.type,
                level: level,
                expanded: isExpanded,
                parent: node.path,
                external: child.type === 'DIRECTORY' ? null : externalKind(child.name)
            });

            if (child.type === 'DIRECTORY' && isExpanded) {
                flatten(child, level + 1);
            }
        }
    };

    // Pre-pass: If new search, expand all participating directories
    // Auto-expand directories that contain matches if it's a new search
    if (term !== '' && (term !== lastSearchTerm || searchContent !== lastSearchContentFlag)) {
        for (const m of matches) {
            let curr = m.path;
            let safeCounter = 0;
            while (normalize(curr) !== rootKey) {
                if (safeCounter++ > 50) break;
                State.expandedFolders.add(curr);
                curr = FS.getParentDir(curr);
                if (normalize(curr).length < rootKey.length && !rootKey.startsWith(normalize(curr))) break;
            }
        }
    };

    const rootNode = nodeMap.get(rootKey);
    if (rootNode) flatten(rootNode, 0);

    // Capture focus before update
    let focusedPath = null;
    if (vExplorer.focusedIndex >= 0 && vExplorer.flatItems[vExplorer.focusedIndex]) {
        focusedPath = vExplorer.flatItems[vExplorer.focusedIndex].path;
    }

    vExplorer.setData(flatItems);

    // Restore focus if possible
    if (focusedPath) {
        const newIndex = vExplorer.flatItems.findIndex(x => x.path === focusedPath);
        if (newIndex >= 0) {
            vExplorer.setFocus(newIndex);
        }
    }
}


// --- Action Handlers ---

async function handleNewFile(dir) {
    // Phase 3: Explorer Logic
    // "Explorer context -> New File -> Prompt Name -> Create in selected dir -> Update Explorer"

    // User Request 1-2: Use the same Modal as Tab creation
    const res = await showNewFileModal();
    if (!res) return;

    // Fallback to current dir if no dir provided
    const targetDir = dir || State.currentDir;
    const targetPath = FS.joinPath(targetDir, res.filename);

    try {
        if (await FS.exists(targetPath)) {
            await showAlert('File already exists at that location.', { title: 'New File', kind: 'warning' });
            return;
        }

        // Use the specified encoding
        await FS.writeFile(targetPath, '', res.encoding); // Empty file
        await loadExplorer(true); // Force Refresh
        filesChanged();

        // Optional: Auto-open the newly created file
        if (openFileCallback) openFileCallback(targetPath);
        return targetPath;

    } catch (err) {
        showAlert('Failed to create file: ' + err, { title: 'New File', kind: 'error' });
    }
    return null;
}

/** Returns the folder made, or null. */
async function handleNewFolder(dir) {
    const name = await showCustomInput(t('New Folder'), t('Enter folder name:'));
    if (!name || !name.trim()) return null;
    const targetPath = FS.joinPath(dir, name.trim());
    try {
        if (await FS.exists(targetPath)) {
            await showAlert(t('{name} already exists.', { name: name.trim() }), { title: t('New Folder'), kind: 'warning' });
            return null;
        }
        await FS.createDirectory(targetPath);
    } catch (err) {
        showAlert(String((err && err.message) || err), { title: t('New Folder'), kind: 'error' });
        return null;
    }
    await loadExplorer(true); // Force Refresh
    filesChanged();
    return targetPath;
}

/**
 * Rename `path` to `newName` in the same folder; open tabs follow it. Returns
 * the new path, or null when nothing was renamed.
 */
async function renamePath(path, newName) {
    const name = String(newName || '').trim();
    if (!name || name === FS.getBasename(path)) return null;
    if (/[\\/]/.test(name)) {
        showAlert(t('A name cannot contain a slash.'), { title: t('Rename'), kind: 'warning' });
        return null;
    }
    const parent = FS.getParentDir(path);
    const newPath = FS.joinPath(parent, name);
    try {
        // A change of case only is the same file on Windows: exists() says yes.
        if (normPath(newPath) !== normPath(path) && await FS.exists(newPath)) {
            showAlert(t('{name} already exists.', { name }), { title: t('Rename'), kind: 'warning' });
            return null;
        }
        await FS.rename(path, newPath);
        retargetTabs(path, newPath);
    } catch (err) {
        showAlert(t('Rename failed: {error}', { error: (err && err.message) || err }), { title: t('Rename'), kind: 'error' });
        return null;
    }
    if (vExplorer) vExplorer.dirCache.delete(parent);
    await loadExplorer();
    filesChanged();
    return newPath;
}

/**
 * Tell whoever shows files (the folder list) that the tree has just changed
 * them. Only changes made in the app: nothing watches the disk.
 */
function filesChanged() {
    window.dispatchEvent(new CustomEvent('workspace-files-changed'));
}

function handleRename(path) {
    // Inline rename (F2-style): flip the row's label into an edit field
    // instead of popping a modal. Falls back to the modal only if the row
    // can't be found (e.g. called while the tree is mid-search).
    if (!vExplorer) return;
    const index = vExplorer.flatItems.findIndex(x => x.path === path);
    if (index < 0) return;
    const item = vExplorer.flatItems[index];
    // setFocus FIRST: it scrolls the row into view and synchronously re-renders
    // the virtual list (render() wipes contentHost.innerHTML), which DESTROYS
    // any row node queried beforehand. Querying the fresh row afterwards avoids
    // starting the rename on a detached node — the input was appended to a
    // ghost row and never appeared on screen (both F2 and the context-menu
    // Rename went through this broken path).
    vExplorer.setFocus(index, { takeFocus: true });
    const row = EL.explorerList.querySelector(`[data-index="${index}"]`);
    const label = row ? row.querySelector('.tree-label') : null;
    if (row && label) {
        vExplorer.startRenaming(row, item, label);
    }
}

/**
 * Tabs showing `oldPath`, or anything under it when it is a folder, follow the
 * file to `newPath`. Otherwise the next save writes it back where it was.
 */
function retargetTabs(oldPath, newPath) {
    if (!retargetOpenFileCallback) return;
    const o = String(oldPath).replace(/\\/g, '/');
    const n = String(newPath).replace(/\\/g, '/');
    const open = allOpenFiles();
    const seen = new Set();
    for (const f of open) {
        if (!f || !f.path || seen.has(f.path)) continue;
        seen.add(f.path);
        const p = String(f.path).replace(/\\/g, '/');
        if (p === o) retargetOpenFileCallback(f.path, n);
        else if (p.startsWith(o + '/')) retargetOpenFileCallback(f.path, n + p.slice(o.length));
    }
}

/** Put the cursor on `path` once the tree has been rebuilt, if it is a row. */
function focusPath(path) {
    if (!vExplorer || !path) return;
    const index = vExplorer.flatItems.findIndex(x => normPath(x.path) === normPath(path));
    if (index >= 0) {
        vExplorer.selectOnly(index);
        vExplorer.setFocus(index, { takeFocus: true });
    }
}

async function handleDelete(pathOrPaths, { permanent = false } = {}) {
    const paths = outermostPaths(Array.isArray(pathOrPaths) ? pathOrPaths : [pathOrPaths]);
    if (!paths.length) return;
    const what = paths.length === 1 ? FS.getBasename(paths[0]) : t('{n} items', { n: paths.length });
    const message = permanent
        ? t('Permanently delete {name}? This cannot be undone.', { name: what })
        : t('Move {name} to the Recycle Bin?', { name: what });
    const shouldDelete = await showCustomConfirm(t('Delete'), message);
    if (!shouldDelete) return;

    // Where the cursor goes afterwards: the first surviving row below the
    // deleted ones, or the one above — not back to the top of the tree.
    let after = null;
    if (vExplorer) {
        const gone = (p) => paths.some(d => isSameOrInside(d, p));
        const first = vExplorer.flatItems.findIndex(x => gone(x.path));
        if (first >= 0) {
            const next = vExplorer.flatItems.slice(first + 1).find(x => !gone(x.path))
                || vExplorer.flatItems.slice(0, first).reverse().find(x => !gone(x.path));
            after = next ? next.path : null;
        }
    }

    for (const path of paths) {
        if (closeFileCallback) await closeFileCallback(path);
        if (closeFilesUnderDirCallback) await closeFilesUnderDirCallback(path);
    }
    try {
        if (permanent) {
            for (const path of paths) await FS.removeFile(path);
        } else {
            // The Recycle Bin, as in Explorer. This used to delete outright.
            await FS.trashPaths(paths);
        }
    } catch (err) {
        showAlert(t('Delete failed: {error}', { error: (err && err.message) || err }), { title: t('Delete'), kind: 'error' });
    }
    if (clipboardAction) {
        clipboardAction.paths = clipboardAction.paths.filter(p => !paths.some(d => isSameOrInside(d, p)));
        if (!clipboardAction.paths.length) clipboardAction = null;
    }
    await loadExplorer(true); // Force Refresh
    focusPath(after);
    filesChanged();
}

/**
 * Copy or cut: remembered here for Paste, and put on the OS clipboard as well
 * so the files can be pasted into Explorer too.
 */
async function setClipboard(type, paths) {
    const list = outermostPaths(Array.isArray(paths) ? paths : [paths]);
    const entry = { type, paths: list, seq: null };
    clipboardAction = entry;
    if (vExplorer) vExplorer.redraw(); // dims the cut rows, undims the previous cut
    try {
        entry.seq = await FS.setClipboardFiles(list);
    } catch (e) {
        console.warn('Explorer: could not put the files on the OS clipboard', e);
    }
}

function handleCopy(paths) {
    return setClipboard('copy', paths);
}
function handleCut(paths) {
    return setClipboard('cut', paths);
}

/** Copy Path / Copy Relative Path: one path per line, as text. */
async function copyPathsAsText(paths, relative) {
    const root = State.currentDir ? String(State.currentDir).replace(/\\/g, '/').replace(/\/+$/, '') : '';
    const lines = paths.map((p) => {
        const fwd = String(p).replace(/\\/g, '/');
        if (relative && root && isSameOrInside(root, fwd)) return fwd.slice(root.length + 1) || '.';
        // Absolute paths in the OS's own form, ready for a shell or a dialog.
        return fwd.replace(/\//g, '\\');
    });
    try {
        await navigator.clipboard.writeText(lines.join('\n'));
    } catch (e) {
        console.warn('Explorer: copy path failed', e);
    }
}

/**
 * Paste into `targetDir`.
 *
 * Our own Copy/Cut wins only while it is still the latest thing on the OS
 * clipboard. It used to win for good: once anything had been copied in the
 * tree, files copied in Explorer afterwards could never be pasted here.
 */
async function handlePaste(targetDir) {
    if (!targetDir) return [];
    let osSeq = null;
    try { osSeq = await FS.clipboardSequence(); } catch (_) { /* no OS clipboard: ours it is */ }
    const ours = clipboardAction && clipboardAction.paths.length ? clipboardAction : null;
    const oursIsLatest = !!ours && (!osSeq || !ours.seq || osSeq === ours.seq);

    let type = 'copy';
    let sources = [];
    if (oursIsLatest) {
        type = ours.type;
        sources = ours.paths;
    } else {
        try { sources = (await FS.pasteFiles()) || []; } catch (_) { sources = []; }
    }
    if (!sources.length) return [];

    const done = await transferInto(targetDir, sources, type === 'cut' ? 'move' : 'copy');
    // Stopped at the question: what was not moved is still cut, to paste again.
    if (type === 'cut' && clipboardAction === ours) {
        if (done.cancelled) {
            const left = [];
            for (const p of ours.paths) if (await FS.exists(p)) left.push(p);
            ours.paths = left;
        }
        if (!done.cancelled || !ours.paths.length) clipboardAction = null;
    }
    await loadExplorer(true);
    if (done.length) focusPath(done[done.length - 1]);
    filesChanged();
    return done;
}

/**
 * Ask what to do about a name already taken in the destination.
 * Resolves to { choice: 'overwrite' | 'both' | 'cancel', all }, where `all`
 * answers for the `remaining` items after this one too.
 */
async function askNameConflict(name, isDir, remaining) {
    let box = null;
    let content = null;
    if (remaining > 0) {
        content = document.createElement('label');
        content.style.cssText = 'display:flex; align-items:center; gap:7px; margin-top:12px; cursor:pointer;';
        box = document.createElement('input');
        box.type = 'checkbox';
        content.append(box, document.createTextNode(t('Do the same for the remaining {n}', { n: remaining })));
    }
    const taken = isDir
        ? t('A folder named {name} is already in the destination.', { name })
        : t('{name} is already in the destination.', { name });
    const choice = await showDialog({
        title: t('Name already taken'),
        kind: 'warning',
        message: `${taken}\n${t('Overwriting moves the existing one to the Recycle Bin and puts the new one in its place.')}`,
        content,
        buttons: [
            { label: t('Cancel'), value: 'cancel', cancel: true },
            { label: t('Overwrite'), value: 'overwrite' },
            // The answer that loses nothing is the one Enter gives.
            { label: t('Keep both (as a copy)'), value: 'both', primary: true },
        ],
    });
    return { choice: choice || 'cancel', all: !!(box && box.checked) };
}

/**
 * Put `src` in the place of `dest`, which goes to the Recycle Bin.
 *
 * The new one is brought in under a free name first. Only once it is all there
 * does the old one go, so a copy that fails half-way has replaced nothing.
 */
async function replaceWith(src, dest, isDir, mode) {
    const dir = FS.getParentDir(dest);
    const temp = FS.joinPath(dir, await freeCopyName(dir, FS.getBasename(dest), isDir));
    await (mode === 'copy' ? FS.copyPath(src, temp) : FS.movePath(src, temp));
    try {
        await FS.trashPaths([dest]);
    } catch (err) {
        // The old one stays, so take the new one back out.
        try { await (mode === 'copy' ? FS.trashPaths([temp]) : FS.movePath(temp, src)); } catch (_) { /* left beside it */ }
        throw err;
    }
    await FS.movePath(temp, dest);
}

/**
 * Copy or move `sources` into `targetDir`. Returns the paths created, with
 * `cancelled` set on the list when the user stopped it part-way.
 *
 * A name already taken is asked about: overwrite, or keep both (" copy" added).
 * Copying a file into the folder it is already in is not asked about — there is
 * nothing to overwrite but itself, so Ctrl+C, Ctrl+V stays a duplicate.
 */
async function transferInto(targetDir, sources, mode) {
    const errors = [];
    const created = [];
    let forAll = null;
    const list = outermostPaths(sources);
    for (const [i, src] of list.entries()) {
        const fwd = String(src).replace(/\\/g, '/');
        const name = FS.getBasename(fwd);
        try {
            const sameFolder = normPath(FS.getParentDir(fwd)) === normPath(targetDir);
            // Already where it is going: nothing to do, nothing to report.
            if (mode === 'move' && sameFolder) continue;
            if (isSameOrInside(fwd, targetDir)) {
                errors.push(mode === 'copy'
                    ? t('{name}: cannot copy a folder into itself', { name })
                    : t('{name}: cannot move a folder into itself', { name }));
                continue;
            }
            let isDir = false;
            try { isDir = await invoke('path_is_dir', { path: fwd }); } catch (_) { /* treat as a file */ }

            let dest = FS.joinPath(targetDir, name);
            let overwrite = false;
            if (await FS.exists(dest)) {
                if (!sameFolder) {
                    let choice = forAll;
                    if (!choice) {
                        const answer = await askNameConflict(name, isDir, list.length - i - 1);
                        choice = answer.choice;
                        if (answer.all) forAll = choice;
                    }
                    if (choice === 'cancel') {
                        created.cancelled = true;
                        break;
                    }
                    overwrite = choice === 'overwrite';
                }
                if (!overwrite) dest = FS.joinPath(targetDir, await freeCopyName(targetDir, name, isDir));
            }
            if (overwrite) await replaceWith(fwd, dest, isDir, mode);
            else if (mode === 'copy') await FS.copyPath(fwd, dest);
            else await FS.movePath(fwd, dest);
            if (mode === 'move') retargetTabs(fwd, dest);
            created.push(dest);
        } catch (err) {
            errors.push(`${name}: ${(err && err.message) || err}`);
        }
    }
    if (errors.length) {
        showAlert(errors.join('\n'), { title: mode === 'copy' ? t('Copy') : t('Move'), kind: 'error' });
    }
    return created;
}

/**
 * A drop onto the tree. Rows dragged within it move (Ctrl: copy); files
 * dragged in from outside the app are copied in.
 */
async function handleDropEvent(e, targetDir) {
    const dt = e.dataTransfer;
    const internal = dragPaths;
    dragPaths = null;
    let sources;
    let mode;
    if (internal) {
        sources = internal;
        mode = (e.ctrlKey || e.metaKey) ? 'copy' : 'move';
    } else if (Array.from(dt.types || []).includes('application/x-editor-item')) {
        sources = (dt.getData('text/plain') || '').split('\n').filter(Boolean);
        mode = (e.ctrlKey || e.metaKey) ? 'copy' : 'move';
    } else {
        // Read the File objects now: the drop's dataTransfer is emptied once
        // this handler returns, and the paths are only known asynchronously.
        const files = Array.from(dt.files || []);
        sources = await resolveDroppedPaths(files);
        mode = 'copy';
        if (!sources.length && files.length) {
            showAlert(t('Could not open the dropped files.'), { title: t('Copy'), kind: 'error' });
            return [];
        }
    }
    if (!sources.length) return [];

    const done = await transferInto(targetDir, sources, mode);

    // Cut-then-dragged: the cut is used up.
    if (mode === 'move' && clipboardAction && clipboardAction.type === 'cut') {
        clipboardAction.paths = clipboardAction.paths.filter(p => !sources.some(src => normPath(src) === normPath(p)));
        if (!clipboardAction.paths.length) clipboardAction = null;
    }

    await loadExplorer(true);
    if (done.length) focusPath(done[done.length - 1]);
    filesChanged();
    return done;
}

/**
 * The tree's file operations, for the folder list (views/FolderListView.js).
 * One set of rules for both: the same clipboard, the same question
 * when a name is taken, and a drag from either side is a move on the other.
 */
export const fileOps = {
    newFile: handleNewFile,
    newFolder: handleNewFolder,
    copy: handleCopy,
    cut: handleCut,
    paste: handlePaste,
    rename: renamePath,
    delete: handleDelete,
    copyPaths: copyPathsAsText,
    isCut: (path) => !!clipboardAction && clipboardAction.type === 'cut'
        && clipboardAction.paths.some((p) => normPath(p) === normPath(path)),
    /** Start dragging rows; `onEnd` runs when the drag is over, wherever it ended. */
    beginDrag: (e, paths, onEnd) => beginRowDrag(e, paths, onEnd),
    endDrag: () => { if (!nativeDragRunning) dragPaths = null; },
    acceptsDrop: (e, dir) => acceptsDrop(e, dir),
    dropEffect: (e) => dropEffectFor(e),
    /**
     * What a drop would really do, 'move' or 'copy'. The OS drag can only
     * offer a copy, so its cursor says "copy" even for a move.
     */
    dropMode: (e) => {
        const types = Array.from((e.dataTransfer && e.dataTransfer.types) || []);
        const ours = !!dragPaths || types.includes('application/x-editor-item');
        return ours && !(e.ctrlKey || e.metaKey) ? 'move' : 'copy';
    },
    drop: (e, dir) => handleDropEvent(e, dir),
    refreshTree: () => loadExplorer(true),
};

export function showExplorerStatus(scanned, total, found, path, percent) {
    if (vExplorer) vExplorer.showProgress(scanned, total, found, path, percent);
}

export function clearExplorerStatus() {
    if (vExplorer) vExplorer.clearMessage();
}
