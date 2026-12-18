import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// The 簡牘古文 (bamboo-ancient) palette ported from jh-ai-agent. These pin what
// is SPECIFIC to bamboo: the agreed hex values and the slip texture. The rules
// it shares with the other palette themes — contrast, registration, dark-theme
// detection — live in ThemePalettes.test.js.

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(here, '..', rel), 'utf8').replace(/\r\n/g, '\n');

const themes = read('src/styles/themes.css');

/** The custom-property block of `body.theme-<name>`. */
function themeBlock(name) {
    const start = themes.indexOf(`body.theme-${name} {`);
    expect(start).toBeGreaterThan(-1);
    const open = themes.indexOf('{', start);
    const close = themes.indexOf('}', open);
    return themes.slice(open + 1, close);
}

describe('bamboo-ancient theme — ported 簡牘古文 palette', () => {
    const block = themeBlock('bamboo-ancient');

    it('defines every token JHEditor themes are expected to carry', () => {
        const tokens = ['--bg-color', '--sidebar-bg', '--header-bg', '--border-color',
            '--text-color', '--primary-color', '--active-tab-bg', '--active-tab-border',
            '--hover-color', '--bg-color-secondary', '--bg-active', '--table-header-bg',
            '--hl-keyword', '--hl-control-flow', '--hl-built-in', '--hl-literal',
            '--hl-string', '--hl-comment', '--hl-function', '--hl-variable',
            '--hl-number', '--hl-operator',
            '--gutter-color', '--tab-inactive-color', '--tree-item-color',
            '--tree-item-active-bg', '--text-secondary',
            '--code-color', '--code-bg', '--code-border', '--blockquote-bg',
            '--selection-bg', '--selection-color', '--cm-selection-bg',
            '--git-modified-color', '--git-staged-color', '--git-untracked-color',
            '--shadow-sm', '--shadow-md', '--shadow-lg', '--grain', '--slip-slats', '--slip-cord'];
        for (const t of tokens) expect(block).toContain(`${t}:`);
    });

    it('keeps the lamplit slip surfaces: a dark board, honey bars', () => {
        expect(block).toContain('--bg-color: #221d13;');
        expect(block).toContain('--sidebar-bg: #2f2617;');
        expect(block).toContain('--header-bg: #483719;');
        expect(block).toContain('--bg-color-secondary: #2c2519;');
    });

    it('writes in pale gold', () => {
        expect(block).toContain('--text-color: #e2d4ae;');
        expect(block).toContain('--text-secondary: #c9b383;');
    });

    // Was straw gold (#e0c574). Four dark themes had ended on gold, and at
    // OKLCH L 83 it sat nearly as bright as the text; green bamboo at L 70.
    it('uses green bamboo as the accent and cinnabar for the caret', () => {
        expect(block).toContain('--primary-color: #83ad66;');
        expect(block).toContain('--active-tab-border: #83ad66;');
        expect(block).toContain('--accent-spark: #f07f73;');
    });

    it('uses old bamboo for the borders', () => {
        expect(block).toContain('--border-color: #4a3b22;');
    });

    // A hanging scroll: bamboo at the rods, paper in between. The slats used
    // to run behind the whole app and through the file list, where a 4px
    // near-black line every 46px cut across the names.
    it('keeps the bamboo on the two bars', () => {
        expect(block).toContain("--grain: url(\"data:image/svg+xml,");
        expect(block).toContain('--slip-slats:');

        // The desk and the file list are paper now.
        expect(themes).toContain('background: var(--grain), var(--sidebar-bg);');

        // Shared with the light half, which differs only in palette.
        const idx = themes.indexOf('body.theme-bamboo-ancient #explorer,\nbody.theme-bamboo-light #explorer {');
        expect(idx).toBeGreaterThan(-1);
        const explorer = themes.slice(idx, themes.indexOf('}', idx));
        expect(explorer).toContain('var(--grain)');
        expect(explorer, 'the slats are what made the file names hard to read')
            .not.toContain('--slip');

        // The rods carry the slats, without the cords: on a 30px bar a cord
        // near each end turns the whole strip into stripes.
        expect(block).toContain('--slip-bar:');
        const bars = themes.indexOf('body.theme-bamboo-ancient #custom-titlebar,');
        expect(bars).toBeGreaterThan(-1);
        expect(themes.slice(bars, themes.indexOf('}', bars)))
            .toContain('var(--slip-bar)');
    });

    // The slats are 4px of near-black every 46px. Behind prose they would cut
    // straight through the text, so reading surfaces take the fibre grain only.
    it('keeps the slat lines off the reading surfaces', () => {
        const idx = themes.indexOf('body.theme-bamboo-ancient .markdown-mode,');
        expect(idx).toBeGreaterThan(-1);
        const rule = themes.slice(idx, themes.indexOf('}', idx));
        expect(rule).toContain('background-image: var(--grain);');
        expect(rule).not.toContain('--slip');
    });

    // The bundle — slats and two cords — is drawn only where nothing is
    // read: the margin round the pages in book mode.
    it('lays the pages on a bound bundle in book mode', () => {
        const sel = 'body.theme-bamboo-ancient .markdown-mode:has(> .md-book-flipbook),';
        const idx = themes.indexOf(sel);
        expect(idx).toBeGreaterThan(-1);
        const rule = themes.slice(idx, themes.indexOf('}', idx));
        expect(rule).toContain('var(--slip-cord), var(--slip-cord), var(--slip-slats)');
    });

    // The old grain stretched its noise along the slat at alpha 0.09 and read
    // as jagged stripes through the text.
    it('keeps the reading grain faint', () => {
        const slope = /--grain:[^;]*slope='([\d.]+)'/.exec(block);
        expect(slope).toBeTruthy();
        expect(Number(slope[1])).toBeLessThanOrEqual(0.04);
    });

    // Every Markdown block carries .md-body too. A texture on .md-body was
    // painted once per block, on top of the page's own, and each block showed
    // as a lighter box with its own edges. The surface takes it, not the blocks.
    it('paints textures on the surface, never once per block', () => {
        const offenders = [...themes.matchAll(/^([^{}]*)\{([^}]*)\}/gm)]
            .filter(([, sel, body]) => /background(-image)?\s*:/.test(body)
                && sel.split(',').some(s => /(^|\s)\.md-(body|block)$/.test(s.trim())))
            .map(([, sel]) => sel.trim());
        expect(offenders).toEqual([]);
    });

    // The light half is the bundle in the museum photograph: honey slips and
    // black ink, the board two steps quieter than raw bamboo.
    it('writes black ink on honey bamboo in the light half', () => {
        const light = themeBlock('bamboo-light');
        expect(light).toContain('--bg-color: #d7bd83;');
        expect(light).toContain('--header-bg: #c7a96a;');
        expect(light).toContain('--text-color: #1a1206;');
        expect(light).toContain('--primary-color: #2a2010;');
        expect(light).toContain('--accent-spark: #36681d;');
    });

    // The tab strip and the status bar meet the board at a dotted cord.
    it('binds the bundle with a cord at the tab strip and the status bar', () => {
        expect(themes).toContain('body.theme-bamboo-light #tab-bar,\nbody.theme-bamboo-light :is(#tab-bar-right, #tab-bar-third, #tab-bar-fourth) {\n    border-bottom: 2px dotted');
        expect(themes).toContain('body.theme-bamboo-light #status-bar {\n    border-top: 2px dotted');
    });

    it('leaves the other themes untouched', () => {
        expect(themeBlock('paper')).toContain('--bg-color: #f3e9d0;');
        expect(themeBlock('dark')).toContain('--bg-color: #1e1e1e;');
    });
});
