import { describe, it, expect, beforeEach } from 'vitest';
import { isLeaveKey } from '../src/modules/ui/EditorFullScreen.js';

const esc = (extra = {}) => ({ key: 'Escape', defaultPrevented: false, isComposing: false, repeat: false, ...extra });

describe('Esc leaves the editor-only view', () => {
    let host;
    beforeEach(() => {
        localStorage.clear();
        document.body.innerHTML = '';
        host = document.createElement('div');
        document.body.appendChild(host);
    });

    it('takes a plain Esc that nothing else used', () => {
        expect(isLeaveKey(esc(), host)).toBe(true);
    });

    it('leaves an Esc another handler already used', () => {
        // A dialog, a menu or the Markdown full-screen editor closing itself.
        expect(isLeaveKey(esc({ defaultPrevented: true }), host)).toBe(false);
    });

    it('leaves Esc to IME conversion, key repeat and modified keys', () => {
        expect(isLeaveKey(esc({ isComposing: true }), host)).toBe(false);
        expect(isLeaveKey(esc({ repeat: true }), host)).toBe(false);
        expect(isLeaveKey(esc({ shiftKey: true }), host)).toBe(false);
    });

    it('leaves Esc typed in an input box', () => {
        const input = document.createElement('input');
        host.appendChild(input);
        expect(isLeaveKey(esc(), input)).toBe(false);
    });

    it('takes Esc in the code editor, but not in its search panel', () => {
        host.innerHTML = '<div class="cm-editor"><div class="cm-content" contenteditable="true"></div>'
            + '<div class="cm-panel"><input></div></div>';
        expect(isLeaveKey(esc(), host.querySelector('.cm-content'))).toBe(true);
        expect(isLeaveKey(esc(), host.querySelector('.cm-panel input'))).toBe(false);
    });

    it('leaves Esc to vi mode, where it is pressed constantly', () => {
        host.innerHTML = '<div class="cm-editor"><div class="cm-content" contenteditable="true"></div></div>';
        localStorage.setItem('settings_editorVim', 'true');
        expect(isLeaveKey(esc(), host.querySelector('.cm-content'))).toBe(false);
        localStorage.clear();
        localStorage.setItem('settings_vimMode', 'true');
        expect(isLeaveKey(esc(), host)).toBe(false);
    });

    it('ignores other keys', () => {
        expect(isLeaveKey({ key: 'Enter' }, host)).toBe(false);
    });
});
