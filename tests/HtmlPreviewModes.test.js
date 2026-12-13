import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* An HTML file is shown as its source, as source and preview side by side, or
   as the preview alone. These drive the real view: the switch has to agree with
   what is laid out, there must always be a way back, and the sandbox must be the
   same in both previews. */

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null), convertFileSrc: (p) => `asset://localhost/${p}` }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main' }) }));
vi.mock('@tauri-apps/plugin-fs', () => ({ watch: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({ readText: vi.fn(async () => 'PASTED'), writeText: vi.fn() }));

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

const { CodeMirrorView } = await import('../src/modules/views/CodeMirrorView.js');
const { State } = await import('../src/modules/core/Store.js');
const { setScriptsEnabled } = await import('../src/modules/ui/HtmlPreview.js');
const { SHORTCUTS } = await import('../src/modules/core/ShortcutDefinitions.js');
const { allCommandIds } = await import('../src/modules/core/CommandRegistry.js');

const HTML = '<html><head></head><body>\n<p>one</p>\n<p>two</p>\n</body></html>';

let container;
let view;
let file;
const open = (f) => { file = f; view.render(f.content, f); };
const btn = (mode) => container.querySelector(`.cm-html-mode-btn[data-mode="${mode}"]`);
const split = () => container.querySelector('.cm-html-split');
const frame = () => container.querySelector('iframe.html-preview-frame');
const pressed = () => [...container.querySelectorAll('.cm-html-mode-btn')]
    .filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.mode);

beforeEach(() => {
    localStorage.clear();
    State.plainTextViewMode = 'edit';
    State.searchMatches = [];
    document.body.innerHTML = '<div id="host"></div>';
    container = document.getElementById('host');
    view = new CodeMirrorView(container);
    open({ path: 'C:/site/index.html', name: 'index.html', content: HTML, viewMode: 'text' });
});
afterEach(() => view.destroy());

describe('HTML preview modes', () => {
    it('starts on the source, with the three modes on offer', () => {
        expect(['source', 'split', 'full'].every((m) => btn(m))).toBe(true);
        expect(pressed()).toEqual(['source']);
        expect(frame()).toBeNull();
    });

    it('offers nothing for a file that is not HTML', () => {
        open({ path: 'C:/site/app.js', name: 'app.js', content: 'x', viewMode: 'text' });
        expect(container.querySelector('.cm-html-modes')).toBeNull();
        view.toggleHtmlPreview('full');
        expect(split()).toBeNull();
    });

    it('opens side by side, and closes from the same button as before', () => {
        btn('split').click();
        expect(split().classList.contains('is-full')).toBe(false);
        expect(frame().srcdoc).toContain('<p>one</p>');
        expect(pressed()).toEqual(['split']);
        btn('split').click();
        expect(split()).toBeNull();
        expect(pressed()).toEqual(['source']);
    });

    it('opens full from the source, and goes back to either', () => {
        btn('full').click();
        expect(split().classList.contains('is-full')).toBe(true);
        expect(view.isSourceHidden()).toBe(true);
        expect(pressed()).toEqual(['full']);
        btn('source').click();
        expect(split()).toBeNull();
        expect(view.isSourceHidden()).toBe(false);

        view.toggleHtmlPreview('full');
        btn('split').click();
        expect(split().classList.contains('is-full')).toBe(false);
        expect(pressed()).toEqual(['split']);
    });

    it('keeps the same page and editor between side by side and full', () => {
        btn('split').click();
        const page = frame();
        const editor = view.editorView;
        btn('full').click();
        expect(frame()).toBe(page);
        expect(view.editorView).toBe(editor);
    });

    it('keeps each tab on its own mode', () => {
        const first = file;
        btn('full').click();
        open({ path: 'C:/site/b.html', name: 'b.html', content: HTML, viewMode: 'text' });
        expect(pressed()).toEqual(['source']);
        open(first);
        expect(pressed()).toEqual(['full']);
        expect(split().classList.contains('is-full')).toBe(true);
    });

    it('has the same sandbox in both previews, never both permissions', () => {
        for (const [on, sandbox] of [[false, 'allow-same-origin'], [true, 'allow-scripts']]) {
            setScriptsEnabled(on);
            for (const mode of ['split', 'full']) {
                view.setHtmlPreviewMode('source');
                view.setHtmlPreviewMode(mode);
                expect(frame().getAttribute('sandbox'), `${mode} ${on}`).toBe(sandbox);
            }
        }
    });

    it('brings the source back for a search hit or a jump to a line', () => {
        btn('full').click();
        view.jumpToLine(1);
        expect(pressed()).toEqual(['split']);
        expect(view.editorView.state.doc.lineAt(view.editorView.state.selection.main.head).number).toBe(2);

        btn('full').click();
        State.searchMatches = [{ start: 0, end: 5 }];
        view.scrollToMatch(0);
        expect(pressed()).toEqual(['split']);
    });

    it('does not edit a source that is not on screen', async () => {
        btn('full').click();
        await view.paste();
        view.editorView.dispatch({ selection: { anchor: 0, head: 5 } });
        view.cut();
        expect(view.editorView.state.doc.toString()).toBe(HTML);
        btn('split').click();
        view.editorView.dispatch({ selection: { anchor: 0 } });
        await view.paste();
        expect(view.editorView.state.doc.toString()).toBe('PASTED' + HTML);
    });

    it('takes the focus onto the preview, not into the frame, so keys still work', () => {
        btn('full').click();
        expect(document.activeElement).toBe(container.querySelector('.cm-html-preview-pane'));
    });

    it('leaves book mode for the mode that was asked for', () => {
        State.plainTextViewMode = 'book';
        view.render(HTML, file);
        expect(pressed()).toEqual([]);
        btn('full').click();
        expect(State.plainTextViewMode).toBe('edit');
        expect(pressed()).toEqual(['full']);
        expect(frame()).not.toBeNull();
    });
});

describe('the keys and the palette', () => {
    it('has a command and a key of its own for each preview', () => {
        const all = Object.values(SHORTCUTS).flat();
        const key = (cmd) => all.filter((s) => s.cmd === cmd).map((s) => [s.key, !!s.ctrl, !!s.alt, !!s.shift]);
        expect(key('app:toggle-preview')).toEqual([['p', true, true, false]]);
        expect(key('app:toggle-preview-full')).toEqual([['p', true, true, true]]);
        const clash = all.filter((s) => s.key.toLowerCase() === 'p' && s.ctrl && s.alt && s.shift);
        expect(clash).toHaveLength(1);
        expect([...allCommandIds()]).toContain('app:toggle-preview-full');
    });
});
