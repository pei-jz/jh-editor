/**
 * プレビューの枠 (iframe) の中で押された F11 と Esc を、エディタへ伝える。
 *
 * 枠の中にキーの入力先があると、キーはエディタに届かない。文書やスライドを一度押すと、
 * それ以降 F11 (エディタだけの表示) が効かなくなっていた。枠は sandbox で、外から中のキーを
 * 聞くことはできないので、短いスクリプトを <head> に入れて知らせてもらう。
 * 受け取るのは ui/EditorFullScreen.js。
 */
export const FRAME_KEYS_TAG = 'jhwindow';

// Esc は、中でほかに使われなかったときだけ送る。閉じるものが開いているかは、閉じる前 (capture) に見ておく
const SCRIPT = `<script>(function(){
if (window.parent === window) return;
function tell(key){ try { window.parent.postMessage({ ${FRAME_KEYS_TAG}: true, key: key }, '*'); } catch (e) {} }
function busy(){
  var m = document.querySelector('.jh-host-menu');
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
export function withFrameKeys(html) {
    const src = String(html == null ? '' : html);
    if (/<head[^>]*>/i.test(src)) return src.replace(/<head[^>]*>/i, (m) => m + SCRIPT);
    // <head> のない HTML は、<!DOCTYPE> より前に置くと表示の互換モードが変わるので、その後に置く
    const doctype = /^\s*<!doctype[^>]*>/i.exec(src);
    return doctype ? doctype[0] + SCRIPT + src.slice(doctype[0].length) : SCRIPT + src;
}
