/*!
 * 図の部品の共通の道具 (依存なし)。window.JhFigures.kit に置き、charts.js・diagram-flow.js・diagram-records.js・swimlane.js・diagrams.js が使う
 *   s・h          SVG・HTML の要素を作る
 *   Panel         箱を押したときに出す説明の枠
 *   Notes         図の下に並べる、番号付きの説明 (steps の text)。どの図でも同じ形
 *   Player        図の下の再生バー (前へ・再生・次へ・位置)。説明を順に送る
 *   Tag           繰り返し (loop) の条件を書く札
 *   autoLayout    矢印の向きに沿った自動の並べ方
 *   addStepMarkers・onSlideState  スライドの → キーとの連動
 * 資料に書かれた文字は、いつも文字として入れる (HTML にしない)
 */
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var Deck = window.Deck;
  var IS_PRINT = !!(Deck && Deck.mode === 'print');
  var IN_DOC = !!(document.body && document.body.classList.contains('jh-doc'));
  var instances = []; // Esc・Backspace で戻せる図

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
  function fmt(n) {
    if (typeof n !== 'number' || !isFinite(n)) return String(n);
    var p = String(Math.round(n * 100) / 100).split('.');
    p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return p.join('.');
  }
  /** 文字幅の見積もり (全角 = 1 文字分、半角 = 0.6 文字分)。フォント読み込み前でも同じ結果になるように計算で求める */
  function textWidth(str, fs) {
    var w = 0;
    for (var i = 0; i < String(str).length; i++) w += String(str).charCodeAt(i) > 255 ? fs : fs * 0.6;
    return w;
  }
  function readData(container) {
    var script = container.querySelector(':scope > script[type="application/json"]');
    if (!script) return null;
    try {
      return JSON.parse(script.textContent);
    } catch (e) {
      console.error('[diagram] JSON を読めません: ' + e.message);
      h('div', 'dg-error', container, '図のデータ (JSON) を読めません: ' + e.message);
      return null;
    }
  }
  function track(promise) { if (Deck && Deck.track) Deck.track(promise); return promise; }
  /** 資料の文字を直しているあいだは、図の操作を止める */
  function editing() { return !!document.querySelector('[data-jh-host-editing], [data-jh-editing]'); }

  /**
   * 部品のステップ用の目印。エンジンはこれを .step として数え、→ キーで visible を付ける。
   * 文書 (body.jh-doc) には → キーのステップがないので、最初から最後の段まで見せる
   */
  function addStepMarkers(container, count) {
    var markers = [];
    for (var i = 0; i < count; i++) markers.push(h('i', 'step dg-step' + (IN_DOC ? ' visible' : ''), container));
    return function current() {
      var n = 0;
      markers.forEach(function (m) { if (m.classList.contains('visible')) n++; });
      return n;
    };
  }


  /** スライドのステップ変化 (入ったとき・戻ったときを含む) と離脱を購読する */
  function onSlideState(container, onStep, onLeave) {
    var slide = container.closest('section.slide');
    if (!slide) return;
    slide.addEventListener('deck:step', function () { onStep(); });
    slide.addEventListener('deck:leave', function () { if (onLeave) onLeave(); });
  }

  /** 箱を押したときに出す説明の枠 */
  function Panel(container, onClose) {
    var el = h('div', 'dg-panel', container);
    el.hidden = true;
    var close = h('button', 'dg-panel-close', el, '×');
    close.type = 'button';
    close.setAttribute('aria-label', '閉じる');
    close.addEventListener('click', function (ev) { ev.stopPropagation(); onClose(); });
    var title = h('div', 'dg-panel-title', el);
    var body = h('div', 'dg-panel-body', el);
    el.addEventListener('click', function (ev) { ev.stopPropagation(); });
    return {
      el: el,
      show: function (t, text) { title.textContent = t || ''; body.textContent = text || ''; el.hidden = false; },
      hide: function () { el.hidden = true; },
    };
  }

  /** エディタの中では、図に添えた文をその場で直せるようにする (ブラウザだけのときは、図のデータを直せないので付けない) */
  function editable(el, container, field) {
    var owner = window.top !== window && container.closest('[data-jh-id]');
    if (owner && field) { el.setAttribute('data-jh-id', owner.getAttribute('data-jh-id')); el.setAttribute('data-jh-field', field); }
  }

  /**
   * 図の下に並べる、番号付きの説明。items: [{ text, field, no (省くと並びの順) }]。押すと pick(番号 0〜)。
   * @returns {{ el, mark(i) }} mark: i 番目を選んだ見た目にする (null で全部外す)
   */
  function Notes(container, items, pick) {
    var list = h('ol', 'fl-list' + (items.length < 4 || items.some(function (it) { return it.text.length > 34; }) ? ' is-one' : ''), container);
    var rows = items.map(function (it, i) {
      var li = h('li', null, list);
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      h('span', 'fl-list-no', li, it.no || i + 1);
      editable(h('span', null, li, it.text), container, it.field);
      if (it.changes && it.changes.length) changes(li, it.changes);
      function go(ev) { if (editing()) return; ev.stopPropagation(); ev.preventDefault(); pick(i); }
      li.addEventListener('click', go);
      li.addEventListener('keydown', function (ev) { if ((ev.key === 'Enter' || ev.key === ' ') && !ev.target.isContentEditable) go(ev); });
      return li;
    });
    return { el: list, mark: function (at) { rows.forEach(function (li, i) { li.classList.toggle('is-on', i === at); li.setAttribute('aria-pressed', String(i === at)); }); } };
  }

  /** 紙に出す、状態の変化 (注文: 受付済 → 確定)。画面では図の中で見せるので隠す */
  function changes(parent, list) {
    var box = h('span', 'fl-changes', parent);
    list.forEach(function (c) { var el = h('span', 'is-' + c.tone, box, c.name + ': ' + (c.from ? c.from + ' → ' : '')); h('b', null, el, c.to); });
  }

  /** 繰り返しの札 (中心 x・y、幅 w)。set(回数) で「2/3」などを添える */
  function Tag(parent, x, y, w, label) {
    var g = s('g', { class: 'dg-loop-tag' }, parent);
    s('rect', { x: x - w / 2, y: y - 11, width: w, height: 22, rx: 11 }, g);
    var text = s('text', { x: x, y: y + 4.5 }, g);
    text.textContent = label;
    return { g: g, set: function (round) { text.textContent = round ? label + '  ' + round : label; } };
  }

  var ICON = { prev: 'M3 2h2v12H3zM14 2v12L6 8z', next: 'M11 2h2v12h-2zM2 2v12l8-6z', play: 'M4 2v12l10-6z', pause: 'M3 2h4v12H3zM9 2h4v12H9z' };
  /**
   * 再生バー。説明が 2 つ以上ある図に付ける。自分からは動き出さない
   * run: 再生中かどうか。図を描き直しても続くように、図ごとに 1 つ持って渡す ({} で始める)
   * opt: { count, at() 今の番号 (なければ -1), go(i) 移る (-1 は始める前), text(i) 説明 (読む時間を決める), first 戻れる最初の番号 (省くと -1) }
   * @returns {{ sync(), stop(), list(el) }} sync: 今の番号が変わったとき、stop: ほかの操作をしたとき。
   *   list: 説明の並び (Notes) を渡すと、今の番号の説明だけを見せる。「一覧」で全部にできる。印刷では全部出す
   */
  function Player(container, run, opt) {
    if (IS_PRINT || opt.count < 2) return { sync: function () {}, stop: function () {}, list: function () {} };
    var bar = h('div', 'fl-player', container), last = opt.count - 1;
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '順に再生');
    function icon(b, name, label) { b.textContent = ''; s('path', { d: ICON[name] }, s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, b)); b.title = label; b.setAttribute('aria-label', label); }
    function button(parent, cls, act) {
      var b = h('button', cls, parent);
      b.type = 'button';
      b.addEventListener('click', function (ev) { ev.stopPropagation(); if (!editing()) act(); });
      b.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') ev.stopPropagation(); }); // スライドの「次へ」にしない
      return b;
    }
    var prev = button(bar, '', function () { stop(); move(opt.at() - 1); }), play = button(bar, 'fl-play', toggle), next = button(bar, '', function () { stop(); move(opt.at() + 1); });
    icon(prev, 'prev', '前へ'); icon(next, 'next', '次へ');
    var track = h('div', 'fl-track', bar), ticks = [];
    for (var i = 0; i < opt.count; i++) (function (n) { var b = button(track, '', function () { stop(); move(n); }); b.setAttribute('aria-label', (n + 1) + ' 番目へ'); ticks.push(b); })(i);
    var num = h('span', 'fl-count', bar), notes = null, all = null;
    var first = opt.first || 0; first = opt.first == null ? -1 : first;
    function move(n) { opt.go(Math.max(first, Math.min(last, n))); sync(); }
    function stop() { run.on = false; clearTimeout(run.timer); sync(); }
    function toggle() {
      if (run.on) { stop(); return; }
      run.on = true;
      move(opt.at() >= last ? 0 : opt.at() + 1);
      run.wait(); // 移った先で図が描き直されていれば、新しいほうのバーが待つ
    }
    function wait() {
      clearTimeout(run.timer);
      if (opt.at() >= last) { stop(); return; }
      run.timer = setTimeout(function () {
        if (!run.on) return;
        if (!run.step || !run.step()) run.on = false; // 図が描き直されていれば、新しいほうのバーが進める
      }, Math.max(2000, Math.min(6000, 1200 + String(opt.text(Math.max(0, opt.at())) || '').length * 60)));
    }
    run.step = function () {
      if (!bar.isConnected) return false;
      if (editing()) { stop(); return true; }
      move(opt.at() + 1);
      run.wait();
      return true;
    };
    run.wait = wait;
    function sync() {
      var n = opt.at();
      icon(play, run.on ? 'pause' : 'play', run.on ? '一時停止' : '再生');
      prev.disabled = n < (container.closest('.slide') ? 1 : first + 1);
      next.disabled = n >= last;
      ticks.forEach(function (b, k) { b.classList.toggle('is-past', k <= n); if (k === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
      num.textContent = (n + 1) + ' / ' + opt.count;
      if (notes) {
        notes.classList.toggle('is-single', !run.all);
        notes.classList.toggle('is-before', n < 0);
        all.setAttribute('aria-pressed', String(!!run.all));
      }
    }
    sync();
    return {
      sync: sync, stop: stop,
      list: function (el) {
        if (!el) return;
        notes = el;
        notes.setAttribute('data-hint', '再生するか、線を押すと、その番号の説明が出ます');
        all = button(bar, 'fl-all', function () { run.all = !run.all; sync(); });
        all.textContent = '一覧';
        all.title = '説明を全部並べる';
        sync();
      },
    };
  }

  /** スライドの段を、今の段から by だけ動かす (再生バーと → キーで、同じ段を使う) */
  function slideBy(by) { if (by && Deck && Deck.goto) Deck.goto(Deck.index, Math.max(0, Deck.step + by)); }

  /** steps の on を読む: 「a->b」は線、ほかは箱 */
  function targets(on) {
    var out = { edges: [], nodes: [] };
    [].concat(on == null ? [] : on).forEach(function (ref) {
      var m = /^(.+?)\s*->\s*(.+)$/.exec(String(ref));
      if (m) out.edges.push([m[1], m[2]]); else out.nodes.push(String(ref));
    });
    return out;
  }

  // ------------------------------------------------------------------
  // 自動配置 (階層型): 矢印の向きに沿って列 (LR) / 行 (TB) に並べる
  // ------------------------------------------------------------------
  function autoLayout(nodes, edges, dir, gapMain, gapCross) {
    var byId = {};
    nodes.forEach(function (n) { byId[n.id] = n; n._rank = 0; });
    var es = edges.filter(function (e) { return byId[e.from] && byId[e.to] && e.from !== e.to; });
    for (var iter = 0; iter < nodes.length; iter++) {
      var changed = false;
      es.forEach(function (e) {
        var r = byId[e.from]._rank + 1;
        if (byId[e.to]._rank < r && r < nodes.length) { byId[e.to]._rank = r; changed = true; }
      });
      if (!changed) break;
    }
    // 入ってくる矢印のないノードは、つながる先のすぐ手前の列に寄せる (線が他のノードの裏を通らないように)
    nodes.forEach(function (n) {
      if (es.some(function (e) { return e.to === n.id; })) return;
      var next = es.filter(function (e) { return e.from === n.id; }).map(function (e) { return byId[e.to]._rank; });
      if (next.length) n._rank = Math.max(0, Math.min.apply(null, next) - 1);
    });
    var ranks = [];
    nodes.forEach(function (n) { (ranks[n._rank] = ranks[n._rank] || []).push(n); });
    var split = []; // 列ごとの折り返しの数 (1 = 折り返さない)
    // 同じ列の中で直接つながる箱どうし (行き来する関係など) の間は広げる (矢印・本数の丸・ラベルの置き場所を作る)
    var linked = {};
    es.forEach(function (e) { linked[e.from + '|' + e.to] = linked[e.to + '|' + e.from] = true; });
    var gapAfter = function (a, b) { return b && linked[a.id + '|' + b.id] && a._rank === b._rank ? gapCross * 2.4 : gapCross; };
    function place() {
      var main = 0;
      ranks.forEach(function (rank, ri) {
        if (!rank) return;
        var k = split[ri] || 1;
        var cols = [];
        for (var c = 0; c < k; c++) cols.push(rank.filter(function (n, j) { return j % k === c; })); // 上から順に、列をまたいでジグザグに並べる
        var step = k > 1 ? rank.reduce(function (t, n) { return t + (dir === 'TB' ? n.w : n.h) + gapCross; }, 0) / rank.length / k : 0;
        cols.forEach(function (col, c) {
          var size = 0, cross = 0;
          col.forEach(function (n, j) { size = Math.max(size, dir === 'TB' ? n.h : n.w); cross += (dir === 'TB' ? n.w : n.h) + (j < col.length - 1 ? gapAfter(n, col[j + 1]) : 0); });
          // 折り返した列は少しずつずらす (奥の列へ向かう矢印が、手前の列の箱の間を通れるように)
          var pos = -cross / 2 + (c - (k - 1) / 2) * step;
          col.forEach(function (n, j) {
            if (n._fixed) return;
            if (dir === 'TB') { n.x = pos; n.y = main + (size - n.h) / 2; pos += n.w + gapAfter(n, col[j + 1]); }
            else { n.x = main + (size - n.w) / 2; n.y = pos; pos += n.h + gapAfter(n, col[j + 1]); }
          });
          main += size + (c < k - 1 ? gapCross + 30 : gapMain);
        });
      });
    }
    place();
    reduceCrossings(ranks, es, byId, dir, place);
    wrapRanks(ranks, split, nodes, dir, place);
  }

  /**
   * 縦 (TB なら横) に長すぎる列を、隣り合う複数の列に折り返す。1 つの箱に多くの箱がつながる形 (親テーブルと多くの子テーブルなど) が、
   * 細長い 1 列になって画面に合わせると小さくなるのを防ぐ。図全体の縦横比 (列の方向の長さ / 並びの方向の長さ) が LR で 1.0 (TB で 2.5) に収まるまで、
   * 一番長い列を 1 つずつ折り返す。6 個未満の列は折り返さない (小さな図の見た目は変えない)
   */
  function wrapRanks(ranks, split, nodes, dir, place) {
    if (nodes.some(function (n) { return n._fixed; })) return;
    var ratio = dir === 'TB' ? 2.5 : 1.0, MIN = 6;
    var cross = function (n) { return dir === 'TB' ? [n.x, n.x + n.w] : [n.y, n.y + n.h]; };
    for (var iter = 0; iter < 60; iter++) {
      var b = bounds(nodes), M = dir === 'TB' ? b[3] : b[2], C = dir === 'TB' ? b[2] : b[3];
      if (C <= ratio * M) return;
      var pick = -1, longest = 0;
      ranks.forEach(function (rank, ri) {
        if (!rank || rank.length < MIN) return;
        var k = split[ri] || 1;
        if (Math.ceil(rank.length / (k + 1)) >= Math.ceil(rank.length / k)) return; // 折り返しても短くならない
        var lo = Infinity, hi = -Infinity;
        rank.forEach(function (n) { var r = cross(n); lo = Math.min(lo, r[0]); hi = Math.max(hi, r[1]); });
        if (hi - lo > longest) { longest = hi - lo; pick = ri; }
      });
      if (pick < 0 || longest < C * 0.6) return; // 図の長さを決めているのが折り返せる列でなければ、それ以上は変えない
      split[pick] = (split[pick] || 1) + 1;
      place();
    }
  }

  /**
   * 矢印の交差を減らす: 各列のノードを、つながる相手の位置の平均 (重心) の順に並べ替えることを数回繰り返し、
   * 交差が一番少なかった並びを使う。元の並び (書いた順) より減らないときは元のまま (小さな図の見た目を変えない)
   */
  function reduceCrossings(ranks, es, byId, dir, place) {
    if (es.length < 3 || ranks.some(function (r) { return r && r.some(function (n) { return n._fixed; }); })) return;
    var c = function (n) { return dir === 'TB' ? n.x + n.w / 2 : n.y + n.h / 2; };
    var m = function (n) { return dir === 'TB' ? n.y + n.h / 2 : n.x + n.w / 2; };
    function crossings() {
      var segs = es.map(function (e) { var a = byId[e.from], b = byId[e.to]; return [a, b, m(a), c(a), m(b), c(b)]; });
      var count = 0;
      for (var i = 0; i < segs.length; i++) {
        for (var j = i + 1; j < segs.length; j++) {
          var A = segs[i], B = segs[j];
          if (A[0] === B[0] || A[0] === B[1] || A[1] === B[0] || A[1] === B[1]) continue;
          if (segCross(A[2], A[3], A[4], A[5], B[2], B[3], B[4], B[5])) count++;
        }
      }
      return count;
    }
    var neighbors = {};
    es.forEach(function (e) {
      (neighbors[e.from] = neighbors[e.from] || []).push(byId[e.to]);
      (neighbors[e.to] = neighbors[e.to] || []).push(byId[e.from]);
    });
    var snapshot = function () { return ranks.map(function (r) { return r ? r.slice() : r; }); };
    var best = snapshot(), bestCount = crossings();
    for (var iter = 0; iter < 8 && bestCount > 0; iter++) {
      var order = ranks.map(function (r, i) { return i; });
      if (iter % 2) order.reverse();
      order.forEach(function (i) {
        var rank = ranks[i];
        if (!rank || rank.length < 2) return;
        var key = {};
        rank.forEach(function (n, k) {
          var ns = neighbors[n.id] || [];
          key[n.id] = ns.length ? ns.reduce(function (t, x) { return t + c(x); }, 0) / ns.length : c(n);
          key[n.id] += k * 1e-6; // 同じ値なら今の順
        });
        rank.sort(function (a, b) { return key[a.id] - key[b.id]; });
        place();
      });
      var now = crossings();
      if (now < bestCount) { bestCount = now; best = snapshot(); }
    }
    best.forEach(function (r, i) { ranks[i] = r; });
    place();
  }
  /** 線分 (x1,y1)-(x2,y2) と (x3,y3)-(x4,y4) が交わるか (端の接触は含めない) */
  function segCross(x1, y1, x2, y2, x3, y3, x4, y4) {
    function side(ax, ay, bx, by, cx, cy) { var v = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); return v > 1e-9 ? 1 : v < -1e-9 ? -1 : 0; }
    var d1 = side(x3, y3, x4, y4, x1, y1), d2 = side(x3, y3, x4, y4, x2, y2), d3 = side(x1, y1, x2, y2, x3, y3), d4 = side(x1, y1, x2, y2, x4, y4);
    return d1 * d2 < 0 && d3 * d4 < 0;
  }

  function bounds(items) {
    var x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    items.forEach(function (n) { x1 = Math.min(x1, n.x); y1 = Math.min(y1, n.y); x2 = Math.max(x2, n.x + n.w); y2 = Math.max(y2, n.y + n.h); });
    return [x1, y1, x2 - x1, y2 - y1];
  }


  window.JhFigures = window.JhFigures || {};
  window.JhFigures.kit = {
    s: s, h: h, fmt: fmt, textWidth: textWidth, isPrint: IS_PRINT, inDoc: IN_DOC, readData: readData, track: track, editing: editing, instances: instances,
    addStepMarkers: addStepMarkers, onSlideState: onSlideState, Panel: Panel, Notes: Notes, Player: Player, Tag: Tag, changes: changes, slideBy: slideBy, editable: editable, targets: targets, autoLayout: autoLayout, bounds: bounds,
  };

  // Esc: 表示中のスライドで選んでいる図があれば、先に選択を外す (エンジンの一覧表示より優先)
  // Backspace: 中の図に入っていれば、1 つ外へ戻る (エンジンの「前へ」より優先)
  window.addEventListener('keydown', function (ev) {
    if ((ev.key !== 'Escape' && ev.key !== 'Backspace') || ev.target.isContentEditable) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) return;
    var active = document.querySelector('.slide.active');
    if (!active) return;
    var handled = false;
    instances.forEach(function (it) {
      if (!active.contains(it.container)) return;
      if (ev.key === 'Escape' ? it.reset && it.reset() : it.back && it.back()) handled = true;
    });
    if (handled) { ev.preventDefault(); ev.stopImmediatePropagation(); }
  }, true);
})();
