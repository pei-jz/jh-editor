/*!
 * 関連図・流れの図 (.diagram) の描画。状態遷移図・表の関連・流れの選択 (flows) だけは diagrams.js の階層マップで描く。
 * diagrams.js が window.JhFigures.flow(container, data, kit) か nested(…) を呼ぶ
 *   flow   1 枚の図を描く
 *   nested 図の入れ物。中に図を持つ箱 (children) があれば、箱を押すと中の図に替わり、上のパンくずで戻る。1 つの階層を flow で描く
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

  function turn(data) { return Object.assign({}, data, { direction: data.direction === 'TB' ? 'LR' : 'TB' }); }
  function more(opt, turned) { return Object.assign({}, opt, { turned: turned }); }

  /** opt: { enter(id) 中の図を開く・外の箱へ行く、hold = true ならスライドのステップを呼ぶ側が進める } */
  function flow(container, data, kit, opt) {
    opt = opt || {};
    var s = kit.s, h = kit.h, tw = kit.textWidth, uid = 'fl' + (++seq);
    var dir = data.direction === 'TB' ? 'TB' : 'LR', tb = dir === 'TB';
    container.classList.add('dg', 'is-flowlist');

    // ---- 箱 ------------------------------------------------------------------
    var fixed = data.nodes.some(function (n) { return n.x != null && n.y != null; });
    var nodes = data.nodes.map(function (n) {
      var lines = String(n.label == null ? n.id : n.label).split('\n'), icon = ICONS[n.icon] ? n.icon : KIND_ICON[n.kind] || '';
      var w = Math.max.apply(null, lines.map(function (l) { return tw(l, 14); }).concat([tw(n.sub || '', 12)]));
      return {
        id: String(n.id), lines: lines, sub: n.sub || '', detail: n.detail || '', kind: n.kind || '', accent: !!n.accent, icon: icon, kids: n._kids || 0, out: !!n._out,
        w: Math.max(96, Math.ceil(w) + (icon ? 50 : 30)), h: 22 + lines.length * 18 + (n.sub ? 18 : 0),
        // 座標を書いた図は、前の大きさ (箱が 260×110 ほど) で書かれているので縮める
        x: n.x != null ? n.x * 0.5 : n.x, y: n.y != null ? n.y * 0.5 : n.y, _fixed: n.x != null && n.y != null,
      };
    });
    var byId = {};
    nodes.forEach(function (n) { byId[n.id] = n; });
    var edges = (data.edges || []).map(function (e, i) { return { e: e, idx: i, a: byId[e.from], b: byId[e.to], key: e.from + '->' + e.to, nos: [] }; }).filter(function (e) { return e.a && e.b && e.a !== e.b; });

    // ---- 番号と説明 -------------------------------------------------------------
    var items = [], intro = [];
    (data.steps || []).forEach(function (st, i) {
      var keys = Array.isArray(st.flow) ? st.flow : null, focus = st.focus || (st.zoom != null ? [String(st.zoom)] : []), field = st._field || 'data.steps.' + i + '.note', at = st._step != null ? st._step : i;
      if (!st.note) return;
      if (!(keys && keys.length || focus.length)) { intro.push({ text: st.note, field: field }); return; } // どこも指さない説明は、図の前置き
      var on = edges.filter(function (e) { return keys ? keys.indexOf(e.key) >= 0 : focus.indexOf(e.a.id) >= 0 && focus.indexOf(e.b.id) >= 0; });
      items.push({ text: st.note, field: field, edges: on, nodes: focus.slice(), step: at });
    });
    if (!items.length) {
      var noted = edges.filter(function (e) { return e.e.note; });
      (noted.length ? noted : data.numbered ? edges : []).forEach(function (e) {
        items.push({ text: e.e.note || e.e.label || e.a.lines.join(' ') + ' → ' + e.b.lines.join(' '), field: e.e.note ? e.e._field || 'data.edges.' + e.idx + '.note' : null, edges: [e], nodes: [] });
      });
    }
    items.forEach(function (it, i) { it.edges.forEach(function (e) { e.nos.push(i + 1); }); });

    // ---- 配置 ----------------------------------------------------------------
    var label = function (e) { return e.e.label ? String(e.e.label).replace(/\n/g, ' ') : ''; };
    var widest = Math.max.apply(null, edges.map(function (e) { return label(e) ? tw(label(e), 12) : 0; }).concat([0]));
    var ws = nodes.map(function (n) { return n.w; }), bulge = widest ? Math.min(40, (Math.max.apply(null, ws) - Math.min.apply(null, ws)) / 2) : 0; // 同じ列の幅の広い箱が、線の場所に食い込む分
    if (!fixed || nodes.some(function (n) { return !n._fixed; })) {
      kit.autoLayout(nodes, forward(nodes, edges).map(function (e) { return e.e; }), dir, tb ? 68 : Math.max(GAP, widest + bulge + STUB * 2 + 14 + (fanOut(edges) - 1) * LANE), data.gapCross ? data.gapCross * 0.45 : CROSS);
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
      e.seg = seg; e.pts = pts;
      e.flat = seg ? !tb : tb; // 番号とラベルを置く所で、線が横向きか
    });

    // ラベルと番号: 区間の真ん中で箱・ほかのラベル・ほかの線に重なるなら、区間に沿ってずらす (どこでも重なるなら、一番ましな所)
    var taken = nodes.map(function (n) { return [n.x - 2, n.y - 2, n.x + n.w + 2, n.y + n.h + 2]; });
    function spot(e, at, below) { // ラベルと番号を at に置いたときの外枠 (below: 横向きの線の下側に置く)
      var w = label(e) ? tw(label(e), 12) : 0, no = e.nos.length ? 11 : 0;
      return e.flat ? [at[0] - Math.max(w / 2, no), at[1] - (below ? no || 2 : no ? 25 : 19), at[0] + Math.max(w / 2, no), at[1] + (below ? (no ? 25 : 19) : no || 2)] : [at[0] - (no || 2), at[1] - 9, at[0] + no + 8 + w, at[1] + 9];
    }
    edges.forEach(function (e) {
      if (!e.seg || e.rev || !label(e) && !e.nos.length) return;
      var tries = [];
      (e.flat ? [false, true] : [false]).forEach(function (below) { [0.5, 0.35, 0.65, 0.22, 0.78].forEach(function (t) { tries.push([P(e.seg[0] + (e.seg[1] - e.seg[0]) * t, e.seg[2]), below]); }); });
      var least = Infinity;
      tries.forEach(function (way) {
        var b = spot(e, way[0], way[1]), bad = 0;
        function over(x1, y1, x2, y2) { return b[0] < x2 && b[2] > x1 && b[1] < y2 && b[3] > y1; }
        taken.forEach(function (q) { if (over(q[0], q[1], q[2], q[3])) bad += 10; });
        edges.forEach(function (o) {
          if (o !== e) for (var i = 1; i < o.pts.length; i++) { var p = o.pts[i - 1], q = o.pts[i]; if (over(Math.min(p[0], q[0]) - 1, Math.min(p[1], q[1]) - 1, Math.max(p[0], q[0]) + 1, Math.max(p[1], q[1]) + 1)) bad++; }
        });
        if (bad < least) { least = bad; e.at = way[0]; e.below = way[1]; }
      });
      taken.push(spot(e, e.at, e.below));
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
    nodes.forEach(function (n) { grow(n.x, n.y - (n.kids ? 9 : 0), n.x + n.w + (n.kids ? 7 : 0), n.y + n.h + (n.kids ? 4 : 0)); });
    groups.forEach(function (g) { grow(g.x, g.y, g.x + g.w, g.y + g.h); });
    edges.forEach(function (e) {
      var w = label(e) ? tw(label(e), 12) / 2 + 4 : 10;
      if (e.flat) grow(e.at[0] - w, e.at[1] - 26, e.at[0] + w, e.at[1] + (e.rev || e.below ? 26 : 11)); else grow(e.at[0] - 11, e.at[1] - 11, e.at[0] + 18 + w * 2, e.at[1] + 11);
    });
    var pad = 4, W = x2 - x1 + pad * 2, H = y2 - y1 + pad * 2;
    // 収めると文字が小さくなる図は、並べる向きを替えて試し、大きく出せるほうにする。文書は幅だけ、スライドは 1 枚の残り (目安) に収める
    var slide = !!container.closest('.slide'), room = fixed ? 0 : slide ? 1700 : container.clientWidth, fit = room ? Math.min(slide ? 2 : 1, room / W, slide ? 560 / H : 1) : 1;
    if (!opt.turned && fit < (slide ? 1.3 : 0.85)) return flow(container, turn(data), kit, more(opt, { fit: fit, high: H }));
    if (opt.turned && opt.turned !== 'back' && (fit < opt.turned.fit * 1.15 || !slide && H > Math.max(900, opt.turned.high * 1.5))) return flow(container, turn(data), kit, more(opt, 'back'));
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
      var g = e.g = s('g', { class: 'dg-edge' + (e.e.style === 'dashed' ? ' is-dashed' : ''), 'data-idx': e.e._idx === undefined ? e.idx : e.e._idx }, edgeLayer);
      e.line = s('path', { class: 'dg-edge-line', d: e.d, 'marker-end': 'url(#' + uid + 'n)', 'marker-start': e.e.both ? 'url(#' + uid + 'n)' : null }, g);
      s('path', { class: 'fl-pulse', d: e.d, pathLength: 100 }, g);
      s('path', { class: 'dg-edge-hit', d: e.d }, g);
      var no = e.nos.join('·'), bw = no ? Math.max(18, tw(no, 11.5) + 11) : 0;
      if (no) {
        s('rect', { class: 'fl-no', x: e.at[0] - bw / 2, y: e.at[1] - 9, width: bw, height: 18, rx: 9 }, g);
        s('text', { class: 'fl-no-text', x: e.at[0], y: e.at[1] + 4 }, g).textContent = no;
      }
      if (label(e)) s('text', { class: 'dg-edge-label', x: e.flat ? e.at[0] : e.at[0] + (no ? bw / 2 + 6 : 8), y: !e.flat ? e.at[1] + 4 : e.rev || e.below ? e.at[1] + (no ? 22 : 16) : e.at[1] - (no ? 13 : 7), 'text-anchor': e.flat ? 'middle' : 'start' }, g).textContent = label(e);
    });
    nodes.forEach(function (n) {
      var g = n.g = s('g', { class: 'dg-node' + (n.kind ? ' is-' + n.kind : '') + (n.accent ? ' is-accent' : '') + (n.detail ? ' has-detail' : '') + (n.kids ? ' has-inside' : '') + (n.out ? ' is-outside' : ''), 'data-id': n.id, tabindex: 0, role: 'button' }, nodeLayer);
      if (n.kids) s('rect', { class: 'fl-behind', x: n.x + 4, y: n.y + 4, width: n.w, height: n.h, rx: 8 }, g); // 重なった箱 = 中に図がある
      s('rect', { class: 'dg-shape', x: n.x, y: n.y, width: n.w, height: n.h, rx: 8 }, g);
      var tx = n.icon ? n.x + 37 : n.x + n.w / 2;
      if (n.icon) { var ic = s('g', { class: 'fl-icon', transform: 'translate(' + (n.x + 12) + ' ' + (n.y + n.h / 2 - 8) + ')' }, g); ic.innerHTML = ICONS[n.icon]; }
      var t = s('text', { class: 'dg-label' + (n.icon ? ' is-left' : ''), x: tx, y: n.y + 11 + 14 }, g);
      n.lines.forEach(function (l, i) { s('tspan', { x: tx, dy: i ? 18 : 0 }, t).textContent = l; });
      if (n.sub) s('text', { class: 'dg-sub' + (n.icon ? ' is-left' : ''), x: tx, y: n.y + 11 + n.lines.length * 18 + 12 }, g).textContent = n.sub;
      if (n.kids) {
        var tag = '中に ' + n.kids, gw = tw(tag, 11) + 14;
        s('rect', { class: 'fl-inside', x: n.x + n.w - gw + 6, y: n.y - 9, width: gw, height: 18, rx: 9 }, g);
        s('text', { class: 'fl-inside-text', x: n.x + n.w - gw / 2 + 6, y: n.y + 4 }, g).textContent = tag;
      } else if (n.detail) s('circle', { class: 'dg-detail-mark', cx: n.x + n.w - 9, cy: n.y + 9, r: 3 }, g);
    });

    // ---- 説明の並び --------------------------------------------------------------
    var list = null, hosted = window.top !== window, owner = container.closest('[data-jh-id]');
    // エディタの中では、説明の文をその場で直せるようにする (ブラウザだけのときは、図のデータを直せないので付けない)
    function editable(el, field) { if (hosted && field && owner) { el.setAttribute('data-jh-id', owner.getAttribute('data-jh-id')); el.setAttribute('data-jh-field', field); } }
    intro.forEach(function (it) { var p = h('p', 'fl-intro', container); p.textContent = it.text; editable(p, it.field); });
    if (items.length) {
      list = h('ol', 'fl-list' + (items.length < 4 || items.some(function (it) { return it.text.length > 34; }) ? ' is-one' : ''), container);
      items.forEach(function (it, i) {
        var li = it.li = h('li', null, list);
        li.tabIndex = 0;
        li.setAttribute('role', 'button');
        h('span', 'fl-list-no', li).textContent = i + 1;
        var tx = h('span', null, li);
        tx.textContent = it.text;
        editable(tx, it.field);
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
      if (opt.enter && (n.kids || n.out)) { opt.enter(n.id); return; }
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
    /** ステップ i (data.steps の番号) の説明と線を目立たせる */
    function step(i) { var it = items.filter(function (x) { return x.step === i; })[0]; if (it) show(it, it.edges, it.nodes); else show(null); }
    if (window.JhZoom) window.JhZoom(svg, container, { grow: true });
    if (opt.hold) show(null);
    else if (container.closest('.slide') && steps.length > 1 && !kit.isPrint) {
      var now = kit.addStepMarkers(container, steps.length - 1);
      var apply = function () { step(now()); };
      kit.onSlideState(container, apply, function () { show(null); });
      apply();
    } else show(null);
    return { step: step, reset: function () { if (chosen == null) return false; show(null); return true; } };
  }

  /** 図の入れ物。中に図を持つ箱があれば、階層ごとに、そこから見える箱と線にまとめて flow で描く (なければ 1 階層だけ) */
  function nested(container, data, kit) {
    var h = kit.h, info = { '': { kids: [], box: data, parent: null } }, edges = [];
    (function read(box, parent, path) {
      box.nodes.forEach(function (n, i) {
        var id = String(n.id), inner = n.children && n.children.nodes && n.children.nodes.length ? n.children : null;
        info[id] = { raw: n, parent: parent, kids: [], box: inner };
        info[parent].kids.push(id);
        if (inner) read(inner, id, path + '.nodes.' + i + '.children');
      });
      (box.edges || []).forEach(function (e, i) { edges.push({ raw: e, from: String(e.from), to: String(e.to), field: path + '.edges.' + i + '.note', idx: parent === '' ? i : null }); });
    })(data, '', 'data');
    edges = edges.filter(function (e) { return info[e.from] && info[e.to]; });

    /** id とその外側の箱 (一番外は '') */
    function chain(id) { var out = []; for (var x = id; x != null; x = info[x].parent) out.push(x); return out; }
    /** 階層 p で id を表す箱: 中にあればそれを含む箱、外なら、p を含まない一番大きい箱。p 自身を含む箱なら null */
    function shown(id, p) {
      if (!info[id]) return null;
      var up = chain(p);
      for (var x = id; x != null && x !== ''; x = info[x].parent) if (up.indexOf(info[x].parent) >= 0) return up.indexOf(x) >= 0 ? null : x;
      return null;
    }
    function inside(id, p) { return info[id] && id !== p && chain(id).indexOf(p) >= 0; }

    function level(p) {
      var box = info[p].box, ids = info[p].kids.slice(), out = {}, pairs = {}, order = [];
      edges.forEach(function (e) {
        if (!inside(e.from, p) && !inside(e.to, p)) return; // この階層の外の話
        var a = shown(e.from, p), b = shown(e.to, p);
        if (!a || !b || a === b) return;
        [a, b].forEach(function (x) { if (ids.indexOf(x) < 0) { ids.push(x); out[x] = true; } });
        var k = a + '->' + b + (a === e.from && b === e.to ? '#' + edges.indexOf(e) : ''); // 箱どうしを直接つなぐ線は、まとめない
        if (!pairs[k]) { pairs[k] = { from: a, to: b, list: [] }; order.push(k); }
        pairs[k].list.push(e);
      });
      var lines = order.map(function (k) {
        var g = pairs[k], one = g.list.length === 1 ? g.list[0] : null, names = [];
        g.list.forEach(function (e) { var l = e.raw.label; if (l && names.indexOf(String(l)) < 0) names.push(String(l)); });
        return {
          from: g.from, to: g.to, label: names.length > 2 ? names[0] + ' ほか' : names.join('・'), note: one ? one.raw.note : undefined, both: one ? one.raw.both : undefined, flow: g.list.some(function (e) { return e.raw.flow; }),
          style: g.list.every(function (e) { return e.raw.style === 'dashed'; }) ? 'dashed' : undefined, _field: one ? one.field : null, _idx: one ? one.idx : null,
        };
      });
      var steps = (data.steps || []).map(function (st, i) {
        var focus = st.focus || (st.zoom != null ? [st.zoom] : null), keys = Array.isArray(st.flow) ? st.flow : null;
        var touched = (focus || []).concat([].concat.apply([], (keys || []).map(function (k) { return String(k).split('->'); }))).map(String);
        if (p !== '' && !touched.some(function (id) { return inside(id, p); })) return null; // 中の図では、中の話だけを並べる
        var uniq = function (list) { return list.filter(function (x, j) { return x && list.indexOf(x) === j; }); };
        return {
          note: st.note, _step: i, _field: 'data.steps.' + i + '.note',
          focus: focus ? uniq(focus.map(function (id) { return shown(String(id), p); })) : undefined,
          flow: keys ? uniq(keys.map(function (k) { var q = String(k).split('->'), a = shown(q[0], p), b = shown(q[1], p); return a && b && a !== b ? a + '->' + b : null; })) : undefined,
        };
      }).filter(Boolean);
      return {
        title: data.title, direction: box.direction || data.direction, groups: box.groups, gapCross: data.gapCross, numbered: p === '' ? data.numbered : undefined, edges: lines, steps: steps,
        nodes: ids.map(function (id) {
          var n = info[id].raw, o = {};
          ['id', 'label', 'sub', 'detail', 'kind', 'icon', 'accent'].forEach(function (k) { o[k] = n[k]; });
          if (!out[id] && !Object.keys(out).length) { o.x = n.x; o.y = n.y; } // 外の箱が加わる階層は、並べ直す
          o._out = !!out[id];
          o._kids = out[id] ? 0 : info[id].kids.length;
          return o;
        }),
      };
    }

    container.classList.add('dg', 'is-flowlist', 'is-nested');
    var crumbs = h('nav', 'fl-crumbs', container), cur = null, view = null, stage = null;
    crumbs.setAttribute('aria-label', '図の階層');
    function name(id) { return id === '' ? '全体' : String(info[id].raw.label == null ? id : info[id].raw.label).replace(/\n/g, ' '); }
    var drawnAt = 0; // 並べ方を決めたときの幅
    function open(p, again) {
      if (p === cur && !again) return;
      cur = p;
      if (stage) stage.remove();
      stage = h('div', 'fl-level', container);
      drawnAt = container.clientWidth;
      view = flow(stage, level(p), kit, { hold: true, enter: function (id) { open(info[id].kids.length && inside(id, cur) ? id : info[id].parent); } });
      crumbs.textContent = '';
      crumbs.hidden = p === '';
      chain(p).reverse().forEach(function (id, i, all) {
        if (i) h('span', 'fl-crumb-sep', crumbs).textContent = '›';
        var b = h('button', null, crumbs);
        b.type = 'button';
        b.textContent = name(id);
        if (i === all.length - 1) b.setAttribute('aria-current', 'location');
        else b.addEventListener('click', function (ev) { ev.stopPropagation(); open(id); });
      });
      var about = p !== '' && info[p].raw.detail;
      if (about) { var d = h('span', 'fl-about', crumbs); d.innerHTML = about; } // detail は描画のときにエスケープ済み
    }
    open('');
    // 描いたときに見えていなかった図 (タブ・折りたたみの中など) と、幅が大きく変わった図は、並べ直す
    if (typeof ResizeObserver !== 'undefined' && !container.closest('.slide')) {
      new ResizeObserver(function () {
        var w = container.clientWidth;
        if (!w || Math.abs(w - drawnAt) < drawnAt * 0.2 || container.querySelector('.is-zoomed')) return;
        open(cur, true);
      }).observe(container);
    }

    // スライド: → キーで進み、at・zoom を書いたステップでは中の図へ移る
    var steps = data.steps || [];
    if (container.closest('.slide') && steps.length > 1 && !kit.isPrint) {
      var now = kit.addStepMarkers(container, steps.length - 1);
      var apply = function () {
        var i = now(), at = steps[i].at != null ? steps[i].at : steps[i].zoom;
        open(at != null && info[at] ? (info[at].kids.length ? String(at) : info[at].parent) : '');
        view.step(i);
      };
      kit.onSlideState(container, apply, function () { open(''); });
      apply();
    }
    return {
      reset: function () { return view.reset(); },
      back: function () { if (cur === '') return false; open(info[cur].parent); return true; },
    };
  }

  window.JhFigures = window.JhFigures || {};
  window.JhFigures.flow = flow;
  window.JhFigures.nested = nested;
})();
