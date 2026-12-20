import { beforeEach, describe, expect, it } from 'vitest';
import { clampListSize, setTerminalList, terminalList } from '../src/modules/utils/TerminalPrefs.js';

beforeEach(() => localStorage.clear());

describe('the list of terminals', () => {
    it('is shown at its own size until told otherwise', () => {
        expect(terminalList()).toEqual({ hidden: false, width: null, height: null });
        for (const bad of ['{', 'null', '{"width":"9","height":-1,"hidden":1}']) {
            localStorage.setItem('terminal_list', bad);
            expect(terminalList()).toEqual({ hidden: false, width: null, height: null });
        }
    });

    it('keeps the size while it is hidden', () => {
        setTerminalList({ width: 300 });
        setTerminalList({ hidden: true });
        expect(terminalList()).toEqual({ hidden: true, width: 300, height: null });
        setTerminalList({ width: null });
        expect(terminalList().width).toBeNull();
    });

    it('stays readable and leaves the terminal its room', () => {
        expect(clampListSize('width', 10, 1000)).toBe(110);
        expect(clampListSize('width', 900, 1000)).toBe(600);
        expect(clampListSize('height', 10, 1000)).toBe(60);
        expect(clampListSize('width', 250.4, 1000)).toBe(250);
    });
});
