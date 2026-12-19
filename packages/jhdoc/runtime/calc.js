/*! 試算 (calc) の実行部品: つまみを動かすと、結果と線のグラフを描き直す。式は前もって手順にしてあり、ここでは計算するだけ (src/formula.js) */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg', kept = {}; // エディタで描き直したときに、動かした値を保つ
  function run(code, env) {
    var s = [];
    code.forEach(function (x) {
      if (typeof x === 'number') { s.push(x); return; }
      if (x[0] === 'v') { s.push(env[x[1]]); return; }
      if (x[0] === 'o') {
        var b = s.pop(), a = s.pop();
        s.push({ '+': a + b, '-': a - b, '*': a * b, '/': a / b, '%': a % b, '^': Math.pow(a, b), '<': +(a < b), '<=': +(a <= b), '>': +(a > b), '>=': +(a >= b), '==': +(a === b), '!=': +(a !== b) }[x[1]]);
        return;
      }
      var v = s.splice(-x[2]), p = Math.pow(10, v[1] || 0);
      s.push(x[1] === 'if' ? (v[0] ? v[1] : v[2]) : x[1] === 'round' ? Math.round(v[0] * p) / p : Math[x[1]].apply(null, v));
    });
    return s[0];
  }
  function copy(env) { var e = {}; Object.keys(env).forEach(function (k) { e[k] = env[k]; }); return e; }
  function all(data, env) { var e = copy(env); data.outputs.forEach(function (o) { e[o.id] = run(o.code, e); }); return e; }
  function fmt(v, digits) {
    if (!isFinite(v)) return '—';
    var p = String(Number(v.toFixed(digits))).split('.');
    p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return p.join('.');
  }
  function decimals(n) { return (String(n).split('.')[1] || '').length; }
  function svg(tag, attrs, parent, text) {
    var e = document.createElementNS(NS, tag);
    Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    parent.appendChild(e);
    return e;
  }
  /** きりのよい目盛りの幅 */
  function nice(span) { var p = Math.pow(10, Math.floor(Math.log10(span || 1))), k = span / p; return (k <= 1 ? 0.25 : k <= 2 ? 0.5 : k <= 5 ? 1 : 2) * p; }
  function byId(list, id) { return list.filter(function (x) { return x.id === id; })[0]; }

  function plot(box, data, env) {
    var x = byId(data.inputs, data.plot.x), ys = data.plot.y.map(function (id) { return byId(data.outputs, id); });
    if (!x || ys.some(function (y) { return !y; })) return;
    var W = Math.max(260, box.clientWidth || 640), em = parseFloat(getComputedStyle(box).fontSize) || 14, H = Math.max(180, Math.min(W * .42, em * (box.closest('.slide') ? 11.5 : 18))), n = 80, rows = [], vals = [];
    for (var i = 0; i <= n; i++) { var e = copy(env); e[x.id] = x.min + (x.max - x.min) * i / n; rows.push(all(data, e)); }
    rows.forEach(function (r) { ys.forEach(function (y) { if (isFinite(r[y.id])) vals.push(r[y.id]); }); });
    box.textContent = '';
    if (!vals.length) return;
    var lo = Math.min.apply(null, vals.concat(0)), hi = Math.max.apply(null, vals.concat(0)); if (hi === lo) hi = lo + 1;
    var tick = nice(hi - lo); hi = Math.ceil(hi / tick) * tick; lo = Math.floor(lo / tick) * tick;
    var places = Math.min(6, Math.max(0, 2 - Math.floor(Math.log10(tick)))), label = function (v) { return fmt(v, places); };
    // 線の名前を上に並べる。入らなければ次の行へ
    var left = Math.max(label(hi).length, label(lo).length) * em * .68 + 12, right = W - 14, at = left, row = 0, spots = ys.map(function (y) {
      var w = em * 3 + Array.prototype.reduce.call(y.label, function (m, c) { return m + (c.charCodeAt(0) < 256 ? em * .6 : em); }, 0);
      if (at > left && at + w > right) { at = left; row++; }
      var p = { x: at, y: em * (.9 + row * 1.6) }; at += w; return p;
    });
    var top = em * (2.3 + row * 1.6), bottom = H - em * 2.2;
    var X = function (v) { return left + (v - x.min) / (x.max - x.min) * (right - left); }, Y = function (v) { return bottom - (v - lo) / (hi - lo) * (bottom - top); };
    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'img', 'aria-label': x.label + 'を動かしたときの' + ys.map(function (y) { return y.label; }).join('と') }, box);
    for (var v = lo; v <= hi + tick / 2; v += tick) {
      svg('line', { x1: left, x2: right, y1: Y(v), y2: Y(v), class: Math.abs(v) < tick / 1e6 ? 'is-zero' : 'is-grid' }, s);
      svg('text', { x: left - 8, y: Y(v) + em * .34, 'text-anchor': 'end' }, s, label(v));
    }
    svg('text', { x: left, y: H - em * .5 }, s, fmt(x.min, decimals(x.min)));
    svg('text', { x: right, y: H - em * .5, 'text-anchor': 'end' }, s, fmt(x.max, decimals(x.max)));
    svg('text', { x: (left + right) / 2, y: H - em * .5, 'text-anchor': 'middle' }, s, x.label + (x.unit ? ' (' + x.unit + ')' : ''));
    svg('line', { x1: X(env[x.id]), x2: X(env[x.id]), y1: top, y2: bottom, class: 'is-now' }, s);
    var here = all(data, env);
    ys.forEach(function (y, k) {
      var g = svg('g', { class: 'is-line is-' + (k + 1) }, s), d = '', open = false, p = spots[k];
      rows.forEach(function (r, i) {
        var q = r[y.id];
        if (!isFinite(q)) { open = false; return; }
        d += (open ? 'L' : 'M') + X(x.min + (x.max - x.min) * i / n).toFixed(1) + ' ' + Y(q).toFixed(1); open = true;
      });
      svg('path', { d: d }, g);
      if (isFinite(here[y.id])) svg('circle', { cx: X(env[x.id]), cy: Y(here[y.id]), r: 4.5 }, g);
      svg('line', { x1: p.x, x2: p.x + em * 1.4, y1: p.y - em * .34, y2: p.y - em * .34 }, g);
      svg('text', { x: p.x + em * 1.8, y: p.y }, g, y.label);
    });
  }

  function start(el) {
    var node = el.querySelector(':scope > script[type="application/json"]'), data;
    if (!node || el.jhCalc) return;
    try { data = JSON.parse(node.textContent); } catch (e) { console.error('[calc] データを読めません', e); return; }
    el.jhCalc = true;
    var id = el.getAttribute('data-jh-id') || '', env = {}, box = el.querySelector('.jh-calc-plot');
    data.inputs.forEach(function (x) { var v = kept[id] && kept[id][x.id]; env[x.id] = v != null && v >= x.min && v <= x.max ? v : x.value; });
    function put(k, text) { var e = el.querySelector('[data-show="' + k + '"]'); if (e) e.textContent = text; }
    function draw() {
      var e = all(data, env);
      data.inputs.forEach(function (x) { put(x.id, fmt(env[x.id], Math.max(decimals(x.step), decimals(x.min)))); });
      data.outputs.forEach(function (o) { put(o.id, fmt(e[o.id], o.digits)); });
      if (box) plot(box, data, env);
    }
    el.querySelectorAll('input[data-in]').forEach(function (i) {
      var k = i.getAttribute('data-in');
      i.value = env[k];
      i.addEventListener('input', function () { env[k] = Number(i.value); (kept[id] = kept[id] || {})[k] = env[k]; draw(); });
      i.addEventListener('keydown', function (ev) { if (/^(Arrow|Home|End|Page)/.test(ev.key)) ev.stopPropagation(); }); // スライドの「次へ」にしない
    });
    draw();
    if (box && window.ResizeObserver) {
      var w = box.clientWidth;
      new ResizeObserver(function () { if (Math.abs(box.clientWidth - w) > 1) { w = box.clientWidth; plot(box, data, env); } }).observe(box);
    }
  }
  function drawAll(root) { root.querySelectorAll('.jh-calc').forEach(start); }
  drawAll(document);
  window.JhCalc = { draw: drawAll, run: run };
})();
