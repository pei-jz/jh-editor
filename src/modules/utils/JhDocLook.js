/**
 * JhDocLook.js — JH Doc の画面の色と文字を、エディタのテーマに合わせる。
 *
 * 変えるのは画面の枠の中だけで、書き出す HTML・PDF は変えない (枠に渡す直前の HTML に足す)。
 * - テーマを選んでいない文書 (標準): 本文も含めて全体を合わせる
 * - テーマを選んだ文書: その色で作っているので、本文は触らず、紙の外側 (上の帯と目次) だけ合わせる
 * - スライド: 仕上がりの見た目が大事なので、合わせない
 *
 * JH Doc のテーマの CSS はカスケードレイヤーに入っているので、レイヤーの外のこちらが勝つ。
 * 文書の tokens もレイヤーの外にあり、こちらより後ろなので、文書で決めた色はそのまま残る。
 */
import { isDarkTheme } from './ThemeInfo.js';

const KEY = 'jhdoc.finalLook';

/** 仕上がりの色で見る設定か */
export function finalLook() {
    try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}
export function setFinalLook(on) {
    try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch { /* 覚えられなくても動く */ }
}

const rgb = (hex) => {
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const hex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, k) => hex(rgb(a).map((v, i) => v * k + rgb(b)[i] * (1 - k)));
const light = (c) => rgb(c).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
export function contrast(a, b) {
    const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}
/** 地の上で読める濃さになるまで、文字の色へ寄せる */
function readable(color, bg, fg, min = 4.5) {
    for (let k = 1; k > 0; k -= 0.1) { const c = mix(color, fg, k); if (contrast(c, bg) >= min) return c; }
    return fg;
}

/** 標準のテーマの、意味のある色。暗い地では暗いテーマの色を使う */
const MEANING = {
    light: { 'accent-2': '#0a8c7c', 'accent-3': '#c27c0e', danger: '#c9382c', success: '#2b8a4b' },
    dark: { 'accent-2': '#2fa37e', 'accent-3': '#cb8f36', danger: '#e58b82', success: '#86c193' },
};

/**
 * エディタの色から、JH Doc のトークンを作る
 * @param {{ bg, side, fg, muted, accent, onAccent, font }} c エディタの CSS 変数の値
 * @returns {Record<string,string>|null} 色を読めなければ null
 */
export function lookTokens(c, dark = false) {
    if (![c.bg, c.side, c.fg, c.accent].every(rgb)) return null;
    const { bg, side, fg } = c;
    const out = { page: side, 'page-fg': readable(fg, side, fg), 'page-muted': readable(rgb(c.muted) ? c.muted : fg, side, fg) };
    Object.assign(out, {
        bg, fg, muted: readable(rgb(c.muted) ? c.muted : fg, bg, fg),
        surface: mix(fg, bg, 0.05), 'surface-2': mix(fg, bg, 0.11), border: mix(fg, bg, 0.2),
        accent: readable(c.accent, bg, fg),
    });
    for (const [k, v] of Object.entries(MEANING[dark ? 'dark' : 'light'])) out[k] = readable(v, bg, fg, k.startsWith('accent') ? 3 : 4.5);
    out['accent-soft'] = `rgba(${rgb(out.accent).join(', ')}, ${dark ? 0.16 : 0.1})`;
    out['on-accent'] = contrast('#ffffff', out.accent) >= 4.5 ? '#ffffff' : contrast(bg, out.accent) >= contrast('#10151c', out.accent) ? bg : '#10151c';
    if (dark) { out['emph-bg'] = 'rgba(203, 143, 54, .3)'; out['code-bg'] = mix('#000000', bg, 0.35); }
    if (c.font) out['font-sans'] = `"JH Glyph", ${c.font}`;
    return out;
}

/** 枠の中に入れる CSS。合わせないときは '' */
export function lookCss(doc, body = document.body) {
    if (finalLook() || !doc || doc.type !== 'document') return '';
    const s = getComputedStyle(body), g = (k) => s.getPropertyValue(k).trim();
    const tokens = lookTokens({
        bg: g('--bg-color'), side: g('--sidebar-bg'), fg: g('--text-color'), muted: g('--text-secondary'),
        accent: g('--primary-color'), font: g('--font-body').replace(/\s+/g, ' ').replace(/[;{}<>]/g, ''),
    }, isDarkTheme(body));
    if (!tokens) return '';
    const chosen = !!(doc.theme && doc.theme.base && doc.theme.base !== 'default');
    const use = Object.entries(tokens).filter(([k]) => !chosen || k.startsWith('page'));
    const vars = `:root{${use.map(([k, v]) => `--${k}:${v}`).join(';')}}`;
    // 上の帯は紙の外側。帯の中だけ、トークンを台の色に合わせたものに替える
    const bar = { bg: tokens.page, fg: tokens['page-fg'], muted: tokens['page-muted'], surface: tokens.page, border: mix(tokens['page-fg'], tokens.page, 0.2) };
    for (const k of ['accent-2', 'accent-3', 'success']) bar[k] = readable(tokens[k], tokens.page, tokens['page-fg'], 3);
    return `@media screen{${vars}${chosen
        ? `html[data-type="document"] body{background-image:none}.jh-doc-bar{${Object.entries(bar).map(([k, v]) => `--${k}:${v}`).join(';')};color:var(--fg)}`
        : `html{color-scheme:${isDarkTheme(body) ? 'dark' : 'light'}}`}}`;
}

/** プレビューの HTML に、画面だけの色を足す */
export function withLook(html, css) {
    const src = String(html == null ? '' : html);
    if (!css) return src;
    const style = `<style id="jh-host-look">${css}</style>`;
    return /<head[^>]*>/i.test(src) ? src.replace(/<head[^>]*>/i, (m) => m + style) : style + src;
}
