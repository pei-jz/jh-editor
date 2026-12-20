import { resolveDroppedPaths } from '../utils/DroppedFiles.js';
import { clampTerminalWidth, setTerminalDock, terminalScrollback, setTerminalRightWidth, terminalDock, terminalRightWidth } from '../utils/TerminalPrefs.js';
import { Terminal } from '@xterm/xterm';
import { t } from '../utils/I18n.js';
import '@xterm/xterm/css/xterm.css';
import { FitAddon } from '@xterm/addon-fit';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { EL } from '../core/Constants.js';
import { writeText, readText } from '@tauri-apps/plugin-clipboard-manager';
import { ContextMenu } from './ContextMenu.js';
import { themeById } from '../utils/Themes.js';
import { appliedTheme } from '../utils/WorkspaceTheme.js';
import { Toast } from './Toast.js';
import { TerminalPanes, listMenu, rowButtons, splitKey, splitMenu } from './TerminalPanes.js';
import { colorsOn, shellBackground, terminalTheme } from '../utils/TerminalTheme.js';
import { pickBackground } from './TerminalBackground.js';
import { TerminalListPane } from './TerminalListPane.js';
import { hostLabel, hostOfShell, sshTarget } from '../utils/SshHosts.js';
import { passwordAsked } from '../utils/SshPassword.js';
import { sshMenu } from './SshConnect.js';

// This window's PTY events are named per-window so no other window's terminal
// receives them (Tauri v2 global `listen` sees events regardless of emit target).
const WIN_LABEL = (() => { try { return getCurrentWindow().label; } catch (_) { return 'main'; } })();
const PTY_OUTPUT_EVENT = `pty_output::${WIN_LABEL}`;
const PTY_CLOSED_EVENT = `pty_closed::${WIN_LABEL}`;

/**
 * Quote a dropped path so a shell sees it as one argument. Paths with spaces are
 * the whole point of doing this; anything already quoted is left alone.
 */
function quoteForShell(path) {
    const p = String(path);
    if (!/[\s'"`]/.test(p)) return p;
    if (/^".*"$/.test(p) || /^'.*'$/.test(p)) return p;
    return '"' + p.replace(/"/g, '\\"') + '"';
}

/**
 * Terminals are cheap but not free: each one is a shell process, a PTY and a
 * full xterm canvas. Five is enough to work with and keeps the list readable
 * without scrolling.
 */
const MAX_SESSIONS = 5;

class TerminalManager {
    constructor() {
        /**
         * Running terminals, newest last.
         * @type {Map<string, {id, term, fitAddon, host, unlisteners, ptyReady, shellId}>}
         */
        this.sessions = new Map();
        this.activeId = null;
        this._nextId = 1;
        /** Which terminals share the panel, and where each one sits in it. */
        this.panes = new TerminalPanes({
            container: () => EL.terminal.container,
            hostOf: (id) => this.sessions.get(id)?.host || null,
            onResize: () => this.fitShown(),
        });

        this.isOpen = false;
        this.unlisteners = [];   // window-level, not per session
        this.resizing = false;
        this.isExecuting = false;
        this.startY = 0;
        this.startHeight = 0;
    }

    /* The class was written around one terminal. These keep every existing use
       of this.term / this.fitAddon / this.ptyReady pointed at the active
       session instead of at a single global one. */
    get session() { return this.sessions.get(this.activeId) || null; }
    get term() { return this.session ? this.session.term : null; }
    get fitAddon() { return this.session ? this.session.fitAddon : null; }
    get ptyReady() { return this.session ? this.session.ptyReady : false; }
    set ptyReady(v) { if (this.session) this.session.ptyReady = v; }

    async init() {
        if (!EL.terminal.container) return;
        this.bindEvents();
        // Bound to the shared container, so it covers every session: the
        // instances are children and their events bubble up here.
        this.bindClipboardAndDrop();
        await this.bindShellPicker();
        // No terminal is started here. The shell a terminal runs is fixed at
        // creation, so it has to be chosen before there is anything to run:
        // the panel opens empty and you add one with the shell you want.
        this.renderSessionList();
    }

    /**
     * Open another terminal and make it the active one.
     *
     * Each session owns its xterm, its container and its own PTY event
     * listeners — the backend suffixes the event names with the terminal id, so
     * one shell's output can never land in another's screen.
     */
    /**
     * @param {string} [shellId] Which shell to run. Defaults to the one picked
     *   in the header. It is fixed for the life of the terminal: a PTY is bound
     *   to its process, so swapping the program underneath it is not a thing a
     *   running terminal can do.
     * @param {{ beside: string, dir: 'row'|'col' }|null} [split] Share the pane
     *   of `beside` instead of taking the whole panel.
     * @param {string} [password] For an SSH connection; kept only while the terminal is open.
     */
    async createSession(shellId = this.shellId, split = null, password = '') {
        if (this.sessions.size >= MAX_SESSIONS) {
            this.renderSessionList();
            return null;
        }
        const id = String(this._nextId++);

        const host = document.createElement('div');
        host.className = 'terminal-instance';
        host.dataset.termId = id;
        host.style.display = 'none'; // placed by .terminal-instance (terminal.css)
        EL.terminal.container.style.position = 'relative';
        EL.terminal.container.appendChild(host);

        const term = new Terminal({
            cursorBlink: true,
            theme: {
                background: '#000000',
                foreground: '#cccccc',
                selectionBackground: '#3a3d41',
            },
            fontFamily: '"Cascadia Code", Consolas, monospace',
            fontSize: 13,
            letterSpacing: 0,
            lineHeight: 1.1,
            rightClickSelectsWord: true,
            scrollback: terminalScrollback(),
            // 文字色と背景色を両方指定する出力は、組み合わせ次第で読めなくなる。
            // WSL の /mnt/c 以下は全員書き込み可なので、ls がフォルダーを
            // 「緑の背景に青い字」(LS_COLORS の ow=34;42) で出し、明るいテーマ
            // ではどちらも濃い色になって字が消えていた。背景との差が 4.5:1 に
            // 届かない字だけ、xterm が明るさを寄せて読める色にする。
            minimumContrastRatio: 4.5,
        });
        const fitAddon = new FitAddon();
        term.loadAddon(fitAddon);
        term.open(host);

        const session = { id, term, fitAddon, host, unlisteners: [], ptyReady: false,
                          shellId, ssh: hostOfShell(shellId), password, title: '', background: shellBackground(shellId) };
        this.sessions.set(id, session);
        if (!split || !this.panes.groups.place(id, split.beside, split.dir)) this.panes.groups.add(id);

        // Shells announce their working directory (and often the running
        // command) through OSC 0/2. That is what tells one terminal from
        // another in the list, so no numbering is needed.
        term.onTitleChange((title) => {
            session.title = title || '';
            this.renderSessionList();
        });

        term.onData(async (data) => {
            if (session.ptyReady) {
                await invoke('write_to_pty', { data, id });
            } else if (data === '\r') {
                term.write('\r\n\x1b[32mRestarting terminal...\x1b[0m\r\n');
                await this.spawnPty(id);
            }
        });

        term.attachCustomKeyEventHandler((arg) => this.handleTerminalKey(arg, term));

        const out = await listen(`${PTY_OUTPUT_EVENT}::${id}`, (event) => {
            if (!event.payload) return;
            term.write(event.payload);
            if (session.asked?.(event.payload)) invoke('write_to_pty', { data: `${session.password}\r`, id });
        });
        const closed = await listen(`${PTY_CLOSED_EVENT}::${id}`, () => {
            session.ptyReady = false;
            if (this._restarting) return;
            // A lost or refused connection says why on screen, so it stays there.
            if (session.ssh) {
                term.write(`\r\n\x1b[33m${t('Disconnected. Press Enter to connect again.')}\x1b[0m\r\n`);
                this.renderSessionList();
                return;
            }
            // The shell exited (the user typed `exit`): drop that terminal. The
            // panel only closes when the last one is gone.
            this.closeSession(id);
        });
        session.unlisteners.push(out, closed);

        this.activateSession(id);
        this.applyTheme();
        this.renderSessionList();
        if (this.isOpen) await this.spawnPty(id);
        return id;
    }

    /** Show one terminal, with the ones split beside it, and hide the rest. */
    activateSession(id) {
        if (!this.sessions.has(id)) return;
        this.activeId = id;
        this.panes.draw(id);
        this.renderSessionList();
        setTimeout(() => {
            this.fitShown();
            this.term?.focus();
        }, 0);
    }

    /** Make a pane the active one where it stands: typing, menus and drops go to it. */
    focusPane(id) {
        if (!this.sessions.has(id) || id === this.activeId) return;
        this.activeId = id;
        this.panes.draw(id);
        this.renderSessionList();
    }

    /** The terminal under an event, or null outside every pane. */
    paneAt(target) {
        return target?.closest?.('.terminal-instance')?.dataset.termId || null;
    }

    /** Fit every terminal on screen to its pane and tell its shell the new size. */
    fitShown() {
        for (const id of this.panes.groups.shownWith(this.activeId)) {
            this.sessions.get(id)?.fitAddon.fit();
            this.notifyResize(id);
        }
    }

    /** Open another terminal beside the active one ('row') or under it ('col'). */
    async splitActive(dir) {
        if (this.sessions.size >= MAX_SESSIONS) {
            this.sayFull();
            return null;
        }
        return this.createSession(this.shellId, this.activeId ? { beside: this.activeId, dir } : null);
    }

    sayFull() {
        Toast.info(t('No more than {n} terminals can be open at once.', { n: MAX_SESSIONS }));
    }

    /** Bring a running terminal next to the active one. */
    showBeside(id, dir = EL.terminal.container.clientWidth >= EL.terminal.container.clientHeight ? 'row' : 'col') {
        if (this.panes.groups.place(id, this.activeId, dir)) this.activateSession(id);
    }

    /** Take a terminal out of the split. It keeps running, with the panel to itself. */
    unsplit(id) {
        if (this.panes.groups.detach(id)) this.activateSession(id);
    }

    /** Every running terminal on screen at once, or (`false`) each with the panel to itself. */
    showAll(together = true) {
        const box = EL.terminal.container.getBoundingClientRect();
        this.panes.groups.arrange(together, box.width >= box.height);
        this.activateSession(this.activeId);
    }

    /** Kill one terminal. Closing the last one closes the panel. */
    async closeSession(id) {
        const session = this.sessions.get(id);
        if (!session) return;
        try { await invoke('stop_pty', { id }); } catch (e) { /* already gone */ }
        for (const un of session.unlisteners) { try { un(); } catch (e) { /* ignore */ } }
        try { session.term.dispose(); } catch (e) { /* ignore */ }
        session.host.remove();
        this.sessions.delete(id);
        const mates = this.panes.groups.shownWith(id).filter((x) => x !== id);
        this.panes.groups.remove(id);

        // An empty panel stays open: the X hides the view, and a shell exiting
        // should not yank the view out from under you either.
        if (this.sessions.size === 0) {
            this.activeId = null;
            this.panes.draw(null);
            this.renderSessionList();
            return;
        }
        // The rest of a split stays on screen and takes the room.
        if (this.activeId === id) {
            this.activateSession(mates.pop() || [...this.sessions.keys()].pop());
        } else {
            this.panes.draw(this.activeId);
            this.fitShown();
            this.renderSessionList();
        }
    }

    /** The shell's display name, e.g. "Git Bash" — never an index. */
    sessionLabel(session) {
        if (session.ssh) return hostLabel(session.ssh);
        const shell = (this._shells || []).find((x) => x.id === session.shellId);
        return shell?.name || 'Terminal';
    }

    /**
     * What the shell reports as its title, trimmed to the tail that identifies
     * it — the last path segment is what actually differs between two
     * terminals in the same repository.
     */
    sessionDetail(session) {
        let title = (session.title || '').trim();
        if (session.ssh) {
            if (!session.ptyReady) return 'exited';
            // Until the server sets a title, it is the path of ssh itself.
            if (!title || /ssh(\.exe)?$/i.test(title)) title = hostLabel({ ...session.ssh, name: '' });
        }
        if (!title) return session.ptyReady ? '' : 'exited';
        const parts = title.split(/[/\\]/).filter(Boolean);
        return parts.length > 1 ? parts.slice(-2).join('/') : title;
    }

    /**
     * The running terminals, listed down the right-hand side of the panel.
     *
     * They were a row of numbered chips in the header, which was both hard to
     * hit and meaningless — a number says nothing about which shell it is.
     */
    renderSessionList() {
        const list = EL.terminal.sessionList;
        if (!list) return;
        list.innerHTML = '';

        const full = this.sessions.size >= MAX_SESSIONS;
        // The + lives beside the shell picker in the header, because the picker
        // is what decides which shell it starts — separating them made the pair
        // read as two unrelated controls.
        const add = EL.terminal.newBtn;
        if (add) {
            add.disabled = full;
            if (full) {
                add.title = `Up to ${MAX_SESSIONS} terminals`;
            } else {
                const next = (this._shells || []).find((x) => x.id === this.shellId);
                add.title = next ? `New ${next.name} terminal` : 'New terminal';
            }
        }

        const head = document.createElement('div');
        head.className = 'terminal-list-head';
        const caption = document.createElement('span');
        caption.textContent = `TERMINALS ${this.sessions.size}/${MAX_SESSIONS}`;
        head.appendChild(caption);
        if (this.listPane) head.appendChild(this.listPane.hideButton());
        list.appendChild(head);

        for (const s of this.panes.groups.ids().map((id) => this.sessions.get(id)).filter(Boolean)) {
            const item = document.createElement('div');
            const mark = this.panes.markOf(s.id);
            item.dataset.termId = s.id;
            item.className = 'terminal-list-item' + (s.id === this.activeId ? ' active' : '')
                + (mark ? ` split-${mark}` : '');
            item.onclick = () => this.activateSession(s.id);
            item.oncontextmenu = (e) => ContextMenu.show(e, listMenu(this, s.id));

            const text = document.createElement('div');
            text.className = 'terminal-list-text';

            const name = document.createElement('div');
            name.className = 'terminal-list-name';
            name.textContent = this.sessionLabel(s);
            text.appendChild(name);

            const detail = this.sessionDetail(s);
            if (detail) {
                const sub = document.createElement('div');
                sub.className = 'terminal-list-detail';
                sub.textContent = detail;
                text.appendChild(sub);
            }
            item.appendChild(text);
            item.title = s.title || this.sessionLabel(s);

            item.append(...rowButtons(this, s));

            // Every terminal is closable, the last one included: the panel's
            // own X no longer kills anything, so this is the only way out.
            const x = document.createElement('button');
            x.className = 'terminal-list-close';
            x.textContent = 'X';
            x.title = t('Close this terminal');
            x.onclick = (e) => { e.stopPropagation(); this.closeSession(s.id); };
            item.appendChild(x);
            list.appendChild(item);
        }
    }

    /** Clipboard and selection keys, shared by every session's xterm. */
    handleTerminalKey(arg, term) {
        if (arg.type !== 'keydown') return true;
        if (splitKey(this, arg)) {
            arg.preventDefault();
            return false;
        }
        const ctrl = arg.ctrlKey || arg.metaKey;
        if (!ctrl) return true;

        // Ctrl+Shift+C always copies; plain Ctrl+C copies only when there is a
        // selection and otherwise falls through as SIGINT, as every terminal does.
        if (arg.code === 'KeyC' && (arg.shiftKey || term.hasSelection())) {
            arg.preventDefault();
            this.copySelection();
            return false;
        }
        // preventDefault stops the webview's own paste from ALSO reaching
        // xterm's hidden textarea (which would double the text).
        if (arg.code === 'KeyV') {
            arg.preventDefault();
            this.pasteFromClipboard();
            return false;
        }
        if (arg.shiftKey && arg.code === 'KeyA') {
            arg.preventDefault();
            term.selectAll();
            return false;
        }
        return true;
    }

    /** 保持する行数を、動いている端末にもすぐ反映する。 */
    applyScrollback(lines) {
        for (const s of this.sessions.values()) {
            s.term.options.scrollback = lines;
        }
    }

    applyTheme() {
        if (!this.term) return;
        // Computed once below, then handed to every session.

        // Extract colors from CSS variables - use document.body where theme classes are applied
        const style = getComputedStyle(document.body);
        
        // どのテーマかはレジストリに聞く。ここでクラス名を並べていると、
        // テーマを足すたびにこの関数へ if が増え、足し忘れたテーマだけ
        // 配色が崩れる。
        // localStorage の 'theme' は全体設定でしかない。ワークスペースごとの
        // テーマがあるので、いま画面に出ているものを聞く。
        const entry = themeById(appliedTheme());
        const isDark = entry ? entry.dark : true;

        const bg = style.getPropertyValue('--bg-color').trim();
        const fg = style.getPropertyValue('--text-color').trim();
        const accent = style.getPropertyValue('--primary-color').trim();
        const selection = style.getPropertyValue('--hover-color').trim();

        // 変数が解決できないときの逃げ道。レジストリの bootBg があればそれ、
        // 無ければ明暗だけ合わせる。テーマごとの分岐は持たない。
        const finalBg = bg || (entry && entry.bootBg) || (isDark ? '#1e1e22' : '#ffffff');
        const finalFg = fg || (isDark ? '#d4d4d4' : '#1f1f1f');

        const ui = { bg: finalBg, fg: finalFg, accent, selection, dark: isDark };
        for (const session of this.sessions.values()) {
            session.term.options.theme = terminalTheme(session.background ? colorsOn(session.background) : ui);
            session.host.style.setProperty('--term-bg', session.background || finalBg);
        }

        // Sync terminal container background to prevent white flashes or borders
        if (EL.terminal.container) {
            EL.terminal.container.style.backgroundColor = finalBg;
        }
        if (EL.terminal.panel) {
            EL.terminal.panel.style.backgroundColor = finalBg;
        }

        // Redraw to ensure changes are visible
        for (const session of this.sessions.values()) {
            session.term.refresh(0, session.term.rows - 1);
        }
    }

    /** Copy the current selection. No-op when nothing is selected. */
    async copySelection() {
        if (!this.term || !this.term.hasSelection()) return;
        const text = this.term.getSelection();
        if (!text) return;
        try {
            await writeText(text);
        } catch (e) {
            console.warn('Terminal copy failed:', e);
        }
    }

    /** Paste the clipboard into the shell. */
    async pasteFromClipboard() {
        if (!this.term) return;
        let text = '';
        try {
            text = await readText();
        } catch (e) {
            console.warn('Terminal paste failed:', e);
            return;
        }
        if (text) this.pasteText(text);
    }

    /**
     * Send text to the shell as if it had been pasted.
     *
     * term.paste() (rather than write_to_pty directly) is deliberate: it applies
     * bracketed-paste when the shell asked for it and normalises CRLF, so a
     * multi-line paste doesn't fire a stray extra Enter.
     */
    pasteText(text) {
        if (!this.term || !text) return;
        this.term.paste(String(text).replace(/\r\n/g, '\n'));
    }

    /**
     * Clipboard/selection UI that isn't a key: the right-click menu, middle-click
     * paste, and dropping files to insert their full paths.
     */
    bindClipboardAndDrop() {
        const host = EL.terminal.container;
        if (!host) return;

        // Whichever pane is touched or given the keyboard becomes the active one,
        // before the handlers below act on "the" terminal.
        host.addEventListener('mousedown', (e) => this.focusPane(this.paneAt(e.target)), true);
        host.addEventListener('focusin', (e) => this.focusPane(this.paneAt(e.target)));

        host.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            ContextMenu.show(e, [
                ...splitMenu(this),
                { type: 'separator' },
                { icon: 'palette', label: t('Background color...'), action: () => pickBackground(this, this.activeId) },
                { icon: 'copy', label: t('Copy  (Ctrl+Shift+C)'), action: () => this.copySelection() },
                { icon: 'clipboard', label: t('Paste  (Ctrl+V)'), action: () => this.pasteFromClipboard() },
                { type: 'separator' },
                { icon: 'check', label: t('Select All  (Ctrl+Shift+A)'), action: () => this.term?.selectAll() },
                { icon: 'trash', label: t('Clear'), action: () => this.term?.clear() },
            ]);
        });

        // Middle-click paste, the X11 convention people reach for out of habit.
        host.addEventListener('mousedown', (e) => {
            if (e.button !== 1) return;
            e.preventDefault();
            this.pasteFromClipboard();
        });

        // Dropping a file types its full path — the terminal is where you want
        // the path, not the contents. Files from outside the app and rows from
        // the explorer both count.
        //
        // The whole panel is the target, header and session list included:
        // the canvas alone is a smaller target than it looks, and a drop that
        // missed it fell through to App.js, which opened the file as a tab.
        const zone = EL.terminal.panel || host;
        const kindOf = (dt) => {
            const types = Array.from((dt && dt.types) || []);
            if (types.includes('application/x-editor-item')) return 'explorer';
            if (types.includes('Files')) return 'files';
            return null;
        };
        const clearHighlight = () => zone.classList.remove('terminal-drop-target');

        zone.addEventListener('dragover', (e) => {
            if (!kindOf(e.dataTransfer)) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'copy';
            zone.classList.add('terminal-drop-target');
        });
        zone.addEventListener('dragleave', (e) => {
            if (!zone.contains(e.relatedTarget)) clearHighlight();
        });

        zone.addEventListener('drop', (e) => {
            clearHighlight();
            const kind = kindOf(e.dataTransfer);
            if (!kind) return;
            e.preventDefault();
            e.stopPropagation();
            this.focusPane(this.paneAt(e.target));
            const type = (paths) => {
                // Explorer paths use forward slashes; the shell wants the OS form.
                const text = paths.filter(Boolean)
                    .map((p) => quoteForShell(/^[a-zA-Z]:\//.test(p) ? p.replace(/\//g, '\\') : p))
                    .join(' ');
                if (!this.term && text) {
                    Toast.info(t('Open a terminal first.'));
                    return;
                }
                if (text) this.pasteText(text);
                this.term?.focus();
            };
            if (kind === 'explorer') {
                type((e.dataTransfer.getData('text/plain') || '').split('\n'));
                return;
            }
            const files = Array.from(e.dataTransfer.files || []);
            // The DOM drop carries names only; the host knows the full paths.
            // A bare name is still typed where it cannot tell.
            resolveDroppedPaths(files).then((paths) => type(paths.length ? paths : files.map((f) => f.name)));
        });
    }

    bindEvents() {
        // Toggle terminal
        EL.terminal.toggleBtn?.addEventListener('click', () => this.toggle());
        // Hiding only: the terminals keep running behind the closed panel, so
        // reopening it puts you back where you were instead of at a new shell.
        EL.terminal.closeBtn?.addEventListener('click', () => this.hide());
        EL.terminal.clearBtn?.addEventListener('click', () => this.term?.clear());
        // The shell picker is bound by init(), not here: two unsynchronised
        // calls raced and bound the change listener twice.
        EL.terminal.newBtn?.addEventListener('click', () => this.createSession());
        EL.terminal.splitBtn?.addEventListener('click', (e) => ContextMenu.show(e, splitMenu(this)));
        EL.terminal.sshBtn?.addEventListener('click', (e) => ContextMenu.show(e, sshMenu(this)));
        if (EL.terminal.sessionList) {
            this.listPane = new TerminalListPane({
                list: EL.terminal.sessionList, button: EL.terminal.listBtn, onResize: () => this.fitShown(),
            });
        }

        window.addEventListener('resize', () => {
            if (this.dock === 'right') EL.terminal.panel.style.width = `${terminalRightWidth(this.dockRoom())}px`;
            if (this.isOpen) this.fitShown();
        });

        // Resizer Logic
        document.getElementById('dock-terminal-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const choice = (dock, label) => ({
                label,
                icon: this.dock === dock ? 'check' : undefined,
                action: () => { if (this.dock !== dock) this.moveDock(dock); },
            });
            ContextMenu.show(e, [
                choice('bottom', t('Terminal at the bottom')),
                choice('right', t('Terminal on the right')),
                choice('tab', t('Terminal in a tab')),
            ]);
        });
        this.applyDock(terminalDock());

        EL.terminal.resizer?.addEventListener('mousedown', (e) => {
            this.resizing = true;
            this.startX = e.clientX;
            this.startY = e.clientY;
            const box = EL.terminal.panel.getBoundingClientRect();
            this.startWidth = box.width;
            this.startHeight = box.height;
            EL.terminal.resizer.classList.add('resizing');
            document.body.style.cursor = this.dock === 'right' ? 'col-resize' : 'row-resize';
            e.preventDefault();
        });

        window.addEventListener('mousemove', (e) => {
            if (!this.resizing) return;
            if (this.dock === 'right') {
                // Docked on the right, its left edge is the one being dragged.
                const width = clampTerminalWidth(this.startWidth + this.startX - e.clientX, this.dockRoom());
                EL.terminal.panel.style.width = `${width}px`;
                setTerminalRightWidth(width);
                this.fitShown();
                return;
            }
            // For bottom docked terminal:
            // Dragging UP (smaller Y) should increase height.
            // Dragging DOWN (larger Y) should decrease height.
            const deltaY = this.startY - e.clientY;
            let newHeight = this.startHeight + deltaY;
            
            // Constrain height
            newHeight = Math.max(100, Math.min(newHeight, window.innerHeight * 0.8));
            
            EL.terminal.panel.style.height = `${newHeight}px`;
            
            this.fitShown();
        });

        window.addEventListener('mouseup', () => {
            if (this.resizing) {
                this.resizing = false;
                EL.terminal.resizer.classList.remove('resizing');
                document.body.style.cursor = 'default';
            }
        });
    }

    /**
     * Fill the shell dropdown with what is installed and wire the change.
     *
     * Populated once, lazily: probing the filesystem on every terminal toggle
     * would be wasted work, and a shell does not appear mid-session.
     */
    async bindShellPicker() {
        const sel = EL.terminal.shellSelect;
        if (!sel || sel.dataset.ready === '1') return;

        const shells = await this.listShells();
        // Kept so the session list can name a terminal by its shell.
        this._shells = shells;
        if (!shells.length) { sel.style.display = 'none'; return; }

        sel.innerHTML = shells
            .map((s) => `<option value="${s.id}">${s.name}</option>`)
            .join('');
        // An unknown or uninstalled saved shell falls back to the first one, so
        // a machine that lost Git Bash still opens a terminal.
        const saved = this.shellId;
        sel.value = shells.some((s) => s.id === saved) ? saved : shells[0].id;
        if (sel.value !== saved) localStorage.setItem('terminal_shell', sel.value);

        sel.title = shells.find((s) => s.id === sel.value)?.path || 'Shell';
        sel.addEventListener('change', () => {
            sel.title = shells.find((s) => s.id === sel.value)?.path || 'Shell';
            this.setShell(sel.value);
        });
        sel.dataset.ready = '1';
    }

    /**
     * Put the panel under the editors or beside them. The elements themselves
     * move, so the terminals in them carry on with their output and scrollback.
     */
    applyDock(dock) {
        const { panel, resizer } = EL.terminal;
        const main = document.getElementById('horizontal-main');
        if (!panel || !resizer || !main) return;
        const wasTab = this.dock === 'tab';
        // Set first: closing the tab below must not park the panel again.
        this.dock = dock;
        if (dock === 'tab') {
            if (panel.style.height) this._bottomHeight = panel.style.height;
            panel.style.height = '';
            panel.style.width = '';
            panel.classList.remove('dock-right');
            panel.classList.add('dock-tab');
            resizer.style.display = 'none';
            this._park();
            if (this.isOpen && window.app && window.app.showTerminalTab) window.app.showTerminalTab();
            this._syncDockButton();
            return;
        }
        panel.classList.remove('dock-tab');
        if (wasTab && window.app && window.app.closeTerminalTab) window.app.closeTerminalTab();
        if (wasTab) {
            panel.style.display = this.isOpen ? 'flex' : 'none';
            resizer.style.display = this.isOpen ? 'block' : 'none';
        }
        const right = dock === 'right';
        if (right) {
            main.append(resizer, panel);
            this._bottomHeight = panel.style.height || this._bottomHeight;
            panel.style.height = '';
            panel.style.width = `${terminalRightWidth(this.dockRoom())}px`;
        } else {
            main.after(resizer, panel);
            panel.style.width = '';
            panel.style.height = this._bottomHeight || '200px';
        }
        panel.classList.toggle('dock-right', right);
        resizer.className = right ? 'resizer' : 'resizer-horizontal';
        this._syncDockButton();
    }

    _syncDockButton() {
        const btn = document.getElementById('dock-terminal-btn');
        if (!btn) return;
        const label = t('Where to show the terminal');
        btn.title = label;
        btn.setAttribute('aria-label', label);
    }

    /** Out of sight but still in the document, so the terminals keep running. */
    _park() {
        const { panel, resizer } = EL.terminal;
        let park = document.getElementById('terminal-park');
        if (!park) {
            park = document.createElement('div');
            park.id = 'terminal-park';
            park.hidden = true;
            document.body.appendChild(park);
        }
        park.append(resizer, panel);
    }

    /**
     * Show the panel inside an editor tab (Editor.js, type 'terminal'). The
     * returned view puts it back when the tab is switched away from or closed.
     */
    mountTab(container) {
        const panel = EL.terminal.panel;
        container.classList.add('terminal-tab-mode');
        container.appendChild(panel);
        panel.style.display = 'flex';
        this.isOpen = true;
        this.renderSessionList();
        this._afterShow();
        return {
            focus: () => this.term?.focus(),
            getDiagnostics: () => [],
            destroy: () => {
                container.classList.remove('terminal-tab-mode');
                if (this.dock !== 'tab') return;
                this._park();
                // Closed rather than switched away from: hidden, the shells
                // keep running, as with the bottom panel's ×.
                setTimeout(() => {
                    if (this.dock === 'tab' && !(window.app && window.app.hasTerminalTab && window.app.hasTerminalTab())) {
                        this.isOpen = false;
                    }
                }, 0);
            },
        };
    }

    /** The width the terminal and the editors share when it is on the right. */
    dockRoom() {
        const explorer = document.getElementById('explorer');
        return window.innerWidth - (explorer ? explorer.getBoundingClientRect().width : 0);
    }

    moveDock(dock) {
        // Taking an element out of the document takes the keyboard from it too.
        const hadFocus = EL.terminal.panel.contains(document.activeElement);
        setTerminalDock(dock);
        this.applyDock(dock);
        setTimeout(() => {
            if (this.isOpen) this.fitShown();
            if (hadFocus) this.term?.focus();
        }, 50);
    }

    async toggle() {
        if (this.dock === 'tab') {
            // A tab behind another one is not "shown": bring it forward.
            const front = window.app && window.app.isTerminalTabActive && window.app.isTerminalTabActive();
            front ? this.hide() : await this.show();
            return;
        }
        this.isOpen ? this.hide() : await this.show();
    }

    async show() {
        if (this.dock === 'tab' && window.app && window.app.showTerminalTab) {
            // mountTab() does the rest once the tab is drawn.
            window.app.showTerminalTab();
            return;
        }
        EL.terminal.panel.style.display = 'flex';
        EL.terminal.resizer.style.display = 'block';
        this.isOpen = true;

        this.renderSessionList();
        this._afterShow();
    }

    /** Fit to the room it now has, and start a shell if none is running. */
    _afterShow() {
        // Wait for DOM to update then fit
        setTimeout(async () => {
            if (this.sessions.size === 0) return;   // the empty state is showing
            this.fitShown();
            for (const id of this.panes.groups.shownWith(this.activeId)) {
                const session = this.sessions.get(id);
                // A closed connection is opened again by hand, not by showing the panel.
                if (!session || session.ptyReady || session.ssh) continue;
                // Fresh terminal on (re)open — clear any leftover output from a
                // previous, exited session.
                session.term.reset();
                await this.spawnPty(id);
            }
        }, 50);
    }

    hide() {
        if (this.dock === 'tab') {
            this.isOpen = false;
            if (window.app && window.app.closeTerminalTab) window.app.closeTerminalTab();
            return;
        }
        EL.terminal.panel.style.display = 'none';
        EL.terminal.resizer.style.display = 'none';
        this.isOpen = false;
    }

    /** The shell the user picked, or '' for the platform default. */
    get shellId() {
        return localStorage.getItem('terminal_shell') || '';
    }

    /**
     * Switch shells and restart. The running shell has to go: a PTY is bound to
     * its process, so there is no way to swap the program underneath it.
     */
    setShell(id) {
        localStorage.setItem('terminal_shell', id || '');
        this.renderSessionList();
    }

    /** Shells actually installed on this machine, as the backend found them. */
    async listShells() {
        try {
            return await invoke('list_shells');
        } catch (e) {
            console.warn('Could not list shells:', e);
            return [];
        }
    }

    async spawnPty(id = this.activeId) {
        const session = this.sessions.get(id);
        if (!session) return false;
        try {
            // session.shellId, not the header's current pick: an existing
            // terminal keeps its own shell across a workspace restart.
            if (session.ssh) {
                // Read again, so an edit to the connection counts on the next try.
                session.ssh = hostOfShell(session.shellId) || session.ssh;
                session.asked = session.password ? passwordAsked(session.ssh) : null;
                await invoke('spawn_pty', { ssh: sshTarget(session.ssh), id });
            } else {
                await invoke('spawn_pty', { shell: session.shellId, id });
            }
            session.ptyReady = true;
            this.notifyResize(id);
            this.renderSessionList();
            return true;
        } catch (e) {
            console.error('Failed to spawn PTY', e);
            session.term.write(`\r\n\x1b[31m[Error] Failed to start terminal: ${e}\x1b[0m\r\n`);
            return false;
        }
    }

    async restart() {
        try {
            this._restarting = true; // suppress the pty_closed → close-panel handler
            // Every terminal follows the workspace, not just the visible one.
            for (const session of this.sessions.values()) {
                if (session.ssh) continue;   // a server does not care which folder is open here
                session.ptyReady = false;
                try { await invoke('stop_pty', { id: session.id }); } catch (e) { /* gone */ }
                session.term.write('\r\n\x1b[32mRestarting terminal for new workspace...\x1b[0m\r\n');
                await this.spawnPty(session.id);
            }
        } catch (e) {
            console.error('Failed to restart PTY', e);
        } finally {
            // Keep the guard up briefly so the old PTY's (async) pty_closed event
            // is caught here and doesn't close the freshly-restarted panel.
            setTimeout(() => { this._restarting = false; }, 600);
        }
    }

    async notifyResize(id = this.activeId) {
        const session = this.sessions.get(id);
        if (!session || !session.ptyReady) return;
        try {
            await invoke('resize_pty', {
                cols: session.term.cols, rows: session.term.rows, id,
            });
        } catch (e) {
            console.warn('Failed to resize PTY', e);
        }
    }

    /**
     * Forcefully clears the execution lock.
     */
    abortCommand() {
        this.isExecuting = false;
        this.term?.write('\x1b[31m\r\n[AI] Command execution aborted/cleared.\x1b[0m\r\n');
    }

    /**
     * Executes a command in the active PTY and returns the output.
     * This allows the AI to run commands that are visible to the user in the terminal panel.
     */
    async executeCommand(command) {
        if (this.isExecuting) {
            throw new Error("Terminal is busy executing another command. If a process is hanging, please wait for timeout or restart the terminal.");
        }
        
        if (!this.isOpen) {
            await this.show();
        }
        // The panel no longer opens a shell by itself, so the AI has to ask for
        // one rather than assume the active session exists.
        if (this.sessions.size === 0) {
            if (!await this.createSession()) {
                throw new Error('Could not open a terminal.');
            }
        }

        this.isExecuting = true;

        try {
            // If PTY is not ready, attempt to spawn it
            if (!this.ptyReady) {
                this.term?.write('\x1b[36m[AI] Starting new terminal session...\x1b[0m\r\n');
                const success = await this.spawnPty();
                if (!success) {
                    this.isExecuting = false;
                    throw new Error("Could not spawn terminal process.");
                }
                // Wait for shell prompt to settle and check if it's still alive
                await new Promise(r => setTimeout(r, 2000));
            }

            // Check if the terminal seems busy (e.g. running dev server)
            const lastLines = this.term?.buffer.active.getLine(this.term.buffer.active.cursorY)?.translateToString() || '';
            const isLikelyPrompt = lastLines.trim().endsWith('>') || lastLines.trim().endsWith('$') || lastLines.trim().endsWith('%');
            
            if (!isLikelyPrompt && lastLines.trim().length > 0) {
                this.term?.write('\x1b[33m[AI Warning] Terminal seems busy (already running a process). Commands may time out if the shell prompt doesn\'t return.\x1b[0m\r\n');
            }

            // Visual feedback for the user
            this.term?.write(`\x1b[35m[AI Executing] ${command}\x1b[0m\r\n`);

            return await new Promise(async (resolve, reject) => {
                const sentinel = `__DONE_${Math.random().toString(36).substring(7)}__`;
                let output = '';
                let timer = null;

                const cleanup = () => {
                    this.isExecuting = false;
                    if (unlisten) unlisten();
                    if (timer) clearTimeout(timer);
                };

                const unlisten = await listen(PTY_OUTPUT_EVENT, (event) => {
                    const data = event.payload;
                    output += data;

                    if (output.includes(sentinel)) {
                        cleanup();
                        // Extract output before the sentinel
                        const parts = output.split(command);
                        let actualOutput = parts.length > 1 ? parts.slice(1).join(command) : output;
                        actualOutput = actualOutput.split(sentinel)[0];
                        
                        // Basic ANSI escape code stripping (optional but helpful for AI)
                        const cleanText = actualOutput.replace(/\x1B\[[0-9;]*[JKmsu]/g, '').trim();
                        resolve(cleanText);
                    }
                });

                // Fallback timeout
                timer = setTimeout(() => {
                    cleanup();
                    const timeoutMsg = "\n[Timeout: Command exceeded 10 minutes. It may still be running in the terminal.]";
                    this.term?.write(`\x1b[33m${timeoutMsg}\x1b[0m\r\n`);
                    resolve(output.replace(/\x1B\[[0-9;]*[JKmsu]/g, '').trim() + timeoutMsg);
                }, 600000); // 10 minutes timeout

                // Send command + sentinel
                // Using \r\n for Windows/Universal compatibility
                const fullCommand = `${command} ; echo ${sentinel}\r\n`;
                await invoke('write_to_pty', { data: fullCommand, id: this.activeId });
            });
        } catch (e) {
            this.isExecuting = false;
            throw e;
        }
    }

    async destroy() {
        for (const unlisten of this.unlisteners) unlisten();
        this.unlisteners = [];
        for (const session of this.sessions.values()) {
            for (const un of session.unlisteners) { try { un(); } catch (e) { /* ignore */ } }
            try { session.term.dispose(); } catch (e) { /* ignore */ }
        }
        this.sessions.clear();
        this.panes.groups.list = [];
        this.activeId = null;
    }
}

export const terminalManager = new TerminalManager();
