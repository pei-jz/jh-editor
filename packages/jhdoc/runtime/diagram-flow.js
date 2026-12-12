/*!
 * 関連図・流れの図 (.diagram で、入れ子・ズーム・階層マップを使わないもの) の描画。
 * diagrams.js が window.JhFigures.flow(container, data, kit) を呼ぶ
 *   - 箱は小さく、線は細い直角 (角を丸める)。種類の小さな絵 (icon / kind) を添える
 *   - 説明のある流れ (steps の note、または edges の note) には線に番号を付け、図の下に番号順の説明を並べる。
 *     順番のない関連図 (説明がないもの) には番号を付けず、線のラベルだけを出す
 *   - 説明・箱・線を押すと、その流れだけを目立たせる。スライドでは → キーで 1 つずつ進む
 * 中の座標は 1 単位 = 1px (文書)。スライドでは領域に合わせて拡大する
 */
(function () {
  'use strict';
  var GAP = 64, CROSS = 30, STUB = 18, LANE = 9, R = 9;
  var ICONS = {
    user: '<circle cx="8" cy="5" r="3"/><path d="M2 15c0-4 2.500-6 6-6s6 2 6 6"/>',
    screen: '<rect x="1" y="2" width="14" height="12" rx="2"/><path d="M1 6h14"/>',
    code: '<path d="M5 3L1 8l4 5M11 3l4 5-4 5"/>',
    db: '<ellipse cx="8" cy="4" rx="6" ry="2.400"/><path d="M2 4v8c0 1.300 2.700 2.400 6 2.400s6-1.100 6-2.400V4M2 8c0 1.300 2.700 2.400 6 2.400S14 9.300 14 8"/>',
    file: '<path d="M3 1h6l4 4v10H3zM9 1v4h4"/>',
    cloud: '<path d="M4.500 13a3.500 3.500 0 01-.3-7A4.300 4.300 0 0112.400 7a3 3 0 01-.4 6z"/>',
    card: '<rect x="1" y="3" width="14" height="10" rx="2"/><path d="M1 7h14M4 10.500h3"/>',
    mail: '<rect x="1" y="3" width="14" height="10" rx="1.500"/><path d="M1.500 4l6.500 5 6.500-5"/>',
    lock: '<rect x="3" y="7" width="10" height="8" rx="1.500"/><path d="M5 7V5a3 3 0 016 0v2"/>',
    server: '<rect x="1.500" y="2" width="13" height="5" rx="1"/><rect x="1.500" y="9" width="13" height="5" rx="1"/><path d="M4 4.500h.1M4 11.500h.1"/>',
    gear: '<circle cx="8" cy="8" r="2.500"/><path d="M8 1v2.500M8 12.500V15M1 8h2.500M12.500 8H15M3 3l1.800 1.800M11.200 11.200L13 13M13 3l-1.800 1.800M4.800 11.200L3 13"/>',
    queue: '<path d="M1 4h14M1 8h14M1 12h9"/>',
  };
  var KIND_ICON = { user: 'user', db: 'db', queue: 'queue', ext: 'cloud' };
  var seq = 0;

  /** 折れ線を、角を丸めた道筋にする */
  function rounded(pts) {
    var p = pts.filter(function (q, i) { return !i || Math.abs(q[0] - pts[i - 1][0]) + Math.abs(q[1] - pts[i - 1][1]) > 0.5; });
    var d = 'M' + p[0].join(' ');
    for (var i = 1; i < p.length - 1; i++) {
      var a = p[i - 1], b = p[i], c = p[i + 1], l1 = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]), l2 = Math.abs(c[0] - b[0]) + Math.abs(c[1] - b[1]);
      var r = Math.min(R, l1 / 2, l2 / 2);
      d += 'L' + (b[0] - (b[0] - a[0]) / l1 * r) + ' ' + (b[1] - (b[1] - a[1]) / l1 * r) + 'Q' + b.join(' ') + ' ' + (b[0] + (c[0] - b[0]) / l2 * r) + ' ' + (b[1] + (c[1] - b[1]) / l2 * r);
    }
    return d + 'L' + p[p.length - 1].join(' ');
  }

  /** 並べるのに使う矢印: 戻りの矢印 (たどると元の箱に帰るもの) を除く。書いた順にたどる */
  function forward(nodes, edges) {
    var state = {}, skip = [];
    (function visitAll() {
      nodes.forEach(function walk(n) {
        if (state[n.id]) return;
        state[n.id] = 1;
        edges.forEach(function (e) { if (e.a !== n) return; if (state[e.b.id] === 1) skip.push(e); else walk(e.b); });
        state[n.id] = 2;
      });
    })();
    return edges.filter(function (e) { return skip.indexOf(e) < 0; });
  }

  /** 1 つの箱から出る (入る) 矢印の、一番多い数 (3 まで)。曲がり角を並べる幅に使う */
  function fanOut(edges) {
    var n = {};
    edges.forEach(function (e) { n['o' + e.a.id] = (n['o' + e.a.id] || 0) + 1; n['i' + e.b.id] = (n['i' + e.b.id] || 0) + 1; });
    return Math.min(3, Object.keys(n).reduce(function (m, k) { return Math.max(m, n[k]); }, 1));
  }

  function flow(container, data, kit) {
    var s = kit.s, h = kit.h, tw = kit.textWidth, uid = 'fl' + (++seq);
    var dir = data.direction === 'TB' ? 'TB' : 'LR', tb = dir === 'TB';
    container.classList.add('dg', 'is-flowlist');

    // ---- 箱 ------------------------------------------------------------------
    var fixed = data.nodes.some(function (n) { return n.x != null && n.y != null; });
    var nodes = data.nodes.map(function (n) {
      var lines = String(n.label == null ? n.id : n.label).split('\n'), icon = ICONS[n.icon] ? n.icon : KIND_ICON[n.kind] || '';
      var w = Math.max.apply(null, lines.map(function (l) { return tw(l, 14); }).concat([tw(n.sub || '', 12)]));
      return {
        id: String(n.id), lines: lines, sub: n.sub || '', detail: n.detail || '', kind: n.kind || '', accent: !!n.accent, icon: icon,
        w: Math.max(96, Math.ceil(w) + (icon ? 50 : 30)), h: 22 + lines.length * 18 + (n.sub ? 18 : 0),
        // 座標を書いた図は、前の大きさ (箱が 260×110 ほど) で書かれているので縮める
        x: n.x != null ? n.x * 0.5 : n.x, y: n.y != null ? n.y * 0.5 : n.y, _fixed: n.x != null && n.y != null,
      };
    });
    var byId = {};
    nodes.forEach(function (n) { byId[n.id] = n; });
    var edges = (data.edges || []).map(function (e, i) { return { e: e, idx: i, a: byId[e.from], b: byId[e.to], key: e.from + '->' + e.to, nos: [] }; }).filter(function (e) { return e.a && e.b && e.a !== e.b; });

    // ---- 番号と説明 -------------------------------------------------------------
    var items = [];
    (data.steps || []).forEach(function (st, i) {
      var keys = Array.isArray(st.flow) ? st.flow : null, focus = st.focus || [];
      if (!st.note || !(keys && keys.length || focus.length)) return;
      var on = edges.filter(function (e) { return keys ? keys.indexOf(e.key) >= 0 : focus.indexOf(e.a.id) >= 0 && focus.indexOf(e.b.id) >= 0; });
      items.push({ text: st.note, field: 'data.steps.' + i + '.note', edges: on, nodes: focus.slice(), step: i });
    });
    if (!items.length) {
      var noted = edges.filter(function (e) { return e.e.note; });
      (noted.length ? noted : data.numbered ? edges : []).forEach(function (e) {
        items.push({ text: e.e.note || e.e.label || e.a.lines.join(' ') + ' → ' + e.b.lines.join(' '), field: e.e.note ? 'data.edges.' + e.idx + '.note' : null, edges: [e], nodes: [] });
      });
    }
    items.forEach(function (it, i) { it.edges.forEach(function (e) { e.nos.push(i + 1); }); });

    // ---- 配置 ----------------------------------------------------------------
    var label = function (e) { return e.e.label ? String(e.e.label).replace(/\n/g, ' ') : ''; };
    var widest = Math.max.apply(null, edges.map(function (e) { return label(e) ? tw(label(e), 12) : 0; }).concat([0]));
    if (!fixed || nodes.some(function (n) { return !n._fixed; })) {
      kit.autoLayout(nodes, forward(nodes, edges).map(function (e) { return e.e; }), dir, tb ? 68 : Math.max(GAP, widest + STUB * 2 + 14 + (fanOut(edges) - 1) * LANE), data.gapCross ? data.gapCross * 0.45 : CROSS);
    }

    // ---- 線の道筋。進む向き (main) と横の向き (cross) で考え、最後に x・y へ直す -----------------
    var M = function (n) { return tb ? [n.y, n.y + n.h] : [n.x, n.x + n.w]; }, C = function (n) { return tb ? n.x + n.w / 2 : n.y + n.h / 2; }, half = function (n) { return (tb ? n.w : n.h) / 2; };
    var P = function (m, c) { return tb ? [c, m] : [m, c]; };
    var kindOf = function (e) { return M(e.b)[0] >= M(e.a)[1] + 10 ? 'go' : M(e.b)[1] <= M(e.a)[0] - 10 ? 'back' : 'side'; };
    // A・B は道筋を作る向き。行き来する矢印の帰りは、行きの隣に並べて逆向きに描く
    edges.forEach(function (e) {
      e.way = kindOf(e); e.A = e.a; e.B = e.b;
      if (e.way === 'back' && edges.some(function (o) { return o.a === e.b && o.b === e.a; })) { e.way = 'go'; e.A = e.b; e.B = e.a; e.rev = true; }
    });
    /** 同じ箱の同じ側から出る (入る) 線を、相手の並び順に少しずつ離す */
    function ports(list, node, end, other) {
      var sorted = list.slice().sort(function (p, q) { return C(p[other]) - C(q[other]) || p.idx - q.idx; });
      var gap = Math.min(sorted.some(function (e) { return e.rev; }) ? 24 : 16, (half(node) * 2 - 14) / Math.max(1, sorted.length - 1));
      sorted.forEach(function (e, i) { e[end] = C(node) + (i - (sorted.length - 1) / 2) * gap; e[end + 'i'] = i; e[end + 'n'] = sorted.length; });
    }
    nodes.forEach(function (n) {
      ports(edges.filter(function (e) { return e.way === 'go' && e.A === n; }), n, 'pa', 'B');
      ports(edges.filter(function (e) { return e.way === 'go' && e.B === n; }), n, 'pb', 'A');
    });
    var far = Math.max.apply(null, nodes.map(function (n) { return C(n) + half(n); })), backs = 0;
    /** 進む向きに m1〜m2、横の位置 c の線が箱にかかるか */
    function blocked(m1, m2, c, skip) { return nodes.some(function (n) { return skip.indexOf(n) < 0 && M(n)[0] < m2 && M(n)[1] > m1 && Math.abs(C(n) - c) < half(n) + 6; }); }
    edges.forEach(function (e) {
      var a = e.A, b = e.B, m1 = M(a)[1], m2 = M(b)[0], pts, seg;
      if (e.way === 'go') {
        // 出る線が 1 本なら、まっすぐ出して相手の手前で曲げる。何本も出るなら、出てすぐ曲げて相手の高さで進む
        if (e.pan === 1 && e.pbn === 1 && Math.abs(e.pa - e.pb) < 12) e.pa = e.pb = C(a) === C(b) ? C(a) : (Math.abs(e.pb - C(a)) < half(a) - 8 ? e.pb : e.pa);
        var early = m1 + STUB + e.pai * LANE, late = m2 - STUB - 4 - e.pbi * LANE;
        var order = e.pbn > e.pan ? [late, early] : [early, late];
        var turn = order.filter(function (t) { return !blocked(m1 + 1, t, e.pa, [a, b]) && !blocked(t, m2 - 1, e.pb, [a, b]); })[0];
        if (Math.abs(e.pa - e.pb) < 0.5 && !blocked(m1 + 1, m2 - 1, e.pa, [a, b])) { pts = [P(m1, e.pa), P(m2, e.pb)]; seg = e.pan > 1 ? [m1 + (m2 - m1) * 0.4, m2, e.pa] : [m1, m2, e.pa]; }
        else if (turn != null) {
          pts = [P(m1, e.pa), P(turn, e.pa), P(turn, e.pb), P(m2, e.pb)];
          seg = turn - m1 > m2 - turn ? [m1, turn, e.pa] : [turn, m2, e.pb];
        } else { // 間に箱があるときは、全体の外側を回る
          var lane = far + 20 + (backs++) * 22;
          pts = [P(m1, e.pa), P(early, e.pa), P(early, lane), P(late, lane), P(late, e.pb), P(m2, e.pb)];
          seg = [early, late, lane];
        }
      } else if (e.way === 'back') {
        var out = far + 20 + (backs++) * 22, ma = (M(a)[0] + M(a)[1]) / 2, mb = (M(b)[0] + M(b)[1]) / 2;
        pts = [P(ma, C(a) + half(a)), P(ma, out), P(mb, out), P(mb, C(b) + half(b))];
        seg = [Math.min(ma, mb), Math.max(ma, mb), out];
      } else { // 同じ列の箱どうし
        var dn = C(b) > C(a) ? 1 : -1, twin = edges.filter(function (o) { return o.a === b && o.b === a; })[0], mm = (Math.max(M(a)[0], M(b)[0]) + Math.min(M(a)[1], M(b)[1])) / 2 + (twin ? (e.idx < twin.idx ? -11 : 11) : 0);
        pts = [P(mm, C(a) + dn * half(a)), P(mm, C(b) - dn * half(b))];
        seg = null;
      }
      e.d = rounded(e.rev ? pts.slice().reverse() : pts);
      e.at = seg ? P((seg[0] + seg[1]) / 2, seg[2]) : [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2];
      e.flat = seg ? !tb : tb; // 番号とラベルを置く所で、線が横向きか
    });

    // ---- 大きさ ----------------------------------------------------------------
    var x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    function grow(a, b, c, d) { x1 = Math.min(x1, a); y1 = Math.min(y1, b); x2 = Math.max(x2, c); y2 = Math.max(y2, d); }
    var groups = (data.groups || []).map(function (g) {
      var m = (g.nodes || []).map(function (id) { return byId[id]; }).filter(Boolean);
      if (!m.length) return null;
      var b = kit.bounds(m);
      return { label: g.label || '', x: b[0] - 14, y: b[1] - (g.label ? 30 : 14), w: b[2] + 28, h: b[3] + (g.label ? 44 : 28) };
    }).filter(Boolean);
    nodes.forEach(function (n) { grow(n.x, n.y, n.x + n.w, n.y + n.h); });
    groups.forEach(function (g) { grow(g.x, g.y, g.x + g.w, g.y + g.h); });
    edges.forEach(function (e) {
      var w = label(e) ? tw(label(e), 12) / 2 + 4 : 10;
      if (e.flat) grow(e.at[0] - w, e.at[1] - 26, e.at[0] + w, e.at[1] + (e.rev ? 26 : 11)); else grow(e.at[0] - 11, e.at[1] - 11, e.at[0] + 18 + w * 2, e.at[1] + 11);
    });
    var pad = 4, W = x2 - x1 + pad * 2, H = y2 - y1 + pad * 2;
    var svg = s('svg', { class: 'dg-svg', viewBox: [x1 - pad, y1 - pad, W, H].join(' '), preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': data.title || '図' }, null);
    container.insertBefore(svg, container.firstChild);
    if (!container.closest('.slide')) svg.style.width = Math.ceil(W) + 'px';
    var defs = s('defs', null, svg);
    ['n', 'a'].forEach(function (k) {
      var m = s('marker', { id: uid + k, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' }, defs);
      s('path', { d: 'M0 0.500L8 4L0 7.500z', class: 'dg-arrow-' + k }, m);
    });

    groups.forEach(function (g) {
      var el = s('g', { class: 'dg-group' }, svg);
      s('rect', { x: g.x, y: g.y, width: g.w, height: g.h, rx: 10 }, el);
      if (g.label) s('text', { x: g.x + 12, y: g.y + 19, class: 'dg-group-label' }, el).textContent = g.label;
    });
    var edgeLayer = s('g', { class: 'dg-edges' }, svg), nodeLayer = s('g', { class: 'dg-nodes' }, svg);
    edges.forEach(function (e) {
      var g = e.g = s('g', { class: 'dg-edge' + (e.e.style === 'dashed' ? ' is-dashed' : ''), 'data-idx': e.idx }, edgeLayer);
      e.line = s('path', { class: 'dg-edge-line', d: e.d, 'marker-end': 'url(#' + uid + 'n)', 'marker-start': e.e.both ? 'url(#' + uid + 'n)' : null }, g);
      s('path', { class: 'fl-pulse', d: e.d, pathLength: 100 }, g);
      s('path', { class: 'dg-edge-hit', d: e.d }, g);
      var no = e.nos.join('·'), bw = no ? Math.max(18, tw(no, 11.5) + 11) : 0;
      if (no) {
        s('rect', { class: 'fl-no', x: e.at[0] - bw / 2, y: e.at[1] - 9, width: bw, height: 18, rx: 9 }, g);
        s('text', { class: 'fl-no-text', x: e.at[0], y: e.at[1] + 4 }, g).textContent = no;
      }
      if (label(e)) s('text', { class: 'dg-edge-label', x: e.flat ? e.at[0] : e.at[0] + (no ? bw / 2 + 6 : 8), y: !e.flat ? e.at[1] + 4 : e.rev ? e.at[1] + (no ? 22 : 16) : e.at[1] - (no ? 13 : 7), 'text-anchor': e.flat ? 'middle' : 'start' }, g).textContent = label(e);
    });
    nodes.forEach(function (n) {
      var g = n.g = s('g', { class: 'dg-node' + (n.kind ? ' is-' + n.kind : '') + (n.accent ? ' is-accent' : '') + (n.detail ? ' has-detail' : ''), 'data-id': n.id, tabindex: 0, role: 'button' }, nodeLayer);
      s('rect', { class: 'dg-shape', x: n.x, y: n.y, width: n.w, height: n.h, rx: 8 }, g);
      var tx = n.icon ? n.x + 37 : n.x + n.w / 2;
      if (n.icon) { var ic = s('g', { class: 'fl-icon', transform: 'translate(' + (n.x + 12) + ' ' + (n.y + n.h / 2 - 8) + ')' }, g); ic.innerHTML = ICONS[n.icon]; }
      var t = s('text', { class: 'dg-label' + (n.icon ? ' is-left' : ''), x: tx, y: n.y + 11 + 14 }, g);
      n.lines.forEach(function (l, i) { s('tspan', { x: tx, dy: i ? 18 : 0 }, t).textContent = l; });
      if (n.sub) s('text', { class: 'dg-sub' + (n.icon ? ' is-left' : ''), x: tx, y: n.y + 11 + n.lines.length * 18 + 12 }, g).textContent = n.sub;
      if (n.detail) s('circle', { class: 'dg-detail-mark', cx: n.x + n.w - 9, cy: n.y + 9, r: 3 }, g);
    });

    // ---- 説明の並び --------------------------------------------------------------
    var list = null, hosted = window.top !== window;
    if (items.length) {
      list = h('ol', 'fl-list' + (items.length < 4 || items.some(function (it) { return it.text.length > 34; }) ? ' is-one' : ''), container);
      items.forEach(function (it, i) {
        var li = it.li = h('li', null, list);
        li.tabIndex = 0;
        li.setAttribute('role', 'button');
        h('span', 'fl-list-no', li).textContent = i + 1;
        var tx = h('span', null, li);
        tx.textContent = it.text;
        // エディタの中では、説明の文をその場で直せるようにする (ブラウザだけのときは、図のデータを直せないので付けない)
        var owner = container.closest('[data-jh-id]');
        if (hosted && it.field && owner) { tx.setAttribute('data-jh-id', owner.getAttribute('data-jh-id')); tx.setAttribute('data-jh-field', it.field); }
      });
    }
    var panel = kit.Panel(container, function () { show(null); });

    // ---- 目立たせる ---------------------------------------------------------------
    var chosen = null;
    function show(what, on, ids) {
      chosen = what;
      panel.hide();
      var any = what != null;
      container.classList.toggle('has-focus', any);
      edges.forEach(function (e) {
        var hot = any ? on.indexOf(e) >= 0 : false;
        e.g.classList.toggle('is-focus', hot);
        e.g.classList.toggle('is-flowing', hot || (!any && !!e.e.flow && !items.length));
        e.line.setAttribute('marker-end', 'url(#' + uid + (hot ? 'a' : 'n') + ')');
        if (e.e.both) e.line.setAttribute('marker-start', 'url(#' + uid + (hot ? 'a' : 'n') + ')');
      });
      nodes.forEach(function (n) { n.g.classList.toggle('is-focus', any && (ids.indexOf(n.id) >= 0 || on.some(function (e) { return e.a === n || e.b === n; }))); });
      items.forEach(function (it) { it.li.classList.toggle('is-on', it === what); it.li.setAttribute('aria-pressed', it === what ? 'true' : 'false'); });
    }
    function pickItem(it) { if (chosen === it) show(null); else show(it, it.edges, it.nodes); }
    function pickNode(n) {
      if (chosen === n) { show(null); return; }
      show(n, edges.filter(function (e) { return e.a === n || e.b === n; }), [n.id]);
      if (n.detail) panel.show(n.lines.join(' '), n.detail);
    }
    function pick(ev) {
      if (document.querySelector('[data-jh-host-editing], [data-jh-editing]')) return false;
      var li = ev.target.closest('.fl-list > li'), ng = ev.target.closest('.dg-node'), eg = ev.target.closest('.dg-edge');
      if (li) pickItem(items.filter(function (it) { return it.li === li; })[0]);
      else if (ng) pickNode(byId[ng.getAttribute('data-id')]);
      else if (eg) {
        var e = edges.filter(function (x) { return x.g === eg; })[0], it = items.filter(function (x) { return x.edges.indexOf(e) >= 0; })[0];
        if (it) pickItem(it); else if (chosen === e) show(null); else show(e, [e], []);
      } else if (chosen != null && !ev.target.closest('.dg-panel')) show(null);
      else return false;
      return true;
    }
    container.addEventListener('click', function (ev) { if (pick(ev)) ev.stopPropagation(); });
    container.addEventListener('keydown', function (ev) { if ((ev.key === 'Enter' || ev.key === ' ') && !ev.target.isContentEditable && pick(ev)) { ev.preventDefault(); ev.stopPropagation(); } });

    // ---- スライドのステップ (steps)。文書では最初から全体を見せる --------------------------------
    var steps = data.steps || [];
    if (container.closest('.slide') && steps.length > 1 && !kit.isPrint) {
      var now = kit.addStepMarkers(container, steps.length - 1);
      var apply = function () {
        var i = now(), it = items.filter(function (x) { return x.step === i; })[0];
        if (it) show(it, it.edges, it.nodes); else show(null);
      };
      kit.onSlideState(container, apply, function () { show(null); });
      apply();
    } else show(null);
    return { reset: function () { if (chosen == null) return false; show(null); return true; } };
  }

  (window.JhFigures = window.JhFigures || {}).flow = flow;
})();
