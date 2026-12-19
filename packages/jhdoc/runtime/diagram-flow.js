/*!
 * 箱と線の図 (.diagram) の描画。システムの構成・画面や状態の移り変わり・処理の流れを、全部これで描く。
 * diagrams.js が window.JhFigures.diagram(container, data) を呼ぶ
 *   flow     1 つの階層の図を描く
 *   diagram  図の入れ物。説明する流れが 2 つ以上 (flows) なら、上のボタンで選ぶ。中に図を持つ箱 (children) は、
 *            押すと中の図に替わり、上のパンくずで戻る。1 つの階層を flow で描く
 *   - 箱の並びは線の向きから自動で決める。全部の箱に at: [列, 行] があれば、その位置に置く
 *   - 箱は小さく、線は細い直角 (角を丸める)。種類の小さな絵 (icon / kind) を添える
 *   - steps の説明がある線には番号を付け、図の下に番号順の説明を並べる。なければ線のラベルだけを出す
 *   - 説明・箱・線を押すと、そこだけを目立たせる。スライドでは → キーで 1 つずつ進む
 *   - view: 3d は、並べ方と操作はそのままで、描くところだけを iso.js に頼む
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
  var KIND_ICON = { user: 'user', screen: 'screen', db: 'db', queue: 'queue', ext: 'cloud', dev: 'gear' };
  var DOT = 22; // 始まり・終わりの丸の大きさ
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

  /** 囲みを入れ子の木にする。同じ箱を囲むなら、繰り返し (loop) を内側にする */
  function nest(groups, byId) {
    var all = groups.map(function (g, i) {
      return { g: g, i: i, loop: g.kind === 'loop', label: g.label || '', m: (g.nodes || []).map(function (id) { return byId[id]; }).filter(Boolean), kids: [], up: null, depth: 0 };
    }).filter(function (f) { return f.m.length; });
    function holds(a, b) { // a が b を含むか
      if (a === b || !b.m.every(function (n) { return a.m.indexOf(n) >= 0; })) return false;
      return a.m.length > b.m.length || (a.loop === b.loop ? a.i < b.i : b.loop);
    }
    all.forEach(function (f) {
      var outer = all.filter(function (a) { return holds(a, f); });
      f.depth = outer.length;
      f.up = outer.filter(function (a) { return outer.every(function (b) { return a === b || holds(b, a); }); })[0] || null;
      if (f.up) f.up.kids.push(f);
    });
    return all.sort(function (a, b) { return a.depth - b.depth || a.i - b.i; });
  }

  /**
   * 囲みの中に、関係のない箱が入らないように並べ直す。内側の囲みから順に見る。
   * 繰り返しの枠にかかる箱は枠の外へ押し出し、それでも重なるなら、囲みごとの帯に分ける
   * ax: { M, C, half, move(箱, 横の位置の差), box(囲み) } 進む向きと横の向きでの位置
   */
  function settle(frames, nodes, tb, ax) {
    if (!frames.length) return;
    frames.forEach(function (f) { settle(f.kids, f.m, tb, ax); });
    function loops(f) { return f.loop || f.kids.some(loops); }
    function home(n) { return frames.filter(function (f) { return f.m.indexOf(n) >= 0; })[0]; }
    function touches(n, b) { return ax.M(n)[0] < b.m1 + 6 && ax.M(n)[1] > b.m0 - 6; }
    function inside(n, b) { return touches(n, b) && ax.C(n) - ax.half(n) < b.c1 + 6 && ax.C(n) + ax.half(n) > b.c0 - 6; }
    frames.filter(function (f) { return f.loop; }).forEach(function (f) {
      var b = ax.box(f), near = nodes.filter(function (n) { return !home(n) && touches(n, b); });
      if (!near.some(function (n) { return inside(n, b); })) return;
      var mid = f.m.reduce(function (t, n) { return t + ax.C(n); }, 0) / f.m.length;
      [-1, 1].forEach(function (side) {
        var edge = {};
        near.filter(function (n) { return (ax.C(n) < mid ? -1 : 1) === side; }).sort(function (p, q) { return side * (ax.C(p) - ax.C(q)); }).forEach(function (n) {
          var from = edge[n._rank] == null ? (side > 0 ? b.c1 : -b.c0) + 24 : edge[n._rank], at = side * ax.C(n) - ax.half(n);
          if (at < from) { ax.move(n, side * (from - at)); at = from; }
          edge[n._rank] = at + ax.half(n) * 2 + CROSS;
        });
      });
    });
    var boxes = frames.map(ax.box);
    var mixed = frames.some(function (f, i) {
      return nodes.some(function (n) { return f.m.indexOf(n) < 0 && inside(n, boxes[i]); })
        || frames.some(function (g, k) { var a = boxes[i], b = boxes[k]; return k > i && (loops(f) || loops(g)) && a.m0 < b.m1 && b.m0 < a.m1 && a.c0 < b.c1 + 8 && b.c0 < a.c1 + 8; });
    });
    if (!mixed) return;
    var bands = {};
    nodes.forEach(function (n) { var f = home(n), k = f ? f.i : 'x'; (bands[k] = bands[k] || { f: f, list: [] }).list.push(n); });
    var pos = 0;
    Object.keys(bands).map(function (k) { return bands[k]; }).sort(function (p, q) {
      var mid = function (l) { return l.reduce(function (t, n) { return t + ax.C(n); }, 0) / l.length; };
      return mid(p.list) - mid(q.list);
    }).forEach(function (band) {
      if (band.f && (band.f.kids.length || band.f.loop)) { // 中の並びを保ったまま、枠ごと動かす
        var b = ax.box(band.f), by = pos - 22 - b.c0;
        band.list.forEach(function (n) { ax.move(n, by); });
        pos = b.c1 + by + 42;
        return;
      }
      var ranks = {}, tall = 0;
      band.list.slice().sort(function (p, q) { return ax.C(p) - ax.half(p) - ax.C(q) + ax.half(q); }).forEach(function (n) { var r = ranks[n._rank] = ranks[n._rank] || { list: [], len: -CROSS }; r.list.push(n); r.len += ax.half(n) * 2 + CROSS; tall = Math.max(tall, r.len); });
      Object.keys(ranks).forEach(function (k) {
        var p = pos + (tall - ranks[k].len) / 2;
        ranks[k].list.forEach(function (n) { ax.move(n, p + ax.half(n) - ax.C(n)); p += ax.half(n) * 2 + CROSS; });
      });
      pos += tall + 64;
    });
  }

  function more(opt, turned) { return Object.assign({}, opt, { turned: turned }); }

  /** 立体図 (view: 3d) の箱と線。描き直すたびに要素が入れ替わるので、印だけを持つ (描くのは iso.js) */
  function marks() {
    var on = {};
    return { classList: { toggle: function (c, v) { on[c] = v; }, contains: function (c) { return !!on[c]; } }, setAttribute: function () {} };
  }

  /**
   * opt: { enter(id) 中の図を開く・外の箱へ行く、memo 前に選んだ向き (流れを替えても図の形を変えないため)、solid 立体で描く }
   * data.steps の項目: { text, on, _field, _step }
   */
  function flow(container, data, kit, opt) {
    var s = kit.s, h = kit.h, tw = kit.textWidth, uid = 'fl' + (++seq);
    var dir = data.direction === 'TB' ? 'TB' : 'LR', tb = dir === 'TB';
    container.classList.add('dg', 'is-flowlist');

    // ---- 箱 ------------------------------------------------------------------
    var fixed = data.nodes.every(function (n) { return n.at; });
    var nodes = data.nodes.map(function (n) {
      var lines = String(n.label == null ? n.id : n.label).split('\n'), icon = ICONS[n.icon] ? n.icon : KIND_ICON[n.kind] || '';
      var w = Math.max.apply(null, lines.map(function (l) { return tw(l, 14); }).concat([tw(n.sub || '', 12)], (n._states || []).map(function (q) { return tw(q, 12.5); }))), dot = n.kind === 'start' || n.kind === 'end';
      return {
        id: String(n.id), lines: dot && n.label == null ? [] : lines, sub: n.sub || '', text: n.text || '', kind: n.kind || '', dot: dot, accent: !!n.accent, icon: dot ? '' : icon, kids: n._kids || 0, out: !!n._out, at: n.at, stated: !dot && !!n._states,
        w: dot ? DOT : Math.max(96, Math.ceil(w) + (icon ? 50 : 30)), h: dot ? DOT : 22 + lines.length * 18 + (n.sub ? 18 : 0) + (!dot && n._states ? 18 : 0),
      };
    });
    var byId = {};
    nodes.forEach(function (n) { byId[n.id] = n; });
    var edges = (data.edges || []).map(function (e, i) { return { e: e, idx: i, a: byId[e.from], b: byId[e.to], key: e.from + '->' + e.to, nos: [] }; }).filter(function (e) { return e.a && e.b && e.a !== e.b; });

    // ---- 番号と説明 -------------------------------------------------------------
    var items = (data.steps || []).map(function (st) {
      var t = kit.targets(st.on);
      return {
        text: st.text, field: st._field, step: st._step, round: st.round, states: st._states, changes: st._changes, nodes: t.nodes,
        edges: edges.filter(function (e) { return t.edges.some(function (p) { return p[0] === e.a.id && p[1] === e.b.id || e.e.both && p[0] === e.b.id && p[1] === e.a.id; }); }),
      };
    });
    items.forEach(function (it, i) { it.edges.forEach(function (e) { e.nos.push(i + 1); }); });

    // ---- 配置 ----------------------------------------------------------------
    var label = function (e) { return e.e.label ? String(e.e.label).replace(/\n/g, ' ') : ''; };
    var widest = Math.max.apply(null, edges.map(function (e) { return label(e) ? tw(label(e), 12) : 0; }).concat([0]));
    var ws = nodes.map(function (n) { return n.w; }), bulge = widest ? Math.min(40, (Math.max.apply(null, ws) - Math.min.apply(null, ws)) / 2) : 0; // 同じ列の幅の広い箱が、線の場所に食い込む分
    // 進む向き (main) と横の向き (cross) で考え、最後に x・y へ直す
    var M = function (n) { return tb ? [n.y, n.y + n.h] : [n.x, n.x + n.w]; }, C = function (n) { return tb ? n.x + n.w / 2 : n.y + n.h / 2; }, half = function (n) { return (tb ? n.w : n.h) / 2; };
    var P = function (m, c) { return tb ? [c, m] : [m, c]; };
    var frames = nest(data.groups || [], byId), roots = frames.filter(function (f) { return !f.up; }), deep = Math.max.apply(null, frames.map(function (f) { return f.depth; }).concat([0]));
    frames.filter(function (f) { return f.loop; }).forEach(function (f) { // 札: 条件と、再生中の回数 (2/3 など)
      var rounds = items.filter(function (it) { return it.round && loopOf(it) === f; }).map(function (it) { return tw(it.round, 12) + 10; });
      f.tag = tw(f.label, 12) + 24 + Math.max.apply(null, rounds.concat([0]));
    });
    /** 箱を全部含む、一番内側の繰り返し */
    function loopAround(list) { return frames.filter(function (f) { return f.loop && list.length && list.every(function (n) { return f.m.indexOf(n) >= 0; }); }).pop() || null; }
    /** 説明が指す所の繰り返し。線の片方だけが枠の中のときも、その枠とする */
    function loopOf(it) {
      var list = it.nodes.map(function (id) { return byId[id]; }).filter(Boolean).concat(it.edges.map(function (e) { return e.b; }));
      return loopAround(list) || loopAround(it.edges.map(function (e) { return e.a; }));
    }
    /** 囲み f の中で、箱 n と戻りの線の間に別の箱があるか */
    function under(n, f) { return f.m.some(function (o) { return o !== n && C(o) > C(n) && M(o)[0] < M(n)[1] && M(o)[1] > M(n)[0]; }); }
    /** 囲みの外枠 (進む向き m0〜m1、横 c0〜c1)。繰り返しは、戻りの線 (lanes) を枠の内側に通す */
    function frameBox(f) {
      var inner = f.kids.map(frameBox), min = function (k, list) { return Math.min.apply(null, list.concat(inner.map(function (b) { return b[k]; }))); }, max = function (k, list) { return Math.max.apply(null, list.concat(inner.map(function (b) { return b[k]; }))); };
      var b = { m0: min('m0', f.m.map(function (n) { return M(n)[0]; })), m1: max('m1', f.m.map(function (n) { return M(n)[1]; })), c0: min('c0', f.m.map(function (n) { return C(n) - half(n); })), c1: max('c1', f.m.map(function (n) { return C(n) + half(n); })), lanes: [] };
      if (!f.loop) { var top = f.label ? 30 : 14; b.m0 -= tb ? top : 14; b.c0 -= tb ? 14 : top; b.m1 += 14; b.c1 += 14; return b; }
      var span = function (e) { return M(e.a)[1] - M(e.b)[0]; };
      var backs = edges.filter(function (e) { return M(e.b)[1] <= M(e.a)[0] - 10 && loopAround([e.a, e.b]) === f; }).sort(function (p, q) { return span(p) - span(q) || p.idx - q.idx; });
      if (!backs.length) {
        // 縦の並びでは、上の辺に入ってくる線があるので、下から線が出ていなければ札を下の辺に載せる
        f.foot = tb && !edges.some(function (e) { return f.m.indexOf(e.a) >= 0 && f.m.indexOf(e.b) < 0 && M(e.b)[0] > b.m0; });
        b.c0 -= tb ? 14 : 24; b.m0 -= tb && !f.foot ? 24 : 14; b.m1 += f.foot ? 24 : 14; b.c1 += 14;
        var lo = tb ? 'c0' : 'm0', hi = tb ? 'c1' : 'm1', lack = Math.max(0, f.tag + 28 - (b[hi] - b[lo])) / 2; // 札が入る幅にする
        b[lo] -= lack; b[hi] += lack;
        return b;
      }
      var from = b.c1, main = backs[backs.length - 1]; // 札は、一番長く戻る線に載せる
      backs.forEach(function (e) {
        var w = label(e) ? tw(label(e), 12) : 0, note = w + (e.nos.length ? 26 : 0);
        var lane = from + (e !== main ? 20 : tb ? Math.max(f.tag, note) / 2 + 10 : 24);
        b.lanes.push({ e: e, at: lane, main: e === main, note: note });
        from = lane + (e !== main ? (tb ? note + 4 : note ? 18 : 2) : tb ? Math.max(f.tag, note) / 2 : note ? 34 : 11);
      });
      b.c1 = from + 12; b.c0 -= 14;
      b.m0 -= backs.some(function (e) { return under(e.b, f); }) ? 28 : 14;
      b.m1 += backs.some(function (e) { return under(e.a, f); }) ? 28 : 14;
      return b;
    }
    var gapMain = deep * 28 + (tb ? 68 : Math.max(GAP, widest + bulge + STUB * 2 + 14 + (fanOut(edges) - 1) * LANE));
    if (fixed) {
      // 書かれた位置: 1 列は一番幅の広い箱、1 行は一番高い箱に合わせる
      var colW = Math.max.apply(null, ws) + Math.max(GAP, widest + STUB * 2 + 14), rowH = Math.max.apply(null, nodes.map(function (n) { return n.h; })) + 58;
      if (frames.some(function (f) { return f.loop; })) { if (tb) colW += 40 * (deep + 1); else rowH += 40 * (deep + 1); }
      nodes.forEach(function (n) { n.x = n.at[0] * colW - n.w / 2; n.y = n.at[1] * rowH - n.h / 2; });
    } else {
      kit.autoLayout(nodes, forward(nodes, edges).map(function (e) { return e.e; }), dir, gapMain, CROSS);
      settle(roots, nodes, tb, { M: M, C: C, half: half, box: frameBox, move: function (n, d) { if (tb) n.x += d; else n.y += d; } });
    }

    // ---- 線の道筋 -------------------------------------------------------------------
    frames.forEach(function (f) {
      f.box = frameBox(f);
      f.box.lanes.forEach(function (l) { l.e.loop = f; l.e.lane = l.at; l.e.tagged = l.main; l.e.note = l.note; });
    });
    // 同じ箱で折り返す戻りの線は、互いに交わらない順に離す (外側を回る線ほど外)
    nodes.forEach(function (n) {
      var out = edges.filter(function (e) { return e.loop && e.a === n; }).sort(function (p, q) { return p.lane - q.lane; }), into = edges.filter(function (e) { return e.loop && e.b === n; }).sort(function (p, q) { return q.lane - p.lane; });
      var all = out.concat(into), gap = Math.min(18, (M(n)[1] - M(n)[0] - 12) / Math.max(1, all.length - 1));
      all.forEach(function (e, i) { e[e.a === n ? 'ma' : 'mb'] = (M(n)[0] + M(n)[1]) / 2 + (i - (all.length - 1) / 2) * gap; });
    });
    var kindOf = function (e) { return M(e.b)[0] >= M(e.a)[1] + 10 ? 'go' : M(e.b)[1] <= M(e.a)[0] - 10 ? 'back' : 'side'; };
    // A・B は道筋を作る向き。行き来する矢印の帰りは、行きの隣に並べて逆向きに描く
    edges.forEach(function (e) {
      e.way = kindOf(e); e.A = e.a; e.B = e.b;
      if (e.way === 'back' && !e.loop && edges.some(function (o) { return o.a === e.b && o.b === e.a; })) { e.way = 'go'; e.A = e.b; e.B = e.a; e.rev = true; }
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
    var far = Math.max.apply(null, nodes.map(function (n) { return C(n) + half(n); }).concat(frames.map(function (f) { return f.loop ? f.box.c1 : -Infinity; }))), backs = 0;
    /** 進む向きに m1〜m2、横の位置 c の線が箱にかかるか */
    function blocked(m1, m2, c, skip) { return nodes.some(function (n) { return skip.indexOf(n) < 0 && M(n)[0] < m2 && M(n)[1] > m1 && Math.abs(C(n) - c) < half(n) + 6; }); }
    function between(n, a, b) { return n !== a && n !== b && C(n) > Math.min(C(a), C(b)) && C(n) < Math.max(C(a), C(b)); }
    function blockedSide(a, b) { return nodes.some(function (n) { return between(n, a, b) && M(n)[0] < Math.min(M(a)[1], M(b)[1]) && M(n)[1] > Math.max(M(a)[0], M(b)[0]); }); }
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
      } else if (e.loop) { // 繰り返しの戻り: 枠の内側を通る。箱の下に別の箱があるときは、箱の脇から出て脇へ入る
        var low = function (n) { return C(n) + Math.min(10, half(n) - 6); };
        pts = (under(a, e.loop) ? [P(M(a)[1], low(a)), P(M(a)[1] + 14, low(a)), P(M(a)[1] + 14, e.lane)] : [P(e.ma, C(a) + half(a)), P(e.ma, e.lane)])
          .concat(under(b, e.loop) ? [P(M(b)[0] - 14, e.lane), P(M(b)[0] - 14, low(b)), P(M(b)[0], low(b))] : [P(e.mb, e.lane), P(e.mb, C(b) + half(b))]);
        seg = [e.mb, e.ma, e.lane];
      } else if (e.way === 'back') {
        var out = far + 20 + (backs++) * 22, ma = (M(a)[0] + M(a)[1]) / 2, mb = (M(b)[0] + M(b)[1]) / 2;
        pts = [P(ma, C(a) + half(a)), P(ma, out), P(mb, out), P(mb, C(b) + half(b))];
        seg = [Math.min(ma, mb), Math.max(ma, mb), out];
      } else if (blockedSide(a, b)) { // 同じ列の離れた箱どうし: 間の箱を避けて、進む側を回る
        var edge = Math.max(m1, M(b)[1]), past = edge + 20;
        nodes.forEach(function (n) { if (between(n, a, b) && M(n)[0] < past && M(n)[1] > edge) past = M(n)[1] + 14; });
        pts = [P(m1, C(a)), P(past, C(a)), P(past, C(b)), P(M(b)[1], C(b))];
        seg = null;
      } else { // 同じ列の箱どうし
        var dn = C(b) > C(a) ? 1 : -1, twin = edges.filter(function (o) { return o.a === b && o.b === a; })[0], mm = (Math.max(M(a)[0], M(b)[0]) + Math.min(M(a)[1], M(b)[1])) / 2 + (twin ? (e.idx < twin.idx ? -11 : 11) : 0);
        pts = [P(mm, C(a) + dn * half(a)), P(mm, C(b) - dn * half(b))];
        seg = null;
      }
      e.d = rounded(e.rev ? pts.slice().reverse() : pts);
      var q = pts.length > 2 ? [pts[1], pts[2]] : pts;
      e.at = seg ? P((seg[0] + seg[1]) / 2, seg[2]) : [(q[0][0] + q[1][0]) / 2, (q[0][1] + q[1][1]) / 2];
      e.seg = seg; e.pts = pts;
      e.flat = seg ? !tb : tb; // 番号とラベルを置く所で、線が横向きか
    });

    // 繰り返しの札: 戻りの線の真ん中に載せる (線の番号とラベルは札の下)。戻りの線がなければ、枠の上の辺に載せる
    frames.filter(function (f) { return f.loop; }).forEach(function (f) {
      var e = f.box.lanes.filter(function (l) { return l.main; }).map(function (l) { return l.e; })[0], p = P(f.box.m0, f.box.c0);
      f.at = e ? e.at.slice() : [p[0] + 14 + f.tag / 2, f.foot ? f.box.m1 : p[1]];
      if (e && e.note) { e.flat = false; e.at = [f.at[0] - e.note / 2 + (e.nos.length ? 9 : -8), f.at[1] + 23]; }
    });
    // ラベルと番号: 区間の真ん中で箱・ほかのラベル・ほかの線に重なるなら、区間に沿ってずらす (どこでも重なるなら、一番ましな所)
    var taken = nodes.map(function (n) { return [n.x - 2, n.y - 2, n.x + n.w + 2, n.y + n.h + 2]; });
    frames.forEach(function (f) { if (f.at) taken.push([f.at[0] - f.tag / 2, f.at[1] - 11, f.at[0] + f.tag / 2, f.at[1] + 11]); });
    function spot(e, at, below) { // ラベルと番号を at に置いたときの外枠 (below: 横向きの線の下側に置く)
      var w = label(e) ? tw(label(e), 12) : 0, no = e.nos.length ? 11 : 0;
      return e.flat ? [at[0] - Math.max(w / 2, no), at[1] - (below ? no || 2 : no ? 25 : 19), at[0] + Math.max(w / 2, no), at[1] + (below ? (no ? 25 : 19) : no || 2)] : [at[0] - (no || 2), at[1] - 9, at[0] + no + 8 + w, at[1] + 9];
    }
    edges.forEach(function (e) {
      if (!e.seg || e.rev || e.tagged || !label(e) && !e.nos.length) return;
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
    var groups = frames.map(function (f) {
      var p = P(f.box.m0, f.box.c0), q = P(f.box.m1, f.box.c1);
      return { g: f.g, f: f, label: f.label, x: p[0], y: p[1], w: q[0] - p[0], h: q[1] - p[1] };
    });
    nodes.forEach(function (n) { var out = n.dot && n.lines.length ? Math.max(0, tw(n.lines.join(' '), 12) - n.w) / 2 : 0; grow(n.x - out, n.y - (n.kids ? 9 : 0), n.x + n.w + (n.kids ? 7 : 0) + out, n.y + n.h + (n.kids ? 4 : n.dot && n.lines.length ? 20 : 0)); });
    groups.forEach(function (g) { grow(g.x, g.y, g.x + g.w, g.y + g.h); if (g.f.at) grow(g.f.at[0] - g.f.tag / 2, g.f.at[1] - 12, g.f.at[0] + g.f.tag / 2, g.f.at[1] + 12); });
    edges.forEach(function (e) {
      var w = label(e) ? tw(label(e), 12) / 2 + 4 : 10;
      if (e.flat) grow(e.at[0] - w, e.at[1] - 26, e.at[0] + w, e.at[1] + (e.rev || e.below ? 26 : 11)); else grow(e.at[0] - 11, e.at[1] - 11, e.at[0] + 18 + w * 2, e.at[1] + 11);
    });
    var pad = 4, W = x2 - x1 + pad * 2, H = y2 - y1 + pad * 2;
    // 収めると文字が小さくなる図は、並べる向きを替えて試し、大きく出せるほうにする。文書は幅だけ、スライドは 1 枚の残り (目安) に収める
    var slide = !!container.closest('.slide'), room = fixed ? 0 : slide ? 1700 : container.clientWidth, fit = room ? Math.min(slide ? 2 : 1, room / W, slide ? 560 / H : 1) : 1;
    if (!opt.turned && !opt.solid && !fixed && fit < (slide ? 1.3 : 0.85)) return flow(container, turn(data), kit, more(opt, { fit: fit, high: H }));
    if (opt.turned && opt.turned !== 'back' && (fit < opt.turned.fit * 1.15 || !slide && H > Math.max(900, opt.turned.high * 1.5))) return flow(container, turn(data), kit, more(opt, 'back'));
    opt.memo.dir = dir;
    if (opt.solid) return solid();
    var svg = s('svg', { class: 'dg-svg', viewBox: [x1 - pad, y1 - pad, W, H].join(' '), preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': opt.name || '図' }, null);
    container.insertBefore(svg, container.firstChild);
    if (!container.closest('.slide')) svg.style.width = Math.ceil(W) + 'px';
    var defs = s('defs', null, svg);
    ['n', 'a'].forEach(function (k) {
      var m = s('marker', { id: uid + k, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' }, defs);
      s('path', { d: 'M0 0.500L8 4L0 7.500z', class: 'dg-arrow-' + k }, m);
    });

    groups.forEach(function (g) {
      var el = s('g', { class: 'dg-group' + (g.g.kind === 'outside' ? ' is-outside' : g.f.loop ? ' is-loop' : '') }, svg);
      s('rect', { x: g.x, y: g.y, width: g.w, height: g.h, rx: 10 }, el);
      if (g.label && !g.f.loop) s('text', { x: g.x + 12, y: g.y + 19, class: 'dg-group-label' }, el).textContent = g.label;
    });
    var edgeLayer = s('g', { class: 'dg-edges' }, svg), nodeLayer = s('g', { class: 'dg-nodes' }, svg);
    edges.forEach(function (e) {
      var g = e.g = s('g', { class: 'dg-edge' + (e.e.style === 'dashed' ? ' is-dashed' : '') + (e.loop ? ' is-back' : ''), 'data-idx': e.e._idx }, edgeLayer);
      e.line = s('path', { class: 'dg-edge-line', d: e.d, 'marker-end': 'url(#' + uid + (e.loop ? 'a' : 'n') + ')', 'marker-start': e.e.both ? 'url(#' + uid + 'n)' : null }, g);
      s('path', { class: 'fl-pulse', d: e.d, pathLength: 100 }, g);
      s('path', { class: 'dg-edge-hit', d: e.d }, g);
      var no = e.nos.join('·'), bw = no ? Math.max(18, tw(no, 11.5) + 11) : 0;
      if (no) {
        s('rect', { class: 'fl-no', x: e.at[0] - bw / 2, y: e.at[1] - 9, width: bw, height: 18, rx: 9 }, g);
        s('text', { class: 'fl-no-text', x: e.at[0], y: e.at[1] + 4 }, g).textContent = no;
      }
      if (label(e)) s('text', { class: 'dg-edge-label', x: e.flat ? e.at[0] : e.at[0] + (no ? bw / 2 + 6 : 8), y: !e.flat ? e.at[1] + 4 : e.rev || e.below ? e.at[1] + (no ? 22 : 16) : e.at[1] - (no ? 13 : 7), 'text-anchor': e.flat ? 'middle' : 'start' }, g).textContent = label(e);
    });
    frames.filter(function (f) { return f.loop; }).forEach(function (f) {
      f.el = kit.Tag(svg, f.at[0], f.at[1], f.tag, f.label);
      svg.insertBefore(f.el.g, nodeLayer);
    });
    nodes.forEach(function (n) {
      var g = n.g = s('g', { class: 'dg-node' + (n.kind ? ' is-' + n.kind : '') + (n.accent ? ' is-accent' : '') + (n.text ? ' has-detail' : '') + (n.kids ? ' has-inside' : '') + (n.out ? ' is-outside' : ''), 'data-id': n.id, tabindex: 0, role: 'button' }, nodeLayer);
      if (n.kids) s('rect', { class: 'fl-behind', x: n.x + 4, y: n.y + 4, width: n.w, height: n.h, rx: 8 }, g); // 重なった箱 = 中に図がある
      if (n.dot) { // 始まりは塗った丸、終わりは二重の丸。名前は下に置く
        var cx = n.x + n.w / 2, cy = n.y + n.h / 2;
        s('circle', { class: 'dg-shape', cx: cx, cy: cy, r: DOT / 2 }, g);
        if (n.kind === 'end') s('circle', { class: 'fl-end', cx: cx, cy: cy, r: DOT / 2 - 5 }, g);
        if (n.lines.length) s('text', { class: 'dg-sub', x: cx, y: n.y + n.h + 15 }, g).textContent = n.lines.join(' ');
        return;
      }
      s('rect', { class: 'dg-shape', x: n.x, y: n.y, width: n.w, height: n.h, rx: n.kind === 'user' ? Math.min(22, n.h / 2) : 8 }, g);
      if (n.kind === 'screen') s('path', { class: 'fl-chrome', d: 'M' + (n.x + 8) + ' ' + n.y + 'h' + (n.w - 16) + 'q8 0 8 8h-' + n.w + 'q0 -8 8 -8z' }, g); // 画面の上の帯
      var tx = n.icon ? n.x + 37 : n.x + n.w / 2;
      if (n.icon) { var ic = s('g', { class: 'fl-icon', transform: 'translate(' + (n.x + 12) + ' ' + (n.y + n.h / 2 - 8) + ')' }, g); ic.innerHTML = ICONS[n.icon]; }
      var t = s('text', { class: 'dg-label' + (n.icon ? ' is-left' : ''), x: tx, y: n.y + 11 + 14 }, g);
      n.lines.forEach(function (l, i) { s('tspan', { x: tx, dy: i ? 18 : 0 }, t).textContent = l; });
      if (n.sub) s('text', { class: 'dg-sub' + (n.icon ? ' is-left' : ''), x: tx, y: n.y + 11 + n.lines.length * 18 + 12 }, g).textContent = n.sub;
      if (n.stated) n.state = s('text', { class: 'fl-state' + (n.icon ? ' is-left' : ''), x: tx, y: n.y + n.h - 10 }, g);
      if (n.kids) {
        var tag = '中に ' + n.kids, gw = tw(tag, 11) + 14;
        s('rect', { class: 'fl-inside', x: n.x + n.w - gw + 6, y: n.y - 9, width: gw, height: 18, rx: 9 }, g);
        s('text', { class: 'fl-inside-text', x: n.x + n.w - gw / 2 + 6, y: n.y + 4 }, g).textContent = tag;
      } else if (n.text) s('circle', { class: 'dg-detail-mark', cx: n.x + n.w - 9, cy: n.y + 9, r: 3 }, g);
    });

    // ---- 説明の並び --------------------------------------------------------------
    var notes, panel, redraw, player, chosen = null, pos = -1;
    return finish();
    function finish() {
      player = kit.Player(container, opt.run, {
        count: items.length, at: function () { return pos; }, text: function (i) { return items[i].text; },
        go: function (i) { if (opt.goto) opt.goto(items[Math.max(0, i)].step); else if (i < 0) show(null); else show(items[i], items[i].edges, items[i].nodes); },
      });
      notes = items.length ? kit.Notes(container, items, function (i) { player.stop(); pickItem(items[i]); }) : null;
      player.list(notes && notes.el);
      panel = kit.Panel(container, function () { show(null); });
      container.addEventListener('click', function (ev) { if (pick(ev)) ev.stopPropagation(); });
      container.addEventListener('keydown', function (ev) { if ((ev.key === 'Enter' || ev.key === ' ') && !ev.target.isContentEditable && pick(ev)) { ev.preventDefault(); ev.stopPropagation(); } });
      if (!opt.solid && window.JhZoom) window.JhZoom(svg, container, { grow: true });
      show(null);
      return { step: step, print: function (on) { if (on) show(null); paint(on || kit.isPrint ? data._last : data._first); }, reset: function () { if (chosen == null) return false; player.stop(); show(null); return true; } };
    }

    /** 立体で描く。並べ方は平らな図と同じ (列と行の順番を格子にする) */
    function solid() {
      var stage = h('div', 'fl-solid', container), order = function (key) { return nodes.map(key).sort(function (a, b) { return a - b; }).filter(function (v, i, l) { return !i || v - l[i - 1] > 8; }); };
      var mx = function (n) { return n.x + n.w / 2; }, my = function (n) { return n.y + n.h / 2; }, xs = order(mx), ys = order(my), tall = Math.max.apply(null, nodes.map(function (n) { return n.h; })) + CROSS;
      var near = function (list, v) { return list.filter(function (q) { return q < v - 8; }).length; };
      nodes.forEach(function (n) {
        var g = groups.filter(function (q) { return q.g.nodes.indexOf(n.id) >= 0; })[0];
        n.g = marks();
        // 横は列の順番。縦は実際の位置の比 (行の半分ずれた箱を、別の行にしない)
        n.raw = { at: n.at || [near(xs, mx(n)), tb ? near(ys, my(n)) : (my(n) - ys[0]) / tall], label: n.lines.join(' '), main: n.accent, group: g ? groups.indexOf(g) : null };
      });
      edges.forEach(function (e) { e.g = marks(); e.line = marks(); });
      var view = window.JhIso.map(stage, {
        nodes: nodes, edges: edges, groups: groups.map(function (g, i) { return { id: i, label: g.label, outside: g.g.kind === 'outside' }; }),
        focused: function () { return chosen != null; },
        pick: function (n) { if (kit.editing()) return; if (n) pickNode(n); else if (chosen != null) show(null); },
      });
      redraw = view.draw;
      return finish();
    }

    /** 箱の状態を描く (states: 箱の id → { state, tone }) */
    function paint(states) {
      nodes.forEach(function (n) {
        if (!n.state) return;
        var q = states && states[n.id] || {}, g = n.g;
        n.state.textContent = q.state || '';
        ['wait', 'active', 'done', 'error'].forEach(function (k) { g.classList.toggle('tone-' + k, !!q.state && (q.tone || 'wait') === k); });
      });
    }

    // ---- 目立たせる ---------------------------------------------------------------
    function show(what, on, ids) {
      chosen = what;
      panel.hide();
      var any = what != null, i = items.indexOf(what);
      if (i >= 0 || !any) { // 箱や線を押しただけなら、状態はそのまま
        pos = i;
        paint(any ? what.states : kit.isPrint ? data._last : data._first);
        frames.forEach(function (f) { if (f.el) f.el.set(any && what.round && loopOf(what) === f ? what.round : ''); });
      }
      container.classList.toggle('has-focus', any);
      edges.forEach(function (e) {
        var hot = any ? on.indexOf(e) >= 0 : false;
        e.g.classList.toggle('is-focus', hot);
        e.g.classList.toggle('is-flowing', hot);
        e.line.setAttribute('marker-end', 'url(#' + uid + (hot || e.loop ? 'a' : 'n') + ')');
        if (e.e.both) e.line.setAttribute('marker-start', 'url(#' + uid + (hot ? 'a' : 'n') + ')');
      });
      nodes.forEach(function (n) { n.g.classList.toggle('is-focus', any && (ids.indexOf(n.id) >= 0 || on.some(function (e) { return e.a === n || e.b === n; }))); });
      if (notes) notes.mark(i);
      player.sync();
      if (redraw) redraw();
    }
    function pickItem(it) { if (chosen === it) show(null); else show(it, it.edges, it.nodes); }
    function pickNode(n) {
      player.stop();
      if (opt.enter && (n.kids || n.out)) { opt.enter(n.id); return; }
      if (chosen === n) { show(null); return; }
      show(n, edges.filter(function (e) { return e.a === n || e.b === n; }), [n.id]);
      if (n.text) panel.show(n.lines.join(' '), n.text);
    }
    function pick(ev) {
      if (kit.editing() || ev.target.closest('.fl-list, .fl-solid')) return false; // 説明の並びと立体図は、自分で受け取る
      var ng = ev.target.closest('.dg-node'), eg = ev.target.closest('.dg-edge');
      if (ng) pickNode(byId[ng.getAttribute('data-id')]);
      else if (eg) {
        player.stop();
        var e = edges.filter(function (x) { return x.g === eg; })[0], it = items.filter(function (x) { return x.edges.indexOf(e) >= 0; })[0];
        if (it) pickItem(it); else if (chosen === e) show(null); else show(e, [e], []);
      } else if (chosen != null && !ev.target.closest('.dg-panel, .fl-player')) { player.stop(); show(null); }
      else return false;
      return true;
    }
    /** steps の i 番目 (もとの番号) の説明と線を目立たせる */
    function step(i) { var it = items.filter(function (x) { return x.step === i; })[0]; if (it) show(it, it.edges, it.nodes); else show(null); }
  }

  /** 図の入れ物。階層ごとに、そこから見える箱と線にまとめて flow で描く (中に図がなければ 1 階層だけ) */
  function diagram(container, data) {
    var kit = window.JhFigures.kit, h = kit.h, info = { '': { kids: [], box: data, parent: null } }, edges = [], slide = !!container.closest('.slide');
    var solid = container.getAttribute('data-view') === '3d' && !!window.JhIso;
    var cap = container.closest('figure'), name3 = cap && (cap.querySelector('figcaption') || {}).textContent;
    (function read(box, parent) {
      box.nodes.forEach(function (n) {
        var id = String(n.id), inner = n.children && n.children.nodes && n.children.nodes.length ? n.children : null;
        info[id] = { raw: n, parent: parent, kids: [], box: inner };
        info[parent].kids.push(id);
        if (inner) read(inner, id);
      });
      (box.edges || []).forEach(function (e, i) { edges.push({ raw: e, from: String(e.from), to: String(e.to), idx: parent === '' ? i : null }); });
    })(data, '');
    edges = edges.filter(function (e) { return info[e.from] && info[e.to]; });
    // 説明する流れ。steps だけなら 1 つ (選ぶボタンは出さない)
    var flows = data.flows ? data.flows.map(function (f, i) { return { label: f.label, steps: f.steps, path: 'flows.' + i + '.steps.' }; }) : [{ steps: data.steps || [], path: 'steps.' }], now = 0;

    // 箱の状態。初めの状態に、説明ごとの変化 (set) を順に重ねる。流れごとに初めから数える
    var first = {}, everState = {};
    Object.keys(info).forEach(function (id) { var r = info[id].raw; if (r && r.state) { first[id] = { state: r.state, tone: r.tone || 'wait' }; everState[id] = [r.state]; } });
    function label(id) { return String(info[id].raw.label == null ? id : info[id].raw.label).replace(/\n/g, ' '); }
    flows.forEach(function (f) {
      var cur = first;
      f.states = [];
      f.changes = f.steps.map(function (st) {
        var next = Object.assign({}, cur), list = [];
        Object.keys(st.set || {}).forEach(function (id) {
          if (!info[id]) return;
          var to = { state: st.set[id].state, tone: st.set[id].tone || 'wait' };
          list.push({ name: label(id), from: cur[id] ? cur[id].state : '', to: to.state, tone: to.tone });
          next[id] = to;
          (everState[id] = everState[id] || []).push(to.state);
        });
        f.states.push(cur = next);
        return list;
      });
    });
    var run = {}, printing = false; // 再生中かどうか、印刷しているところか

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
          from: g.from, to: g.to, label: names.length > 2 ? names[0] + ' ほか' : names.join('・'), both: one ? one.raw.both : undefined,
          style: g.list.every(function (e) { return e.raw.style === 'dashed'; }) ? 'dashed' : undefined, _idx: one ? one.idx : null,
        };
      });
      var steps = flows[now].steps.map(function (st, i) {
        var t = kit.targets(st.on), all = t.nodes.concat([].concat.apply([], t.edges));
        if (p !== '' && !all.some(function (id) { return inside(id, p); })) return null; // 中の図では、中の話だけを並べる
        var on = t.nodes.map(function (id) { return shown(id, p); }).concat(t.edges.map(function (q) {
          var a = shown(q[0], p), b = shown(q[1], p);
          return a && b && a !== b ? a + '->' + b : a === b ? a : a || b; // 同じ箱の中の線は、その箱を指す
        }));
        return { text: st.text, round: st.round, _states: flows[now].states[i], _changes: flows[now].changes[i], _step: i, _field: flows[now].path + i + '.text', on: on.filter(function (x, j) { return x && on.indexOf(x) === j; }) };
      }).filter(Boolean);
      return {
        direction: (memo[p] = memo[p] || {}).dir || box.direction || data.direction, groups: box.groups, edges: lines, steps: steps, _first: first, _last: flows[now].states[flows[now].states.length - 1] || first,
        nodes: ids.map(function (id) {
          var n = info[id].raw, o = {};
          ['id', 'label', 'sub', 'text', 'kind', 'icon', 'accent'].forEach(function (k) { o[k] = n[k]; });
          if (!Object.keys(out).length) o.at = n.at; // 外の箱が加わる階層は、自動で並べる
          o._out = !!out[id];
          o._states = everState[id];
          o._kids = out[id] ? 0 : info[id].kids.length;
          return o;
        }),
      };
    }

    container.classList.add('dg', 'is-flowlist', 'is-nested');
    var memo = {}, picks = flows.length > 1 || flows[0].label ? h('div', 'fl-picks', container) : null;
    var crumbs = h('nav', 'fl-crumbs', container), cur = null, view = null, stage = null;
    var choices = picks ? flows.map(function (f, i) {
      var b = h('button', null, picks, f.label);
      b.type = 'button';
      b.addEventListener('click', function (ev) { ev.stopPropagation(); if (!kit.editing()) choose(i); });
      return b;
    }) : [];
    if (picks && flows.length > 1) { // 紙では選べないので、ほかの流れの説明も全部出す
      var paper = h('div', 'fl-paper', container);
      flows.slice(1).forEach(function (f) { h('b', null, paper, f.label); var ol = h('ol', null, paper); f.steps.forEach(function (st) { var li = h('li', null, ol, st.text), list = f.changes[f.steps.indexOf(st)]; if (list.length) kit.changes(li, list); }); });
    }
    function choose(i) { run.on = false; clearTimeout(run.timer); now = i; open(cur || '', true); }
    crumbs.setAttribute('aria-label', '図の階層');
    function name(id) { return id === '' ? '全体' : String(info[id].raw.label == null ? id : info[id].raw.label).replace(/\n/g, ' '); }
    var drawnAt = 0; // 並べ方を決めたときの幅
    function open(p, again, fresh) {
      if (p === cur && !again) return;
      if (fresh) memo = {};
      cur = p;
      if (stage) stage.remove();
      stage = h('div', 'fl-level', null);
      container.insertBefore(stage, crumbs.nextSibling);
      choices.forEach(function (b, i) { b.setAttribute('aria-pressed', String(i === now)); });
      drawnAt = container.clientWidth;
      var found = !!(memo[p] && memo[p].dir);
      view = flow(stage, level(p), kit, { name: name3, solid: solid, run: run, goto: slide && !kit.isPrint ? function (i) { if (jump) jump(i); } : null, memo: memo[p] = memo[p] || {}, turned: found ? 'back' : undefined, enter: function (id) { open(info[id].kids.length && inside(id, cur) ? id : info[id].parent); } });
      if (printing) view.print(true); // 紙の幅に合わせて描き直したとき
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
      var about = p !== '' && info[p].raw.text;
      if (about) h('span', 'fl-about', crumbs, about);
    }
    open('');
    // 描いたときに見えていなかった図 (タブ・折りたたみの中など) と、幅が大きく変わった図は、並べ直す
    if (typeof ResizeObserver !== 'undefined' && !container.closest('.slide')) {
      new ResizeObserver(function () {
        var w = container.clientWidth;
        if (!w || Math.abs(w - drawnAt) < drawnAt * 0.2 || container.querySelector('.is-zoomed')) return;
        open(cur, true, true);
      }).observe(container);
    }

    // スライド: → キーで 1 つずつ説明する。話が中の図に入ったら、その図に替える
    var all = [], jump = null;
    flows.forEach(function (f, i) { f.steps.forEach(function (_, k) { all.push([i, k]); }); });
    if (slide && all.length > 1 && !kit.isPrint) {
      var at = kit.addStepMarkers(container, all.length - 1);
      jump = function (i) { kit.slideBy(all.findIndex(function (q) { return q[0] === now && q[1] === i; }) - at()); };
      var apply = function () {
        var q = all[at()], t = kit.targets(flows[q[0]].steps[q[1]].on), ids = t.nodes.concat([].concat.apply([], t.edges)).filter(function (id) { return info[id]; });
        // 指しているものを全部含む、一番内側の図
        var home = ids.length ? chain(info[ids[0]].parent).filter(function (p) { return ids.every(function (id) { return chain(info[id].parent).indexOf(p) >= 0; }); })[0] : '';
        var other = now !== q[0];
        now = q[0];
        open(home, other);
        view.step(q[1]);
      };
      kit.onSlideState(container, apply, function () { run.on = false; clearTimeout(run.timer); now = 0; open('', true); });
      apply();
    }
    // 紙では動かないので、最後の状態で出す
    window.addEventListener('beforeprint', function () { run.on = false; clearTimeout(run.timer); printing = true; view.print(true); });
    window.addEventListener('afterprint', function () { printing = false; view.print(false); });
    kit.instances.push({
      container: container,
      reset: function () { return view.reset(); },
      back: function () { if (cur === '') return false; open(info[cur].parent); return true; },
    });
  }

  window.JhFigures = window.JhFigures || {};
  window.JhFigures.diagram = diagram;
})();
