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
  // URL に ?changes を付けると、最初から表示する
  if (/[?&]changes(=|&|$)/.test(location.search)) set(true);
})();
