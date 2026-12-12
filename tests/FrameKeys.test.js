// プレビューの枠の中で押した F11 / Esc が、エディタに届くこと (utils/FrameKeys.js と ui/EditorFullScreen.js)
import { describe, it, expect, beforeEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { withFrameKeys, FRAME_KEYS_TAG } from '../src/modules/utils/FrameKeys.js';
import { onFrameKey, isEditorFullScreen } from '../src/modules/ui/EditorFullScreen.js';

/** 枠の中身を動かし、親へ送られたキーを集める */
function frame(body) {
    const sent = [];
    const dom = new JSDOM(withFrameKeys(`<!DOCTYPE html><html><head></head><body>${body}</body></html>`), {
        runScripts: 'dangerously',
        beforeParse(w) { Object.defineProperty(w, 'parent', { value: { postMessage: (m) => sent.push(m) } }); },
    });
    const d = dom.window.document;
    const press = (init, el = d.body) => {
        const ev = new dom.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
        el.dispatchEvent(ev);
        return ev;
    };
    return { sent, d, press };
}
const keys = (sent) => sent.filter((m) => m[FRAME_KEYS_TAG]).map((m) => m.key);

describe('枠の中', () => {
    it('F11 を伝え、ブラウザの全画面は止める。文字を打っている間も効く', () => {
        const f = frame('<input>');
        expect(f.press({ key: 'F11' }).defaultPrevented).toBe(true);
        f.press({ key: 'Unidentified', keyCode: 122 }, f.d.querySelector('input'));
        expect(keys(f.sent)).toEqual(['F11', 'F11']);
        f.press({ key: 'F11', shiftKey: true });
        f.press({ key: 'a' });
        expect(f.sent).toHaveLength(2);
    });
    it('Esc は、中で使われなかったときだけ伝える', () => {
        const f = frame('<input><div class="jh-fig"></div>');
        f.press({ key: 'Escape' });
        expect(keys(f.sent)).toEqual(['Escape']);
        f.press({ key: 'Escape' }, f.d.querySelector('input'));
        f.d.addEventListener('keydown', (e) => e.preventDefault(), { once: true });
        f.press({ key: 'Escape' });
        f.d.querySelector('.jh-fig').classList.add('is-full');
        f.d.addEventListener('keydown', () => f.d.querySelector('.jh-fig').classList.remove('is-full'), { once: true });
        f.press({ key: 'Escape' }); // 図の全画面を閉じただけ
        expect(f.sent).toHaveLength(1);
    });
    it('head のない HTML では、DOCTYPE の後に入れる', () => {
        expect(withFrameKeys('<!doctype html><p>x</p>')).toMatch(/^<!doctype html><script>/);
    });
});

describe('エディタの側', () => {
    let win;
    beforeEach(() => {
        document.body.className = '';
        document.body.innerHTML = '<iframe></iframe>';
        win = document.querySelector('iframe').contentWindow;
    });
    const msg = (key, source = win) => onFrameKey({ data: { [FRAME_KEYS_TAG]: true, key }, source });
    it('F11 で切り替わり、Esc では戻るだけ', () => {
        expect(msg('Escape')).toBe(false);
        expect(msg('F11')).toBe(true);
        expect(isEditorFullScreen()).toBe(true);
        expect(msg('Escape')).toBe(true);
        expect(isEditorFullScreen()).toBe(false);
    });
    it('画面にある枠からでなければ受けない。スライドの発表中も受けない', () => {
        expect(msg('F11', window)).toBe(false);
        document.body.insertAdjacentHTML('beforeend', '<div class="deck-view presenting"></div>');
        expect(msg('F11')).toBe(false);
    });
});
