/**
 * プレビューの枠 (iframe) の中で押された F11 と Esc を、エディタへ伝える。
 *
 * 枠の中にキーの入力先があると、キーはエディタに届かない。文書やスライドを一度押すと、
 * それ以降 F11 (エディタだけの表示) が効かなくなっていた。枠は sandbox で、外から中のキーを
 * 聞くことはできないので、短いスクリプトを <head> に入れて知らせてもらう。
 * 受け取るのは ui/EditorFullScreen.js。
 *
 * JH Doc の枠では、ほかのショートカット (Ctrl+W・Ctrl+Tab など) も伝える (shortcuts: true)。
 * 受け取るのは ui/FrameInput.js。中身を信用できない HTML のプレビューでは伝えない。
 */
export const FRAME_KEYS_TAG = 'jhwindow';
export const FRAME_SHORTCUT_TAG = 'jhshortcut';
export const FRAME_LINK_TAG = 'jhlink';

/**
 * 枠の中のリンクを知らせるスクリプト。受け取って開くのは ui/DocLinks.js。
 * own: 自分で描いた文書 (JH Doc)。文字の編集より先に受ける。そうでない HTML では、ページ自身が使わなかったリンクだけを受ける。
 * ページの中への移動 (#id) は、枠では <base> のせいで別の場所へ移ってしまうので、ここで動かす
 */
const linkScript = (own) => `<script>(function(){
if (window.parent === window) return;
window.addEventListener('click', function(ev){
  var t = ev.target, a = t && t.closest ? t.closest('a[href]') : null, href = a && a.getAttribute('href').trim();
  if (!href || ev.button || ev.defaultPrevented || a.hasAttribute('download') || a.closest('[data-jh-host-editing],[contenteditable="true"]')) return;
  if (href.charAt(0) === '#') {
    if (${own}) return;
    ev.preventDefault();
    var id = href.slice(1); try { id = decodeURIComponent(id); } catch (e) {}
    var to = id ? document.getElementById(id) || document.getElementsByName(id)[0] : document.documentElement;
    if (to) to.scrollIntoView();
    return;
  }
  if (/^(javascript|data|blob):/i.test(href)) return;
  var s = window.getSelection();
  if (s && !s.isCollapsed && a.contains(s.anchorNode)) return;
  ev.preventDefault(); ev.stopImmediatePropagation();
  try { window.parent.postMessage({ ${FRAME_LINK_TAG}: href }, '*'); } catch (e) {}
}, ${own});
})();</script>`;

// 枠の中の部品が使わなかったキーだけを伝える。使ったかは、preventDefault を呼んだかで見分ける
// (伝播を止める所があるので、最後に聞く方法では分からない)。文字の編集に使うキーは枠の中に残す。
const SHORTCUT_SCRIPT = `<script>(function(){
if (window.parent === window) return;
window.addEventListener('keydown', function(ev){
  if (ev.isComposing || ev.keyCode === 229 || (ev.getModifierState && ev.getModifierState('AltGraph'))) return;
  var k = ev.key, ctrl = ev.ctrlKey || ev.metaKey, alt = ev.altKey, fn = /^F([1-9]|10|12)$/.test(k) ? k : /^F([1-9]|10|12)$/.test(ev.code) ? ev.code : '';
  if (!k || (!ctrl && !alt && !fn) || /^(Control|Shift|Alt|Meta)$/.test(k)) return;
  var t = ev.target, typing = !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));
  if (ctrl && !alt && !ev.shiftKey && /^[acvx]$/i.test(k)) return;
  if (ctrl && !alt && ev.shiftKey && /^[i]$/i.test(k)) return;
  if (ctrl && !alt && typing && /^[zyv]$/i.test(k)) return;
  if (!alt && /^(Arrow|Home$|End$|Page|Backspace$|Delete$|Insert$|Enter$)/.test(k)) return;
  if (alt && !ctrl && /^Arrow(Up|Down)$/.test(k)) return;
  var used = false;
  ev.preventDefault(); // ブラウザ自身の動き (印刷・再読み込みなど) は、使われなくても止める
  ev.preventDefault = function(){ used = true; };
  setTimeout(function(){
    if (used) return;
    try { window.parent.postMessage({ ${FRAME_SHORTCUT_TAG}: true, key: fn || k, code: ev.code, ctrl: ctrl, shift: ev.shiftKey, alt: alt, repeat: ev.repeat }, '*'); } catch (e) {}
  }, 0);
}, true);
})();</script>`;

// Esc は、中でほかに使われなかったときだけ送る。閉じるものが開いているかは、閉じる前 (capture) に見ておく
const SCRIPT = `<script>(function(){
if (window.parent === window) return;
function tell(key){ try { window.parent.postMessage({ ${FRAME_KEYS_TAG}: true, key: key }, '*'); } catch (e) {} }
function busy(){
  var m = document.querySelector('#jh-host-menu');
  return (m && m.offsetParent !== null) || (document.body && document.body.classList.contains('deck-editing')) ||
    !!document.querySelector('.jh-fig.is-full,.jh-doc-nav.is-open,.deck-overview,.deck-help,[data-jh-editing],[data-jh-host-editing]');
}
var used = false;
window.addEventListener('keydown', function(ev){
  var mod = ev.ctrlKey || ev.altKey || ev.metaKey || ev.shiftKey;
  if (!mod && (ev.key === 'F11' || ev.code === 'F11' || ev.keyCode === 122)) {
    ev.preventDefault(); ev.stopImmediatePropagation();
    if (!ev.repeat) tell('F11');
    return;
  }
  if (ev.key === 'Escape') used = mod || busy();
}, true);
window.addEventListener('keydown', function(ev){
  if (ev.key !== 'Escape' || used || ev.defaultPrevented || ev.isComposing || ev.repeat) return;
  var t = ev.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  tell('Escape');
});
})();</script>`;

/** 枠に入れる HTML に、キーを伝えるスクリプトを足す */
export function withFrameKeys(html, { shortcuts = false } = {}) {
    const script = linkScript(shortcuts) + (shortcuts ? SCRIPT + SHORTCUT_SCRIPT : SCRIPT);
    const src = String(html == null ? '' : html);
    if (/<head[^>]*>/i.test(src)) return src.replace(/<head[^>]*>/i, (m) => m + script);
    // <head> のない HTML は、<!DOCTYPE> より前に置くと表示の互換モードが変わるので、その後に置く
    const doctype = /^\s*<!doctype[^>]*>/i.exec(src);
    return doctype ? doctype[0] + script + src.slice(doctype[0].length) : script + src;
}
