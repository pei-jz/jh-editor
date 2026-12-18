import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main' }) }));
vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({ writeText: vi.fn(), readText: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn(), open: vi.fn() }));
vi.mock('@tauri-apps/plugin-shell', () => ({ open: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ readFile: vi.fn(), watch: vi.fn(async () => () => {}) }));

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
Range.prototype.getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });

// EL captures the panes at import time, so they have to exist first.
const pane = (suffix) => `<div id="editor-container${suffix}" class="editor-pane">
    <div id="tab-bar${suffix}"><div id="tabs-container${suffix}"></div>${suffix ? '' : '<button id="new-tab-btn"></button>'}</div>
    <div id="editor-content${suffix}"></div></div>`;
document.body.innerHTML = `<div id="editor-wrapper">${['', '-right', '-third', '-fourth'].map(pane).join('')}</div>`;

const Editor = await import('../src/modules/core/Editor.js');
const { State } = await import('../src/modules/core/Store.js');
const { openPanes, paneFiles, activePane, allOpenFiles } = await import('../src/modules/core/Panes.js');
const { Toast } = await import('../src/modules/ui/Toast.js');
const { saveSession, loadSession } = await import('../src/modules/core/Session.js');

const mk = (n) => ({ path: `C:/proj/${n}.txt`, name: `${n}.txt`, content: n, isDirty: false, encoding: 'UTF-8' });
const names = (p) => paneFiles(p).map((f) => f.content).join('');
const layout = () => openPanes().map(names).join('|');
const container = (suffix) => document.getElementById(`editor-container${suffix}`);

describe('splitting into up to four panes', () => {
    beforeEach(async () => {
        await Editor.closeAllTabs(false);
        State.openFiles = ['a', 'b', 'c', 'd', 'e'].map(mk);
        State.activeTabIndex = 4;
        Editor.renderTabs();
        Editor.renderEditor();
    });

    const grid = () => {
        Editor.splitEditor({ direction: 'horizontal' });                // abcd | e
        Editor.setActiveTab(3, 'left');
        Editor.splitEditor({ direction: 'vertical' });                  // abc / d | e
        Editor.setActiveTab(2, 'left');
        Editor.splitEditor({ direction: 'horizontal' });                // ab | c / d | e
    };

    it('divides the pane in use, and stops at four', () => {
        grid();
        expect(openPanes()).toHaveLength(4);
        expect(layout()).toBe('ab|c|d|e');
        expect(document.querySelectorAll('.editor-split-divider')).toHaveLength(3);
        const info = vi.spyOn(Toast, 'info').mockImplementation(() => {});
        expect(Editor.splitEditor({ direction: 'vertical' })).toBeNull();
        expect(info).toHaveBeenCalledOnce();
        expect(openPanes()).toHaveLength(4);
    });

    it('places the panes by the layout and marks the one in use', () => {
        Editor.splitEditor({ direction: 'horizontal' });
        Editor.splitEditor({ direction: 'vertical' });   // its only tab, shown in both
        expect(layout()).toBe('abcd|e|e');
        expect(container('').style.width).toBe('50%');
        expect(container('-third').style.top).toBe('50%');
        expect(container('-third').classList.contains('active')).toBe(true);
        expect(container('').classList.contains('active')).toBe(false);
        expect(container('-fourth').style.display).toBe('none');
    });

    it('closes the pane in use and hands its tabs to the neighbour, down to one', () => {
        grid();
        const all = allOpenFiles().length;
        for (const left of [3, 2, 1]) {
            Editor.closeSplit();
            expect(openPanes()).toHaveLength(left);
            expect(allOpenFiles()).toHaveLength(all);
        }
        expect(State.splitMode).toBe(false);
        expect(activePane()).toBe('left');
        expect(document.querySelectorAll('.editor-split-divider')).toHaveLength(0);
        expect(container('').style.position).toBe('');
    });

    it('folds a pane whose last tab closes, the first pane too', async () => {
        grid();
        await Editor.closeTab(0, 'left');
        await Editor.closeTab(0, 'left');
        expect(layout()).toBe('c|d|e');
        expect(openPanes()).toContain('left');
        expect(document.getElementById('tabs-container').textContent).toContain('c.txt');
    });

    it('moves a tab to any pane, and folds the one it emptied', () => {
        grid();
        const [, c, d, e] = openPanes();
        Editor.moveTabToPane(0, e, c);
        expect(layout()).toBe('ab|ce|d');
        Editor.moveTabsTo([paneFiles('left')[0], paneFiles(c)[0]], d);
        expect(layout()).toBe('b|e|dac');
    });

    it('opens a new tab in the pane in use', () => {
        grid();
        const last = openPanes()[3];
        Editor.setActiveTab(0, last);
        window.app.createNewTab('C:/proj/new.txt', 'n');
        expect(names(last)).toBe('en');
    });

    it('saves the arrangement with the session', () => {
        grid();
        State.currentDir = 'C:/proj';
        saveSession();
        const s = loadSession();
        expect(s.layout).toEqual(State.splitLayout);
        expect(s.left.map((f) => f.path)).toEqual(['C:/proj/a.txt', 'C:/proj/b.txt']);
        expect(s.extra.fourth.files).toHaveLength(1);
    });

    it('brings the arrangement back, and one buffer for a file in two panes', async () => {
        const { invoke } = await import('@tauri-apps/api/core');
        Editor.splitEditor({ direction: 'horizontal' });
        Editor.splitEditor({ direction: 'vertical' });
        saveSession();
        const before = layout();
        const saved = JSON.parse(JSON.stringify(loadSession()));
        await Editor.closeAllTabs(false);
        invoke.mockImplementation(async (cmd, args) => {
            if (cmd === 'file_stats') return { size: 1, mtime: 1 };
            if (cmd === 'read_file_auto_detect') return { content: args.path.match(/(\w)\.txt$/)[1], encoding: 'UTF-8' };
            return null;
        });
        const all = JSON.parse(localStorage.getItem('jh_session_v1') || 'null');
        if (all) { all['C:/proj'] = saved; localStorage.setItem('jh_session_v1', JSON.stringify(all)); }
        expect(loadSession().extra).toBeTruthy();
        await Editor.restoreSession();
        invoke.mockImplementation(async () => null);
        expect(layout()).toBe(before);
        expect(paneFiles('right')[0]).toBe(paneFiles('third')[0]);
        expect(State.splitMode).toBe('horizontal');
    });
});
