import { describe, it, expect, beforeEach, vi } from 'vitest';

// The Welcome screen lists folders the way the explorer's workspace menu does:
// name over path, pins, removal, and the folders open in other windows first.

vi.mock('../src/modules/utils/FileSystem.js', async (original) => ({ ...await original(), exists: async () => true }));

document.body.innerHTML = `
    <div id="welcome-screen">
        <button id="welcome-open-folder-btn"></button>
        <ul id="recent-workspaces-list"></ul>
    </div>`;

const { initWelcomeScreen, showWelcomeScreen } = await import('../src/modules/ui/WelcomeScreen.js');
const { RecentFiles } = await import('../src/modules/utils/RecentFiles.js');
const { State } = await import('../src/modules/core/Store.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
const rows = () => [...document.querySelectorAll('#recent-workspaces-list .ws-menu-item')];
const names = () => rows().map((r) => r.querySelector('.ws-menu-name').textContent);
const groups = () => [...document.querySelectorAll('#recent-workspaces-list .ws-menu-title')].map((e) => e.textContent);

describe('welcome screen folders', () => {
    let onSelect;
    beforeEach(() => {
        localStorage.clear();
        State.currentDir = '.';             // what it is before any folder is opened
        onSelect = vi.fn();
        for (const p of ['C:/work/a', 'C:/work/b', 'C:/work/c']) RecentFiles.recordWorkspace(p);
    });

    it('shows the name over the path, without a group title when there is one group', () => {
        initWelcomeScreen(onSelect);
        expect(names()).toEqual(['c', 'b', 'a']);
        expect(rows()[0].querySelector('.ws-menu-path').textContent).toContain('C:/work/c');
        expect(groups()).toEqual([]);
    });

    it('pins and unpins a folder without opening it', () => {
        initWelcomeScreen(onSelect);
        rows()[2].querySelector('.ws-menu-pin').click();
        expect(groups()).toEqual(['Pinned', 'Other workspaces']);
        expect(names()).toEqual(['a', 'c', 'b']);
        expect(RecentFiles.getPinnedWorkspaces()).toEqual(['C:/work/a']);
        rows()[0].querySelector('.ws-menu-pin').click();
        expect(names()).toEqual(['c', 'b', 'a']);
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('opens with Enter, removes with Delete and keeps the focus in the list', async () => {
        initWelcomeScreen(onSelect);
        const press = (key) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        rows()[0].focus();
        press('Delete');
        expect(names()).toEqual(['b', 'a']);
        expect(document.activeElement).toBe(rows()[0]);
        press('ArrowDown');
        press('Enter');
        await tick();
        expect(onSelect).toHaveBeenCalledWith('C:/work/a');
    });

    it('brings forward the window that already has the folder open', async () => {
        const onFocusWindow = vi.fn();
        initWelcomeScreen(onSelect, { getOpenWorkspaces: async () => ['C:\\work\\b'], onFocusWindow });
        showWelcomeScreen();
        await tick();
        expect(groups()).toEqual(['Open now', 'Other workspaces']);
        rows()[0].click();
        await tick();
        expect(onFocusWindow).toHaveBeenCalledWith('C:\\work\\b');
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('shows pins made elsewhere when it comes back', () => {
        initWelcomeScreen(onSelect);
        RecentFiles.togglePinnedWorkspace('C:/work/b');
        showWelcomeScreen();
        expect(names()[0]).toBe('b');
    });
});
