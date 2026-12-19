/*!
 * 業務の流れ (.swimlane) の描画。図の共通の道具 (figure-kit.js) を使う
 *   <div class="swimlane"><script type="application/json">{ lanes, nodes, edges, steps, direction }</script></div>
 *
 * - 担当 (レーン) を帯にし、箱を流れの順に左から自動で並べる (direction: TB でレーンを縦にする)
 * - kind: task (既定) / decision (ひし形) / start / end / doc (帳票) / wait (待ち)。レーンの kind: system は色を変える
 * - steps の説明は図の下に番号順に並ぶ。押すと、そこだけが目立つ。スライドでは → キーで進む
 * - text のある箱は、押すと説明が出る
 */
(function () {
  'use strict';

  var kit = window.JhFigures.kit, s = kit.s, h = kit.h, textWidth = kit.textWidth;
  var uidSeq = 0;

  // 大きさ (SVG の座標。表示は viewBox で縮む)
  var LANE_LABEL = 104;   // LR: 左のレーン名の幅
  var LANE = 84;          // レーンの太さ
  var STEP = 148;         // 流れの方向の 1 段の長さ
  var PAD = 10;
  var FS = 14;            // ほかの図 (diagram-flow.js) と同じ
  var SIZES = { task: [118, 46], doc: [118, 50], wait: [118, 44], decision: [124, 64], start: [24, 24], end: [24, 24] };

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
  // 配置: 流れの順 (戻りの線を除いた最長の経路) で段を決め、同じレーン・同じ段の箱は後ろへずらす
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
        text: n.text || '', rank: 0, w: SIZES[kind][0], h: SIZES[kind][1],
      };
      byId[o.id] = o;
      return o;
    });
    var edges = (d.edges || []).filter(function (e) { return byId[e.from] && byId[e.to] && e.from !== e.to; })
      .map(function (e, i) { return { from: String(e.from), to: String(e.to), label: e.label || '', idx: i, back: false }; });
    // 戻りの線 (循環) を深さ優先でたどって見つける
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
  function render(container, d) {
    var uid = 'sl' + (++uidSeq);
    var LR = d.direction !== 'TB';
    container.classList.add('dg', 'is-flowlist', 'sl', LR ? 'is-lr' : 'is-tb');
    var L = layout(d);
    var maxRank = L.nodes.reduce(function (m, n) { return Math.max(m, n.rank); }, 0);
    var head = LR ? LANE_LABEL : 40;                 // レーン名の場所
    var laneSize = LR ? LANE : 170;                  // TB ではレーンを太くする (箱の幅が入るように)
    var step = LR ? STEP : 84;
    var mainLen = head + PAD * 2 + (maxRank + 1) * step;
    var crossLen = d.lanes.length * laneSize;
    var W = LR ? mainLen : crossLen, H = LR ? crossLen : mainLen;
    // (main, cross) → (x, y)
    function P(m, c) { return LR ? [m, c] : [c, m]; }
    function mainOf(n) { return head + PAD + n.rank * step + step / 2; }
    function crossOf(n) { return n.lane * laneSize + laneSize / 2; }
    function mainSize(n) { return LR ? n.w : n.h; }

    var fig = container.closest('figure'), cap = fig && fig.querySelector('figcaption');
    var svg = s('svg', { class: 'dg-svg sl-svg', viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': cap ? cap.textContent : '業務の流れ' });
    if (!container.closest('.slide')) svg.style.width = Math.ceil(W) + 'px';
    container.insertBefore(svg, container.firstChild);
    var defs = s('defs', null, svg);
    var mk = s('marker', { id: uid + '-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, markerUnits: 'userSpaceOnUse', orient: 'auto' }, defs);
    s('path', { d: 'M0 0.600L10 5L0 9.400z', class: 'dg-arrow-n' }, mk);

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
      multiline(g, c[0], c[1], wrap(l.label != null ? l.label : l.id, (LR ? head : laneSize) - 14, 13), 13, 'sl-lane-label');
    });

    var ge = s('g', { class: 'sl-edges' }, svg);
    var gn = s('g', { class: 'sl-nodes' }, svg);
    var nodeEls = {}, edgeEls = [], labels = [];

    // 箱
    L.nodes.forEach(function (n) {
      var c = P(mainOf(n), crossOf(n));
      n.x = c[0]; n.y = c[1];
      var g = s('g', { class: 'sl-node is-' + n.kind + (n.text ? ' has-detail' : ''), 'data-id': n.id, tabindex: '0', role: 'button' }, gn);
      var x = n.x - n.w / 2, y = n.y - n.h / 2;
      if (n.kind === 'decision') {
        s('polygon', { points: [n.x, y, n.x + n.w / 2, n.y, n.x, y + n.h, x, n.y].join(' '), class: 'sl-shape' }, g);
      } else if (n.kind === 'start') {
        s('circle', { cx: n.x, cy: n.y, r: n.w / 2, class: 'sl-shape' }, g);
      } else if (n.kind === 'end') {
        s('circle', { cx: n.x, cy: n.y, r: n.w / 2, class: 'sl-shape' }, g);
        s('circle', { cx: n.x, cy: n.y, r: n.w / 2 - 5, class: 'sl-shape-inner' }, g);
      } else if (n.kind === 'doc') {
        var wv = 7;
        s('path', { d: 'M' + x + ' ' + y + ' H' + (x + n.w) + ' V' + (y + n.h - wv) + ' Q' + (x + n.w * 0.75) + ' ' + (y + n.h - wv * 2.4) + ' ' + (x + n.w / 2) + ' ' + (y + n.h - wv) + ' T' + x + ' ' + (y + n.h - wv) + ' Z', class: 'sl-shape' }, g);
      } else {
        s('rect', { x: x, y: y, width: n.w, height: n.h, rx: n.kind === 'wait' ? n.h / 2 : 8, class: 'sl-shape' }, g);
      }
      if (n.label) {
        if (n.kind === 'start' || n.kind === 'end') {
          multiline(g, n.x, n.y + n.h / 2 + 11, [n.label], 12, 'sl-node-label is-outside');
        } else {
          var fs = n.kind === 'decision' ? 13 : FS;
          multiline(g, n.x, n.kind === 'doc' ? n.y - 4 : n.y, wrap(n.label, n.w - (n.kind === 'decision' ? 34 : 14), fs), fs, 'sl-node-label');
        }
      }
      if (n.text) s('circle', { cx: x + n.w - 8, cy: y + 8, r: 3, class: 'dg-detail-mark' }, g);
      nodeEls[n.id] = g;
    });

    // 線: 流れの方向へ進む線は段の間で折れ、戻りの線は上側のレーンの縁を回る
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
        var edge = upper * laneSize + 9;
        var sa = (LR ? a.h : a.w) / 2, sb = (LR ? b.h : b.w) / 2;
        var aEdge = a.lane === upper ? ac - sa : ac - sa;
        var bEdge = bc - sb;
        pts = [[am, aEdge], [am, edge], [bm, edge], [bm, bEdge]];
        // 戻りの線のラベルは線の下 (レーンの内側) に置く。上に置くと図の上端で切れる
        labelAt = [(am + bm) / 2, edge, 'below'];
      }
      var xy = pts.map(function (p) { return P(p[0], p[1]); });
      var g = s('g', { class: 'sl-edge' + (e.back ? ' is-back' : ''), 'data-from': e.from, 'data-to': e.to }, ge);
      s('path', { d: 'M' + xy.map(function (p) { return p[0] + ' ' + p[1]; }).join(' L'), class: 'sl-edge-line', 'marker-end': 'url(#' + uid + '-arrow)' }, g);
      if (e.label) {
        var lp = P(labelAt[0], labelAt[1]);
        var t = s('text', { class: 'sl-edge-label', x: lp[0], y: lp[1] }, g);
        if (labelAt[2] === 'above') { t.setAttribute('y', LR ? lp[1] - 7 : lp[1]); if (!LR) { t.setAttribute('x', lp[0] + 10); t.setAttribute('text-anchor', 'start'); } }
        else if (labelAt[2] === 'below') { t.setAttribute('y', LR ? lp[1] + 14 : lp[1]); if (!LR) { t.setAttribute('x', lp[0] - 10); t.setAttribute('text-anchor', 'end'); } }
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

    // 説明と、目立たせる所
    var steps = (d.steps || []).map(function (st, i) {
      var t = kit.targets(st.on);
      return { text: st.text, field: 'steps.' + i + '.text', ids: t.nodes.concat([].concat.apply([], t.edges)), edges: t.edges };
    });
    var chosen = null, now = null;
    var notes = steps.length ? kit.Notes(container, steps, function (i) { player.stop(); show(chosen === steps[i] ? null : steps[i]); }) : null;
    var player = kit.Player(container, {}, { count: steps.length, at: function () { return steps.indexOf(chosen); }, text: function (i) { return steps[i].text; }, go: go });
    if (notes) container.appendChild(notes.el); // 再生バーを説明の上に置く
    player.list(notes && notes.el);
    var panel = kit.Panel(container, function () { show(null); });
    function go(i) { if (now) kit.slideBy(i - now()); else show(i < 0 ? null : steps[i]); }
    /** what: 説明か、箱。なければ null */
    function show(what) {
      chosen = what;
      panel.hide();
      var node = what && what.kind ? what : null, ids = node ? [node.id] : what ? what.ids : [];
      function lit(e) {
        if (node) return e.from === node.id || e.to === node.id;
        return !!what && (what.edges.length ? what.edges.some(function (q) { return q[0] === e.from && q[1] === e.to; }) : ids.indexOf(e.from) >= 0 && ids.indexOf(e.to) >= 0);
      }
      edgeEls.forEach(function (e) {
        var on = lit(e);
        e.el.classList.toggle('is-dim', !!what && !on);
        if (node && on) ids = ids.concat([e.from, e.to]);
      });
      Object.keys(nodeEls).forEach(function (id) {
        nodeEls[id].classList.toggle('is-dim', !!what && ids.indexOf(id) < 0);
        nodeEls[id].classList.toggle('is-selected', !!node && id === node.id);
      });
      if (notes) notes.mark(steps.indexOf(what));
      player.sync();
      if (node && node.text) panel.show(node.label || node.id, node.text);
    }
    function pick(ev) {
      if (kit.editing()) return;
      var g = ev.target.closest('.sl-node'), n = g && L.byId[g.getAttribute('data-id')];
      if (!n && chosen == null) return;
      ev.stopPropagation();
      player.stop();
      show(n && chosen !== n ? n : null);
    }
    svg.addEventListener('click', pick);
    svg.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(ev); } });
    kit.instances.push({ container: container, reset: function () { if (chosen == null) return false; show(null); return true; } });
    if (container.closest('.slide') && steps.length > 1 && !kit.isPrint) {
      now = kit.addStepMarkers(container, steps.length - 1);
      kit.onSlideState(container, function () { show(steps[now()]); }, function () { player.stop(); show(null); });
      show(steps[0]);
    }
    if (window.JhZoom) window.JhZoom(svg, container, { grow: true });
  }

  document.querySelectorAll('.swimlane').forEach(function (el) {
    try { var data = kit.readData(el); if (data) render(el, data); } catch (e) { console.error('[swimlane] 描画できません', e); h('div', 'dg-error', el, '図を描画できません: ' + e.message); }
  });
})();
