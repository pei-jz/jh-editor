/**
 * F11: エディタだけの表示 (もう一度 F11、または Esc で戻る)。
 *
 * ウィンドウを最大化し、タイトルバー・エクスプローラー・タブバー・ターミナル・
 * 状態バーなど、エディタ以外を隠す。分割表示の両ペインと、ペインの中のもの
 * (検索バー、Markdown 表示のボタン) はそのまま残る。見た目は CSS
 * (chrome.css の body.editor-fullscreen) が決める。
 *
 * ウィンドウの全画面 (setFullscreen) は使わない。Windows で試した結果:
 * - 最大化したまま全画面にすると、描ける範囲がタスクバーを除いた大きさのまま
 *   残り、下にタスクバー分の黒い帯が出る。
 * - 最大化を解いてから全画面にすると、帯は消えるが、画面が一度小さくなって
 *   から広がり、マウスカーソルの絵が画面に残って動かなくなった。
 * タスクバーは見えたままになるが、最大化にとどめるのが一番崩れない。
 *
 * Markdown のブロック編集・Mermaid の編集画面は、自分の F11 (その画面を広げる)
 * を先に処理して伝播を止める。こちらは window のバブルで聞くので、それらとは
 * ぶつからない。
 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isFullScreenKey } from '../utils/FullScreenKey.js';
import { FRAME_KEYS_TAG } from '../utils/FrameKeys.js';
import { t } from '../utils/I18n.js';
import { Toast } from './Toast.js';

const CLASS = 'editor-fullscreen';
// 入るときにこちらが最大化したなら、出るときに元の大きさへ戻す。
let maximizedByUs = false;
// 再読み込み (Ctrl+R、開発中の HMR) をまたいで、エディタだけの表示と、
// 最大化したのがこちらかどうかを覚えておく。
const STORE_KEY = 'jh-editor-fullscreen';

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
            maximizedByUs = false;
            if (win && !(await win.isMaximized()) && !(await win.isFullscreen())) {
                await win.maximize();
                maximizedByUs = true;
            }
            remember();
            Toast.show(t('Full screen editor: F11 or Esc to go back'), 'info');
        } else {
            if (win && maximizedByUs) await win.unmaximize();
            maximizedByUs = false;
            forget();
        }
    } catch (e) {
        // ウィンドウの大きさを変えられなくても、エディタ以外を隠すことはできている。
        console.warn('EditorFullScreen: window resize failed', e);
    }
    // ペインの大きさが変わったことを、大きさで描き直すビュー (ブック表示など) に知らせる。
    window.dispatchEvent(new Event('resize'));
}

function remember() {
    try {
        sessionStorage.setItem(STORE_KEY, JSON.stringify({ maximizedByUs }));
    } catch (_) { /* 保存できなくてもエディタだけの表示は使える */ }
}

function forget() {
    try { sessionStorage.removeItem(STORE_KEY); } catch (_) { /* 同上 */ }
}

/** エディタだけの表示のまま再読み込みされたら、その表示に戻す。 */
function restoreAfterReload() {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null'); } catch (_) { /* 壊れた記録は無いものとする */ }
    if (!saved) return;
    maximizedByUs = !!saved.maximizedByUs;
    document.body.classList.add(CLASS);
    window.dispatchEvent(new Event('resize'));
}

/**
 * この Esc で、エディタだけの表示から戻ってよいか。
 *
 * Esc はアプリのあちこちで「閉じる・やめる」に使われていて、ほとんどは
 * preventDefault する (ダイアログ、メニュー、Markdown の全画面編集など)。
 * こちらは window のバブルで聞くので、それらが使わなかった Esc だけが届く。
 * そのうえで、使われたと分からない Esc も取らない:
 * - 入力欄の中 (検索バー、名前の変更など): Esc は入力の取り消しに使われる
 * - IME の変換中: Esc は変換の取り消し
 * - vi モード: Esc はノーマルモードへ戻るキーで、何度も押される
 */
export function isLeaveKey(e, target = e && e.target) {
    if (!e || e.key !== 'Escape') return false;
    if (e.defaultPrevented || e.isComposing || e.repeat) return false;
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
    const el = target && target.closest ? target : null;
    const inCode = !!(el && el.closest('.cm-editor'));
    if (inCode) {
        // CodeMirror の中では、検索パネルなどの入力欄だけを除く。
        if (el.closest('.cm-panel, .cm-tooltip')) return false;
        if (readFlag('settings_editorVim')) return false;
    } else {
        if (el && el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return false;
        if (readFlag('settings_vimMode')) return false;
    }
    return true;
}

function readFlag(key) {
    try { return localStorage.getItem(key) === 'true'; } catch (_) { return false; }
}

/**
 * プレビューの枠 (JH Doc・スライド・HTML) の中で押された F11 / Esc (utils/FrameKeys.js)。
 * 送り主が、いま画面にある枠のときだけ受ける。スライドの発表中は、発表の操作を優先する。
 */
export function onFrameKey(ev) {
    const d = ev && ev.data;
    if (!d || d[FRAME_KEYS_TAG] !== true || !ev.source) return false;
    if (![...document.querySelectorAll('iframe')].some((f) => f.contentWindow === ev.source)) return false;
    if (document.querySelector('.deck-view.presenting')) return false;
    if (d.key !== 'F11' && !(d.key === 'Escape' && isEditorFullScreen())) return false;
    toggleEditorFullScreen();
    return true;
}

/** 一度だけ呼ぶ。 */
export function initEditorFullScreen() {
    restoreAfterReload();
    window.addEventListener('message', onFrameKey);
    window.addEventListener('keydown', (e) => {
        if (isEditorFullScreen() && isLeaveKey(e)) {
            e.preventDefault();
            toggleEditorFullScreen();
            return;
        }
        if (e.defaultPrevented) return;
        // Ctrl+Alt+F は Markdown の編集画面だけのキー。ここでは F11 だけ。
        if (e.ctrlKey || e.altKey) return;
        if (!isFullScreenKey(e)) return;
        e.preventDefault();
        toggleEditorFullScreen();
    });
}
