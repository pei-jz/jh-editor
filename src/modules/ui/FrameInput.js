/**
 * プレビューの枠 (iframe) が、マウスとキーをエディタから取ってしまうのを防ぐ。
 *
 * マウス: 枠の上に入ると mousemove がエディタに届かなくなる。境目のドラッグは、枠のない側へは動くのに、
 * 枠のある側へは動かなかった。ドラッグする所は画面のあちこちにあるので、1 つずつ直さず、
 * エディタの側でボタンを押している間は、全部の枠を素通りさせる。
 *
 * キー: 枠の中で使われなかったショートカット (utils/FrameKeys.js) を、エディタで押したのと同じに扱う。
 * 受けるのは、自分で作った枠 (jhShortcuts の印) からだけ。HTML のプレビューは中身を信用できない。
 */
import { shortcuts } from '../core/ShortcutManager.js';
import { onFrameLink } from './DocLinks.js';
import { FRAME_SHORTCUT_TAG } from '../utils/FrameKeys.js';

const CLASS = 'is-mouse-down';

function press() { document.documentElement.classList.add(CLASS); }
function release() { document.documentElement.classList.remove(CLASS); }

/** @returns {Promise<boolean>} エディタのキーとして扱ったか */
export async function onFrameShortcut(ev) {
    const d = ev && ev.data;
    if (!d || d[FRAME_SHORTCUT_TAG] !== true || !ev.source || typeof d.key !== 'string') return false;
    const frame = [...document.querySelectorAll('iframe')].find((f) => f.jhShortcuts && f.contentWindow === ev.source);
    if (!frame) return false;
    // 枠を押しても focusin は起きない。前にいた所 (エクスプローラーなど) のキーにしない
    const scope = shortcuts.resolveScope(frame) || 'GLOBAL';
    shortcuts.setScope(scope);
    if (!shortcuts.isBound(d, scope)) return false;
    if (typeof frame.jhShortcuts === 'function') await frame.jhShortcuts();
    if (!frame.isConnected) return false;
    frame.dispatchEvent(new KeyboardEvent('keydown', {
        key: d.key, code: d.code || '', ctrlKey: !!d.ctrl, shiftKey: !!d.shift, altKey: !!d.alt, repeat: !!d.repeat,
        bubbles: true, cancelable: true,
    }));
    return true;
}

/** 一度だけ呼ぶ。 */
export function initFrameInput() {
    window.addEventListener('mousedown', press, true);
    window.addEventListener('pointerdown', press, true);
    for (const type of ['mouseup', 'pointerup', 'pointercancel', 'dragend', 'drop']) window.addEventListener(type, release, true);
    // capture で聞くと欄の blur も来る。ボタンを離したとみなすのはウィンドウの blur だけ
    window.addEventListener('blur', (e) => { if (e.target === window) release(); });
    // ウィンドウの外で離すと mouseup は来ない
    window.addEventListener('mousemove', (e) => { if (!e.buttons) release(); }, true);
    window.addEventListener('message', onFrameShortcut);
    window.addEventListener('message', onFrameLink);
}
