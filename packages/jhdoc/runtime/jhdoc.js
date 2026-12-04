/*!
 * JH Doc の出力に入れる小さな補助 (engine.js の後に読む)
 *   - 文の中の #ブロックid へのリンク: そのブロック (または手順・チェック項目) があるスライドへ移る
 */
(function () {
  'use strict';
  var Deck = window.Deck;
  if (!Deck) return;
  document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('a.jh-ref');
    if (!a) return;
    var id = (a.getAttribute('href') || '').slice(1);
    var safe = id.replace(/["\\]/g, '');
    var target = id && (document.querySelector('[data-jh-id="' + safe + '"]') || document.querySelector('[data-jh-item="' + safe + '"]'));
    var slide = target && target.closest('section.slide');
    ev.preventDefault();
    if (!slide) return;
    var index = Deck.slides.indexOf(slide);
    if (index >= 0) Deck.goto(index, Infinity);
  });
})();
