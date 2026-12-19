/**
 * プレビューの中のリンク (JH Doc・HTML・PDF) を、エディタで開く。
 *
 * プレビューの枠は sandbox で、相対リンクを押すと枠の中だけで、ありもしない場所へ移ろうとする。
 * 枠の中のスクリプト (utils/FrameKeys.js) がリンクを知らせ、ここで実際のファイルに直して開く。
 * 開けるのは文書だけ。HTML の中身は信用できないので、実行できるファイルや絶対の場所は開かない。
 */
import { open } from '@tauri-apps/plugin-shell';
import { t } from '../utils/I18n.js';
import * as FS from '../utils/FileSystem.js';
import { FRAME_LINK_TAG } from '../utils/FrameKeys.js';

const DOCS = /\.(html?|jhdoc|md|markdown|pdf)$/i;

/**
 * リンク先。外のページなら { url }、ファイルなら { paths: 探す順の候補, anchor }。開けないものは null。
 * 資料は .jhdoc から .html と .pdf を書き出すので、.html へのリンクは、今見ている形と同じ形があればそれを開く
 * @param {string} href
 * @param {string|null} from 今見ているファイル
 */
export function linkTarget(href, from) {
    const raw = String(href || '').trim();
    if (/^https?:\/\/[^\s"'<>]+$/i.test(raw)) return { url: raw };
    // 前の版で書き出した PDF には、書き出したときの一時フォルダの場所が入っている。名前だけを使う
    const link = /^file:/i.test(raw) ? raw.replace(/^[^?#]*\//, '') : raw;
    if (!from || !link || /^([a-z][\w+.-]*:|[\\/#?])/i.test(link)) return null;
    const [, file, hash] = /^([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/.exec(link) || [];
    let name, anchor;
    try { name = decodeURIComponent(file); anchor = hash ? decodeURIComponent(hash) : null; } catch { return null; }
    if (!DOCS.test(name) || name.includes('\\') || name.includes(':')) return null;
    const parts = String(from).replace(/\\/g, '/').split('/').slice(0, -1);
    for (const p of name.split('/')) {
        if (p === '..') { if (parts.length > 1) parts.pop(); } else if (p && p !== '.') parts.push(p);
    }
    const path = parts.join('/');
    const same = /\.html?$/i.test(path) ? (/\.(jhdoc|pdf)$/i.exec(from) || [])[0] : null;
    return { paths: same ? [path.replace(/\.html?$/i, same.toLowerCase()), path] : [path], anchor };
}

/**
 * @param {string} href
 * @param {{ path: string|null, after?: (view: object) => void }} o after は、開いたあとの表示を受け取る
 * @returns {Promise<boolean>} 開いたか
 */
export async function followLink(href, { path, after = null }) {
    const target = linkTarget(href, path);
    const say = (text) => { if (window.showToast) window.showToast(text); };
    if (!target) {
        say(path ? t('This link cannot be opened here: {link}', { link: href }) : t('Save this document first. Links are relative to its folder.'));
        return false;
    }
    if (target.url) {
        try { await open(target.url); return true; } catch (err) { console.warn('Failed to open URL:', err); return false; }
    }
    for (const p of target.paths) {
        if (!await FS.exists(p).catch(() => false)) continue;
        await window.app.openFile(p);
        const view = window.app.getCurrentView ? window.app.getCurrentView() : null;
        if (view && after) after(view);
        if (view && target.anchor && typeof view.goToAnchor === 'function') view.goToAnchor(target.anchor);
        return true;
    }
    say(t('The linked file does not exist: {path}', { path: target.paths[target.paths.length - 1] }));
    return false;
}

/** 枠からの知らせを受ける。受けるのは jhLinks の付いた枠からだけ */
export async function onFrameLink(ev) {
    const d = ev && ev.data;
    if (!d || typeof d[FRAME_LINK_TAG] !== 'string' || !ev.source) return false;
    const frame = [...document.querySelectorAll('iframe')].find((f) => f.jhLinks && f.contentWindow === ev.source);
    if (!frame) return false;
    // 人が押したときだけ開く (HTML の中のスクリプトが勝手に送っても開かない)
    if (navigator.userActivation && !navigator.userActivation.isActive) return false;
    const links = frame.jhLinks();
    if (links.before) await links.before();
    return followLink(d[FRAME_LINK_TAG], links);
}
