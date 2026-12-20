// JH Doc の画面の色をエディタに合わせる (utils/JhDocLook.js)
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { lookTokens, withLook, contrast, hexColor } from '../src/modules/utils/JhDocLook.js';
import { THEMES } from '../src/modules/utils/Themes.js';

const css = readFileSync('src/styles/themes.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** テーマの変数 (:root の上に body.theme-* を重ねる) */
function vars(id) {
    const out = {};
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const sel = m[1].split(',').map((x) => x.trim());
        if (!sel.includes(':root') && !sel.includes(`body.theme-${id}`)) continue;
        for (const v of m[2].matchAll(/--([\w-]+)\s*:\s*([^;]+)/g)) out[v[1]] = v[2].trim();
    }
    return out;
}

describe('エディタの色から作る文書の色', () => {
    for (const th of THEMES) it(`${th.id}: 地と文字がエディタと同じで、どの文字も読める`, () => {
        const v = vars(th.id);
        const k = lookTokens({ bg: v['bg-color'], side: v['sidebar-bg'], fg: v['text-color'], muted: v['text-secondary'], accent: v['primary-color'], font: 'Meiryo' }, th.dark);
        expect(k, JSON.stringify(v['bg-color'])).not.toBeNull();
        expect([k.bg, k.page, k.fg]).toEqual([v['bg-color'], v['sidebar-bg'], v['text-color']]);
        for (const name of ['fg', 'muted', 'accent', 'danger', 'success']) expect(contrast(k[name], k.bg), name).toBeGreaterThanOrEqual(4.5);
        for (const name of ['page-fg', 'page-muted']) expect(contrast(k[name], k.page), name).toBeGreaterThanOrEqual(4.5);
        expect(contrast(k['on-accent'], k.accent), 'on-accent').toBeGreaterThanOrEqual(4.5);
    });
    it('読めない色なら合わせない', () => {
        expect(lookTokens({ bg: 'red', side: '#fff', fg: '#000', accent: '#00f' })).toBeNull();
    });
    it('ブラウザが計算した色の形 (rgb()・color(srgb …)) も読み、読めない形と透ける色は空にする', () => {
        expect(['#1e1e1e', ' #ABC ', 'rgb(30, 30, 30)', 'rgba(255, 0, 16, 1)', 'color(srgb 0.08 0.08 0.08)', 'color(srgb 1 0 0.5 / 1)'].map(hexColor))
            .toEqual(['#1e1e1e', '#aabbcc', '#1e1e1e', '#ff0010', '#141414', '#ff0080']);
        for (const v of ['', null, 'red', 'color-mix(in srgb, #1e1e1e 68%, #000)', 'rgba(0, 0, 0, 0.5)', 'color(srgb 0 0 0 / 0.5)', 'color(srgb none 0 0)']) expect(hexColor(v), String(v)).toBe('');
    });
    it('文書の色 (後ろの <style>) が勝つように、<head> の最初に入れる', () => {
        expect(withLook('<html><head><style>a</style></head></html>', 'x')).toBe('<html><head><style id="jh-host-look">x</style><style>a</style></head></html>');
        expect(withLook('<head></head>', '')).toBe('<head></head>');
    });
});

describe('拡大率の段', () => {
    it('段ごとに動き、端で止まり、0 で元に戻る', async () => {
        const { nextZoom } = await import('../src/modules/views/JhDocView.js');
        expect([nextZoom(1, 1), nextZoom(1, -1), nextZoom(3, 1), nextZoom(0.5, -1), nextZoom(1.75, 0), nextZoom(1.2, 1)]).toEqual([1.1, 0.9, 3, 0.5, 1, 1.25]);
    });
});
