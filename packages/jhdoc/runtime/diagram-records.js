/*!
 * 表の関係 (.er-diagram) とやり取り (.seq-diagram) の描画。diagrams.js が window.JhFigures.er / seq (container, data) を呼ぶ
 * 箱・線・文字の大きさと、番号付きの説明の出し方は、diagram-flow.js とそろえる (中の座標は 1 単位 = 1px)
 */
(function () {
  'use strict';
  var kit = window.JhFigures.kit, s = kit.s, h = kit.h, tw = kit.textWidth, seq = 0;

  /** 図の枠。w・h は中身の大きさ */
  function frame(container, name, box) {
    container.classList.add('dg', 'is-flowlist', 'is-' + name);
    var cap = container.closest('figure'), label = cap && cap.querySelector('figcaption');
    var svg = s('svg', { class: 'dg-svg', viewBox: box.join(' '), preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': label ? label.textContent : '図' });
    if (!container.closest('.slide')) svg.style.width = Math.ceil(box[2]) + 'px';
    container.insertBefore(svg, container.firstChild);
    return svg;
  }
  /** スライドの → キーで、説明を 1 つずつ目立たせる */
  function bySteps(container, count, show) {
    if (!container.closest('.slide') || count < 2 || kit.isPrint) return false;
    var now = kit.addStepMarkers(container, count - 1);
    kit.onSlideState(container, function () { show(now()); }, function () { show(null); });
    show(now());
    return true;
  }

  // ---- 表の関係 ------------------------------------------------------------------
  var ROW = 24, HEAD = 32, PAD = 12;

  /** 「id bigint PK」の形の列。PK・FK はどこに書いてもよい */
  function column(c) {
    if (typeof c === 'object') return { name: c.name, type: c.type || '', pk: !!c.pk, fk: !!c.fk, text: c.text || '' };
    var parts = String(c).trim().split(/\s+/), key = function (k) { return parts.some(function (p) { return p.toUpperCase() === k; }); };
    return { name: parts[0], type: parts.slice(1).filter(function (p) { return !/^(PK|FK)$/i.test(p); }).join(' '), pk: key('PK'), fk: key('FK'), text: '' };
  }

  function er(container, data) {
    var tables = data.tables.map(function (t) {
      var cols = t.columns.map(column), both = t.label && t.label !== t.name;
      var head = tw(t.label || t.name, 14) + (both ? tw(t.name, 11.5) + 12 : 0), names = Math.max.apply(null, cols.map(function (c) { return tw(c.name, 13); }));
      return { id: t.name, title: t.label || t.name, code: both ? t.name : '', text: t.text || '', cols: cols, w: Math.max(150, head + PAD * 2, 34 + names + 18 + Math.max.apply(null, cols.map(function (c) { return tw(c.type, 11.5); })) + PAD * 2), h: HEAD + cols.length * ROW + 6 };
    });
    var byId = {};
    tables.forEach(function (t) { byId[t.id] = t; });
    var rels = (data.relations || []).map(function (r, i) {
      function end(ref) { var at = ref.lastIndexOf('.'); return { t: byId[ref.slice(0, at)], col: ref.slice(at + 1) }; }
      var card = String(r.card || 'N:1').split(':');
      return { idx: i, a: end(r.from), b: end(r.to), ca: card[0], cb: card[1], label: r.label || '' };
    }).filter(function (r) { return r.a.t && r.b.t; });
    // 参照される側 (PK) を左に置く
    kit.autoLayout(tables, rels.map(function (r) { return { from: r.b.t.id, to: r.a.t.id }; }), data.direction === 'TB' ? 'TB' : 'LR', Math.max(84, 56 + Math.max.apply(null, rels.map(function (r) { return tw(r.label, 12); }).concat([0]))), 30);
    var b = kit.bounds(tables), svg = frame(container, 'er', [b[0] - 34, b[1] - 12, b[2] + 68, b[3] + 24]);
    var lines = s('g', { class: 'dg-edges' }, svg), boxes = s('g', { class: 'dg-nodes' }, svg);

    tables.forEach(function (t) {
      var g = t.g = s('g', { class: 'dg-node er-table' + (t.text ? ' has-detail' : ''), 'data-id': t.id, tabindex: 0, role: 'button' }, boxes);
      s('rect', { class: 'dg-shape', x: t.x, y: t.y, width: t.w, height: t.h, rx: 8 }, g);
      s('path', { class: 'er-head', d: 'M' + (t.x + .6) + ' ' + (t.y + HEAD) + 'V' + (t.y + 8) + 'q0 -7.4 7.4 -7.4H' + (t.x + t.w - 8) + 'q7.4 0 7.4 7.4V' + (t.y + HEAD) + 'Z' }, g);
      s('text', { class: 'er-title', x: t.x + PAD, y: t.y + 21 }, g).textContent = t.title;
      if (t.code) s('text', { class: 'er-type', x: t.x + t.w - PAD, y: t.y + 21 }, g).textContent = t.code;
      t.cols.forEach(function (c, i) {
        var y = t.y + HEAD + i * ROW + 3, row = s('g', { class: 'er-row' + (c.pk ? ' is-pk' : c.fk ? ' is-fk' : ''), 'data-col': c.name }, g);
        s('rect', { class: 'er-row-bg', x: t.x + 3, y: y + 1, width: t.w - 6, height: ROW - 2, rx: 4 }, row);
        if (c.pk || c.fk) s('text', { class: 'er-key', x: t.x + PAD, y: y + 16 }, row).textContent = c.pk ? 'PK' : 'FK';
        s('text', { class: 'er-col', x: t.x + PAD + 26, y: y + 16.5 }, row).textContent = c.name;
        if (c.type) s('text', { class: 'er-type', x: t.x + t.w - PAD, y: y + 16 }, row).textContent = c.type;
      });
    });
    function rowY(end) { var i = end.t.cols.findIndex(function (c) { return c.name === end.col; }); return end.t.y + (i < 0 ? HEAD / 2 : HEAD + 3 + i * ROW + ROW / 2); }
    /** 数の記号: 1 は縦線、N は鳥の足 */
    function foot(g, x, y, d, n) {
      s('path', { class: 'er-card', d: n === '1' ? 'M' + (x + d * 9) + ' ' + (y - 5) + 'v10' : 'M' + (x + d * 11) + ' ' + y + 'L' + x + ' ' + (y - 5.5) + 'M' + (x + d * 11) + ' ' + y + 'L' + x + ' ' + (y + 5.5) }, g);
    }
    rels.forEach(function (r) {
      var a = r.a.t, c = r.b.t, y1 = rowY(r.a), y2 = rowY(r.b), d1 = 1, d2 = 1;
      if (c.x >= a.x + a.w) d2 = -1; else if (c.x + c.w <= a.x) d1 = -1;
      var x1 = d1 > 0 ? a.x + a.w : a.x, x2 = d2 > 0 ? c.x + c.w : c.x, bend = Math.max(34, Math.abs(x2 - x1) / 2);
      var g = r.g = s('g', { class: 'dg-edge er-rel', 'data-idx': r.idx }, lines);
      s('path', { class: 'dg-edge-line', d: 'M' + x1 + ' ' + y1 + 'C' + (x1 + d1 * bend) + ' ' + y1 + ' ' + (x2 + d2 * bend) + ' ' + y2 + ' ' + x2 + ' ' + y2 }, g);
      foot(g, x1, y1, d1, r.ca); foot(g, x2, y2, d2, r.cb);
      if (r.label) s('text', { class: 'dg-edge-label', x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 6, 'text-anchor': 'middle' }, g).textContent = r.label;
    });

    var chosen = null, steps = (data.steps || []).map(function (st, i) { return { text: st.text, field: 'steps.' + i + '.text', tables: kit.targets(st.on).nodes }; });
    var notes = steps.length ? kit.Notes(container, steps, function (i) { show(chosen === steps[i] ? null : steps[i]); }) : null;
    var panel = kit.Panel(container, function () { show(null); });
    /** what: 表、または説明 */
    function show(what) {
      chosen = what;
      panel.hide();
      var only = what && what.cols ? what : null, on = only ? [only.id] : what ? what.tables : [], keys = {};
      rels.forEach(function (r) {
        var hit = only ? r.a.t === only || r.b.t === only : !!what && on.indexOf(r.a.t.id) >= 0 && on.indexOf(r.b.t.id) >= 0;
        r.g.classList.toggle('is-focus', hit);
        if (!hit) return;
        keys[r.a.t.id + '.' + r.a.col] = keys[r.b.t.id + '.' + r.b.col] = true;
        if (only) on = on.concat([r.a.t.id, r.b.t.id]);
      });
      container.classList.toggle('has-focus', !!what);
      tables.forEach(function (t) {
        t.g.classList.toggle('is-focus', on.indexOf(t.id) >= 0);
        t.g.querySelectorAll('.er-row').forEach(function (row) { row.classList.toggle('is-key', !!keys[t.id + '.' + row.getAttribute('data-col')]); });
      });
      if (notes) notes.mark(steps.indexOf(what));
      var more = only ? [only.text].concat(only.cols.filter(function (c) { return c.text; }).map(function (c) { return c.name + ': ' + c.text; })).filter(Boolean) : [];
      if (more.length) panel.show(only.title, more.join('\n'));
    }
    function pick(ev) {
      if (kit.editing()) return;
      var g = ev.target.closest('.er-table'), t = g && byId[g.getAttribute('data-id')];
      if (!t && chosen == null) return;
      ev.stopPropagation();
      show(t && chosen !== t ? t : null);
    }
    svg.addEventListener('click', pick);
    svg.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(ev); } });
    kit.instances.push({ container: container, reset: function () { if (chosen == null) return false; show(null); return true; } });
    bySteps(container, steps.length, function (i) { show(i == null ? null : steps[i]); });
    if (window.JhZoom) window.JhZoom(svg, container, { grow: true });
  }

  // ---- やり取り ------------------------------------------------------------------
  function sequence(container, data) {
    var uid = 'sq' + (++seq), names = data.participants, msgs = data.messages, at = {}, TOP = 34, STEP = 42;
    names.forEach(function (n, i) { at[n] = i; });
    var boxes = names.map(function (n) { return Math.max(92, tw(n, 14) + 28); });
    // 登場者の間は、その間に書くラベルが入る幅にする
    var gaps = names.map(function (_, i) { return i ? (boxes[i - 1] + boxes[i]) / 2 + 26 : 0; });
    msgs.forEach(function (m) {
      var a = at[m.from], b = at[m.to], lo = Math.min(a, b), hi = Math.max(a, b), need = tw(m.label || '', 12.5) + 52;
      if (a === b) { if (lo + 1 < gaps.length) gaps[lo + 1] = Math.max(gaps[lo + 1], need + 24); return; }
      var have = gaps.slice(lo + 1, hi + 1).reduce(function (t, v) { return t + v; }, 0);
      if (need > have) for (var i = lo + 1; i <= hi; i++) gaps[i] += (need - have) / (hi - lo);
    });
    var last = msgs.reduce(function (m, q) { return q.from === q.to && at[q.from] === names.length - 1 ? Math.max(m, tw(q.label || '', 12.5) + 60) : m; }, 0);
    var slack = container.closest('.slide') ? 0 : Math.max(0, Math.min(560, container.clientWidth) - (boxes[0] / 2 + gaps.reduce(function (t, v) { return t + v; }, 0) + Math.max(boxes[names.length - 1] / 2, last)));
    var x = boxes[0] / 2 + 2, xs = names.map(function (_, i) { x += gaps[i] + (i ? slack / (names.length - 1) : 0); return x; });
    // 繰り返し: 同じ loop が続くメッセージを、1 つの枠で囲む。loop が並びなら、外側から順の入れ子
    var paths = msgs.map(function (m) { return [].concat(m.loop == null ? [] : m.loop); }), loops = [];
    paths.forEach(function (p, i) {
      p.forEach(function (name, d) {
        var open = loops.filter(function (l) { return l.d === d && l.to === i - 1; })[0];
        if (open && p.slice(0, d + 1).join('\n') === paths[i - 1].slice(0, d + 1).join('\n')) open.to = i;
        else loops.push({ name: name, d: d, from: i, to: i, w: tw(name, 12) + 24 });
      });
    });
    // 枠の上の辺と札・下の辺の分だけ、行の間を空ける
    var ys = [], top = TOP + 40;
    msgs.forEach(function (m, i) {
      var heads = loops.filter(function (l) { return l.from === i; });
      heads.forEach(function (l) { l.y = top - 14; top += 28; });
      ys.push(top + (heads.length ? 4 : 0)); top += STEP + (heads.length ? 4 : 0);
      loops.filter(function (l) { return l.to === i; }).reverse().forEach(function (l) { l.y2 = top - STEP + 16; top += 14; });
    });
    var deep = loops.reduce(function (m, l) { return Math.max(m, l.d + 1); }, 0), left = 0, right = 0;
    loops.forEach(function (l) {
      var on = msgs.slice(l.from, l.to + 1), idx = on.reduce(function (a, m) { return a.concat([at[m.from], at[m.to]]); }, []), lo = Math.min.apply(null, idx), hi = Math.max.apply(null, idx), pad = 22 + (deep - 1 - l.d) * 12;
      var self = on.some(function (m) { return m.from === m.to && at[m.from] === hi; }) ? 34 + Math.max.apply(null, on.map(function (m) { return m.from === m.to && at[m.from] === hi ? tw(m.label || '', 12.5) + 30 : 0; })) : 0;
      l.x = xs[lo] - pad; l.x2 = Math.max(xs[hi] + pad + self, l.x + l.w + 28);
      left = Math.min(left, l.x - 2); right = Math.max(right, l.x2 + 2);
    });
    var W = xs[names.length - 1] + Math.max(boxes[names.length - 1] / 2, last) + 2, H = top - 10;
    var svg = frame(container, 'seq', [left, 0, Math.max(W, right) - left, H]), defs = s('defs', null, svg);
    [['n', 'dg-arrow-n'], ['a', 'dg-arrow-a']].forEach(function (k) {
      var m = s('marker', { id: uid + k[0], viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, markerUnits: 'userSpaceOnUse', orient: 'auto' }, defs);
      s('path', { d: 'M0 0.5L8 4L0 7.5z', class: k[1] }, m);
    });
    names.forEach(function (n, i) {
      var g = s('g', { class: 'dg-node seq-part', 'data-id': n }, svg);
      s('line', { class: 'seq-life', x1: xs[i], y1: TOP, x2: xs[i], y2: H - 4 }, g);
      s('rect', { class: 'dg-shape', x: xs[i] - boxes[i] / 2, y: 1, width: boxes[i], height: TOP - 1, rx: 8 }, g);
      s('text', { class: 'dg-label', x: xs[i], y: 22.5 }, g).textContent = n;
    });
    loops.forEach(function (l) { l.g = s('g', { class: 'dg-group is-loop' }, svg); s('rect', { x: l.x, y: l.y, width: l.x2 - l.x, height: l.y2 - l.y, rx: 10 }, l.g); });
    var rows = msgs.map(function (m, i) {
      var y = ys[i], x1 = xs[at[m.from]], x2 = xs[at[m.to]], self = m.from === m.to, dir = x2 > x1 ? 1 : -1, mid = (x1 + x2) / 2;
      var g = s('g', { class: 'dg-edge seq-msg is-' + (m.type || 'sync'), 'data-i': i, tabindex: 0, role: 'button' }, svg);
      var d = self ? 'M' + x1 + ' ' + (y - 9) + 'h26q7 0 7 7v4q0 7 -7 7h-25' : 'M' + x1 + ' ' + y + 'H' + (x2 - dir);
      var line = s('path', { class: 'dg-edge-line', d: d, 'marker-end': 'url(#' + uid + 'n)' }, g);
      s('path', { class: 'fl-pulse', d: d, pathLength: 100 }, g);
      s('path', { class: 'dg-edge-hit', d: d }, g);
      var label = m.label || '', w = tw(label, 12.5), left = self ? x1 + 42 : mid - (w + 22) / 2, ty = self ? y - 4 : y - 13;
      s('circle', { class: 'fl-no', cx: left + 8, cy: ty, r: 8.5 }, g);
      s('text', { class: 'fl-no-text', x: left + 8, y: ty + 4 }, g).textContent = i + 1;
      s('text', { class: 'dg-edge-label seq-label', x: left + 22, y: ty + 4.5, 'text-anchor': 'start' }, g).textContent = label;
      return { g: g, line: line };
    });

    loops.forEach(function (l) { kit.Tag(l.g, l.x + 14 + l.w / 2, l.y, l.w, l.name); });

    var told = msgs.map(function (m, i) { return { text: m.text, no: i + 1, field: 'messages.' + i + '.text', i: i }; }).filter(function (t) { return t.text; }), chosen = null, now = null;
    var player = kit.Player(container, {}, {
      count: msgs.length, at: function () { return now && chosen == null ? now() : chosen == null ? -1 : chosen; }, text: function (i) { return (msgs[i].label || '') + (msgs[i].text || ''); },
      go: function (i) { if (now) { show(null); kit.slideBy(i - now()); } else show(i < 0 ? null : i); },
    });
    var notes = told.length ? kit.Notes(container, told, function (k) { player.stop(); show(chosen === told[k].i ? null : told[k].i); }) : null;
    player.list(notes && notes.el);
    function show(i) {
      chosen = i;
      container.classList.toggle('has-focus', i != null);
      rows.forEach(function (r, k) { r.g.classList.toggle('is-focus', k === i); r.g.classList.toggle('is-flowing', k === i); r.line.setAttribute('marker-end', 'url(#' + uid + (k === i ? 'a' : 'n') + ')'); });
      if (notes) notes.mark(told.map(function (t) { return t.i; }).indexOf(i));
      player.sync();
    }
    function pick(ev) {
      if (kit.editing()) return;
      var g = ev.target.closest('.seq-msg'), i = g ? Number(g.getAttribute('data-i')) : null;
      if (i == null && chosen == null) return;
      ev.stopPropagation();
      player.stop();
      show(i === chosen ? null : i);
    }
    svg.addEventListener('click', pick);
    svg.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(ev); } });
    kit.instances.push({ container: container, reset: function () { if (chosen == null) return false; show(null); return true; } });
    // スライドでは 1 本ずつ出す
    if (container.closest('.slide') && data.reveal !== 'none' && !kit.isPrint) {
      now = kit.addStepMarkers(container, msgs.length - 1);
      var apply = function () { var n = now(); loops.forEach(function (l) { l.g.classList.toggle('is-hidden', l.from > n); }); player.sync(); rows.forEach(function (r, k) { r.g.classList.toggle('is-hidden', k > n); r.g.classList.toggle('is-current', k === n); }); };
      kit.onSlideState(container, apply, function () { player.stop(); });
      apply();
    }
    if (window.JhZoom) window.JhZoom(svg, container, { grow: true });
  }

  window.JhFigures.er = er;
  window.JhFigures.seq = sequence;
})();
