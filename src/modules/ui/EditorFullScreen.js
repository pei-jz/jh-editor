/**
 * F11: エディタだけの全画面表示 (もう一度 F11 で戻る)。
 *
 * ウィンドウを全画面にし、タイトルバー・エクスプローラー・タブバー・ターミナル・
 * 状態バーなど、エディタ以外を隠す。分割表示の両ペインと、ペインの中のもの
 * (検索バー、Markdown 表示のボタン) はそのまま残る。見た目は CSS
 * (chrome.css の body.editor-fullscreen) が決める。
 *
 * Markdown のブロック編集・Mermaid の編集画面は、自分の F11 (その画面を広げる)
 * を先に処理して伝播を止める。こちらは window のバブルで聞くので、それらとは
 * ぶつからない。
 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isFullScreenKey } from '../utils/FullScreenKey.js';
import { t } from '../utils/I18n.js';
import { Toast } from './Toast.js';

const CLASS = 'editor-fullscreen';
// 入る前からウィンドウが全画面だった (Windows の全画面など) なら、出るときも戻さない。
let wasFullscreen = false;

export function isEditorFullScreen() {
    return document.body.classList.contains(CLASS);
}

export async function toggleEditorFullScreen() {
    const on = !isEditorFullScreen();
    document.body.classList.toggle(CLASS, on);
    let win = null;
    try { win = getCurrentWindow(); } catch (_) { /* ブラウザでのプレビュー */ }
    try {
        if (on) {
            wasFullscreen = win ? await win.isFullscreen() : false;
            if (win && !wasFullscreen) await win.setFullscreen(true);
            Toast.show(t('Full screen editor: F11 to go back'), 'info');
        } else if (win && !wasFullscreen) {
            await win.setFullscreen(false);
        }
    } catch (e) {
        // ウィンドウを全画面にできなくても、エディタ以外を隠すことはできている。
        console.warn('EditorFullScreen: window fullscreen failed', e);
    }
    // ペインの大きさが変わったことを、大きさで描き直すビュー (ブック表示など) に知らせる。
    window.dispatchEvent(new Event('resize'));
}

/** 一度だけ呼ぶ。 */
export function initEditorFullScreen() {
    window.addEventListener('keydown', (e) => {
        if (e.defaultPrevented) return;
        // Ctrl+Alt+F は Markdown の編集画面だけのキー。ここでは F11 だけ。
        if (e.ctrlKey || e.altKey) return;
        if (!isFullScreenKey(e)) return;
        e.preventDefault();
        toggleEditorFullScreen();
    });
}
