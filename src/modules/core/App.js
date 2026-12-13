import { State } from './Store.js';
import { EL } from './Constants.js';
import { configureMarkdown } from '../utils/Markdown.js';
import { initLayout } from './Layout.js';
import { initExplorer, loadExplorer, showInFolderList } from './Explorer.js';
import { openFile, retargetOpenFile, createNewFileAction, createNewFileOfType, saveCurrentFile, saveFiles, needsSaveLocation, unsavedReport, saveCurrentFileAs, updateStatusBar, closeFileByPath, closeFilesUnderDir, closeAllTabs, renderEditor, renderTabs, setActiveTab, formatCurrentFile, closeTab, focusEditor, triggerCopy, triggerCut, triggerPaste, getCurrentView, getActiveFile, compareWithDisk, openCompareEditor, toggleWhitespace, setFileEol, restoreSession } from './Editor.js';
import { activePane, paneActiveIndex, paneFiles, tabsByRecentUse } from './Panes.js';
import { flushSession, suspend as sessionSuspend, resume as sessionResume } from './Session.js';
import { ContextMenu } from '../ui/ContextMenu.js';

// ...


import { shortcuts } from './ShortcutManager.js';
import { SHORTCUTS } from './ShortcutDefinitions.js';
import { initSearch, toggleSearch, findNext, findPrev, replaceNext } from '../ui/Search.js';
import { initEditorFullScreen } from '../ui/EditorFullScreen.js';
// import 'highlight.js/styles/github.css'; // REMOVED: Conflicts with Dark Mode (White Background) 
import { initVimMode } from '../editors/Vim.js';
import { initWelcomeScreen, showWelcomeScreen, hideWelcomeScreen } from '../ui/WelcomeScreen.js';
import { toggleWorkspaceMenu } from '../ui/WorkspaceMenu.js';
import { toggleFolderJumpOverlay } from '../ui/FolderJumpPanel.js';
import { syncFolderJumpTray } from '../ui/FolderJumpSettings.js';
import { RecentFiles } from '../utils/RecentFiles.js';
import { initSettingsModal, applyTheme } from '../ui/SettingsModal.js';
import { effectiveTheme } from '../utils/WorkspaceTheme.js';
import { toggleShortcutGuide } from '../ui/ShortcutGuide.js';
import { CommandPalette, initCommandPalette } from '../ui/CommandPalette.js';
import { initEmptyPaneGuide, renderEmptyPaneGuide } from '../ui/EmptyPaneGuide.js';
import { applyIcons, iconEl } from '../ui/Icons.js';
import { collectOutline, jumpToOutlineItem } from '../ui/OutlineModal.js';
import { FileSearchModal, searchWorkspaceFiles, hitPath, preloadWorkspaceFiles } from '../ui/FileSearchModal.js';
import { GrepModal } from '../ui/GrepModal.js';
import { focusExplorer } from './Explorer.js';
import { terminalManager } from '../ui/TerminalManager.js';
import GitPanel from '../ui/GitPanel.js';
import { initGitAuth } from '../ui/GitAuthDialog.js';
import { lspClient } from '../lsp/LspClient.js';
import { SyntaxHighlighter } from '../utils/SyntaxHighlighter.js';
import { NotesPanel } from '../ui/NotesPanel.js';
import { aiChatPanel } from '../ui/AiChatPanel.js';
import { SelectionActions } from '../ui/SelectionActions.js';
import { DailyNotes } from '../utils/DailyNotes.js';

// Initialize Tauri (Auto-handled by lib, but we might want explicit setup if needed)
import { invoke } from '@tauri-apps/api/core';
import { Toast } from '../ui/Toast.js';
import PrintPreview from '../ui/PrintPreview.js';
import { initDroppedFiles, isExternalFileDrag, resolveDroppedPaths } from '../utils/DroppedFiles.js';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import { showConfirm, showAlert, showDialog } from '../ui/Dialog.js';
import { applyI18n, t } from '../utils/I18n.js';
import { applyAiClass } from '../utils/AiPrefs.js';


import { listen } from '@tauri-apps/api/event';

// ... other imports ...

// Overlay scrollbars: the thumb is transparent until the element is hovered
// (CSS) or actively scrolling. Scroll events fire for wheel, keyboard (arrows /
// PageUp / Space) and programmatic scrolls alike, so one capture-phase listener
// covers every scrollable region without per-element wiring.
function initScrollbarAutoHide() {
    const timers = new WeakMap();
    document.addEventListener('scroll', (e) => {
        const el = e.target;
        if (!el || el === document || el.nodeType !== 1) return;
        el.classList.add('is-scrolling');
        clearTimeout(timers.get(el));
        timers.set(el, setTimeout(() => el.classList.remove('is-scrolling'), 900));
    }, true); // capture: scroll doesn't bubble
}

/**
 * Startup safety net.
 *
 * The window is created with `visible: false` (tauri.conf.json) so the user
 * never sees an unpainted white rectangle while the frontend boots. The cost of
 * that trade is that the FRONTEND owns making the window appear — and when boot
 * threw on the way there, the process stayed alive with no window at all. From
 * the outside that is an application that does nothing when you launch it, with
 * no error, no log the user can reach, and nothing to report. A corrupt session
 * file was enough to cause it.
 *
 * So: every exit from boot ends at `showMainWindow()` — success, throw, or a
 * hang that never returns — and a failure puts the error on screen instead of
 * leaving a blank window behind.
 */
let _windowShown = false;
let _bootFinished = false;

/** Reveal the main window. Idempotent — the watchdog and the normal path race. */
function showMainWindow() {
    if (_windowShown) return;
    _windowShown = true;
    try {
        getCurrentWindow().show();
    } catch (e) {
        console.error('Failed to show window', e);
    }
}

/**
 * Boot failed. Show the window anyway and put the error somewhere the user can
 * read and copy it, rather than leaving them with a window that never appears.
 *
 * Built with createElement/textContent, not innerHTML: this runs when the app
 * is already in an unknown state, and an error message is the last place that
 * should be able to inject markup.
 */
function reportBootFailure(err) {
    console.error('Startup failed', err);
    try {
        const detail = (err && (err.stack || err.message)) || String(err);

        const box = document.createElement('div');
        box.setAttribute('role', 'alert');
        box.style.cssText = 'position:fixed; inset:0; z-index:99999; overflow:auto;'
            + 'display:flex; flex-direction:column; gap:12px; padding:32px;'
            + 'background:var(--bg-color,#1e1e1e); color:var(--text-color,#ddd);'
            + 'font-family:system-ui,sans-serif; font-size:14px; line-height:1.6;';

        const title = document.createElement('h2');
        title.textContent = t('J.H Editor failed to start');
        title.style.cssText = 'margin:0; font-size:18px;';

        const hint = document.createElement('p');
        // One key for the whole sentence. Splitting a sentence across keys
        // makes it untranslatable — word order is not the same in every
        // language, so a translator needs the whole thought.
        hint.textContent = t('The editor could not finish loading. The error is below — please include it when reporting this. Restarting may clear it; if it persists, the saved session may be corrupt.');
        hint.style.cssText = 'margin:0; max-width:70ch; opacity:.85;';

        const pre = document.createElement('pre');
        pre.textContent = detail;
        pre.style.cssText = 'margin:0; padding:12px; border-radius:4px; overflow:auto;'
            + 'background:rgba(127,127,127,.15); white-space:pre-wrap; user-select:text;';

        box.append(title, hint, pre);
        document.body.appendChild(box);
    } catch (_) {
        /* The error reporter must never be the thing that throws. */
    }
    showMainWindow();
}

// Nothing was watching for uncaught errors at all, so a failure during boot was
// invisible from inside the app.
//
// These deliberately do NOT paint the failure screen. Plenty of things reject
// during boot without boot having failed — the AI agent being offline, an LSP
// server that is not installed — and covering the editor with "failed to start"
// because a background connect gave up would be worse than the bug this whole
// block exists to fix. The screen is reserved for `bootstrap()` itself
// throwing, which is the only signal that actually means boot did not finish.
// What these guarantee is the part that matters: whatever goes wrong, the user
// gets a window rather than a process with no UI.
window.addEventListener('error', (e) => {
    if (_bootFinished) return;
    console.error('Uncaught error during startup', e.error || e.message);
    showMainWindow();
});
window.addEventListener('unhandledrejection', (e) => {
    if (_bootFinished) return;
    console.error('Unhandled rejection during startup', e.reason);
    showMainWindow();
});

async function bootstrap() {
    let gitPanel = null;

    initScrollbarAutoHide();
    // Static chrome declares icons as data-icon and they are drawn here.
    // Safe to do before paint: the window is still hidden, so there is no
    // moment where the buttons are visibly empty.
    applyIcons();
    applyI18n();

    // Persist the session + unsaved drafts on the way out. `pagehide` fires for
    // window close/reload where `beforeunload` may not in a webview, and
    // `visibilitychange` covers the app being hidden/killed by the OS.
    const _flush = () => { try { flushSession(); } catch (_) { /* ignore */ } };
    window.addEventListener('pagehide', _flush);
    window.addEventListener('beforeunload', _flush);
    // Hidden also means "switched to another app", so only rewrite drafts that
    // actually changed since the last write — see flushSession().
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'hidden') return;
        try { flushSession({ onlyPending: true }); } catch (_) { /* ignore */ }
    });

    // 1. Custom Title Bar Controls
    try {
        const appWindow = getCurrentWindow();
        const minimizeBtn = document.getElementById('titlebar-minimize');
        const maximizeBtn = document.getElementById('titlebar-maximize');
        const closeBtn = document.getElementById('titlebar-close');

        if (minimizeBtn) minimizeBtn.addEventListener('click', () => appWindow.minimize());
        if (maximizeBtn) maximizeBtn.addEventListener('click', async () => {
            const maximized = await appWindow.isMaximized();
            if (maximized) {
                await appWindow.unmaximize();
            } else {
                await appWindow.maximize();
            }
        });
        if (closeBtn) closeBtn.addEventListener('click', () => appWindow.close());
    } catch (e) {
        console.error('Title bar init failed:', e);
    }

    // 2. Initialize UI Components
    try {
        initLayout();
        initExplorer(openFile, { closeFileByPath, closeFilesUnderDir, retargetOpenFile });   // Pass callback for 'OpenFile' and 'CloseFile'
        initSearch(renderEditor); // Pass callback for 'renderEditor'
        initEditorFullScreen();
        initVimMode();
        initSettingsModal();
    } catch (e) {
        console.error('Core UI initialization failed', e);
    }

    // 2.1 Post-Initial Paint Initializations (Performance Tuning)
    const deferInits = () => {
        try {
            // Terminal, LSP & SyntaxHighlighter
            terminalManager.init();
            // ターミナルを「タブに表示」にしたとき、Editor がタブの中に置く
            window.app.mountTerminal = (container) => terminalManager.mountTab(container);
            lspClient.init();
            // Refresh the status bar's LSP warning when a server's availability
            // changes (start_lsp resolves asynchronously after a file opens).
            lspClient.onServerStatusChange = () => { try { updateStatusBar(); } catch (_) {} };
            SyntaxHighlighter.init().then(() => {
                // Re-render highlights in the active view once the highlighter is ready
                const view = getCurrentView();
                if (view && typeof view._renderHighlights === 'function') {
                    view._renderHighlights();
                } else if (view) {
                    // For MarkdownView and other views, trigger full re-render
                    renderEditor();
                }
            }).catch(e => console.warn('SyntaxHighlighter init failed:', e));

            // Git Panel
            gitPanel = new GitPanel();
            const gitContainer = document.getElementById('explorer-git-panel');
            if (gitContainer) gitContainer.appendChild(gitPanel.element);

            window.addEventListener('git-status-updated', (e) => {
                const status = e.detail;
                const branchEl = document.getElementById('status-git-branch');
                if (branchEl) {
                    if (status && status.branch) {
                        branchEl.classList.add('jh-icon-row');
                        branchEl.replaceChildren(
                            iconEl('branch', { size: 12 }),
                            document.createTextNode(status.branch),
                        );
                        branchEl.style.display = 'inline';
                    } else {
                        branchEl.style.display = 'none';
                    }
                }
            });

            // Make git panel globally accessible for auto-refresh
            window.app.gitPanel = gitPanel;

            // Heavy visual/parse stuff. Mermaid is NOT initialised here: it is
            // 2.7 MB that most sessions never draw a diagram with, and
            // renderMermaid() loads and initialises it on the first one.
            configureMarkdown();

        } catch (e) {
            console.error('Deferred initialization failed', e);
        }
    };

    if (window.requestIdleCallback) {
        window.requestIdleCallback(deferInits);
    } else {
        setTimeout(deferInits, 500);
    }

    /**
     * Enter the editor with NO workspace.
     *
     * "Open File" and "New File" are the answer to "I just want to write
     * something", so neither adopts a folder. That has to be done explicitly:
     * the explorer, workspace grep and the Git panel all key off
     * `State.currentDir`, and leaving it set — or leaving the empty explorer
     * on screen — presents a workspace the user never chose.
     *
     * Same shape as the single-file launch argument path (`checkLaunchArgs`),
     * which is why both go through here instead of each doing it their own way.
     */
    function startWorkspaceless() {
        State.currentDir = '';
        applyTheme(effectiveTheme(''));
        State.isExplorerVisible = false;
        if (EL.explorer) EL.explorer.style.display = 'none';
        showMainLayout();
    }
    window.app.startWorkspaceless = startWorkspaceless;

    /**
     * Put the editor on screen before something is put INTO it.
     *
     * Ctrl+N and the command palette both work from the Welcome screen, and
     * what they made there was made behind it: the buffer was created, the tab
     * was added, `#main-layout` was still `display: none` and the user was
     * looking at the Welcome screen the whole time. From the outside the
     * keystroke did nothing.
     *
     * A hidden layout means the Welcome screen, and the Welcome screen means no
     * workspace — `switchProject` is never left without showing it. So entering
     * the editor from here is entering it workspace-less, which is what the
     * Welcome screen's own New File / Open File buttons do.
     */
    function ensureEditorVisible() {
        const mainLayout = document.getElementById('main-layout');
        if (mainLayout && getComputedStyle(mainLayout).display !== 'none') return;
        startWorkspaceless();
    }
    window.app.ensureEditorVisible = ensureEditorVisible;

    // 2.2 Welcome Screen (Visible Part)
    initWelcomeScreen(
        async (path) => {
            await switchProject(path);
            showMainLayout();
        },
        {
            onOpenFile: async (path) => {
                startWorkspaceless();
                await openFile(path);
                window.app.updateWindowTitle?.(path);
            },
            onNewFile: () => {
                startWorkspaceless();
                createNewFileAction();
            },
            // The same as the explorer's workspace menu: folders open in other
            // windows head the list, and picking one brings that window forward.
            getOpenWorkspaces: () => invoke('list_open_workspaces'),
            onFocusWindow: (path) => invoke('open_folder_as_workspace', { path })
                .catch((e) => console.error('Failed to focus window', e)),
        },
    );

    async function switchProject(path) {
        // Persist the OUTGOING project's session before anything closes, then
        // pause persistence: closeAllTabs() empties the tab list while
        // State.currentDir still points at the old project, which would
        // otherwise save an empty session over it.
        flushSession();
        sessionSuspend();
        let closed;
        try {
            // 1. Close all tabs with dirty check
            closed = await closeAllTabs();
        } finally {
            if (!closed) sessionResume(); // aborted → put persistence back
        }
        if (!closed) return false;

        // 2. Set State and Root (per-window; the backend keys this by window).
        State.currentDir = path;
        // Each workspace can carry its own theme (Settings), so windows on
        // different projects can be told apart at a glance.
        applyTheme(effectiveTheme(path));
        sessionResume(); // now scoped to the NEW workspace
        // Every way in (Welcome screen, the explorer's workspace menu, a
        // workspace passed on the command line) lands in the history.
        RecentFiles.recordWorkspace(path);
        await invoke('set_workspace_root', { path });
        updateWindowTitle();
        loadExplorer();
        
        // 3. Restart Terminal
        if (terminalManager) {
            await terminalManager.restart();
        }

        // 4. Git Repo Selection — no dialog: default to the first repo found and
        // remember the full list so the Git panel can switch between them.
        try {
            const repos = await invoke('find_git_repos', { path });
            const toAbs = (r) => (r === '.' ? path : `${path}/${r}`.replace(/\\/g, '/'));
            State.gitRepos = repos.map(r => ({
                name: r === '.' ? 'Root Repository' : r,
                path: toAbs(r)
            }));
            State.gitRoot = repos.length > 0 ? toAbs(repos[0]) : path;
            if (gitPanel) gitPanel.refresh();
        } catch (e) {
            console.error('Failed to detect Git repos:', e);
            State.gitRepos = [];
            State.gitRoot = path;
        }

        // 5. Reopen the tabs this workspace had last time (and recover any
        //    unsaved edits). Non-fatal: a broken session must not block opening
        //    the project.
        try {
            await restoreSession();
        } catch (e) {
            console.warn('Session restore failed:', e);
        }

        window.dispatchEvent(new CustomEvent('app:project-switched', { detail: { path } }));
        return true;
    }

    // Expose switchProject globally
    window.app.switchProject = switchProject;

    // Open a SPECIFIC workspace/file in a new window (same process). Empty path
    // is NOT substituted with the current dir — callers pass what they mean.
    window.app.openWorkspaceInNewWindow = async (path) => {
        try {
            await invoke('create_app_window', { path: path || '' });
        } catch (e) {
            console.error('Failed to open new window', e);
        }
    };

    // Open a brand-new, workspace-less process (lands on the Welcome screen).
    window.app.openNewWindow = () => window.app.openWorkspaceInNewWindow('');

    // Bring THIS window to the foreground (used when a file is opened here).
    async function activateWindow() {
        try {
            const w = getCurrentWindow();
            if (w.unminimize) await w.unminimize();
            if (w.show) await w.show();
            await w.setFocus();
        } catch (e) { /* non-critical */ }
    }
    window.app.activateWindow = activateWindow;

    // Set the OS window title (taskbar / thumbnails) to the workspace name — or
    // the file name for a workspace-less window — so multiple windows are
    // distinguishable. Falls back to the plain app name.
    const baseName = (p) => String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || '';
    function updateWindowTitle(fileName) {
        let label = '';
        if (State.currentDir) label = baseName(State.currentDir);
        else if (fileName) label = baseName(fileName);
        const title = label ? `${label} — J.H Editor` : 'J.H Editor';
        try { getCurrentWindow().setTitle(title); } catch (_) { /* non-critical */ }
    }
    window.app.updateWindowTitle = updateWindowTitle;

    const showMainLayout = () => {
        hideWelcomeScreen();
        const mainLayout = document.getElementById('main-layout');
        if (mainLayout) {
            mainLayout.style.display = 'flex';
            window.dispatchEvent(new Event('resize'));
        }
    };

    // Normalize a filesystem path for case/slash-insensitive comparison.
    const normPath = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const isUnderDir = (file, dir) => {
        if (!dir) return false;
        const f = normPath(file), d = normPath(dir);
        return f === d || f.startsWith(d + '/');
    };

    // Route an externally-requested path (double-click / single-instance) to the
    // right process: a folder opens here as a workspace; a file opens here if it
    // lives under THIS workspace, otherwise it is handed to the process that owns
    // its workspace, or opened in a fresh workspace-less process.
    async function handleIncomingPath(target) {
        if (!target) return false;
        try {
            const isDir = await invoke('path_is_dir', { path: target }).catch(() => false);
            if (isDir) {
                await switchProject(target);
                showMainLayout();
                await activateWindow();
                return true;
            }
            // File: prefer this window when it owns the containing workspace.
            if (isUnderDir(target, State.currentDir)) {
                await openFile(target);
                showMainLayout();
                await activateWindow();
                return true;
            }
            // Not under this window's workspace. If THIS window has no workspace,
            // open here; otherwise open a fresh workspace-less window. (Routing a
            // file to another window that owns it is done in the backend's
            // single-instance handler for OS double-clicks.)
            if (!State.currentDir) {
                State.isExplorerVisible = false;
                if (EL.explorer) EL.explorer.style.display = 'none';
                await openFile(target);
                showMainLayout();
                await activateWindow();
                return true;
            }
            await invoke('create_app_window', { path: target }).catch(() => {});
            return false;
        } catch (e) {
            console.error('handleIncomingPath failed', e);
            return false;
        }
    }
    window.app.handleIncomingPath = handleIncomingPath;

    // Backend asked a specific window to open a file. The payload carries the
    // target window label; ignore events meant for other windows (Tauri v2 global
    // `listen` receives events regardless of the emit target).
    const myLabel = (() => { try { return getCurrentWindow().label; } catch (_) { return null; } })();
    listen('open-external-file', async (event) => {
        const p = event.payload;
        const path = (typeof p === 'string') ? p : (p && p.path);
        const targetLabel = (p && typeof p === 'object') ? p.label : null;
        if (targetLabel && myLabel && targetLabel !== myLabel) return; // not for this window
        if (path) {
            try {
                await openFile(path);
                showMainLayout();
                updateWindowTitle(path);
                await activateWindow();
            } catch (e) { console.error('open-external-file failed', e); }
        }
    }).catch(e => console.error('Failed to register open-external-file listener', e));

    // A shortcut cannot tell you it exists, so the shortcut guide gets a
    // permanent, visible way in. It shows its own key, so it is a lesson as
    // much as a button.
    // The always-visible way in. It used to open the shortcut GUIDE, which
    // only lists things and only the things that have a key bound; it now
    // opens the palette, which lists everything and runs it. The guide is
    // still one row down the palette, and still on F1.
    EL.statusCommandsBtn?.addEventListener('click', () => CommandPalette.toggle());

    // 3. Global Event Listeners
    if (EL.newFileBtn) EL.newFileBtn.addEventListener('click', createNewFileAction);
    if (EL.newTabBtn) EL.newTabBtn.addEventListener('click', createNewFileAction);

    // Beside the "+": the other things that start from nothing. The scratch
    // comparison belongs here, and had no control anywhere on screen.
    const newTabMenuBtn = document.getElementById('new-tab-menu-btn');
    if (newTabMenuBtn) {
        const showNewTabMenu = (e) => {
            const r = newTabMenuBtn.getBoundingClientRect();
            ContextMenu.show({
                preventDefault: () => e.preventDefault(),
                stopPropagation: () => e.stopPropagation(),
                pageX: r.left,
                pageY: r.bottom,
            }, [
                { icon: 'file-plus', label: t('New File'), hint: shortcuts.bindingFor('app:new-file'), action: () => createNewFileAction() },
                { icon: 'note', label: t('New Note'), hint: shortcuts.bindingFor('app:new-note'), action: () => NotesPanel.open({ create: true }) },
                { icon: 'file-plus', label: t('New JH Doc…'), action: () => newJhDoc() },
                { icon: 'file-code', label: t('Edit This HTML as JH Doc (YAML)'), action: () => jhdocFromHtml() },
                { type: 'separator' },
                { icon: 'compare', label: t('Compare Scratch Text'), hint: shortcuts.bindingFor('app:open-compare'), action: () => openCompareEditor() },
            ]);
        };
        newTabMenuBtn.addEventListener('click', showNewTabMenu);
        newTabMenuBtn.addEventListener('contextmenu', showNewTabMenu);
        EL.newTabBtn?.addEventListener('contextmenu', showNewTabMenu);
    }
    if (EL.saveBtn) EL.saveBtn.addEventListener('click', saveCurrentFile);

    // Title bar: Notes button opens the quick-notes panel; Ctrl+Click opens
    // today's daily note instead (both are reachable without the command palette).
    const notesBtn = document.getElementById('notes-btn');
    if (notesBtn) {
        notesBtn.addEventListener('click', (e) => {
            if (e.ctrlKey || e.metaKey) DailyNotes.openToday();
            else NotesPanel.open();
        });
        notesBtn.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            DailyNotes.openToday();
        });
    }

    // Set below once the folder button is wired; app:workspace-menu calls it.
    let openWorkspaceMenu = () => {};
    const openFolderJump = () => toggleFolderJumpOverlay({
        openWorkspace: async (path) => {
            await switchProject(path);
            showMainLayout();
        },
        openInNewWindow: (path) => invoke('create_app_window', { path }),
        pickFolder: () => open({ directory: true, multiple: false, title: t('Add Folder') }),
        // このウィンドウのワークスペースに、ほかのウィンドウで開いているものを足す。
        getOpenWorkspaces: async () => [State.currentDir, ...await invoke('list_open_workspaces')],
    });
    if (EL.openFolderBtn) {
        const pickFolder = async () => {
            try {
                const folder = await open({
                    directory: true,
                    multiple: false,
                    title: 'Open Workspace'
                });

                if (folder) {
                    await switchProject(folder);
                }
            } catch (e) {
                console.error('Failed to open folder dialog', e);
            }
        };
        // The recent workspaces first, so switching between projects is one
        // click; "Open Folder…" at the bottom of the list for anything else.
        // Ctrl+Alt+O (app:workspace-menu) opens the same list.
        openWorkspaceMenu = () => toggleWorkspaceMenu(EL.openFolderBtn, {
            onSwitch: (path) => switchProject(path),
            onOpenFolder: pickFolder,
            onOpenInNewWindow: (path) => window.app.openWorkspaceInNewWindow(path),
            onFolderJump: openFolderJump,
            // Folders open in the other windows head the list, and picking one
            // brings that window forward instead of opening it here as well.
            getOpenWorkspaces: () => invoke('list_open_workspaces'),
            onFocusWindow: (path) => invoke('open_folder_as_workspace', { path })
                .catch((e) => console.error('Failed to focus window', e)),
        });
        EL.openFolderBtn.onclick = () => openWorkspaceMenu();
    }
    
    // Explorer Tab System (Files / Git)
    const explorerTabs = document.querySelectorAll('.explorer-tab');
    const switchExplorerPanel = (panelName) => {
        // Toggle tab active states
        explorerTabs.forEach(t => t.classList.toggle('active', t.dataset.panel === panelName));
        
        // Toggle panel visibility
        const filesPanel = document.getElementById('explorer-files-panel');
        const gitPanelEl = document.getElementById('explorer-git-panel');
        
        if (filesPanel) filesPanel.style.display = panelName === 'files' ? 'flex' : 'none';
        if (gitPanelEl) gitPanelEl.style.display = panelName === 'git' ? 'flex' : 'none';
        
        // Lazy-init Git panel
        if (panelName === 'git') {
            if (!gitPanel) {
                gitPanel = new GitPanel();
                gitPanelEl.appendChild(gitPanel.element);
            }
            gitPanel.refresh();
        }
    };
    
    explorerTabs.forEach(tab => {
        tab.addEventListener('click', () => switchExplorerPanel(tab.dataset.panel));
    });



    // Register Global Shortcuts
    const switchTabRelative = (delta) => {
        const isLeft = !(State.splitMode && State.activePane === 'right');
        const files = isLeft ? State.openFiles : State.rightOpenFiles;
        const idx = isLeft ? State.activeTabIndex : State.rightActiveTabIndex;
        if (!files || files.length < 2) return;
        const n = (((idx + delta) % files.length) + files.length) % files.length;
        setActiveTab(n, isLeft ? 'left' : 'right');
    };

    const globalActions = {
        'app:diff': () => {
            const isLeft = !(State.splitMode && State.activePane === 'right');
            const file = isLeft ? State.openFiles[State.activeTabIndex] : State.rightOpenFiles[State.rightActiveTabIndex];
            if (file) compareWithDisk(file);
        },
        'app:open-compare': () => openCompareEditor(),
        'app:toggle-terminal': async (e) => {
            if (e && e.repeat) return;
            const hadFocus = EL.terminal.panel?.contains(document.activeElement);
            await terminalManager.toggle();
            // Opened by key means typing next, so the focus goes in with it (after
            // the fit show() defers); closed from inside, it has to land somewhere.
            if (terminalManager.isOpen) setTimeout(() => terminalManager.term?.focus(), 60);
            else if (hadFocus) focusEditor();
        },
        'app:toggle-whitespace': () => toggleWhitespace(),
        'app:save': saveCurrentFile,
        'app:save-as': saveCurrentFileAs,
        'app:search': toggleSearch,
        // The pickers are modes of one palette now; each key opens it with its
        // prefix typed (utils/PaletteQuery.js).
        'app:file-search': () => CommandPalette.toggle(''),
        'app:print': () => PrintPreview.show({ view: getCurrentView(), file: getActiveFile() }),
        'app:grep': () => GrepModal.show(),
        'app:format': formatCurrentFile,
        'app:outline-modal': () => CommandPalette.toggle('#'),
        'app:workspace-menu': () => openWorkspaceMenu(),
        'app:folder-jump': () => openFolderJump(),
        'app:show-folder-list': () => showInFolderList(),
        'app:tab-back': () => window.app.goTabHistory(-1),
        'app:tab-forward': () => window.app.goTabHistory(1),
        'app:new-file': createNewFileAction,
        'app:new-jhdoc': () => newJhDoc(),
        'app:jhdoc-from-html': () => jhdocFromHtml(),
        // Ctrl+W closes the tab in the FOCUSED pane (split-aware). In an unsplit
        // editor activePane() is always 'left', so this is a plain close-tab.
        'app:close-tab': () => {
            const pane = activePane();
            const idx = paneActiveIndex(pane);
            if (idx >= 0) closeTab(idx, pane);
        },
        // Cycle editor tabs (Ctrl+Tab / Ctrl+Shift+Tab). These were listed in the
        // shortcut table but had no action.
        'editor:next-tab': () => switchTabRelative(1),
        'editor:prev-tab': () => switchTabRelative(-1),
        'app:goto-line': () => CommandPalette.toggle(':'),
        'app:toggle-vim': () => {
            const v = getCurrentView();
            if (v && typeof v.setVimEnabled === 'function') v.setVimEnabled(!v.isVimEnabled());
        },
        'app:toggle-book-mode': () => {
            const v = getCurrentView();
            if (v && typeof v.toggleBookMode === 'function') v.toggleBookMode();
        },
        // Preview toggle (Ctrl+Alt+P): opens the HTML preview pane for .html
        // files (CodeMirrorView.toggleHtmlPreview), and the markdown preview for
        // .md files (MarkdownView has no toggle — the block editor previews live,
        // so this is a no-op there).
        'app:toggle-preview': () => {
            const v = getCurrentView();
            if (v && typeof v.toggleHtmlPreview === 'function') v.toggleHtmlPreview();
        },
        // The same preview over the whole editor area (Ctrl+Alt+Shift+P).
        'app:toggle-preview-full': () => {
            const v = getCurrentView();
            if (v && typeof v.toggleHtmlPreview === 'function') v.toggleHtmlPreview('full');
        },
        'app:find-next': findNext,
        'app:find-prev': findPrev,
        'app:replace-next': replaceNext,
        'app:refresh-explorer': (...args) => {
            // Deck View を操作しているときの F5 は「発表」(スライドを全画面で表示)
            const v = getCurrentView();
            const focus = document.activeElement;
            if (v && typeof v.present === 'function' && v.root
                && (v.root.contains(focus) || focus === document.body)) {
                v.present();
                return;
            }
            // ファイル検索の一覧も作り直す(新しく増えたファイルが Ctrl+P で見つかるように)
            FileSearchModal.invalidateCache();
            // フォルダー一覧のタブも読み直す
            window.dispatchEvent(new CustomEvent('workspace-files-changed'));
            return loadExplorer(...args);
        },
        'app:shortcut-guide': toggleShortcutGuide,
        'app:command-palette': () => CommandPalette.toggle('>'),
        'app:focus-explorer': focusExplorer,
        'app:focus-editor': () => focusEditor({ toStart: true }),
        'app:agent-tasks': () => {
            if (window.app && window.app.openAgentTasksTab) {
                window.app.openAgentTasksTab();
            }
        },
        'app:new-note': () => NotesPanel.open({ create: true }),
        'app:open-notes': () => NotesPanel.open(),
        'app:devtools': async () => {
            try { await invoke('open_devtools'); }
            catch (e) { Toast.info(String(e && e.message ? e.message : e)); }
        },
        'app:toggle-ai-chat': () => aiChatPanel.toggle(),
        'app:summarize-selection': () => SelectionActions.summarize(),
        'app:translate-selection': () => SelectionActions.translate(),
        'app:rephrase-selection': () => SelectionActions.rephrase(),
        'app:daily-note': () => DailyNotes.openToday(),
        'app:git-panel': () => {
            const btn = document.getElementById('toggle-git-btn');
            if (btn) btn.click();
        },
        // Delegates to the single implementation in Editor.js. This used to be a
        // second, hand-copied version whose extension list had drifted (it was
        // missing .jsp/.htm, so Ctrl+Shift+E silently did nothing for those) and
        // it lacked the large-file guard. App.js registers after Editor.js, so
        // the stale copy was the one that actually ran.
        'app:toggle-view-mode': (e) => {
            if (e && e.preventDefault) e.preventDefault();
            window.app.toggleViewMode();
        },
        // Clipboard Delegation
        'app:copy': triggerCopy,
        'app:cut': triggerCut,
        'app:paste': triggerPaste,
        // Initialize LSP and SyntaxHighlighter
        'app:init-lsp-syntax': () => {
            Promise.all([
                lspClient.init(),
                SyntaxHighlighter.init()
            ]).then(() => {
                // Trigger a re-render of the active view to apply highlighting if already open
                const activeView = getCurrentView();
                if (activeView && typeof activeView._renderHighlights === 'function') {
                    activeView._renderHighlights();
                }
            });
        },
        'app:undo': () => {
            const view = getCurrentView();
            if (view && typeof view.undo === 'function') {
                view.undo();
            } else {
                document.execCommand('undo');
            }
        },
        'app:redo': () => {
            const view = getCurrentView();
            if (view && typeof view.redo === 'function') {
                view.redo();
            } else {
                document.execCommand('redo');
            }
        },
        // Inline AI
        'app:inline-ai': () => {
            const view = getCurrentView();
            if (view && typeof view._handleInlineAI === 'function') {
                if (view.textarea) view._handleInlineAI(view.textarea);
                else if (view.sourceTextarea) view._handleInlineAI(view.sourceTextarea);
                else view._handleInlineAI();
            } else if (view && view.inlineAI && typeof view.inlineAI.show === 'function') {
                view.inlineAI.show(); // Fallback if view exposes it
            }
        }
    };

    SHORTCUTS.GLOBAL.forEach(s => {
        if (globalActions[s.cmd]) {
            shortcuts.register({ ...s, action: globalActions[s.cmd] });
        }
    });


    // Status-bar whitespace toggle: click to show/hide CR/LF/TAB markers.
    const whitespaceIndicator = document.getElementById('status-whitespace');
    if (whitespaceIndicator) {
        whitespaceIndicator.classList.toggle('active', State.showWhitespace);
        whitespaceIndicator.addEventListener('click', () => toggleWhitespace());
    }

    // Status-bar EOL indicator: click to change the file's line-ending style.
    const eolIndicator = document.getElementById('status-eol');
    if (eolIndicator) {
        eolIndicator.addEventListener('click', (e) => {
            ContextMenu.show(e, [
                { icon: 'file-text', label: 'LF (\\n) — Unix/macOS', action: () => setFileEol('\n') },
                { icon: 'file-text', label: 'CRLF (\\r\\n) — Windows', action: () => setFileEol('\r\n') },
                { icon: 'file-text', label: 'CR (\\r) — Classic Mac', action: () => setFileEol('\r') },
            ]);
        });
    }

    // Register Scope-Specific Shortcuts (Fix: These were missing!)
    SHORTCUTS.EDITOR.forEach(s => {
        // Map editor commands to internal logic if needed, or if they are View-specific, 
        // the View should handle them? 
        // Actually ShortcutDefinitions.js maps `editor:next-tab` etc.
        // We need to define those actions here or in specific modules.
        // For `editor:next-tab`, let's define them in `globalActions` or a separate `editorScopedActions`.

        // Let's check `editorActions` defined earlier in this file.
    });

    // Actually `editorActions` was defined at top of file, but we only registered GLOBAL and MARKDOWN_BLOCK.
    // We need to register EDITOR, CSV, etc.



    // Register all scope-specific shortcuts from SHORTCUTS
    const delegateToView = (cmd) => (e) => {
        const view = getCurrentView();
        if (view && view.handleShortcut) {
            const result = view.handleShortcut(cmd, e);
            // If view explicitly returns true, it handled the shortcut
            if (result === true) return;
        }

        // Fallback: if view didn't handle it (returned undefined/false/nothing),
        // check if there's a global action for this command
        if (globalActions[cmd]) {
            globalActions[cmd](e);
        }
    };

    // The palette runs commands through exactly the path a keystroke takes —
    // active view first, global action second. Anything else would give a
    // command two behaviours depending on how it was invoked.
    initCommandPalette((cmd) => delegateToView(cmd)(null), {
        tabs: () => tabsByRecentUse(),
        activeFile: () => getActiveFile(),
        activateTab: (entry) => {
            // The list was taken when the palette opened; find the tab again
            // in case anything moved since.
            const at = paneFiles(entry.pane).indexOf(entry.file);
            if (at >= 0) setActiveTab(at, entry.pane);
        },
        hasWorkspace: () => !!State.currentDir,
        workspace: () => State.currentDir || '',
        searchFiles: (q) => searchWorkspaceFiles(q),
        hitPath: (hit) => hitPath(hit),
        preload: () => preloadWorkspaceFiles(),
        // Only this workspace's: the list is shared by every workspace, and
        // another project's files are noise here.
        recentFiles: () => (State.currentDir ? RecentFiles.getFilesIn(State.currentDir) : RecentFiles.getFiles()),
        openPath: (path) => openFile(path),
        outline: () => collectOutline(getActiveFile()),
        jumpOutline: (item) => jumpToOutlineItem(item),
        lineCount: () => window.app.getLineCount?.() || 0,
        goToLine: (n) => window.app.goToLine?.(n),
        grep: (q) => GrepModal.show(undefined, q),
    });
    initEmptyPaneGuide((cmd) => delegateToView(cmd)(null));
    // renderEditor draws it from here on; this covers the panes it has not been
    // asked to draw yet. A restored session has already filled them.
    for (const id of ['editor-content', 'editor-content-right']) {
        const pane = document.getElementById(id);
        if (pane && !pane.childElementCount) renderEmptyPaneGuide(pane);
    }
    // Git's credential questions (user name, password, SSH passphrase).
    initGitAuth();

    // Skip GLOBAL as it's handled separately above. IMPORTANT: only register
    // the view-delegation fallback for commands that NO module has already
    // claimed with a real action. Editor.js (GLOBAL/MARKDOWN_BLOCK/EDITOR),
    // Explorer.js (EXPLORER) and MarkdownView (MARKDOWN)
    // register concrete actions at import/init time; blindly re-registering
    // every scope entry here with delegateToView() would OVERWRITE those real
    // actions, and views without handleShortcut (MarkdownView, the explorer)
    // would then silently drop the key (F2 rename / F2 edit block broke this
    // way). Commands no module claimed (e.g. the CSV scope, which is delegated
    // to CsvView.handleShortcut) still get the delegateToView fallback.
    for (const scope in SHORTCUTS) {
        if (scope === 'GLOBAL') continue;
        SHORTCUTS[scope].forEach(s => {
            // Entries without a cmd are documentation-only: keys owned by
            // CodeMirror or a view's own handler. Registering them would attach
            // an action and make ShortcutManager preventDefault the key, so the
            // real handler would never see it.
            if (!s.cmd) return;
            const existing = shortcuts.shortcuts.find(x => x.cmd === s.cmd && x.scope === scope);
            if (existing && typeof existing.action === 'function') return;
            shortcuts.register({ ...s, action: globalActions[s.cmd] || delegateToView(s.cmd), scope });
        });
    }

    // 4. Initial Load Global Event Listeners
    setupCloseListener();
    window.addEventListener('app:save-shortcut', saveCurrentFile);

    // Handle shortcuts dispatched from views via CustomEvent (e.g. MarkdownView block editor)
    window.addEventListener('shortcutTriggered', (e) => {
        const cmd = e.detail.command;
        if (globalActions[cmd]) {
            globalActions[cmd](e.detail.originalEvent);
        }
    });

    // Files dragged in from outside the app open as tabs, wherever they land.
    //
    // Tauri's own drop event cannot be used: dragDropEnabled is off because its
    // handler replaces WebView2's drop target, and the tabs and explorer need
    // HTML5 drag-and-drop. The DOM drop carries no paths either — File.path is
    // an Electron-only property, so the old fallback here only ever saw bare
    // names and opened nothing — so DroppedFiles asks the host for them.
    // Listening in the capture phase keeps CodeMirror from pasting the file's
    // text where it was dropped instead.
    initDroppedFiles();

    const openDroppedPaths = async (paths) => {
        hideWelcomeScreen();
        const mainLayout = document.getElementById('main-layout');
        if (mainLayout) { mainLayout.style.display = 'flex'; window.dispatchEvent(new Event('resize')); }
        for (const path of paths) {
            // A folder is not something to open in a tab.
            let isDir = false;
            try { isDir = await invoke('path_is_dir', { path }); } catch (_) { /* try it as a file */ }
            if (!isDir) await openFile(path);
        }
    };

    // Places with their own use for a dropped file keep it: the terminal types
    // the path, the file tree and the folder list (an OS drag from either of
    // them arrives here as a file from outside) move or copy it into the
    // folder it lands on, and a Markdown block editor saves an image next to
    // the note.
    const keepsOwnDrop = (target, files) => {
        if (!target || typeof target.closest !== 'function') return false;
        if (EL.terminal && EL.terminal.panel && EL.terminal.panel.contains(target)) return true;
        if (State.currentDir && target.closest('#file-list, .flv')) return true;
        return !!target.closest('.md-block, .block-editor')
            && files.length > 0 && files.every((f) => /^image\//.test(f.type || ''));
    };

    window.addEventListener('dragover', (e) => {
        if (!isExternalFileDrag(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
    }, true);

    window.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        if (!isExternalFileDrag(dt)) return;
        const files = Array.from(dt.files || []);
        if (!files.length || keepsOwnDrop(e.target, files)) return;
        e.preventDefault();
        e.stopPropagation();
        resolveDroppedPaths(files).then((paths) => {
            if (paths.length) return openDroppedPaths(paths);
            Toast.info(t('Could not open the dropped files.'));
            return undefined;
        });
    }, true);

    // Subsequent launches (a second `JHEditor.exe <path>`) are handled entirely
    // in the backend single-instance callback: it focuses the window that owns
    // the file's workspace (emitting `open-external-file` to it) or opens a new
    // window. Nothing to listen for here.

    syncFolderJumpTray();

    // 5. Initial Load Logic
    // Open the launch arg (workspace folder or file) if any; otherwise show the
    // Welcome screen — standard behavior for a fresh / workspace-less window.
    checkLaunchArgs().then((launched) => {
        if (!launched) showWelcomeScreen();
    });

    // Disable the default context menu (User Request) — EXCEPT on text fields,
    // where the native Cut/Copy/Paste menu is expected (e.g. the grep / search
    // inputs). Editable areas get their own menus elsewhere.
    document.addEventListener('contextmenu', (e) => {
        const t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
            return; // allow native clipboard menu
        }
        e.preventDefault();
    });

    // Block browser reload shortcuts (Ctrl/Cmd+R, Ctrl+Shift+R, F5). A reload
    // discards the current session and returns to the selection screen, which
    // the user explicitly does not want. DevTools reload is unaffected.
    window.addEventListener('keydown', (e) => {
        const isReloadCombo =
            e.key === 'F5' ||
            ((e.ctrlKey || e.metaKey) && (e.key === 'r' || e.key === 'R'));
        if (isReloadCombo) {
            e.preventDefault();
            e.stopPropagation();
        }
    }, true);

    // 6. Show Window (Hidden by default in tauri.conf.json to avoid white flash)
    showMainWindow();
}

document.addEventListener('DOMContentLoaded', () => {
    // Before anything is drawn: the AI-only buttons are hidden until the user
    // turns AI on (utils/AiPrefs.js), and must not flash in first.
    applyAiClass();
    // The watchdog covers the case a try/catch cannot: boot does not throw, it
    // simply never returns — an await on something that will not settle. Four
    // seconds is far longer than a normal boot and far shorter than the user
    // deciding the app is broken.
    const watchdog = setTimeout(showMainWindow, 4000);

    bootstrap()
        .catch(reportBootFailure)
        .finally(() => {
            clearTimeout(watchdog);
            _bootFinished = true;
            // Belt to the watchdog's braces: whatever happened above, the
            // window is visible by the time this resolves.
            showMainWindow();
        });
});

async function checkLaunchArgs() {
    try {
        // A window opened via create_app_window carries an assigned path, and an
        // assigned EMPTY path is an answer too: "open nothing, show Welcome".
        // Only a window with no assignment at all — the first one, created from
        // tauri.conf — may read the command line.
        //
        // The distinction matters because argv belongs to the PROCESS and is
        // never consumed. Treating an empty assignment as "no assignment" meant
        // every window opened later re-read it, so on an app started by
        // double-clicking a file, right-click -> new window opened that same
        // file again instead of the Welcome screen.
        let assigned = null;
        try { assigned = await invoke('take_launch_path'); } catch (_) { /* treat as unassigned */ }
        let target = '';
        if (assigned == null) {
            const args = await invoke('get_launch_args').catch(() => []);
            const paths = (Array.isArray(args) ? args : []).slice(1).filter(a => a && !a.startsWith('--'));
            target = paths[0] || '';
        } else {
            target = assigned;
        }
        if (!target) return false;

        const showMain = () => {
            const mainLayout = document.getElementById('main-layout');
            if (mainLayout) {
                mainLayout.style.display = 'flex';
                window.dispatchEvent(new Event('resize'));
            }
        };

        const isDir = await invoke('path_is_dir', { path: target }).catch(() => false);
        if (isDir) {
            // Folder → open as this window's workspace.
            hideWelcomeScreen();
            await window.app.switchProject(target);
            showMain();
            await window.app.activateWindow?.();
            return true;
        }

        // File → open directly as a workspace-less view in this window.
        // Same helper the Welcome screen's "Open File" uses, so the two cannot
        // drift into treating a lone file differently.
        hideWelcomeScreen();
        if (window.app.startWorkspaceless) window.app.startWorkspaceless();
        else {
            State.isExplorerVisible = false;
            if (EL.explorer) EL.explorer.style.display = 'none';
        }
        await openFile(target);
        showMain();
        window.app.updateWindowTitle?.(target);
        await window.app.activateWindow?.();
        return true;
    } catch (e) {
        console.error('Failed to check launch args', e);
    }
    return false;
}

function setupCloseListener() {
    try {
        const appWindow = getCurrentWindow();
        appWindow.onCloseRequested(async (event) => {
            // Both panes: quitting with the right-hand split's work unsaved was
            // just as final, and this only looked at the left one.
            // A buffer open in both panes is one object in two lists; the Set
            // keeps it from being listed — and saved — twice.
            const dirty = [...new Set([...(State.openFiles || []), ...(State.rightOpenFiles || [])])]
                .filter((f) => f && f.isDirty && (!f.type || ['file', 'diff', 'search-results'].includes(f.type)));
            if (!dirty.length) return;

            event.preventDefault();

            // Name them. "You have unsaved changes" leaves the reader deciding
            // blind about work they cannot see from the dialog.
            const names = dirty.map((f) => f.name || f.path || t('Untitled'));
            const shown = names.slice(0, 6).join('\n  • ');
            const more = names.length > 6 ? `\n  ${t('…and {n} more').replace('{n}', names.length - 6)}` : '';

            // "Save all" on a never-saved buffer opens a Save As dialog, one per
            // buffer. Finding that out only after committing to quit is a
            // surprise; saying so in the dialog makes it a choice.
            const promptCount = dirty.filter(needsSaveLocation).length;
            const promptNote = promptCount
                ? '\n\n' + t('{n} of these have never been saved — you will be asked where to put each one.')
                    .replace('{n}', promptCount)
                : '';

            const choice = await showDialog({
                title: t('Unsaved Changes'),
                kind: 'warning',
                message: t('{n} file(s) have unsaved changes:').replace('{n}', names.length)
                    + `\n\n  • ${shown}${more}${promptNote}`,
                buttons: [
                    { label: t('Cancel'), value: 'cancel', cancel: true },
                    { label: t('Quit without saving'), value: 'discard' },
                    { label: t('Save all and quit'), value: 'save', primary: true },
                ],
            });

            if (choice === 'save') {
                const result = await saveFiles(dirty);
                // A save that did not happen must not be followed by a quit:
                // the user was told why, and quitting now loses exactly the
                // work they just asked to keep.
                if (result.failed.length || result.cancelled.length) {
                    const { message, title, kind } = unsavedReport(result);
                    await showAlert(message, { title, kind });
                    return;
                }
                appWindow.destroy();
            } else if (choice === 'discard') {
                appWindow.destroy();
            }
        });
    } catch (e) {
        console.error('Failed to setup close listener', e);
    }
}

/**
 * 今のタブの HTML (JH Doc から書き出したもの) に埋め込まれた元データを、新しいタブの .jhdoc にして開く。
 * 保存先は HTML と同じフォルダの「名前.jhdoc」(すでにあれば「名前-2.jhdoc」…)。保存するまで書き込まない
 */
async function jhdocFromHtml(file = null) {
    const f = file || getActiveFile();
    const { hasJhDocSource, yamlFromHtml, jhdocNameForHtml } = await import('../utils/JhDocHost.js');
    if (!f || typeof f.content !== 'string' || !hasJhDocSource(f.content)) {
        if (window.showToast) window.showToast(t('This HTML has no JH Doc data in it (it was not written by JH Doc, or was written without the source).'));
        return;
    }
    const htmlName = (f.path || f.name || '').replace(/^.*[\\/]/, '');
    const text = await yamlFromHtml(f.content, htmlName);
    if (!text) { if (window.showToast) window.showToast(t('The JH Doc data in this HTML could not be read.')); return; }
    let target = jhdocNameForHtml(htmlName);
    if (f.path) {
        const dir = f.path.replace(/[\\/][^\\/]*$/, '');
        const { exists } = await import('../utils/FileSystem.js');
        const base = target.replace(/\.jhdoc$/, '');
        target = `${dir}/${base}.jhdoc`;
        for (let n = 2; await exists(target).catch(() => false); n++) target = `${dir}/${base}-${n}.jhdoc`;
    }
    window.app.createNewTab(target, text);
    if (window.showToast) window.showToast(t('Opened the JH Doc data of {name}. Save to write {file}.', { name: htmlName || 'HTML', file: target.replace(/^.*[\\/]/, '') }));
}

/**
 * 新しい JH Doc (.jhdoc) を作る。新規作成の画面を、JH Doc を選んだ所から開く。
 * 作った文書は保存するまでディスクに書かない (Ctrl+S で保存先を聞く)
 */
async function newJhDoc() {
    try { window.app.ensureEditorVisible?.(); } catch (_) { /* non-critical */ }
    const { NewFileModal } = await import('../ui/NewFileModal.js');
    NewFileModal.show((ext, text) => createNewFileOfType(ext, text), { initial: 'jhdoc' });
}
