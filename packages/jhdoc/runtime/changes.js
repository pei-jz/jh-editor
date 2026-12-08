/*!
 * 変更点の表示 (render --compare のときだけ入る)
 *   右下の「変更点を表示」で、ブロックの印 (追加・変更・削除) と変更点の一覧を出し入れする
 */
(function () {
  'use strict';
  var root = document.documentElement;
  var btn = document.querySelector('.jh-change-toggle');
  var panel = document.getElementById('jh-change-panel');
  if (!btn || !panel) return;
  function set(on) {
    root.classList.toggle('jh-show-changes', on);
    panel.hidden = !on;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  btn.addEventListener('click', function () { set(!root.classList.contains('jh-show-changes')); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !panel.hidden && !ev.defaultPrevented) set(false);
  });
  // 一覧の行を押すと、その場所 (欄、なければブロック) へ移って、少しの間光らせる
  var FLASH_MS = 2400;
  function q(sel) { return document.querySelector(sel); }
  function safe(v) { return String(v).replace(/["\\]/g, ''); }
  function placeOf(li) {
    var doc = li.getAttribute('data-doc');
    if (doc) return q('[data-jh-doc="' + safe(doc) + '"]');
    var id = li.getAttribute('data-target'), field = li.getAttribute('data-field');
    if (!id) return null;
    var f = field ? q('[data-jh-id="' + safe(id) + '"][data-jh-field="' + safe(field) + '"]') : null;
    if (f && f.getClientRects().length) return f;
    return q('[data-jh-part][data-jh-id="' + safe(id) + '"]') || q('[data-jh-id="' + safe(id) + '"]');
  }
  panel.addEventListener('click', function (ev) {
    var li = ev.target.closest && ev.target.closest('.jh-change-go');
    if (!li || !panel.contains(li)) return;
    var el = placeOf(li);
    if (!el) return;
    ev.preventDefault();
    ev.stopPropagation();
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('jh-change-flash');
    void el.offsetWidth;
    el.classList.add('jh-change-flash');
    clearTimeout(el._jhFlash);
    el._jhFlash = setTimeout(function () { el.classList.remove('jh-change-flash'); }, FLASH_MS);
  });
  // URL に ?changes を付けると、最初から表示する
  if (/[?&]changes(=|&|$)/.test(location.search)) set(true);
})();
