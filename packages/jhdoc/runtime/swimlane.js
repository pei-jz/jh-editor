/*!
 * 業務フロー (.swimlane) の描画 (依存なし)
 *   <div class="swimlane"><script type="application/json">{ lanes, nodes, edges, steps, direction }</script></div>
 *
 * - レーン (担当者) を帯にし、ノードを流れの順に左から自動で並べる (direction: TB でレーンを縦にする)
 * - kind: task (既定) / decision (ひし形) / start / end / doc (帳票) / wait (待ち)。レーンの kind: system は色を変える
 * - steps: steps[0] が最初の表示。スライドでは → キー、文書では「前へ」「次へ」で進む。focus 以外を薄くする
 * - detail のあるノードはクリックで詳細を出す (文字として出す。HTML は通さない)
 * - 印刷では全体を薄くせずに出す
 */
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var Deck = window.Deck;
  var IS_PRINT = !!(Deck && Deck.mode === 'print');
  var uidSeq = 0;

  // 大きさ (SVG の座標。表示は viewBox で縮む)
  var LANE_LABEL = 150;   // LR: 左のレーン名の幅 / TB: 上のレーン名の高さ (の 1/3 程度を使う)
  var LANE = 130;         // レーンの太さ
  var STEP = 200;         // 流れの方向の 1 段の長さ
  var PAD = 28;
  var FS = 22;
  var SIZES = { task: [160, 66], doc: [160, 70], wait: [150, 60], decision: [150, 90], start: [40, 40], end: [40, 40] };

  function s(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { if (attrs[k] != null) e.setAttribute(k, attrs[k]); });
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
  /** 幅に収まるように行を分ける (空白で分けられなければ文字で分ける) */
  function wrap(str, maxW, fs) {
    var lines = [], cur = '';
    String(str).split('\n').forEach(function (part) {
      cur = '';
      for (var i = 0; i < part.length; i++) {
        var next = cur + part[i];
        if (textWidth(next, fs) > maxW && cur) { lines.push(cur); cur = part[i]; } else cur = next;
      }
      lines.push(cur);
    });
    return lines.slice(0, 3);
  }
  function multiline(parent, x, y, lines, fs, cls) {
    var t = s('text', { x: x, y: y - ((lines.length - 1) * fs * 1.2) / 2, class: cls, 'dominant-baseline': 'middle' }, parent);
    lines.forEach(function (line, i) {
      var sp = s('tspan', { x: x, dy: i ? fs * 1.2 : 0 }, t);
      sp.textContent = line;
    });
    return t;
  }

  // ------------------------------------------------------------------
  // 配置: 流れの順 (戻りの矢印を除いた最長の経路) で段を決め、同じレーン・同じ段のノードは後ろへずらす
  // ------------------------------------------------------------------
  function layout(d) {
    var laneIndex = {};
    d.lanes.forEach(function (l, i) { laneIndex[l.id] = i; });
    var byId = {};
    var nodes = d.nodes.map(function (n, i) {
      var kind = SIZES[n.kind] ? n.kind : 'task';
      var o = {
        id: String(n.id), lane: laneIndex[n.lane] != null ? laneIndex[n.lane] : 0, kind: kind, order: i,
        label: n.label != null ? String(n.label) : (kind === 'start' || kind === 'end' ? '' : String(n.id)),
        detail: n.detail || '', rank: 0, w: SIZES[kind][0], h: SIZES[kind][1],
      };
      byId[o.id] = o;
      return o;
    });
    var edges = (d.edges || []).filter(function (e) { return byId[e.from] && byId[e.to] && e.from !== e.to; })
      .map(function (e, i) { return { from: String(e.from), to: String(e.to), label: e.label || '', idx: i, back: false }; });
    // 戻りの矢印 (循環) を深さ優先でたどって見つける
    var out = {}, indeg = {}, mark = {};
    edges.forEach(function (e) { (out[e.from] = out[e.from] || []).push(e); indeg[e.to] = (indeg[e.to] || 0) + 1; });
    function dfs(id) {
      mark[id] = 1;
      (out[id] || []).forEach(function (e) {
        if (mark[e.to] === 1) e.back = true;
        else if (!mark[e.to]) dfs(e.to);
      });
      mark[id] = 2;
    }
    nodes.forEach(function (n) { if ((n.kind === 'start' || !indeg[n.id]) && !mark[n.id]) dfs(n.id); });
    nodes.forEach(function (n) { if (!mark[n.id]) dfs(n.id); });
    var fwd = edges.filter(function (e) { return !e.back; });
    for (var round = 0; round < 4; round++) {
      for (var it = 0; it <= nodes.length; it++) {
        var changed = false;
        fwd.forEach(function (e) {
          var r = byId[e.from].rank + 1;
          if (byId[e.to].rank < r) { byId[e.to].rank = r; changed = true; }
        });
        if (!changed) break;
      }
      var taken = {}, moved = false;
      nodes.slice().sort(function (a, b) { return a.rank - b.rank || a.order - b.order; }).forEach(function (n) {
        while (taken[n.lane + '@' + n.rank]) { n.rank++; moved = true; }
        taken[n.lane + '@' + n.rank] = true;
      });
      if (!moved) break;
    }
    return { nodes: nodes, edges: edges, byId: byId };
  }

  // ------------------------------------------------------------------
  // 描画
  // ------------------------------------------------------------------
  function render(container) {
    var script = container.querySelector(':scope > script[type="application/json"]');
    var d;
    try { d = JSON.parse(script ? script.textContent : 'null'); } catch (e) { d = null; }
    if (!d || !Array.isArray(d.lanes) || !Array.isArray(d.nodes)) { h('div', 'sl-error', container, '業務フローのデータを読めません'); return; }
    var uid = 'sl' + (++uidSeq);
    var LR = d.direction !== 'TB';
    container.classList.add('sl', LR ? 'is-lr' : 'is-tb');
    var L = layout(d);
    var maxRank = L.nodes.reduce(function (m, n) { return Math.max(m, n.rank); }, 0);
    var head = LR ? LANE_LABEL : 64;                 // レーン名の場所
    var laneSize = LR ? LANE : 250;                  // TB ではレーンを太くする (ノードの幅が入るように)
    var step = LR ? STEP : 150;
    var mainLen = head + PAD * 2 + (maxRank + 1) * step;
    var crossLen = d.lanes.length * laneSize;
    var W = LR ? mainLen : crossLen, H = LR ? crossLen : mainLen;
    // (main, cross) → (x, y)
    function P(m, c) { return LR ? [m, c] : [c, m]; }
    function mainOf(n) { return head + PAD + n.rank * step + step / 2; }
    function crossOf(n) { return n.lane * laneSize + laneSize / 2; }
    function mainSize(n) { return LR ? n.w : n.h; }

    var svg = s('svg', { class: 'sl-svg', viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': d.title || '業務フロー' });
    container.insertBefore(svg, container.firstChild);
    var defs = s('defs', null, svg);
    var mk = s('marker', { id: uid + '-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto-start-reverse' }, defs);
    s('path', { d: 'M0,0 L10,5 L0,10 z', class: 'sl-arrow' }, mk);

    // レーン
    var gl = s('g', { class: 'sl-lanes' }, svg);
    d.lanes.forEach(function (l, i) {
      // data-id はエディタが文字を直すときの手がかり (どのレーンか)
      var g = s('g', { class: 'sl-lane' + (l.kind === 'system' ? ' is-system' : '') + (i % 2 ? ' is-odd' : ''), 'data-id': l.id }, gl);
      var o = P(0, i * laneSize);
      s('rect', { x: o[0], y: o[1], width: LR ? W : laneSize, height: LR ? laneSize : H, class: 'sl-band' }, g);
      var lo = P(0, i * laneSize);
      s('rect', { x: lo[0], y: lo[1], width: LR ? head : laneSize, height: LR ? laneSize : head, class: 'sl-lane-head' }, g);
      var c = P(head / 2, i * laneSize + laneSize / 2);
      multiline(g, c[0], c[1], wrap(l.label != null ? l.label : l.id, (LR ? head : laneSize) - 20, FS - 3), FS - 3, 'sl-lane-label');
    });

    var ge = s('g', { class: 'sl-edges' }, svg);
    var gn = s('g', { class: 'sl-nodes' }, svg);
    var nodeEls = {}, edgeEls = [], labels = [];

    // ノード
    L.nodes.forEach(function (n) {
      var c = P(mainOf(n), crossOf(n));
      n.x = c[0]; n.y = c[1];
      var g = s('g', { class: 'sl-node is-' + n.kind + (n.detail ? ' has-detail' : ''), 'data-id': n.id, tabindex: n.detail ? '0' : null }, gn);
      var x = n.x - n.w / 2, y = n.y - n.h / 2;
      if (n.kind === 'decision') {
        s('polygon', { points: [n.x, y, n.x + n.w / 2, n.y, n.x, y + n.h, x, n.y].join(' '), class: 'sl-shape' }, g);
      } else if (n.kind === 'start') {
        s('circle', { cx: n.x, cy: n.y, r: n.w / 2, class: 'sl-shape' }, g);
      } else if (n.kind === 'end') {
        s('circle', { cx: n.x, cy: n.y, r: n.w / 2, class: 'sl-shape' }, g);
        s('circle', { cx: n.x, cy: n.y, r: n.w / 2 - 8, class: 'sl-shape-inner' }, g);
      } else if (n.kind === 'doc') {
        var wv = 10;
        s('path', { d: 'M' + x + ' ' + y + ' H' + (x + n.w) + ' V' + (y + n.h - wv) + ' Q' + (x + n.w * 0.75) + ' ' + (y + n.h - wv * 2.4) + ' ' + (x + n.w / 2) + ' ' + (y + n.h - wv) + ' T' + x + ' ' + (y + n.h - wv) + ' Z', class: 'sl-shape' }, g);
      } else {
        s('rect', { x: x, y: y, width: n.w, height: n.h, rx: n.kind === 'wait' ? n.h / 2 : 10, class: 'sl-shape' }, g);
      }
      if (n.label) {
        if (n.kind === 'start' || n.kind === 'end') {
          multiline(g, n.x, n.y + n.h / 2 + 18, [n.label], FS - 4, 'sl-node-label is-outside');
        } else {
          var fs = n.kind === 'decision' ? FS - 2 : FS;
          multiline(g, n.x, n.kind === 'doc' ? n.y - 4 : n.y, wrap(n.label, n.w - (n.kind === 'decision' ? 50 : 22), fs), fs, 'sl-node-label');
        }
      }
      if (n.detail) s('circle', { cx: x + n.w - 10, cy: y + 10, r: 6, class: 'sl-detail-mark' }, g);
      nodeEls[n.id] = g;
    });

    // 矢印: 流れの方向へ進む矢印は段の間で折れ、戻りの矢印は上側のレーンの縁を回る
    L.edges.forEach(function (e) {
      var a = L.byId[e.from], b = L.byId[e.to];
      var am = mainOf(a), ac = crossOf(a), bm = mainOf(b), bc = crossOf(b);
      var pts, labelAt;
      if (bm > am) {
        var p1 = [am + mainSize(a) / 2, ac], p2 = [bm - mainSize(b) / 2, bc];
        if (ac === bc) { pts = [p1, p2]; labelAt = [(p1[0] + p2[0]) / 2, ac, 'above']; }
        else {
          var mid = p1[0] + Math.min(step / 2, (p2[0] - p1[0]) / 2);
          pts = [p1, [mid, ac], [mid, bc], p2];
          labelAt = [mid, (ac + bc) / 2, 'side'];
        }
      } else {
        var upper = Math.min(a.lane, b.lane);
        var edge = upper * laneSize + 14;
        var sa = (LR ? a.h : a.w) / 2, sb = (LR ? b.h : b.w) / 2;
        var aEdge = a.lane === upper ? ac - sa : ac - sa;
        var bEdge = bc - sb;
        pts = [[am, aEdge], [am, edge], [bm, edge], [bm, bEdge]];
        // 戻りの矢印のラベルは線の下 (レーンの内側) に置く。上に置くと図の上端で切れる
        labelAt = [(am + bm) / 2, edge, 'below'];
      }
      var xy = pts.map(function (p) { return P(p[0], p[1]); });
      var g = s('g', { class: 'sl-edge' + (e.back ? ' is-back' : ''), 'data-from': e.from, 'data-to': e.to }, ge);
      s('path', { d: 'M' + xy.map(function (p) { return p[0] + ' ' + p[1]; }).join(' L'), class: 'sl-edge-line', 'marker-end': 'url(#' + uid + '-arrow)' }, g);
      if (e.label) {
        var lp = P(labelAt[0], labelAt[1]);
        var t = s('text', { class: 'sl-edge-label', x: lp[0], y: lp[1] }, g);
        if (labelAt[2] === 'above') { t.setAttribute('y', LR ? lp[1] - 10 : lp[1]); if (!LR) { t.setAttribute('x', lp[0] + 10); t.setAttribute('text-anchor', 'start'); } }
        else if (labelAt[2] === 'below') { t.setAttribute('y', LR ? lp[1] + 22 : lp[1]); if (!LR) { t.setAttribute('x', lp[0] - 10); t.setAttribute('text-anchor', 'end'); } }
        else { t.setAttribute(LR ? 'x' : 'y', (LR ? lp[0] : lp[1]) + (LR ? 8 : -8)); if (LR) t.setAttribute('text-anchor', 'start'); }
        t.textContent = e.label;
        labels.push(t);
      }
      edgeEls.push({ el: g, from: e.from, to: e.to });
    });
    // ラベルの下に背景の四角を敷く (文字の縁取りだと、PDF の文字が二重になり検索できない)
    labels.forEach(function (t) {
      try {
        var b = t.getBBox();
        if (!b.width) return;
        t.parentNode.insertBefore(s('rect', { x: b.x - 4, y: b.y - 1, width: b.width + 8, height: b.height + 2, rx: 4, class: 'sl-edge-label-bg' }), t);
      } catch (err) { /* 表示されていない (display: none) ときは測れない */ }
    });

    // 詳細パネル
    var panel = h('div', 'sl-panel', container);
    panel.hidden = true;
    var pTitle = h('div', 'sl-panel-title', panel);
    var pBody = h('div', 'sl-panel-body', panel);
    var pClose = h('button', 'sl-panel-close', panel, '×');
    pClose.type = 'button';
    pClose.setAttribute('aria-label', '閉じる');
    function closePanel() { panel.hidden = true; container.classList.remove('has-selection'); Object.keys(nodeEls).forEach(function (k) { nodeEls[k].classList.remove('is-selected'); }); }
    function openPanel(n) {
      closePanel();
      pTitle.textContent = n.label || n.id;
      pBody.textContent = n.detail;
      panel.hidden = false;
      nodeEls[n.id].classList.add('is-selected');
    }
    pClose.addEventListener('click', closePanel);
    L.nodes.forEach(function (n) {
      if (!n.detail) return;
      nodeEls[n.id].addEventListener('click', function (ev) { ev.stopPropagation(); if (nodeEls[n.id].classList.contains('is-selected')) closePanel(); else openPanel(n); });
      nodeEls[n.id].addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openPanel(n); } });
    });
    svg.addEventListener('click', closePanel);
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !panel.hidden) closePanel(); });

    // ステップ
    var steps = Array.isArray(d.steps) ? d.steps : [];
    var note = steps.length ? h('div', 'sl-note', container) : null;
    var noteText = note ? h('span', 'sl-note-text', note) : null;
    function apply(i) {
      var st = steps[Math.max(0, Math.min(steps.length - 1, i))] || {};
      var focus = !IS_PRINT && Array.isArray(st.focus) && st.focus.length ? st.focus : null;
      Object.keys(nodeEls).forEach(function (id) { nodeEls[id].classList.toggle('is-dim', !!focus && focus.indexOf(id) < 0); });
      edgeEls.forEach(function (e) { e.el.classList.toggle('is-dim', !!focus && !(focus.indexOf(e.from) >= 0 && focus.indexOf(e.to) >= 0)); });
      if (noteText) noteText.textContent = st.note || '';
      if (counter) counter.textContent = (i + 1) + ' / ' + steps.length;
    }
    var counter = null;
    var slide = container.closest('section.slide');
    if (steps.length > 1 && slide && Deck) {
      // スライド: エンジンのステップと連動する (目印の .step をエンジンが数える)
      var markers = [];
      for (var k = 1; k < steps.length; k++) markers.push(h('i', 'step dg-step', container));
      var now = function () { return markers.filter(function (m) { return m.classList.contains('visible'); }).length; };
      slide.addEventListener('deck:step', function () { apply(now()); });
      apply(0);
    } else if (steps.length > 1 && !IS_PRINT) {
      // 文書: 「前へ」「次へ」で進む
      var cur = 0;
      var nav = h('span', 'sl-steps', note);
      var prev = h('button', 'sl-step-btn', nav, '前へ');
      counter = h('span', 'sl-step-count', nav);
      var next = h('button', 'sl-step-btn', nav, '次へ');
      prev.type = next.type = 'button';
      prev.addEventListener('click', function () { cur = Math.max(0, cur - 1); apply(cur); });
      next.addEventListener('click', function () { cur = Math.min(steps.length - 1, cur + 1); apply(cur); });
      apply(0);
    } else {
      apply(0);
    }
  }

  document.querySelectorAll('.swimlane').forEach(function (el) {
    try { render(el); if (window.JhZoom) window.JhZoom(el.querySelector('.sl-svg'), el, { grow: true }); } catch (e) { console.error('[swimlane] 描画できません', e); }
  });
})();
