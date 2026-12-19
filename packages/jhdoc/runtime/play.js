/*!
 * 場面を順に見せる部品 (scene・tour・pages) の実行部品。
 * 場面は全部 HTML に描いてある。画面では 1 つだけを見せ、scene では同じ物を前の場面の場所から動かす。
 * 再生バーは図と同じもの (figure-kit.js の Player)。自分からは動き出さない。印刷では何もせず、全部が並んだまま出る。
 */
(function () {
  'use strict';
  var kit = window.JhFigures.kit, kept = {}; // エディタで描き直したときに、見ていた場面を保つ
  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  function list(x) { return Array.prototype.slice.call(x); }
  function places(frame) { return list(frame.querySelectorAll('[data-item]')).map(function (el) { return { id: el.getAttribute('data-item'), r: el.getBoundingClientRect() }; }); }

  /** 同じ物を、前の場面の場所から今の場所へ動かす。新しい物は現れる */
  function move(before, to) {
    if (!to.animate || (calm && calm.matches)) return;
    var old = {}, scale = to.offsetWidth ? to.getBoundingClientRect().width / to.offsetWidth : 1; // スライドは縮めて表示される
    before.forEach(function (x) { old[x.id] = x.r; });
    list(to.querySelectorAll('[data-item]')).forEach(function (el) {
      var a = old[el.getAttribute('data-item')], b = el.getBoundingClientRect();
      if (!a) { el.animate([{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, transform: 'none' }], { duration: 350, easing: 'ease-out' }); return; }
      var x = (a.left - b.left) / scale, y = (a.top - b.top) / scale;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
      el.animate([{ transform: 'translate(' + x + 'px,' + y + 'px)' }, { transform: 'none' }], { duration: 750, easing: 'cubic-bezier(.4,0,.2,1)' });
    });
    list(to.querySelectorAll('.jh-scene-say > span')).forEach(function (el) { el.animate([{ opacity: 0 }, { opacity: 0, offset: .6 }, { opacity: 1 }], { duration: 950 }); });
  }

  function start(el) {
    if (el.jhPlay) return;
    var box = el.querySelector(':scope > .jh-frames'), frames = box ? list(box.children) : [], spots = list(el.querySelectorAll('.jh-tour-spot'));
    if (!frames.length) return;
    el.jhPlay = true;
    spots.forEach(function (s) { var at = s.getAttribute('data-at').split(' '); ['left', 'top', 'width', 'height'].forEach(function (k, i) { s.style[k] = at[i] + '%'; }); });
    // エディタの中では、囲みの角をつまんで大きさを変えられる (動かすのは JhDocBridge.js)
    if (window.parent !== window) spots.forEach(function (s) { if (!s.querySelector('.jh-tour-grip')) kit.h('i', 'jh-tour-grip', s); });
    if (kit.isPrint) return;
    var holder = el.closest('[data-jh-id]'), id = holder ? holder.getAttribute('data-jh-id') : '', at = Math.min(kept[id] || 0, frames.length - 1), now = null;
    var player = { sync: function () {}, stop: function () {} };
    el.classList.add('is-live');
    function show(i, still) {
      i = Math.max(0, Math.min(frames.length - 1, i));
      var before = !still && i !== at && el.classList.contains('jh-scene') ? places(frames[at]) : null;
      at = i; kept[id] = at;
      frames.forEach(function (f, k) { f.classList.toggle('is-now', k === at); });
      spots.forEach(function (s, k) { s.classList.toggle('is-now', k === at); });
      if (before) move(before, frames[at]);
      player.sync();
    }
    player = kit.Player(el, {}, {
      count: frames.length, at: function () { return at; }, text: function (i) { return frames[i].textContent; }, first: 0,
      go: function (i) { if (now) kit.slideBy(Math.max(0, i) - now()); else show(i); },
    });
    spots.forEach(function (s, k) {
      s.addEventListener('click', function (ev) { if (kit.editing() || document.documentElement.classList.contains('jh-host-edit')) return; ev.stopPropagation(); player.stop(); show(k); });
    });
    if (el.closest('.slide') && frames.length > 1) {
      now = kit.addStepMarkers(el, frames.length - 1);
      kit.onSlideState(el, function () { show(now()); }, function () { player.stop(); show(0, true); });
      at = 0;
    }
    show(at, true);
  }
  function drawAll(root) { list(root.querySelectorAll('.jh-scene, .jh-tour, .jh-pages')).forEach(start); }
  drawAll(document);
  window.JhPlay = { draw: drawAll };
})();
