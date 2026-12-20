/**
 * TerminalTheme.js — ターミナルの配色。画面のテーマに合わせた色と、ターミナルごとに選んだ背景の色。
 *
 * DOM には触らない。画面のテーマの色は TerminalManager.applyTheme が読んで渡す。
 */
import { contrast } from './JhDocLook.js';

/**
 * ANSI の 16 色。
 *
 * xterm は色を渡さなければ既定値を使う。その既定値は暗い背景を前提にして
 * いるので、明るいテーマでは薄すぎて読めない。テーマは明暗どちらもあるの
 * だから、両方ぶん用意しないと片方が必ず読めなくなる。
 *
 * 値はどのテーマの背景に対しても 4.3:1 以上になるよう選んである。暗い側は
 * nord (#3b4252) が、明るい側は竹簡 (#d0b475) が下限を決める。背景が最も
 * 中間に寄っているテーマが通れば、他はそれより楽になる。
 */
export const ANSI_DARK = {
    red: '#ff8a80', green: '#5ae6a8', yellow: '#f2e14c', blue: '#8ec4ff',
    magenta: '#eda1ed', cyan: '#69dcf2', white: '#e8e8e8',
    brightRed: '#ffa8a0', brightGreen: '#8bf0c4', brightYellow: '#f7f07a',
    brightBlue: '#aed6ff', brightMagenta: '#f4bdf4', brightCyan: '#96e8fa',
    brightWhite: '#ffffff',
};

export const ANSI_LIGHT = {
    red: '#911b1b', green: '#00563c', yellow: '#594b00', blue: '#0a4992',
    magenta: '#7a1b8a', cyan: '#0a5364', white: '#4a4a4a',
    brightRed: '#8f1a1a', brightGreen: '#005539', brightYellow: '#544700',
    brightBlue: '#073a75', brightMagenta: '#6b1879', brightCyan: '#084a58',
    brightWhite: '#1f1f1f',
};

/** `#rrggbb` を n:1-n で混ぜる。解決できない値が来たら null を返す。 */
export function mixHex(a, b, ratio) {
    const parse = (h) => {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(h).trim());
        if (!m) return null;
        const v = parseInt(m[1], 16);
        return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    };
    const x = parse(a);
    const y = parse(b);
    if (!x || !y) return null;
    const c = x.map((n, i) => Math.round(n + (y[i] - n) * ratio));
    return '#' + c.map((n) => n.toString(16).padStart(2, '0')).join('');
}

/** 選べる背景。どれも白か黒に近い字が 7:1 以上で読める。 */
export const TERMINAL_BACKGROUNDS = [
    '#000000', '#2b2b2b', '#14213d', '#12291f', '#2e1518', '#26183a', '#2c2114',
    '#ffffff', '#fdf6e3', '#e8f1fb', '#eaf5ea', '#fbecee', '#f1ecfa', '#ededed',
];

/** `#rrggbb` ならそのまま、違えば null (= テーマに合わせる)。 */
export function normalizeBackground(value) {
    return /^#[0-9a-f]{6}$/i.test(String(value ?? '')) ? value.toLowerCase() : null;
}

/** 選んだ背景に載せる色。字は、白寄りと黒寄りのうち読みやすいほう。 */
export function colorsOn(bg) {
    const dark = contrast('#ffffff', bg) >= contrast('#000000', bg);
    return { bg, fg: dark ? '#e4e4e4' : '#1f1f1f', dark };
}

/** xterm に渡す配色。`accent` と `selection` が無ければ明暗に合わせて補う。 */
export function terminalTheme({ bg, fg, accent, selection, dark }) {
    return {
        background: bg,
        foreground: fg,
        cursor: accent || (dark ? '#8ec4ff' : '#0a4b96'),
        cursorAccent: bg,
        selectionBackground: selection || (dark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(0, 0, 0, 0.12)'),
        // black / brightBlack は背景と前景から作る。固定値にすると、背景が
        // 明るい暗テーマ (nord) や暗い明テーマで沈む。以前は black に背景色
        // をそのまま入れていたので、明るいテーマでは黒い文字が消えていた。
        black: mixHex(bg, fg, 0.45) || (dark ? '#5a5a5a' : '#000000'),
        brightBlack: mixHex(bg, fg, 0.65) || (dark ? '#8a8a8a' : '#4a4a4a'),
        ...(dark ? ANSI_DARK : ANSI_LIGHT),
    };
}

// ---- シェルごとの既定の背景。新しく開くターミナルだけが使う。 ----

const KEY = 'terminal_backgrounds';

function saved() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (_) { return {}; }
}

export function shellBackground(shellId) {
    return normalizeBackground(saved()[shellId]);
}

/** null を渡すと、テーマに合わせる状態に戻す。 */
export function setShellBackground(shellId, color) {
    const all = saved();
    if (normalizeBackground(color)) all[shellId] = normalizeBackground(color);
    else delete all[shellId];
    try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (_) { /* ignore */ }
}
