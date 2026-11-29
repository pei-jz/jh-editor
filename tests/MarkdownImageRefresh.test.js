import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/*
 * When the Markdown view asks for its images afresh.
 *
 * A picture overwritten on disk stayed on screen as it was: WebView2 cached it
 * under a URL made from the path alone. Image URLs now carry a version
 * (MarkdownAssets refreshAssetVersion). Opening a document moves it, so a
 * replaced image is fetched again. Redrawing the same document after a block
 * edit must not: every image in it would be refetched and the page would
 * flicker under the reader.
 */

// jsdom has no IntersectionObserver; the view uses it to render blocks lazily.
globalThis.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

const { MarkdownView } = await import('../src/modules/views/MarkdownView.js');
const { State } = await import('../src/modules/core/Store.js');
const { getAssetVersion } = await import('../src/modules/utils/MarkdownAssets.js');

const doc = (path) => ({ path, content: '# Title\n\nText', eol: '\n', isDirty: false });

describe('MarkdownView image version', () => {
    let view;

    beforeEach(() => {
        vi.useFakeTimers();
        document.body.innerHTML = '<div id="host"></div>';
        view = new MarkdownView(document.getElementById('host'), {
            renderTabs: vi.fn(),
            renderEditor: vi.fn(),
        });
        State.vimState = State.vimState || {};
    });

    afterEach(() => {
        vi.clearAllTimers();
        vi.useRealTimers();
        document.body.innerHTML = '';
    });

    it('moves when a document is opened', () => {
        const a = doc('/notes/a.md');
        State.openFiles = [a];
        State.activeTabIndex = 0;
        const before = getAssetVersion();
        view.render(a.content, a);
        expect(getAssetVersion()).not.toBe(before);
    });

    it('moves again when another document is opened in the same view', () => {
        const a = doc('/notes/a.md');
        const b = doc('/notes/b.md');
        State.openFiles = [a, b];
        State.activeTabIndex = 0;
        view.render(a.content, a);
        const afterA = getAssetVersion();
        State.activeTabIndex = 1;
        view.render(b.content, b);
        expect(getAssetVersion()).not.toBe(afterA);
    });

    it('stays put when the same document is drawn again', () => {
        const a = doc('/notes/a.md');
        State.openFiles = [a];
        State.activeTabIndex = 0;
        view.render(a.content, a);
        const first = getAssetVersion();
        view.render(a.content, a);
        expect(getAssetVersion()).toBe(first);
    });
});
