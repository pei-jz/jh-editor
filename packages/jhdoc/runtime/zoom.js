/*!
 * 図の拡大縮小 (catalog.json の runtimes.zoom)。window.JhZoom(svg, host, { grow })
 *   - 右上の － ％ ＋ のボタン、Ctrl + ホイール、指 2 本で拡大する。拡大したらドラッグで動かす。％ を押すと全体に戻る
 *   - ふつうのホイールは使わない (文書を読み進める操作を奪わない)
 *   - SVG の viewBox を切り取って見せるだけなので、図の描き方には触らない。文字は拡大してもにじまない
 *   - grow: 拡大したとき、図の高さも画面に収まるところまで広げる (高さが中身で決まる図だけ)
 * 文書だけで使う (スライドは 1 枚に収めて見せるものなので出さない)
 */
(function () {
  'use strict';
  if (window.JhZoom) return;
  var MAX = 8, STEP = 1.35, SMALL = 10.5; // これより小さい文字がある図では、ボタンをいつも出す (px)

  window.JhZoom = function (svg, host, opt) {
    if (!svg || svg.__zoom || !svg.getAttribute('viewBox') || svg.closest('section.slide') || !document.body.classList.contains('jh-doc')) return null;
    var grow = !!(opt && opt.grow), z = 1, base = null, size = null, view = null, saved = null;

    var ui = document.createElement('div');
    ui.className = 'jh-zoom';
    function button(text, label, fn) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.title = label;
      b.setAttribute('aria-label', label);
      b.addEventListener('click', function (ev) { ev.stopPropagation(); fn(); });
      ui.appendChild(b);
      return b;
    }
    var less = button('−', '縮小', function () { by(1 / STEP); });
    var now = button('100%', '全体に戻す', reset);
    var more = button('＋', '拡大 (Ctrl + ホイールでも)', function () { by(STEP); });
    ui.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
    host.appendChild(ui);

    function isFull() { return !!svg.closest('.jh-fig:fullscreen, .jh-fig.is-full'); }
    /** 拡大を始めるときの大きさを覚える */
    function begin() {
      var r = svg.getBoundingClientRect();
      base = svg.getAttribute('viewBox').trim().split(/[\s,]+/).map(Number);
      size = { w: r.width, h: r.height, scale: Math.min(r.width / base[2], r.height / base[3]) };
      saved = { width: svg.style.width, height: svg.style.height, maxHeight: svg.style.maxHeight };
      view = base.slice();
    }
    function clamp() {
      [0, 1].forEach(function (i) {
        var room = base[i + 2] - view[i + 2];
        view[i] = room <= 0 ? base[i] + room / 2 : Math.max(base[i], Math.min(base[i] + room, view[i]));
      });
      svg.setAttribute('viewBox', view.join(' '));
    }
    /** z 倍にする。at (画面の座標) の所を動かさない。省くと見えている所の真ん中 */
    function to(next, at) {
      next = Math.max(1, Math.min(MAX, next));
      if (next < 1.02) { reset(); return; }
      if (z === 1) begin();
      var r = svg.getBoundingClientRect(), p = at || [r.left + r.width / 2, r.top + r.height / 2], u = pointAt(p, r);
      z = next;
      if (!isFull()) {
        svg.style.width = '100%';
        if (grow) {
          svg.style.maxHeight = 'none';
          svg.style.height = Math.round(Math.max(size.h, Math.min(size.h * z, window.innerHeight * 0.72))) + 'px';
        } else svg.style.height = size.h + 'px';
      }
      var q = svg.getBoundingClientRect(), k = size.scale * z;
      view = [0, 0, q.width / k, q.height / k];
      var fx = at ? (p[0] - q.left) / q.width : 0.5, fy = at ? (p[1] - q.top) / q.height : 0.5;
      view[0] = u[0] - view[2] * fx;
      view[1] = u[1] - view[3] * fy;
      clamp();
      show();
    }
    /** 画面の座標 → 図の座標 */
    function pointAt(p, r) {
      var k = Math.min(r.width / view[2], r.height / view[3]);
      return [view[0] + view[2] / 2 + (p[0] - r.left - r.width / 2) / k, view[1] + view[3] / 2 + (p[1] - r.top - r.height / 2) / k];
    }
    function by(k, at) { to(z * k, at); }
    function reset() {
      if (z !== 1) {
        svg.setAttribute('viewBox', base.join(' '));
        svg.style.width = saved.width; svg.style.height = saved.height; svg.style.maxHeight = saved.maxHeight;
      }
      z = 1;
      show();
    }
    /** 図の範囲が外から変わったとき: 大きさだけを戻す */
    function drop() {
      if (z !== 1) { svg.style.width = saved.width; svg.style.height = saved.height; svg.style.maxHeight = saved.maxHeight; }
      z = 1;
      show();
    }
    function show() {
      now.textContent = Math.round(z * 100) + '%';
      less.disabled = now.disabled = z === 1;
      more.disabled = z >= MAX;
      host.classList.toggle('is-zoomed', z > 1);
      if (z === 1) { var need = tooSmall(); ui.classList.toggle('is-needed', need); host.classList.toggle('has-zoom-bar', need); }
    }
    /** 全体を収めた大きさで、読みにくい文字があるか */
    function tooSmall() {
      var r = svg.getBoundingClientRect(), vb = svg.getAttribute('viewBox').trim().split(/[\s,]+/).map(Number);
      if (!r.width || !vb[2]) return false;
      var k = Math.min(r.width / vb[2], r.height / vb[3]);
      return Array.prototype.some.call(svg.querySelectorAll('text'), function (t) { return t.textContent.trim() && parseFloat(getComputedStyle(t).fontSize) * k < SMALL; });
    }

    svg.addEventListener('wheel', function (ev) {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      by(Math.exp(-ev.deltaY * 0.0022), [ev.clientX, ev.clientY]);
    }, { passive: false });

    var held = {}, last = null, moved = false;
    function spread() { var p = Object.keys(held).map(function (k) { return held[k]; }); return { x: (p[0][0] + p[p.length - 1][0]) / 2, y: (p[0][1] + p[p.length - 1][1]) / 2, d: p.length > 1 ? Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]) : 0 }; }
    svg.addEventListener('pointerdown', function (ev) { if (ev.button > 0) return; held[ev.pointerId] = [ev.clientX, ev.clientY]; last = spread(); moved = false; });
    svg.addEventListener('pointermove', function (ev) {
      if (!held[ev.pointerId]) return;
      held[ev.pointerId] = [ev.clientX, ev.clientY];
      var s = spread();
      if (s.d && last.d) { moved = true; by(s.d / last.d, [s.x, s.y]); last = s; return; }
      if (z === 1 || !moved && Math.hypot(s.x - last.x, s.y - last.y) < 5) return;
      if (!moved) { moved = true; try { svg.setPointerCapture(ev.pointerId); } catch (e) { /* もう離れている */ } }
      var r = svg.getBoundingClientRect(), k = Math.min(r.width / view[2], r.height / view[3]);
      view[0] -= (s.x - last.x) / k;
      view[1] -= (s.y - last.y) / k;
      last = s;
      clamp();
    });
    function release(ev) { delete held[ev.pointerId]; if (Object.keys(held).length) last = spread(); }
    svg.addEventListener('pointerup', release);
    svg.addEventListener('pointercancel', release);
    // 動かした後のクリックで、箱を選ばない
    svg.addEventListener('click', function (ev) { if (moved) { ev.stopPropagation(); ev.preventDefault(); moved = false; } }, true);

    svg.classList.add('jh-zoomable');
    show();
    svg.__zoom = { to: to, reset: reset, drop: drop, refresh: show };
    return svg.__zoom;
  };

  // 枠の大きさが変わったら、全体を見せる所からやり直す
  function all(name) { return function () { document.querySelectorAll('svg.jh-zoomable').forEach(function (s) { if (s.__zoom) s.__zoom[name](); }); }; }
  document.addEventListener('fullscreenchange', all('reset'));
  window.addEventListener('resize', all('reset'));
  window.addEventListener('beforeprint', all('reset'));
  window.addEventListener('load', all('refresh')); // 文字の大きさは CSS が効いてから決まる
})();
