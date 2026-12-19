import { exists } from '../utils/FileSystem.js';
import { t } from '../utils/I18n.js';
import { showAlert } from './Dialog.js';
import { RecentFiles, sameWorkspace } from '../utils/RecentFiles.js';
import { iconEl } from './Icons.js';
import { createWorkspaceRow, workspaceGroups } from './WorkspaceMenu.js';

const EL = {
    screen: document.getElementById('welcome-screen'),
    openBtn: document.getElementById('welcome-open-folder-btn'),
    openFileBtn: document.getElementById('welcome-open-file-btn'),
    newFileBtn: document.getElementById('welcome-new-file-btn'),
    recentList: document.getElementById('recent-workspaces-list'),
};

/**
 * Wire up the Welcome screen.
 *
 * @param {(path: string) => any} onWorkspaceSelect  a folder was chosen
 * @param {{ onOpenFile?: (path: string) => any, onNewFile?: () => any,
 *           getOpenWorkspaces?: () => Promise<string[]>|string[],
 *           onFocusWindow?: (path: string) => any }} [handlers]
 *
 * The extra handlers are optional so the workspace-only call still works, but
 * they matter: the screen used to offer nothing except "Open Folder", which
 * meant the fastest way to write one line of text was to pick a directory
 * first. Opening a single file and starting an empty buffer both work without a
 * workspace — the explorer, grep and Git panel simply stay empty until one is
 * opened — so there was no reason to gate them behind the folder picker.
 */
export function initWelcomeScreen(onWorkspaceSelect, handlers = {}) {
    if (!EL.screen) return; // Guard

    // Render Recents
    refreshRecents = () => {
        renderRecents(onWorkspaceSelect, handlers);
    };
    askOpenElsewhere = () => loadOpenElsewhere(handlers);
    refreshRecents();

    // Bind Open Button
    EL.openBtn.onclick = async () => {
        try {
            // Dynamic import for Tauri dialog
            const dialog = await import('@tauri-apps/plugin-dialog');
            const folder = await dialog.open({
                directory: true,
                multiple: false,
                title: 'Open Workspace'
            });

            if (folder) {
                selectWorkspace(folder, onWorkspaceSelect);
            }
        } catch (e) {
            console.error('Failed to open folder dialog', e);
        }
    };

    if (EL.openFileBtn && handlers.onOpenFile) {
        EL.openFileBtn.onclick = async () => {
            try {
                const dialog = await import('@tauri-apps/plugin-dialog');
                const file = await dialog.open({
                    directory: false,
                    multiple: false,
                    title: 'Open File',
                });
                if (file) await handlers.onOpenFile(file);
            } catch (e) {
                console.error('Failed to open file dialog', e);
                showAlert('Could not open the file picker.', { title: 'Open File', kind: 'error' });
            }
        };
    }

    if (EL.newFileBtn && handlers.onNewFile) {
        EL.newFileBtn.onclick = () => handlers.onNewFile();
    }
}

export function showWelcomeScreen() {
    // Pins and history may have changed in the explorer's menu since.
    refreshRecents();
    askOpenElsewhere();
    if (EL.screen) EL.screen.style.display = 'flex';
}

export function hideWelcomeScreen() {
    if (EL.screen) EL.screen.style.display = 'none';
}

async function selectWorkspace(path, callback) {
    if (await exists(path)) {
        addToRecents(path);
        callback(path);
    } else {
        showAlert('Path not found: ' + path, { title: 'Open Workspace', kind: 'error' });
        removeFromRecents(path);
        refreshRecents();
    }
}

// The history and the pins live in RecentFiles, and the rows come from
// WorkspaceMenu, so this list and the explorer's menu (Ctrl+Alt+O) match.
function removeFromRecents(path) {
    RecentFiles.forgetWorkspace(path);
}

function addToRecents(path) {
    RecentFiles.recordWorkspace(path);
}

/** Folders open in other windows; filled in once the backend answers. */
let openElsewhere = [];
/** Draws the list again with the handlers initWelcomeScreen was given. */
let refreshRecents = () => {};
let askOpenElsewhere = () => {};

/** Ask which folders other windows have open, then draw again if any are. */
function loadOpenElsewhere(handlers) {
    if (!handlers.getOpenWorkspaces) return;
    Promise.resolve()
        .then(() => handlers.getOpenWorkspaces())
        .then((list) => {
            const next = Array.isArray(list) ? list.filter((p) => typeof p === 'string' && p) : [];
            if (!next.length && !openElsewhere.length) return;
            openElsewhere = next;
            renderKeepingFocus();
        })
        .catch(() => { /* the list still works without it */ });
}

/** Draw again, keeping the focus on the same folder, or near where it was. */
function renderKeepingFocus() {
    const list = EL.recentList;
    if (!list) return;
    const rows = () => [...list.querySelectorAll('.ws-menu-item')];
    const before = rows();
    const at = before.findIndex((r) => r.contains(document.activeElement));
    const path = at >= 0 ? before[at]._path : null;
    refreshRecents();
    if (at < 0) return;
    const after = rows();
    const same = after.find((r) => sameWorkspace(r._path, path));
    const next = same || after[Math.min(at, after.length - 1)];
    if (next) next.focus();
}

function renderRecents(onWorkspaceSelect, handlers) {
    const list = EL.recentList;
    if (!list) return;
    list.innerHTML = '';

    const groups = workspaceGroups(openElsewhere);
    if (!groups.length) {
        list.innerHTML = `<li class="no-recents">${t('No recent workspaces')}</li>`;
        return;
    }

    const activate = (path, kind) => {
        // Already open in another window: bring that one forward.
        if (kind === 'elsewhere' && handlers.onFocusWindow) handlers.onFocusWindow(path);
        else selectWorkspace(path, onWorkspaceSelect);
    };
    const remove = (path) => { removeFromRecents(path); renderKeepingFocus(); };

    for (const g of groups) {
        // With a single group the heading above already says what the list is.
        if (groups.length > 1) {
            const title = document.createElement('li');
            title.className = `ws-menu-title ws-menu-group-${g.cls}`;
            title.textContent = g.label;
            list.appendChild(title);
        }
        for (const { path, kind } of g.items) {
            const row = createWorkspaceRow(path, kind, {
                onTogglePin: (p) => { RecentFiles.togglePinnedWorkspace(p); renderKeepingFocus(); },
                onRemove: remove,
                // Open this workspace in a SEPARATE window (multi-workspace support).
                onOpenInNewWindow: (p) => { try { window.app?.openWorkspaceInNewWindow?.(p); } catch (_) { /* ignore */ } },
            });
            // The slot marks folders that are open; here the rest get a folder.
            const mark = row.querySelector('.ws-menu-mark');
            if (mark && !mark.hasChildNodes()) mark.appendChild(iconEl('folder', { size: 16 }));
            row.setAttribute('role', 'button');
            row.tabIndex = 0;
            row.onclick = () => activate(path, kind);
            row.onkeydown = (e) => {
                if (e.target !== row) return;       // a button inside the row
                const rows = [...list.querySelectorAll('.ws-menu-item')];
                const i = rows.indexOf(row);
                if (e.key === 'Enter' || e.key === ' ') activate(path, kind);
                else if (e.key === 'ArrowDown') rows[Math.min(i + 1, rows.length - 1)].focus();
                else if (e.key === 'ArrowUp') rows[Math.max(i - 1, 0)].focus();
                else if (e.key === 'Delete' && kind === 'closed') remove(path);
                else return;
                e.preventDefault();
                e.stopPropagation();
            };
            const item = document.createElement('li');
            item.appendChild(row);
            list.appendChild(item);
        }
    }
}
