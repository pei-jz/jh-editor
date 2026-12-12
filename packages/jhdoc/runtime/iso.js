/*!
 * 立体の図 (catalog.json の runtimes.iso)。平行投影を自分で計算し、ふつうの SVG で描く
 *   JhIso.scene  共通の描画: 床・箱・円柱・線を奥から順に描く。ドラッグと矢印キーで回る。文字はどの向きでも傾けない
 *   JhIso.layers 層をつらぬく流れ (layers の view: 3d・stack3d)
 *   JhIso.map    配置の立体図 (system-map の view: 3d。操作は sysmap.js が持ち、ここは描くだけ)
 *   JhIso.screen 画面の重なり (screen-layers)
 * 色はテーマ変数だけを使う。JS がないとき・狭い画面・直しているときは、中の平らな一覧 (.iso-flat) を見せる
 */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg', EPS = 1e-6;
  var still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var Deck = window.Deck, IS_PRINT = !!(Deck && Deck.mode === 'print');
  var CYCLE = ['--accent-2', '--accent-3', '--success', '--muted'];
  var TOP_VIEW = { yaw: 0, pitch: 90 }, FRONT_VIEW = { yaw: 0, pitch: 0 };

  function h(tag, cls, parent, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function esc(v) { return String(v).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function f1(n) { return n.toFixed(1); }
  function textWidth(str, fs) { var w = 0; for (var i = 0; i < str.length; i++) w += str.charCodeAt(i) > 255 ? fs : fs * 0.58; return w; }
  function rect(x, y, w, d) { return [[x, y], [x + w, y], [x + w, y + d], [x, y + d]]; }
  function circle(x, y, r) { var o = []; for (var i = 0; i < 24; i++) { var t = i / 12 * Math.PI; o.push([x + Math.cos(t) * r, y + Math.sin(t) * r]); } return o; }
  // 文字を打っている間だけ操作を止める (sysmap.js と同じ)
  function editing() { return !!document.querySelector('[data-jh-editing], [data-jh-host-editing]'); }
  function onSlide(el) { return !!el.closest('section.slide'); }
  function readData(el) {
    var s = el.querySelector(':scope > script[type="application/json"]');
    return s ? JSON.parse(s.textContent) : null;
  }

  /** 点の並びを z0〜z1 に伸ばしたものの、軸に沿った外枠 [x0, x1, y0, y1, z0, z1] */
  function boundsOf(pts, z0, z1) {
    var b = [Infinity, -Infinity, Infinity, -Infinity, z0, z1];
    pts.forEach(function (p) { b[0] = Math.min(b[0], p[0]); b[1] = Math.max(b[1], p[0]); b[2] = Math.min(b[2], p[1]); b[3] = Math.max(b[3], p[1]); });
    return b;
  }

  /** 奥から手前の順に並べる。外枠が軸のどれかで離れていれば、どちらが奥かが決まる */
  function paintOrder(items, dir) {
    function mayHide(a, b) { // a が b を隠しうるか
      for (var i = 0; i < 3; i++) {
        var d = dir[i], x = a.b, y = b.b, k = 2 * i;
        if (Math.abs(d) < 1e-9) continue;
        var below = x[k + 1] <= y[k] + EPS, above = x[k] >= y[k + 1] - EPS;
        if (below !== above && (d > 0 ? below : above)) return false;
      }
      return true;
    }
    var n = items.length, behind = items.map(function () { return []; }), seen = [], out = [], i, j;
    for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) {
      var ij = mayHide(items[i], items[j]), ji = mayHide(items[j], items[i]);
      if (ij && !ji) behind[i].push(j); else if (ji && !ij) behind[j].push(i);
    }
    function visit(k) { if (seen[k]) return; seen[k] = true; behind[k].forEach(visit); out.push(items[k]); }
    for (i = 0; i < n; i++) visit(i);
    return out;
  }

  /**
   * 立体の図を 1 つ作る。
   * def: yaw・pitch (はじめの向き)、maxPitch、views (向きのボタン [名前, 向きと状態])、state、name (読み上げる名前)、
   *      fit (大きさを決めるときの状態)、build(state) → { items, links, nums, notes, say }、click(id)
   * items: { poly, z0, z1, c (色の変数), strong, dim, label, side (名前を左の列に出す), id, marks, image }
   * links: { pts (軸に沿った折れ線), on, dim, dash, arrow }  nums: { at, n }  notes: { at, text }
   */
  function scene(host, def) {
    // スライドは横長で遠くから見るので、横に広く低い枠にして、文字を大きくする
    var big = onSlide(host), W = big ? 1100 : 820, F = big ? 1.3 : 1, pad = big ? 18 : 32;
    var st = { yaw: def.yaw, pitch: def.pitch }, k;
    for (k in def.state || {}) st[k] = def.state[k];
    var maxPitch = def.maxPitch || 90, raf = 0, buttons = [];
    var stage = h('div', 'iso-stage', host);
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'iso-svg');
    svg.setAttribute('tabindex', '0');
    svg.setAttribute('role', 'group');
    svg.setAttribute('aria-label', (def.name || '立体の図') + ' (矢印キーで回せます)');
    stage.appendChild(svg);
    var root = document.createElementNS(NS, 'g');
    svg.appendChild(root);
    var ctl = IS_PRINT ? null : h('div', 'iso-ctl', host);
    var say = def.say === false ? null : h('div', 'iso-say', host);
    if (say) say.setAttribute('aria-live', 'polite');

    function camera(v) {
      var a = v.yaw * Math.PI / 180, p = v.pitch * Math.PI / 180, sa = Math.sin(a), ca = Math.cos(a), sp = Math.sin(p), cp = Math.cos(p);
      return { sa: sa, ca: ca, sp: sp, cp: cp, at: function (x, y, z) { return [x * ca - y * sa, (x * sa + y * ca) * sp - z * cp]; } };
    }
    /** 映ったときの外枠 */
    function extent(cam, items) {
      var e = [Infinity, -Infinity, Infinity, -Infinity];
      items.forEach(function (o) {
        o.poly.forEach(function (q) {
          [o.z0, o.z1].forEach(function (z) {
            var r = cam.at(q[0], q[1], z);
            e[0] = Math.min(e[0], r[0]); e[1] = Math.max(e[1], r[0]); e[2] = Math.min(e[2], r[1]); e[3] = Math.max(e[3], r[1]);
          });
        });
      });
      return e;
    }

    // 大きさは、ボタンで選べる向きのどれでも収まるように 1 回だけ決める (回すたびに伸び縮みしないように)
    var left = 36, scale = 1, H = 300;
    (function fit() {
      var wide = 0, tall = 0, sides = 0;
      [{}].concat((def.views || []).map(function (v) { return v[1]; })).forEach(function (v) {
        var s = {};
        [st, def.fit || {}, v].forEach(function (o) { for (var key in o) s[key] = o[key]; });
        var items = def.build(s).items, e = extent(camera(s), items);
        items.forEach(function (o) { if (o.side && o.label) sides = Math.max(sides, textWidth(o.label, 15 * F)); });
        wide = Math.max(wide, e[1] - e[0]); tall = Math.max(tall, e[3] - e[2]);
      });
      if (sides) left = Math.min(W * 0.32, sides + 44);
      scale = Math.min(56, (W - left - 36) / wide, (big ? 390 : 500) / tall);
      H = Math.max(220, Math.round(tall * scale + pad * 2));
      svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    })();

    function mix(a, pct, b) { return 'color-mix(in srgb, ' + a + ' ' + Math.round(pct) + '%, ' + b + ')'; }

    function draw() {
      var cam = camera(st), made = def.build(st), e = extent(cam, made.items);
      var ox = left + (W - left - 36) / 2 - (e[0] + e[1]) / 2 * scale, oy = H / 2 - (e[2] + e[3]) / 2 * scale;
      function P(x, y, z) { var r = cam.at(x, y, z); return [ox + r[0] * scale, oy + r[1] * scale]; }
      function pts(a) { return a.map(function (q) { return f1(q[0]) + ',' + f1(q[1]); }).join(' '); }

      var items = made.items.slice();
      (made.links || []).forEach(function (l) {
        for (var i = 1; i < l.pts.length; i++) {
          var u = l.pts[i - 1], v = l.pts[i];
          items.push({ line: l, u: u, v: v, last: i === l.pts.length - 1, b: boundsOf([u, v], Math.min(u[2], v[2]), Math.max(u[2], v[2])) });
        }
      });
      items.forEach(function (o) { if (!o.b) o.b = boundsOf(o.poly, o.z0, o.z1); });

      var solid = '', ghost = '', sides = [], words = [];
      paintOrder(items, [cam.sa, cam.ca, cam.cp / Math.max(cam.sp, 1e-6)]).forEach(function (o) {
        if (o.line) {
          var u = P.apply(null, o.u), v = P.apply(null, o.v), l = o.line, cls = 'iso-line' + (l.on ? ' is-on' : l.dim ? ' is-dim' : '') + (l.dash ? ' is-dash' : '');
          var line = '<line class="' + cls + '" x1="' + f1(u[0]) + '" y1="' + f1(u[1]) + '" x2="' + f1(v[0]) + '" y2="' + f1(v[1]) + '"/>';
          solid += line;
          if (l.on && l.through) ghost += line; // 板や箱に隠れた所は、上から薄くなぞって道筋を切らさない
          if (o.last && !l.arrow) solid += '<circle class="iso-end" cx="' + f1(v[0]) + '" cy="' + f1(v[1]) + '" r="4.5"/>';
          return;
        }
        var g = '', n = o.poly.length, K = o.strong ? 'var(--accent)' : 'var(' + (o.c || '--muted') + ')', base = 'var(--bg)';
        for (var i = 0; i < n && o.z1 - o.z0 > EPS; i++) {
          var q = o.poly[i], r = o.poly[(i + 1) % n], nx = r[1] - q[1], ny = q[0] - r[0], len = Math.hypot(nx, ny);
          nx /= len; ny /= len;
          if ((nx * cam.sa + ny * cam.ca) * cam.cp <= 1e-4) continue; // こちらを向いていない面
          var turn = nx * cam.ca - ny * cam.sa; // 右を向いた面を明るくする
          var tone = o.strong ? mix(K, 84 + turn * 14, 'var(--fg)') : mix(K, o.dim ? 18 - turn * 5 : 58 - turn * 14, base);
          g += '<polygon points="' + pts([P(q[0], q[1], o.z0), P(r[0], r[1], o.z0), P(r[0], r[1], o.z1), P(q[0], q[1], o.z1)]) + '" style="fill:' + tone + ';stroke:' + tone + '"/>';
        }
        if (cam.sp > 1e-3) {
          var fill = o.face || mix(K, o.strong ? 24 : o.dim ? 4 : 13, base);
          g += '<polygon points="' + pts(o.poly.map(function (c) { return P(c[0], c[1], o.z1); })) + '" style="fill:' + fill + ';stroke:' + (o.strong ? K : mix(K, o.dim ? 22 : 55, base)) + (o.dash ? ';stroke-dasharray:6 5' : '') + '"' + (o.strong ? ' stroke-width="2"' : '') + '/>';
          if (o.image) g += picture(o);
          (o.marks || []).forEach(function (m) {
            g += '<polygon class="iso-mark' + (m[4] ? ' is-' + m[4] : '') + '" points="' + pts(rect(m[0], m[1], m[2], m[3]).map(function (c) { return P(c[0], c[1], o.z1); })) + '"/>';
          });
        }
        if (o.id != null) g = '<g data-id="' + esc(o.id) + '" role="button" tabindex="0" aria-label="' + esc(o.label || o.id) + '"' + (o.dim ? ' class="is-dim"' : '') + '>' + g + '</g>';
        solid += g;
        if (!o.label) return;
        if (o.side) {
          var corner = o.poly.map(function (c) { return P(c[0], c[1], o.z1); }).sort(function (a, b) { return a[0] - b[0]; })[0];
          sides.push({ o: o, x: corner[0], y: corner[1], ly: corner[1] });
        } else {
          var t = P((o.b[0] + o.b[1]) / 2, (o.b[2] + o.b[3]) / 2, o.z1);
          words.push({ o: o, x: t[0], y: t[1] + (cam.sp < 0.15 && o.z1 > o.z0 ? -7 : 5) });
        }
      });
      /** 面に画像を貼る。平行投影なので、1 つの行列で傾けられる */
      function picture(o) {
        var b = o.b, c = P(b[0], b[2], o.z1), x = P(b[0] + 1, b[2], o.z1), y = P(b[0], b[2] + 1, o.z1);
        var m = [x[0] - c[0], x[1] - c[1], y[0] - c[0], y[1] - c[1], c[0], c[1]].map(function (v) { return v.toFixed(3); }).join(' ');
        return '<image href="' + esc(o.image) + '" width="' + (b[1] - b[0]) + '" height="' + (b[3] - b[2]) + '" preserveAspectRatio="xMidYMin slice" transform="matrix(' + m + ')"/>';
      }

      // 左の列の名前: 近すぎるものは下へずらし、離れたら線でつなぐ
      sides.sort(function (a, b) { return a.y - b.y; }).forEach(function (t, i) { if (i) t.ly = Math.max(t.ly, sides[i - 1].ly + 21 * F); });
      var leads = '', text = '';
      function word(cls, x, y, anchor, size, value) {
        text += '<text class="' + cls + '" x="' + f1(x) + '" y="' + f1(y) + '" text-anchor="' + anchor + '" font-size="' + size * F + '">' + esc(value) + '</text>';
      }
      sides.forEach(function (t) {
        var x = left - 14;
        if (t.x - x > 24 || Math.abs(t.ly - t.y) > 4) leads += '<path class="iso-lead" d="M' + f1(x + 6) + ' ' + f1(t.ly) + 'L' + f1(t.x - 4) + ' ' + f1(t.y) + '"/>';
        word('is-side' + (t.o.dim ? ' is-dim' : ''), x, t.ly + 5, 'end', 15, t.o.label);
      });
      words.forEach(function (t) {
        word((t.o.strong ? 'is-strong' : '') + (t.o.dim ? ' is-dim' : '') + (t.o.small ? ' is-small' : ''), t.x, t.y, 'middle', t.o.small ? 12.5 : 14, t.o.label);
      });
      (made.notes || []).forEach(function (o) { var q = P.apply(null, o.at); word('is-small', q[0], q[1] - 5, 'middle', 12, o.text); });
      var nums = (made.nums || []).map(function (o) {
        var q = P.apply(null, o.at);
        return '<g class="iso-no"><circle cx="' + f1(q[0]) + '" cy="' + f1(q[1]) + '" r="10.5"/><text x="' + f1(q[0]) + '" y="' + f1(q[1] + 4.5) + '" text-anchor="middle" font-size="12.5">' + o.n + '</text></g>';
      }).join('');

      var active = document.activeElement, held = active && root.contains(active) ? active.getAttribute('data-id') : null;
      // 文字の縁取りは別の層に先に描く (同じ文字に付けると、細い線の字が欠ける)
      root.innerHTML = leads + solid + '<g class="iso-ghost">' + ghost + '</g><g class="iso-halo" aria-hidden="true">' + text + '</g><g class="iso-text">' + text + '</g>' + nums;
      if (held != null) {
        Array.prototype.some.call(root.querySelectorAll('[data-id]'), function (g) {
          if (g.getAttribute('data-id') !== held) return false;
          g.focus({ preventScroll: true });
          return true;
        });
      }
      if (say) { say.textContent = ''; if (made.say && made.say.nodeType) say.appendChild(made.say); else say.textContent = made.say || ''; }
      buttons.forEach(function (b) { b.el.setAttribute('aria-pressed', String(b.on())); });
    }

    function halt() { if (window.cancelAnimationFrame) window.cancelAnimationFrame(raf); }
    /** 向きと状態を、なめらかに変える */
    function go(to) {
      halt();
      var from = {}, keys = Object.keys(to), start = null;
      keys.forEach(function (key) { from[key] = st[key]; });
      if (still || IS_PRINT || !window.requestAnimationFrame) { keys.forEach(function (key) { st[key] = to[key]; }); draw(); return; }
      raf = window.requestAnimationFrame(function frame(t) {
        if (start == null) start = t;
        var u = Math.min(1, (t - start) / 450), v = 1 - Math.pow(1 - u, 3);
        keys.forEach(function (key) { st[key] = u < 1 ? from[key] + (to[key] - from[key]) * v : to[key]; });
        draw();
        if (u < 1) raf = window.requestAnimationFrame(frame);
      });
    }
    function isAt(to) { return function () { return Object.keys(to).every(function (key) { return Math.abs(st[key] - to[key]) < 0.05; }); }; }
    function choice(list) { // [名前, 押したとき, 選ばれているか]
      if (!ctl) return;
      var box = h('div', 'iso-choice', ctl);
      list.forEach(function (x) {
        var b = h('button', null, box, x[0]);
        b.type = 'button';
        b.addEventListener('click', x[1]);
        buttons.push({ el: b, on: x[2] });
      });
    }
    function slider(label, min, max, key) {
      if (!ctl) return;
      var l = h('label', null, ctl, label), i = h('input', null, l);
      i.type = 'range'; i.min = min; i.max = max; i.step = 0.05; i.value = st[key];
      i.addEventListener('input', function () { halt(); st[key] = Number(i.value); draw(); });
      i.addEventListener('keydown', function (ev) { ev.stopPropagation(); }); // スライドの「次へ」にしない
    }

    var drag = null;
    function idAt(t) { var g = t.closest && t.closest('[data-id]'); return g ? g.getAttribute('data-id') : null; }
    function pick(id) { if (def.click && !editing()) { def.click(id); draw(); } }
    svg.addEventListener('pointerdown', function (ev) {
      if (ev.button) return;
      halt();
      drag = { x: ev.clientX, y: ev.clientY, yaw: st.yaw, pitch: st.pitch, moved: false, id: idAt(ev.target) };
      if (svg.setPointerCapture && ev.pointerId != null) svg.setPointerCapture(ev.pointerId);
    });
    svg.addEventListener('pointermove', function (ev) {
      if (!drag) return;
      var dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      if (!drag.moved) return;
      st.yaw = drag.yaw - dx * 0.4;
      st.pitch = Math.max(0, Math.min(maxPitch, drag.pitch + dy * 0.35));
      draw();
    });
    svg.addEventListener('pointerup', function () { var d = drag; drag = null; if (d && !d.moved) pick(d.id); });
    svg.addEventListener('pointercancel', function () { drag = null; });
    svg.addEventListener('keydown', function (ev) {
      var turn = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] }[ev.key];
      var id = ev.key === 'Enter' || ev.key === ' ' ? idAt(ev.target) : null;
      if (!turn && id == null) return;
      ev.preventDefault(); ev.stopPropagation(); // スライドの「次へ」にしない
      if (id != null) { pick(id); return; }
      halt();
      st.yaw += turn[0];
      st.pitch = Math.max(0, Math.min(maxPitch, st.pitch + turn[1]));
      draw();
    });

    var api = { svg: svg, state: st, draw: draw, go: go, choice: choice, slider: slider };
    if (def.controls) def.controls(api);
    if (def.views) choice(def.views.map(function (v) { return [v[0], function () { go(v[1]); }, isAt(v[1])]; }));
    draw();
    host.classList.add('is-ready', 'allow-overlap'); // 箱が重なって見えるのは意図どおり
    return api;
  }

  // ---- 層をつらぬく流れ ----------------------------------------------------------
  function layers(host) {
    var data = readData(host);
    if (!data) return;
    var flows = data.flows || [], rows = data.layers, n = rows.length, big = onSlide(host), details = host.querySelectorAll('[data-layer-detail]');
    var most = 1, bw = 1.7;
    rows.forEach(function (l) {
      most = Math.max(most, (l.items || []).length);
      (l.items || []).forEach(function (t) { bw = Math.max(bw, Math.min(big ? 5 : 3.4, textWidth(t, 14) / (big ? 27 : 44) + 0.35)); });
    });
    var LW = Math.max(8, most * (bw + 0.8) + 0.8), LD = Math.min(4, LW * 0.42), BD = 1.2, BH = 0.42, TH = 0.12, gap = Math.min(big ? 2.1 : 2.4, 8.4 / (n - 1)), y = LD / 2;
    var where = {}; // 物の名前 → 置き場所
    rows.forEach(function (l, i) {
      (l.items || []).forEach(function (t, j) { if (!where[t]) where[t] = { x: (j + 0.5) / l.items.length * LW, i: i }; });
    });
    var picked = null;

    /** 2 つの物をつなぐ折れ線と、番号を置く所。層を飛び越すときは、途中の物に当たらない側で下りる */
    function link(a, b, z, room) {
      if (a.i === b.i) { var top = z(a.i) + BH; return { pts: [[a.x, y, top], [a.x, y, top + 0.45], [b.x, y, top + 0.45], [b.x, y, top]], at: [(a.x + b.x) / 2, y, top + 0.45] }; }
      var down = a.i < b.i, hi = down ? a : b, lo = down ? b : a, from = z(hi.i) - TH, to = z(lo.i) + BH;
      function hits(x) { return Object.keys(where).filter(function (t) { var w = where[t]; return w.i > hi.i && w.i < lo.i && Math.abs(w.x - x) < bw / 2 + 0.1; }).length; }
      var mid = hits(hi.x) > hits(lo.x) ? from - room / 2 : to + room / 2;
      var pts = [[hi.x, y, from], [hi.x, y, mid], [lo.x, y, mid], [lo.x, y, to]];
      return { pts: down ? pts : pts.reverse(), at: [(hi.x + lo.x) / 2, y, mid] };
    }
    var start = { yaw: data.rotate != null ? data.rotate : big ? -20 : -28, pitch: big ? 20 : 24 };
    var byStep = host.getAttribute('data-explode') === 'step' && !!host.closest('section.slide') && !IS_PRINT, shut = 0.5;
    var view = scene(host, {
      name: '層の立体図', yaw: start.yaw, pitch: start.pitch, maxPitch: 50, state: { gap: byStep ? shut : gap, flow: 0 }, fit: { gap: gap },
      views: [['斜め', start], ['正面', FRONT_VIEW]],
      controls: function (v) {
        if (flows.length) v.choice(flows.map(function (f, i) { return [f.label, function () { picked = null; v.state.flow = i; v.draw(); }, function () { return picked == null && v.state.flow === i; }]; }));
        if (!byStep) v.slider('間隔', Math.min(0.7, gap), gap * 1.25, 'gap');
      },
      click: function (id) { picked = id == null || picked === Number(id) ? null : Number(id); },
      build: function (st) {
        var flow = picked == null ? flows[st.flow] : null, path = flow ? flow.path : [], items = [], links = [], nums = [];
        function z(i) { return ((n - 1) / 2 - i) * st.gap; }
        rows.forEach(function (l, i) {
          var c = CYCLE[i % CYCLE.length], off = picked != null ? picked !== i : !!flow && !path.some(function (t) { return where[t] && where[t].i === i; });
          items.push({ id: i, poly: rect(0, 0, LW, LD), z0: z(i) - TH, z1: z(i), c: c, label: l.label, side: true, dim: off });
          (l.items || []).forEach(function (t, j) {
            var on = path.indexOf(t) >= 0 && where[t].i === i, x = (j + 0.5) / l.items.length * LW;
            items.push({ poly: rect(x - bw / 2, y - BD / 2, bw, BD), z0: z(i), z1: z(i) + BH, c: c, strong: on, dim: flow ? !on : off, label: t });
          });
        });
        for (var k = 1; k < path.length; k++) {
          var a = where[path[k - 1]], b = where[path[k]];
          if (!a || !b) continue;
          var l = link(a, b, z, st.gap - TH - BH);
          links.push({ pts: l.pts, on: true, through: true });
          nums.push({ n: k, at: l.at });
        }
        return { items: items, links: links, nums: nums, say: words(flow) };
      },
    });
    /** 下に出す説明: 押した層の補足、なければ流れの道筋 */
    function words(flow) {
      if (picked == null) return flow ? flow.path.join(' → ') + (flow.note ? '。' + flow.note : '') : '';
      var box = h('span'), d = details[picked];
      h('b', null, box, rows[picked].label);
      if (d && d.textContent.trim()) {
        box.appendChild(document.createTextNode(': '));
        Array.prototype.forEach.call(d.childNodes, function (c) { box.appendChild(c.cloneNode(true)); });
      }
      return box;
    }
    if (byStep) {
      // → キーで層を広げる。目印はエンジンが 1 つの段として数える
      var mark = h('span', 'step iso-step', host);
      mark.setAttribute('aria-hidden', 'true');
      new MutationObserver(function () { view.go({ gap: mark.classList.contains('visible') ? gap : shut }); }).observe(mark, { attributes: true, attributeFilter: ['class'] });
    }
  }

  // ---- 配置の立体図 ----------------------------------------------------------------
  var CX = 4.2, RY = 3.5; // 格子の 1 列・1 行の長さ
  var KIND = {
    component: { c: '--accent', h: 1 }, external: { c: '--accent-2', h: 0.85 }, dev: { c: '--accent-3', h: 0.85, dash: true }, store: { c: '--success', h: 0.75, round: 0.95 },
    actor: { c: '--muted', h: 0.3, round: 0.95 }, screen: { c: '--accent', h: 0.18 }, start: { c: '--fg', h: 0.1, round: 0.3 },
  };

  /** 床の上の線の道筋: 直角に曲がる候補から、箱を踏まず、ほかの線と重ならないものを選ぶ */
  function floorRoutes(nodes, edges) {
    var taken = [], shift = [0, 0.38, -0.38];
    function crosses(u, v, n) {
      var m = 0.15;
      return Math.max(u[0], v[0]) > n.x - n.hw - m && Math.min(u[0], v[0]) < n.x + n.hw + m && Math.max(u[1], v[1]) > n.y - n.hd - m && Math.min(u[1], v[1]) < n.y + n.hd + m;
    }
    function shared(u, v) { // すでに引いた線と重なる長さ
      var sum = 0, ax = u[0] === v[0] ? 1 : 0;
      taken.forEach(function (t) {
        if ((t[0][0] === t[1][0] ? 1 : 0) !== ax || Math.abs(t[0][1 - ax] - u[1 - ax]) > 0.16) return;
        sum += Math.max(0, Math.min(Math.max(u[ax], v[ax]), Math.max(t[0][ax], t[1][ax])) - Math.max(Math.min(u[ax], v[ax]), Math.min(t[0][ax], t[1][ax])));
      });
      return sum;
    }
    function trim(p, n, q) { // 箱の中心ではなく、面から出す
      return p[0] === q[0] ? [p[0], n.y + (q[1] > p[1] ? n.hd : -n.hd)] : [n.x + (q[0] > p[0] ? n.hw : -n.hw), p[1]];
    }
    /** はじめの向きで裏になる面 (右と奥) につなぐと、線の端が箱に隠れる */
    function behind(end, next) { return next[0] > end[0] + EPS || next[1] < end[1] - EPS ? 2.5 : 0; }
    edges.forEach(function (e) {
      var a = e.a.iso, b = e.b.iso, best = null;
      function tryPath(p, bend) {
        var cost = bend, i;
        p[0] = trim(p[0], a, p[1]);
        p[p.length - 1] = trim(p[p.length - 1], b, p[p.length - 2]);
        cost += behind(p[0], p[1]) + behind(p[p.length - 1], p[p.length - 2]);
        for (i = 1; i < p.length; i++) {
          var u = p[i - 1], v = p[i], len = Math.abs(u[0] - v[0]) + Math.abs(u[1] - v[1]);
          if (len < 0.3) cost += 30;
          cost += len + shared(u, v) * 8;
          nodes.forEach(function (n) { if (crosses(u, v, n.iso) && !(n === e.a && i === 1) && !(n === e.b && i === p.length - 1)) cost += 25; });
        }
        if (!best || cost < best.cost - 1e-9) best = { cost: cost, pts: p };
      }
      shift.forEach(function (s) {
        shift.forEach(function (t) {
          var ax = a.x + s * a.hw * 1.3, ay = a.y + s * a.hd * 1.3, bx = b.x + t * b.hw * 1.3, by = b.y + t * b.hd * 1.3, mx = (a.x + b.x) / 2 + s, my = (a.y + b.y) / 2 + s, off = (Math.abs(s) + Math.abs(t)) * 0.5;
          if (Math.abs(ay - b.y) <= b.hd * 0.7) tryPath([[a.x, ay], [b.x, ay]], off);
          if (Math.abs(ax - b.x) <= b.hw * 0.7) tryPath([[ax, a.y], [ax, b.y]], off);
          tryPath([[a.x, ay], [bx, ay], [bx, b.y]], off + 0.7);
          tryPath([[ax, a.y], [ax, by], [b.x, by]], off + 0.7);
          tryPath([[a.x, ay], [mx, ay], [mx, by], [b.x, by]], off + 1.4);
          tryPath([[ax, a.y], [ax, my], [bx, my], [bx, b.y]], off + 1.4);
        });
      });
      for (var i = 1; i < best.pts.length; i++) taken.push([best.pts[i - 1], best.pts[i]]);
      e.route = best.pts;
    });
  }

  /** 床に置く矢じり (u から v へ向く) */
  function arrowHead(u, v) {
    var l = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1, dx = (v[0] - u[0]) / l, dy = (v[1] - u[1]) / l, s = 0.34, w = 0.17;
    return [[v[0], v[1]], [v[0] - dx * s - dy * w, v[1] - dy * s + dx * w], [v[0] - dx * s + dy * w, v[1] - dy * s - dx * w]];
  }
  /** 一番長い区間の真ん中 (線の名前を置く所) */
  function middle(p) {
    var best = 1, len = -1;
    for (var i = 1; i < p.length; i++) { var l = Math.abs(p[i][0] - p[i - 1][0]) + Math.abs(p[i][1] - p[i - 1][1]); if (l > len) { len = l; best = i; } }
    return [(p[best][0] + p[best - 1][0]) / 2, (p[best][1] + p[best - 1][1]) / 2, 0.03];
  }

  /** m: { nodes, edges, groups } (sysmap.js が作る。印は el.classList で受け取る)、focused() = 強調中か、pick(箱か null) */
  function map(host, m) {
    m.nodes.forEach(function (n) {
      var kind = KIND[n.type] || KIND.component, r = kind.round;
      n.iso = { x: n.raw.at[0] * CX, y: n.raw.at[1] * RY, kind: kind, hw: r || Math.max(1, Math.min(1.75, textWidth(n.raw.label, 14) / 84 + 0.2)), hd: r || 0.78 };
      if (n.raw.main && !r) { n.iso.hw = Math.max(1.2, n.iso.hw); n.iso.hd = 1; }
    });
    floorRoutes(m.nodes, m.edges);
    var floors = m.groups.map(function (g) {
      var b = boundsOf([].concat.apply([], m.nodes.filter(function (n) { return n.raw.group === g.raw.id; }).map(function (n) { var i = n.iso; return [[i.x - i.hw, i.y - i.hd], [i.x + i.hw, i.y + i.hd]]; })), 0, 0);
      return { raw: g.raw, x: b[0] - 0.6, y: b[2] - 0.55, w: b[1] - b[0] + 1.2, d: b[3] - b[2] + 1.45 };
    });
    var few = m.edges.length <= 8; // 線が多い図では、名前は選んだ線にだけ出す
    function has(o, c) { return o.el.classList.contains(c); }
    var slanted = { yaw: -30, pitch: 36 };
    return scene(host, {
      name: '配置の立体図', say: false, yaw: slanted.yaw, pitch: slanted.pitch, views: [['斜め', slanted], ['上から', TOP_VIEW]],
      click: function (id) { m.pick(id == null ? null : m.nodes.filter(function (n) { return n.id === id; })[0] || null); },
      build: function () {
        var focused = m.focused(), items = [], notes = [];
        floors.forEach(function (f) {
          items.push({ poly: rect(f.x, f.y, f.w, f.d), z0: -0.15, z1: 0, c: f.raw.type === 'dev' ? '--accent-3' : f.raw.type === 'outside' ? '--accent-2' : '--muted', dim: true, face: 'var(--surface)' });
          items.push({ poly: rect(f.x + f.w / 2 - 0.01, f.y + f.d - 0.42, 0.02, 0.02), z0: 0, z1: 0, label: f.raw.label, small: true });
        });
        m.nodes.forEach(function (n) {
          var i = n.iso, off = focused && !has(n, 'is-related') && !has(n, 'is-active');
          items.push({
            id: n.id, poly: i.kind.round ? circle(i.x, i.y, i.kind.round) : rect(i.x - i.hw, i.y - i.hd, i.hw * 2, i.hd * 2), z0: 0, z1: n.raw.main ? 1.8 : i.kind.h,
            c: i.kind.c, dash: i.kind.dash, strong: !off && (!!n.raw.main || has(n, 'is-active') || has(n, 'is-selected')), dim: off, label: n.raw.label,
          });
        });
        var links = m.edges.map(function (e) {
          var on = has(e, 'is-related') || has(e, 'is-active'), p = e.route, off = focused && !on, heads = [arrowHead(p[p.length - 2], p[p.length - 1])];
          if (e.raw.both) heads.push(arrowHead(p[1], p[0]));
          heads.forEach(function (t) { items.push({ poly: t, z0: 0.03, z1: 0.03, strong: on, dim: off, face: on ? 'var(--accent)' : off ? null : 'var(--muted)' }); });
          if (e.raw.label && (on || few && !focused)) notes.push({ at: middle(p), text: e.raw.label });
          return { pts: p.map(function (q) { return [q[0], q[1], 0.03]; }), on: on, dim: off, dash: e.raw.style === 'dashed', arrow: true };
        });
        return { items: items, links: links, notes: notes };
      },
    });
  }

  // ---- 画面の重なり ----------------------------------------------------------------
  /** 画像のない層に描く、題と本文の線だけの仮の絵 */
  function wire(x, y, w, d) {
    var p = Math.min(0.4, d * 0.22, w * 0.1), step = Math.max(0.62, d * 0.12);
    if (d < 1) return [[x + p, y + d * 0.35, (w - 2 * p) * 0.75, d * 0.3, 'head']];
    var out = [[x + p, y + p, (w - 2 * p) * 0.5, Math.min(0.42, d * 0.12), 'head']];
    for (var v = y + p + step * 1.2, i = 0; v + 0.3 < y + d - p && i < 8; v += step, i++) out.push([x + p, v, (w - 2 * p) * (i % 3 === 2 ? 0.7 : 1), Math.min(0.3, step * 0.45), '']);
    return out;
  }
  function screen(host) {
    var data = readData(host);
    if (!data) return;
    var imgs = {}, unit = 12 / data.size[0], list = data.layers, n = list.length, picked = null;
    host.querySelectorAll('img[data-layer]').forEach(function (img) { imgs[img.getAttribute('data-layer')] = img; });
    var gap = Math.min(2.6, 8 / (n - 1)), apart = { gap: gap, yaw: -24, pitch: 26 };
    var boxes = list.map(function (l) { return (l.at || [0, 0, data.size[0], data.size[1]]).map(function (v) { return v * unit; }); });
    var view = scene(host, {
      name: '画面の重なり', yaw: apart.yaw, pitch: apart.pitch, state: { gap: gap },
      views: [['ばらす', apart], ['重ねる (実際の画面)', { gap: 0.06, yaw: 0, pitch: 90 }]],
      click: function (id) { picked = id == null || picked === Number(id) ? null : Number(id); },
      build: function (st) {
        return {
          items: list.map(function (l, i) {
            var z = (i - (n - 1) / 2) * st.gap, b = boxes[i], src = imgs[i] && imgs[i].getAttribute('src'); // 画像は、この後に動く部品が入れることがある
            return {
              id: i, poly: rect(b[0], b[1], b[2], b[3]), z0: z - 0.04, z1: z, c: CYCLE[(i + 3) % CYCLE.length], strong: picked === i, dim: picked != null && picked !== i, face: 'var(--bg)',
              image: src || null, marks: src ? null : wire(b[0], b[1], b[2], b[3]), label: st.pitch > 80 ? '' : (i + 1) + ' ' + l.label, side: true,
            };
          }),
          say: picked != null ? list[picked].label + (list[picked].note ? ': ' + list[picked].note : '') : '奥から ' + list.map(function (l) { return l.label; }).join(' → '),
        };
      },
    });
    Object.keys(imgs).forEach(function (i) { imgs[i].addEventListener('load', function () { view.draw(); }); });
  }

  window.JhIso = { scene: scene, layers: layers, map: map, screen: screen };
  function each(sel, fn) {
    document.querySelectorAll(sel).forEach(function (el) { try { fn(el); } catch (e) { console.error('[diagram] 立体の図を描けません', e); } });
  }
  each('.iso-layers', layers);
  each('.iso-screen', screen);
})();
