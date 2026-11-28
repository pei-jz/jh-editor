import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/*
 * A block edit must not rewrite the parts of the file nobody touched.
 *
 * A Markdown file kept in git is opened, one paragraph is fixed, and the
 * commit should show that paragraph and nothing else. The block view rebuilds
 * the document from its blocks on every write, so each of the shapes below
 * (frontmatter, runs of blank lines, whitespace-only lines, hard breaks, loose
 * lists, fences with blank lines inside, indented code, HTML and math blocks,
 * tables, the file's first and last bytes) is a chance to lose a byte.
 *
 * CRLF files used to come back half LF: blocks join their own lines with '\n'.
 * The save pass fixed the disk, but the buffer no longer matched the saved
 * text and the tab stayed marked modified after an edit was put back — or
 * after a block was opened and closed with no edit at all.
 */

const { MarkdownView } = await import('../src/modules/views/MarkdownView.js');
const { State } = await import('../src/modules/core/Store.js');
const { markSaved } = await import('../src/modules/utils/DirtyState.js');

const BODY = [
    '---',
    'title: round trip',
    'tags: [a, b]',
    '---',
    '',
    '# Heading   ',
    '',
    '',
    'Para with hard break  ',
    'next line\twith tab',
    '   ',
    '- loose item 1',
    '',
    '- loose item 2',
    '',
    '  continued paragraph in item 2',
    '',
    '1. ordered',
    '   1. nested',
    '',
    '```js',
    'const a = 1;',
    '',
    '',
    'const b = 2;',
    '```',
    '',
    '~~~',
    'tilde',
    '',
    'fence',
    '~~~',
    '',
    '    indented code',
    '',
    '    after blank',
    '',
    '> quote',
    '>',
    '> second',
    '',
    '| a | b |',
    '|:--|--:|',
    '| 1 |   2 |',
    '',
    '<div>',
    '',
    'html block',
    '',
    '</div>',
    '',
    '$$',
    'x = 1',
    '',
    'y = 2',
    '$$',
    '',
    '<!-- comment -->',
    '',
    'last line',
].join('\n');

const crlf = (s) => s.replace(/\n/g, '\r\n');

const VARIANTS = {
    'LF, no final newline': BODY,
    'LF, final newline': BODY + '\n',
    'LF, two final newlines': BODY + '\n\n',
    'LF, leading blank lines': '\n\n' + BODY + '\n',
    'CRLF, no final newline': crlf(BODY),
    'CRLF, final newline': crlf(BODY + '\n'),
    'CRLF, leading blank lines': crlf('\n\n' + BODY + '\n'),
};

function open(content) {
    document.body.innerHTML = '<div id="host"></div>';
    const view = new MarkdownView(document.getElementById('host'), {
        renderTabs: vi.fn(),
        renderEditor: vi.fn(),
    });
    const file = {
        path: '/notes/a.md',
        content,
        eol: content.includes('\r\n') ? '\r\n' : '\n',
        isDirty: false,
    };
    markSaved(file);
    State.openFiles = [file];
    State.activeTabIndex = 0;
    view.file = file;
    view.blocksData = view._splitIntoBlocks(file.content);
    return { view, file };
}

/** The original text with block `i` swapped for `text`, everything else as it was. */
function withBlock(view, content, i, text) {
    const { blocks, gaps } = view._splitWithGaps(content);
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    let out = '';
    for (let k = 0; k < blocks.length; k++) {
        out += gaps[k] + (k === i ? text : blocks[k]).replace(/\r?\n/g, eol);
    }
    return out + gaps[blocks.length];
}

beforeEach(() => {
    vi.useFakeTimers();
    State.vimState = State.vimState || {};
});

afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    document.body.innerHTML = '';
});

describe.each(Object.entries(VARIANTS))('%s', (_name, content) => {
    const blockCount = () => open(content).view.blocksData.length;

    it('writing every block back unchanged leaves the text byte for byte', () => {
        const { view, file } = open(content);
        for (let i = 0; i < view.blocksData.length; i++) {
            view._applyBlockText(i, view.blocksData[i]);
        }
        expect(file.content === content).toBe(true);
        expect(file.isDirty).toBe(false);
    });

    it('editing one block changes that block and nothing else', () => {
        const wrong = [];
        for (let i = 0; i < blockCount(); i++) {
            const { view, file } = open(content);
            const edited = view.blocksData[i] + ' X';
            view._applyBlockText(i, edited);
            if (file.content !== withBlock(view, content, i, edited)) wrong.push(i);
        }
        expect(wrong).toEqual([]);
    });

    it('editing a block and putting it back clears the modified mark', () => {
        const { view, file } = open(content);
        const original = view.blocksData[3];
        view.saveBlock(3, original + ' X');
        expect(file.isDirty).toBe(true);
        view.saveBlock(3, original);
        expect(file.content === content).toBe(true);
        expect(file.isDirty).toBe(false);
    });

    it('moving a block down and back restores the text', () => {
        const wrong = [];
        for (let i = 0; i < blockCount() - 1; i++) {
            const { view, file } = open(content);
            State.vimState.selectedIndex = i;
            view.moveBlock(1);
            view.moveBlock(-1);
            if (file.content !== content || file.isDirty) wrong.push(i);
        }
        expect(wrong).toEqual([]);
    });

    it('deleting a block leaves the text before and after it alone', () => {
        const wrong = [];
        for (let i = 1; i < blockCount() - 1; i++) {
            const { view, file } = open(content);
            const { blocks, gaps } = view._splitWithGaps(content);
            const eol = file.eol;
            const fix = (s) => s.replace(/\r?\n/g, eol);
            view._applyBlockText(i, '');
            const head = gaps.slice(0, i).map((g, k) => g + fix(blocks[k])).join('');
            const tail = blocks.slice(i + 1).map((b, k) => fix(b) + gaps[i + 2 + k]).join('');
            if (!file.content.startsWith(head) || !file.content.endsWith(tail)) wrong.push(i);
        }
        expect(wrong).toEqual([]);
    });
});

describe('CRLF buffer after an edit', () => {
    it('has no bare LF left in it', () => {
        const content = crlf(BODY + '\n');
        const { view, file } = open(content);
        view.saveBlock(2, 'Para edited\nover two lines');
        expect(/(^|[^\r])\n/.test(file.content)).toBe(false);
        expect(file.content).toContain('Para edited\r\nover two lines');
    });
});
