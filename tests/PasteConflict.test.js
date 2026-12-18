import { describe, it, expect, vi, beforeEach } from 'vitest';

const disk = new Set();
const calls = [];
vi.mock('@tauri-apps/api/core', () => ({
    invoke: vi.fn(async (cmd, a = {}) => {
        switch (cmd) {
            case 'exists': return disk.has(a.path);
            case 'path_is_dir': return false;
            case 'copy_path': calls.push(`copy ${a.source} ${a.dest}`); disk.add(a.dest); return null;
            case 'move_path': calls.push(`move ${a.source} ${a.dest}`); disk.delete(a.source); disk.add(a.dest); return null;
            case 'trash_paths': a.paths.forEach((p) => { calls.push(`trash ${p}`); disk.delete(p); }); return null;
            case 'clipboard_set_files': case 'clipboard_sequence': return 1;
            default: return null;
        }
    }),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main' }) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn(), open: vi.fn() }));

const { fileOps } = await import('../src/modules/core/Explorer.js');

/** Answer the question when it comes up: by button, ticking the box first if asked. */
async function answer(index, { all = false } = {}) {
    await vi.waitFor(() => expect(document.querySelector('.app-dialog')).toBeTruthy());
    const dialog = document.querySelector('.app-dialog');
    if (all) dialog.querySelector('input[type=checkbox]').checked = true;
    dialog.querySelectorAll('.app-dialog-btn')[index].click();
}
const [CANCEL, OVERWRITE, BOTH] = [0, 1, 2];

describe('pasting onto a name already taken', () => {
    beforeEach(() => {
        disk.clear();
        calls.length = 0;
        ['C:/a/x.txt', 'C:/a/y.txt', 'C:/b/x.txt', 'C:/b/y.txt'].forEach((p) => disk.add(p));
    });

    it('asks, and keeps both under a new name', async () => {
        await fileOps.copy(['C:/a/x.txt']);
        const done = fileOps.paste('C:/b');
        await answer(BOTH);
        expect([...await done]).toEqual(['C:/b/x copy.txt']);
        expect(calls).toEqual(['copy C:/a/x.txt C:/b/x copy.txt']);
    });

    it('overwrites by bringing the new one in before the old one goes to the bin', async () => {
        await fileOps.copy(['C:/a/x.txt']);
        const done = fileOps.paste('C:/b');
        await answer(OVERWRITE);
        expect([...await done]).toEqual(['C:/b/x.txt']);
        expect(calls).toEqual([
            'copy C:/a/x.txt C:/b/x copy.txt',
            'trash C:/b/x.txt',
            'move C:/b/x copy.txt C:/b/x.txt',
        ]);
    });

    it('answers for the rest when told to', async () => {
        await fileOps.copy(['C:/a/x.txt', 'C:/a/y.txt']);
        const done = fileOps.paste('C:/b');
        await answer(OVERWRITE, { all: true });
        expect([...await done]).toEqual(['C:/b/x.txt', 'C:/b/y.txt']);
    });

    it('touches nothing when cancelled, and a cut can be pasted again', async () => {
        await fileOps.cut(['C:/a/x.txt']);
        const done = fileOps.paste('C:/b');
        await answer(CANCEL);
        expect([...await done]).toEqual([]);
        expect(calls).toEqual([]);
        expect(fileOps.isCut('C:/a/x.txt')).toBe(true);
        const again = fileOps.paste('C:/b');
        await answer(OVERWRITE);
        await again;
        expect(disk.has('C:/a/x.txt')).toBe(false);
        expect(disk.has('C:/b/x.txt')).toBe(true);
        expect(fileOps.isCut('C:/a/x.txt')).toBe(false);
    });

    it('does not ask in the same folder: that is a duplicate', async () => {
        await fileOps.copy(['C:/a/x.txt']);
        expect([...await fileOps.paste('C:/a')]).toEqual(['C:/a/x copy.txt']);
        expect(document.querySelector('.app-dialog')).toBeNull();
    });
});
