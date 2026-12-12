/*!
 * システム関連図・画面遷移図 (.system-map) の描画と操作 (catalog.json の runtimes.sysmap)
 *   - 箱は格子の位置 (at: [列, 行]) に置く。自動配置はしない (重ならないことを書く人が決められるように)
 *   - 囲み (groups) は、中の箱から大きさを計算する
 *   - 箱にマウスを乗せると、つながる線と箱だけを強調する。クリックで説明・入ってくる線・出ていく線・根拠を出す
 *   - 流れ (scenarios) のボタンで、通る線を順に光らせる (自動で進み、前・次で戻れる)
 * データは <script type="application/json">。detail は描画のときにエスケープ済み (改行は <br>)
 */
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var CW = 240, RH = 150, NW = 184, NH = 64, PAD = 40;
  var SCREEN_H = 84;
  var TYPE_LABEL = {
    component: 'システムの構成要素', actor: '人', store: 'データ・ファイル', external: '外部 (別アプリ・ネットワーク)',
    dev: '開発中 (製品のビルドでは使わない)', screen: '画面', start: '起動',
  };
  var isPrint = /[?&]print\b/.test(location.search) || (window.Deck && window.Deck.mode === 'print');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function s(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function h(tag, cls, parent, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function textWidth(str, fs) {
    var w = 0;
    for (var i = 0; i < str.length; i++) w += str.charCodeAt(i) > 255 ? fs : fs * 0.58;
    return w;
  }
  // 文字を打っている間だけ操作を止める。エディタの「直す」モード (jh-host-edit) そのものでは止めない
  // (再生・タブ・コピーなどは文書を書き換えないので、直しながらでも使えるようにする)
  function editing() { return !!document.querySelector('[data-jh-editing], [data-jh-host-editing]'); }

  /** 立体図 (view: 3d) の箱と線。描き直すたびに要素が入れ替わるので、印だけを持つ (描くのは iso.js) */
  function marks() {
    var on = {};
    return { classList: {
      add: function () { for (var i = 0; i < arguments.length; i++) on[arguments[i]] = true; },
      remove: function () { for (var i = 0; i < arguments.length; i++) delete on[arguments[i]]; },
      contains: function (c) { return !!on[c]; },
    } };
  }

  /** 箱の外周と、中心から dir 方向へ伸ばした線の交点 */
  function clip(n, dx, dy) {
    var hw = n.w / 2 + 3, hh = n.h / 2 + 3;
    if (n.type === 'start') { var r = 12, l = Math.hypot(dx, dy) || 1; return [n.cx + dx / l * r, n.cy + dy / l * r]; }
    var tx = dx ? hw / Math.abs(dx) : Infinity, ty = dy ? hh / Math.abs(dy) : Infinity;
    var t = Math.min(tx, ty);
    return [n.cx + dx * t, n.cy + dy * t];
  }
  function qpoint(p0, c, p1, t) {
    var u = 1 - t;
    return [u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]];
  }

  function render(container, seq) {
    var script = container.querySelector(':scope > script[type="application/json"]');
    if (!script) return;
    var data;
    try { data = JSON.parse(script.textContent); } catch (e) { console.error('[diagram] system-map の JSON を読めません: ' + e.message); return; }
    var screens = data.kind === 'screens';
    var solid = container.getAttribute('data-view') === '3d' && !!window.JhIso; // 立体図
    var uid = 'smap' + seq, redraw = function () {};

    // ---- 位置 -----------------------------------------------------------------
    var byId = {};
    var nodes = data.nodes.map(function (n) {
      var type = n.type || (screens ? 'screen' : 'component');
      var w = type === 'start' ? 24 : Math.max(NW, Math.min(260, textWidth(n.label, 15) + 40));
      var hgt = type === 'start' ? 24 : type === 'screen' ? SCREEN_H : NH;
      var o = { raw: n, id: n.id, type: type, cx: PAD + NW / 2 + n.at[0] * CW, cy: PAD + 30 + NH / 2 + n.at[1] * RH, w: w, h: hgt, ins: [], outs: [] };
      byId[n.id] = o;
      return o;
    });
    var groups = (data.groups || []).map(function (g) {
      var members = nodes.filter(function (n) { return n.raw.group === g.id; });
      if (!members.length) return null;
      var x0 = Math.min.apply(null, members.map(function (n) { return n.cx - n.w / 2; })) - 26;
      var x1 = Math.max.apply(null, members.map(function (n) { return n.cx + n.w / 2; })) + 26;
      var y0 = Math.min.apply(null, members.map(function (n) { return n.cy - n.h / 2; })) - 42;
      var y1 = Math.max.apply(null, members.map(function (n) { return n.cy + n.h / 2; })) + 26;
      return { raw: g, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }).filter(Boolean);
    var edges = (data.edges || []).map(function (e, i) {
      var a = byId[e.from], b = byId[e.to];
      if (!a || !b) return null;
      var o = { raw: e, i: i, a: a, b: b };
      a.outs.push(o); b.ins.push(o);
      return o;
    }).filter(Boolean);

    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    function grow(x0, y0, x1, y1) { minX = Math.min(minX, x0); minY = Math.min(minY, y0); maxX = Math.max(maxX, x1); maxY = Math.max(maxY, y1); }
    nodes.forEach(function (n) { var lw = n.type === 'start' ? textWidth(n.raw.label, 13) / 2 : 0; grow(n.cx - n.w / 2 - lw, n.cy - n.h / 2, n.cx + n.w / 2 + lw, n.cy + n.h / 2 + (n.type === 'start' ? 22 : 0)); });
    groups.forEach(function (g) { grow(g.x, g.y, g.x + g.w, g.y + g.h); });

    // ---- 画面の組み立て ---------------------------------------------------------
    container.classList.add('is-ready');
    var scenarios = data.scenarios || [];
    var bar = null, ctrl = null, ctrlNo = null;
    if (scenarios.length && !isPrint) {
      bar = h('div', 'smap-bar', null);
      h('span', 'smap-bar-label', bar, '流れを再生:');
      scenarios.forEach(function (sc, i) {
        var b = h('button', null, bar, sc.label);
        b.type = 'button';
        b.addEventListener('click', function () { if (!editing()) play(i); });
      });
      var off = h('button', 'smap-clear', bar, '解除');
      off.type = 'button';
      off.addEventListener('click', function () { stop(); });
      ctrl = h('span', 'smap-ctrl', bar);
      var prev = h('button', null, ctrl, '前へ'); prev.type = 'button';
      ctrlNo = h('span', null, ctrl, '');
      var next = h('button', null, ctrl, '次へ'); next.type = 'button';
      prev.addEventListener('click', function () { manual(-1); });
      next.addEventListener('click', function () { manual(1); });
    }
    // 図は欄の幅いっぱいに描く。箱の説明は図の右上に重ねて出し、凡例は図の下に並べる
    var main = h('div', 'smap-main', null);
    var stage = h('div', 'smap-stage', main);
    var vb = [minX - 24, minY - 24, maxX - minX + 48, maxY - minY + 48];
    nodes.concat(edges).forEach(function (o) { if (solid) { o.el = marks(); o.path = { setAttribute: function () {} }; } });
    var view = solid ? window.JhIso.map(stage, {
      nodes: nodes, edges: edges, groups: groups,
      focused: function () { return !!view && view.svg.classList.contains('has-focus'); },
      pick: function (n) { if (n || !playing) select(selected === n ? null : n); },
    }) : null;
    if (view) redraw = view.draw;
    var svg = view ? view.svg : s('svg', { class: 'smap-svg', viewBox: vb.join(' '), role: 'img', 'aria-label': container.closest('figure') ? (container.closest('figure').querySelector('figcaption') || {}).textContent || '' : '' }, stage);
    if (!solid && window.JhZoom) window.JhZoom(svg, stage, { grow: true });
    if (data.height) svg.style.height = data.height + 'px';
    var note = h('div', 'smap-note', stage);
    var side = h('div', 'smap-side', stage);
    note.setAttribute('aria-live', 'polite');
    if (bar) container.insertBefore(bar, script.nextSibling);
    container.appendChild(main);

    if (!solid) (function drawFlat() {
      var defs = s('defs', {}, svg);
      [['a', 'smap-arrow'], ['on', 'smap-arrow-on']].forEach(function (m) {
        var mk = s('marker', { id: uid + '-' + m[0], viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
        s('path', { d: 'M0 0 L10 5 L0 10 z', class: m[1] }, mk);
      });

      groups.forEach(function (g) {
        var el = s('g', { class: 'smap-group' + (g.raw.type ? ' is-' + g.raw.type : '') }, svg);
        s('rect', { x: g.x, y: g.y, width: g.w, height: g.h, rx: 14 }, el);
        s('text', { x: g.x + 14, y: g.y + 20 }, el).textContent = g.raw.label;
      });

      var edgeLayer = s('g', {}, svg);
      edges.forEach(function (e) {
        var a = e.a, b = e.b;
        var dx = b.cx - a.cx, dy = b.cy - a.cy, len = Math.hypot(dx, dy) || 1;
        var bend = e.raw.bend || 0;
        var mid = [(a.cx + b.cx) / 2, (a.cy + b.cy) / 2];
        var c = [mid[0] - dy / len * bend * len * 0.5, mid[1] + dx / len * bend * len * 0.5];
        var p0 = clip(a, c[0] - a.cx, c[1] - a.cy), p1 = clip(b, c[0] - b.cx, c[1] - b.cy);
        var g = s('g', { class: 'smap-edge' + (e.raw.style === 'dashed' ? ' is-dashed' : ''), 'data-edge': e.i }, edgeLayer);
        e.path = s('path', { d: 'M' + p0.join(' ') + ' Q' + c.join(' ') + ' ' + p1.join(' '), 'marker-end': 'url(#' + uid + '-a)', 'marker-start': e.raw.both ? 'url(#' + uid + '-a)' : null }, g);
        if (e.raw.label) {
          var lp = qpoint(p0, c, p1, e.raw.labelAt || 0.5);
          var tw = textWidth(e.raw.label, 11.5) + 10;
          s('rect', { class: 'smap-elabel-bg', x: lp[0] - tw / 2, y: lp[1] - 9, width: tw, height: 18, rx: 4 }, g);
          s('text', { x: lp[0], y: lp[1] + 1 }, g).textContent = e.raw.label;
        }
        e.el = g;
      });

      nodes.forEach(function (n) {
        var g = s('g', { class: 'smap-node is-' + n.type + (n.raw.main ? ' is-main' : ''), 'data-node': n.id, tabindex: 0, role: 'button', 'aria-label': n.raw.label }, svg);
        var x = n.cx - n.w / 2, y = n.cy - n.h / 2;
        if (n.type === 'start') {
          s('circle', { cx: n.cx, cy: n.cy, r: 11 }, g);
          s('text', { class: 'smap-label', x: n.cx, y: n.cy + 26 }, g).textContent = n.raw.label; // 線は横へ出るので、名前は黒丸の下に置く
        } else {
          s('rect', { class: 'smap-box', x: x, y: y, width: n.w, height: n.h, rx: n.type === 'actor' ? n.h / 2 : 10 }, g);
          var top = 0;
          if (n.type === 'screen') {
            s('path', { class: 'smap-chrome', d: 'M' + (x + 1) + ' ' + (y + 18) + ' V' + (y + 10) + ' Q' + (x + 1) + ' ' + (y + 1) + ' ' + (x + 10) + ' ' + (y + 1) + ' H' + (x + n.w - 10) + ' Q' + (x + n.w - 1) + ' ' + (y + 1) + ' ' + (x + n.w - 1) + ' ' + (y + 10) + ' V' + (y + 18) + ' Z' }, g);
            [0, 1, 2].forEach(function (k) { s('circle', { class: 'smap-dot', cx: x + 12 + k * 10, cy: y + 10, r: 3 }, g); });
            top = 9;
          }
          if (n.type === 'store') s('path', { class: 'smap-box', d: 'M' + (x + 8) + ' ' + (y + 9) + ' H' + (x + n.w - 8), fill: 'none' }, g);
          var hasSub = !!n.raw.sub;
          s('text', { class: 'smap-label', x: n.cx, y: n.cy + top + (hasSub ? -8 : 1) }, g).textContent = n.raw.label;
          if (hasSub) s('text', { class: 'smap-sub', x: n.cx, y: n.cy + top + 12 }, g).textContent = n.raw.sub;
        }
        n.el = g;
        g.addEventListener('mouseenter', function () { if (!playing) focus(n); });
        g.addEventListener('mouseleave', function () { if (!playing) focus(selected); });
        g.addEventListener('click', function () { if (!editing()) select(selected === n ? null : n); });
        g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(selected === n ? null : n); } });
      });

    })();

    // ---- 横の説明 ---------------------------------------------------------------
    var card = h('div', 'smap-card', side);
    card.hidden = true;
    var lg = h('div', 'smap-legend', main);
    h('span', 'smap-legend-title', lg, '凡例');
    var used = {};
    nodes.forEach(function (n) { used[n.type] = 1; });
    Object.keys(TYPE_LABEL).forEach(function (t) {
      if (!used[t] || t === 'start') return;
      var row = h('div', null, lg);
      h('i', 'is-' + t, row);
      h('span', null, row, TYPE_LABEL[t]);
    });
    if (edges.some(function (e) { return e.raw.style === 'dashed'; })) {
      var row = h('div', null, lg);
      h('i', 'is-line', row);
      h('span', null, row, '条件付き・補助のつながり');
    }

    function nodeName(n) { return n.raw.label; }
    function showCard(n) {
      if (!n) { card.hidden = true; return; }
      card.hidden = false;
      card.innerHTML = '';
      var close = h('button', 'smap-close', card, '×'); close.type = 'button'; close.setAttribute('aria-label', '閉じる');
      close.addEventListener('click', function () { select(null); });
      h('span', 'smap-tag', card, TYPE_LABEL[n.type] || '');
      h('h4', null, card, n.raw.label + (n.raw.sub ? ' (' + n.raw.sub + ')' : ''));
      if (n.raw.detail) { var d = h('div', null, card); d.innerHTML = n.raw.detail; } // detail は描画のときにエスケープ済み
      function list(title, items, other) {
        if (!items.length) return;
        h('div', 'smap-k', card, title);
        var ul = h('ul', null, card);
        items.forEach(function (e) {
          var li = h('li', null, ul);
          var b = h('button', null, li, nodeName(other(e)) + (e.raw.label ? ': ' + e.raw.label : ''));
          b.type = 'button';
          b.addEventListener('click', function () { select(other(e)); });
          if (e.raw.detail) { var x = h('div', 'smap-src', li); x.innerHTML = e.raw.detail; }
        });
      }
      list(screens ? 'ここへ来る遷移' : '入ってくる線', n.ins, function (e) { return e.a; });
      list(screens ? 'ここから行ける画面' : '出ていく線', n.outs, function (e) { return e.b; });
      if (n.raw.source) h('div', 'smap-src', card, '根拠: ' + n.raw.source);
    }

    // ---- 強調 -------------------------------------------------------------------
    var selected = null, playing = false, timer = 0, scIdx = -1, stepIdx = 0;
    function clearMarks() {
      nodes.forEach(function (n) { n.el.classList.remove('is-related', 'is-active', 'is-selected'); });
      edges.forEach(function (e) { e.el.classList.remove('is-related', 'is-active'); e.path.setAttribute('marker-end', 'url(#' + uid + '-a)'); });
    }
    function focus(n) {
      clearMarks();
      svg.classList.toggle('has-focus', !!n);
      if (!n) { redraw(); return; }
      n.el.classList.add('is-related');
      if (selected) selected.el.classList.add('is-selected');
      n.ins.concat(n.outs).forEach(function (e) {
        e.el.classList.add('is-related');
        e.a.el.classList.add('is-related');
        e.b.el.classList.add('is-related');
        e.path.setAttribute('marker-end', 'url(#' + uid + '-on)');
      });
      redraw();
    }
    function select(n) {
      if (playing) stop();
      selected = n;
      focus(n);
      showCard(n);
      note.textContent = n ? n.raw.label + ' を選んでいます。もう一度押すか「解除」で戻ります。' : '';
    }

    // ---- 流れの再生 ---------------------------------------------------------------
    function edgeOf(a, b) {
      return edges.filter(function (e) { return (e.a.id === a && e.b.id === b) || (e.raw.both && e.a.id === b && e.b.id === a); })[0];
    }
    function showStep() {
      var sc = scenarios[scIdx];
      var path = sc.path;
      clearMarks();
      svg.classList.add('has-focus');
      for (var k = 0; k <= stepIdx && k < path.length - 1; k++) {
        var e = edgeOf(path[k], path[k + 1]);
        var a = byId[path[k]], b = byId[path[k + 1]];
        if (a) a.el.classList.add('is-related');
        if (b) b.el.classList.add('is-related');
        if (!e) continue;
        e.el.classList.add('is-related');
        e.path.setAttribute('marker-end', 'url(#' + uid + '-on)');
        if (k === stepIdx) { e.el.classList.add('is-active'); if (b) b.el.classList.add('is-active'); }
      }
      var from = byId[path[stepIdx]], to = byId[path[stepIdx + 1]];
      var text = (sc.notes && sc.notes[stepIdx]) || ((from ? from.raw.label : '') + ' → ' + (to ? to.raw.label : ''));
      note.textContent = (stepIdx + 1) + '. ' + text;
      if (ctrlNo) ctrlNo.textContent = (stepIdx + 1) + ' / ' + (path.length - 1);
      redraw();
    }
    function play(i) {
      stop();
      selected = null; showCard(null);
      playing = true; scIdx = i; stepIdx = 0;
      container.classList.add('is-playing');
      if (bar) bar.querySelectorAll(':scope > button').forEach(function (b, j) { b.classList.toggle('is-active', j === i); });
      showStep();
      if (!reduced) auto();
    }
    function auto() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (!playing) return;
        if (stepIdx < scenarios[scIdx].path.length - 2) { stepIdx++; showStep(); auto(); }
      }, 1900);
    }
    function manual(d) {
      if (!playing) return;
      clearTimeout(timer);
      stepIdx = Math.max(0, Math.min(scenarios[scIdx].path.length - 2, stepIdx + d));
      showStep();
    }
    function stop() {
      clearTimeout(timer);
      playing = false; scIdx = -1;
      container.classList.remove('is-playing');
      if (bar) bar.querySelectorAll(':scope > button').forEach(function (b) { b.classList.remove('is-active'); });
      selected = null; showCard(null);
      focus(null);
      note.textContent = '';
    }
    if (!solid) svg.addEventListener('click', function (ev) { if (ev.target === svg && !playing) select(null); });
  }

  var seq = 0;
  document.querySelectorAll('.system-map').forEach(function (el) {
    try { render(el, ++seq); } catch (e) { console.error('[diagram] system-map を描けません', e); }
  });
})();
