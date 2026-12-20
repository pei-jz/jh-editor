import { beforeEach, describe, expect, it, vi } from 'vitest';
import { contrast } from '../src/modules/utils/JhDocLook.js';
import {
    ANSI_DARK, ANSI_LIGHT, TERMINAL_BACKGROUNDS, colorsOn, mixHex, normalizeBackground,
    setShellBackground, shellBackground, terminalTheme,
} from '../src/modules/utils/TerminalTheme.js';

beforeEach(() => localStorage.clear());

describe('a terminal background', () => {
    it('keeps the text readable on every colour offered', () => {
        for (const bg of TERMINAL_BACKGROUNDS) {
            const theme = terminalTheme(colorsOn(bg));
            expect(theme.background).toBe(bg);
            expect(contrast(theme.foreground, bg), bg).toBeGreaterThan(7);
        }
    });

    it('takes the palette for the colour, not for the app theme', () => {
        expect(terminalTheme(colorsOn('#14213d'))).toMatchObject({ red: ANSI_DARK.red, cursor: '#8ec4ff' });
        expect(terminalTheme(colorsOn('#fdf6e3'))).toMatchObject({ red: ANSI_LIGHT.red, cursor: '#0a4b96' });
    });

    it('uses the app colours it is given', () => {
        const theme = terminalTheme({ bg: '#ffffff', fg: '#111111', accent: '#ff0000', selection: '#eeeeee', dark: false });
        expect(theme).toMatchObject({ cursor: '#ff0000', selectionBackground: '#eeeeee', foreground: '#111111' });
    });

    it('still gives a black when the theme colour is not a hex', () => {
        expect(mixHex('red', '#ffffff', 0.5)).toBeNull();
        expect(terminalTheme({ bg: 'red', fg: 'blue', dark: true })).toMatchObject({ black: '#5a5a5a', brightBlack: '#8a8a8a' });
        expect(terminalTheme({ bg: 'red', fg: 'blue', dark: false })).toMatchObject({ black: '#000000', brightBlack: '#4a4a4a' });
    });

    it('accepts only #rrggbb', () => {
        expect(normalizeBackground('#AABBCC')).toBe('#aabbcc');
        for (const bad of [null, undefined, '', 'red', '#abc', '#aabbcc;x']) expect(normalizeBackground(bad)).toBeNull();
    });
});

describe('the background kept for a shell', () => {
    it('is per shell and can be dropped', () => {
        setShellBackground('wsl', '#12291F');
        expect(shellBackground('wsl')).toBe('#12291f');
        expect(shellBackground('cmd')).toBeNull();
        setShellBackground('wsl', null);
        expect(shellBackground('wsl')).toBeNull();
    });

    it('survives broken or missing storage', () => {
        for (const bad of ['{', 'null', '{"wsl":"url(x)"}']) {
            localStorage.setItem('terminal_backgrounds', bad);
            expect(shellBackground('wsl')).toBeNull();
        }
        const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
        expect(() => setShellBackground('wsl', '#000000')).not.toThrow();
        set.mockRestore();
    });
});
