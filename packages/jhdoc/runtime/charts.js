/*!
 * グラフ (.chart) の描画。diagrams.js が window.JhFigures.chart(container, data, kit) を呼ぶ
 *   - 棒は細く、目盛りと線は薄く。値は数が少ないときだけ直接書き、あとはマウスを乗せると出る
 *   - 文書では 1 単位 = 1px で描き、高さは種類と項目の数で決める。スライドでは領域いっぱいに、SLIDE_K 倍の大きさで描く
 *   - 目立たせる項目か系列 (highlight) があれば、そこだけに主な色を付け、残りは灰色にする。文字も、目立たせる所だけを濃くする
 *   - なければ、系列が 1 つなら 1 色、2 つ以上ならテーマの色 (accent・accent-2・accent-3 …) を順に使う。色だけに頼らない (凡例・名前を添える)
 */
(function () {
  'use strict';
  var COLORS = ['var(--accent)', 'var(--accent-2)', 'var(--accent-3)', 'color-mix(in srgb, var(--accent) 45%, var(--accent-2))', 'color-mix(in srgb, var(--danger) 75%, var(--accent))', 'var(--muted)'];
  var REST = ['color-mix(in srgb, var(--muted) 42%, var(--bg))', 'color-mix(in srgb, var(--muted) 28%, var(--bg))', 'color-mix(in srgb, var(--muted) 58%, var(--bg))']; // 目立たせない所
  var SLIDE_K = 2.1; // スライド (1920 幅) での拡大率
  var DAY = 864e5;

  function niceStep(max, count) {
    if (!(max > 0)) return 1;
    var raw = max / count, p = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }
  function max(list) { return Math.max.apply(null, list); }
  function min(list) { return Math.min.apply(null, list); }
  function pathOf(p) { return p.map(function (q, i) { return (i ? 'L' : 'M') + q[0] + ' ' + q[1]; }).join(''); }

  /** 塗りの上の文字: 塗りの明るさで白か黒を選ぶ */
  var canvas = null;
  function inkOn(el) {
    canvas = canvas || document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!canvas) return '';
    canvas.fillStyle = '#fff'; canvas.fillRect(0, 0, 1, 1);
    canvas.fillStyle = getComputedStyle(el).fill; canvas.fillRect(0, 0, 1, 1);
    var p = canvas.getImageData(0, 0, 1, 1).data;
    var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(p[0]) + 0.7152 * f(p[1]) + 0.0722 * f(p[2]) > 0.3 ? '#14181f' : '#fff';
  }

  function draw(container, data, kit) {
    var s = kit.s, h = kit.h, fmt = kit.fmt, tw = kit.textWidth;
    var type = data.type || 'bar';
    var labels = data.labels || [], unit = data.unit || '';
    var multi = (data.series || []).length > 1;
    var series = (data.series || []).map(function (se, i) {
      return { name: se.label || (multi ? '系列 ' + (i + 1) : ''), data: se.values || [], x: se.x || [], c: COLORS[i % COLORS.length], i: i };
    });
    var tasks = (data.tasks || []).map(function (t) { return { name: t.label, start: t.start, end: t.end, group: t.group }; });
    // 目立たせる名前。系列の名前なら系列ごと、項目の名前なら項目ごとに色を決める
    var hot = data.highlight || [], hotSeries = series.some(function (se) { return hot.indexOf(se.name) >= 0; }), hotItem = labels.concat(tasks.map(function (t) { return t.name; })).some(function (l) { return hot.indexOf(l) >= 0; });
    if (hotSeries) series.filter(function (se) { return hot.indexOf(se.name) < 0; }).forEach(function (se, i) { se.c = REST[i % REST.length]; se.quiet = true; });
    /** 項目 j の色: 目立たせる項目があるとき、ほかの項目は灰色 */
    function tint(c, name) { return !hotItem ? c : hot.indexOf(name) >= 0 ? (multi ? c : COLORS[0]) : multi ? 'color-mix(in srgb, ' + c + ' 28%, ' + REST[0] + ')' : REST[0]; }
    function quiet(name) { return hotItem && hot.indexOf(name) < 0; }
    var slide = !!container.closest('.slide'), fig = container.closest('figure'), cap = fig && fig.querySelector('figcaption');
    var full = !slide && container.closest('.jh-fig:fullscreen, .jh-fig.is-full'); // 文書の「全画面」: 画面いっぱいに大きく描く
    var k = slide ? SLIDE_K : full ? Math.max(1, container.offsetWidth / 820) : 1;
    container.classList.add('dg', 'is-chart', 'chart-' + type);
    var W = Math.max(280, (container.offsetWidth || 736) / k);

    // ---- 大きさ: 1 行に 1 項目の形は項目の数で高さが決まる ----------------------------
    var rowH = { hbar: multi ? 12 + series.length * 16 : 34, share: 38, bullet: 40, dumbbell: 40, gantt: 30, funnel: 36, heatmap: 28 }[type];
    var count = type === 'gantt' ? tasks.length : type === 'heatmap' ? series.length : labels.length;
    var H = rowH ? count * rowH + 34 : type === 'donut' ? Math.max(190, labels.length * 26 + 16) : type === 'radar' ? 270 : 220;
    if (slide || full) H = Math.max(H, (container.offsetHeight || 900) / k - 34);

    // ---- 単位と凡例 -------------------------------------------------------------
    Array.prototype.forEach.call(container.querySelectorAll(':scope > .chart-head, :scope > .dg-svg, :scope > .chart-tip'), function (e) { e.remove(); });
    var head = h('div', 'chart-head', null);
    if (unit && ['donut', 'treemap', 'funnel', 'share', 'gantt'].indexOf(type) < 0) h('span', 'chart-unit', head).textContent = '単位: ' + unit;
    var groups = tasks.map(function (t) { return t.group || ''; }).filter(function (g, i, a) { return g && a.indexOf(g) === i; });
    var pair = type === 'bullet' || type === 'dumbbell'; // 2 つの系列が 1 組の印になる形は、切り替えられない凡例にする
    var keys = groups.length ? groups.map(function (g, i) { return { name: g, c: COLORS[i % COLORS.length] }; }) : multi && type !== 'heatmap' ? series : [];
    keys.forEach(function (se, i) {
      var fixed = pair || groups.length;
      var b = h(fixed ? 'span' : 'button', 'chart-key' + (type === 'bullet' && i ? ' is-line' : type === 'dumbbell' && !i ? ' is-ring' : ''), head);
      if (!fixed) { b.type = 'button'; b.setAttribute('aria-pressed', 'true'); b.setAttribute('data-s', se.i); }
      b.style.setProperty('--c', pair ? COLORS[0] : se.c);
      h('i', null, b);
      b.appendChild(document.createTextNode(se.name));
    });
    if (head.childNodes.length) container.insertBefore(head, container.firstChild);

    var svg = s('svg', { class: 'dg-svg', viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': cap ? cap.textContent : 'グラフ' }, null);
    container.insertBefore(svg, head.parentNode ? head.nextSibling : container.firstChild);
    if (!slide && !full) svg.style.aspectRatio = W + ' / ' + H;
    var tip = h('div', 'chart-tip', container);
    tip.hidden = true;

    // ---- 道具 -----------------------------------------------------------------
    function text(x, y, t, cls, parent) { var e = s('text', { x: x, y: y, class: cls || '' }, parent || svg); e.textContent = t; return e; }
    function line(x1, y1, x2, y2, cls, parent) { return s('line', { x1: x1, y1: y1, x2: x2, y2: y2, class: cls || 'chart-grid' }, parent || svg); }
    /** マウスを乗せると値を出す印 */
    function mark(tag, attrs, parent, label) {
      attrs.class = 'chart-mark ' + (attrs.class || '');
      var e = s(tag, attrs, parent);
      e.addEventListener('mousemove', function (ev) {
        var r = container.getBoundingClientRect(), z = r.width / container.offsetWidth || 1;
        tip.textContent = label;
        tip.hidden = false;
        tip.style.left = Math.max(0, Math.min((ev.clientX - r.left) / z + 12, container.offsetWidth - tip.offsetWidth)) + 'px';
        tip.style.top = ((ev.clientY - r.top) / z - tip.offsetHeight - 8) + 'px';
      });
      e.addEventListener('mouseleave', function () { tip.hidden = true; });
      return e;
    }
    function group(i, c) { var g = s('g', { class: 'chart-series' + (series[i] && series[i].quiet ? ' is-quiet' : ''), 'data-s': i }, svg); g.style.setProperty('--c', c); return g; }
    function part(g, j, order) {
      var name = type === 'gantt' ? tasks[j].name : labels[j], e = s('g', { class: 'chart-part' + (quiet(name) ? ' is-quiet' : ''), 'data-p': j }, g);
      e.style.setProperty('--i', order == null ? j : order);
      if (hotItem && type !== 'heatmap' && type !== 'scatter') e.style.setProperty('--c', tint(g.style.getPropertyValue('--c'), name));
      return e;
    }
    function inside(x, y, t, cls, g) { var e = text(x, y, t, 'chart-in ' + (cls || ''), g); e.style.fill = inkOn(g.querySelector('.chart-cell, .chart-bar')); return e; }
    function val(v) { return fmt(v) + (unit && !/^[%％]$/.test(unit) ? ' ' : '') + unit; }
    /** 縦の棒。データの端だけを丸め、基準線の側は四角のまま (y0: 基準線、y1: データの端) */
    function column(x, y0, w, y1) {
      var r = Math.min(4, w / 2, Math.abs(y1 - y0)), d = y1 <= y0 ? 1 : -1;
      return 'M' + x + ' ' + y0 + 'V' + (y1 + d * r) + 'Q' + x + ' ' + y1 + ' ' + (x + r) + ' ' + y1 + 'H' + (x + w - r) + 'Q' + (x + w) + ' ' + y1 + ' ' + (x + w) + ' ' + (y1 + d * r) + 'V' + y0 + 'Z';
    }
    function row(x0, y, x1, hh) {
      var r = Math.min(4, hh / 2, Math.abs(x1 - x0)), d = x1 >= x0 ? 1 : -1;
      return 'M' + x0 + ' ' + y + 'H' + (x1 - d * r) + 'Q' + x1 + ' ' + y + ' ' + x1 + ' ' + (y + r) + 'V' + (y + hh - r) + 'Q' + x1 + ' ' + (y + hh) + ' ' + (x1 - d * r) + ' ' + (y + hh) + 'H' + x0 + 'Z';
    }
    function nameWidth(list) { return Math.min(W * 0.34, max(list.map(function (l) { return tw(l, 12.5); }).concat([20]))) + 12; }
    /** 幅に収まらない名前を省く (全部の名前は、マウスを乗せたときの値に出る) */
    function fit(t, w) {
      if (tw(t, 12.5) <= w) return t;
      while (t.length > 1 && tw(t + '…', 12.5) > w) t = t.slice(0, -1);
      return t + '…';
    }
    function ticksOf(lo, hi, step) { var out = []; for (var t = lo; t <= hi + step / 1e6; t += step) out.push(Math.round(t / step) * step); return out; }

    // ---- 縦の目盛りを持つ形 (棒・折れ線・面・積み上げ・滝) ----------------------------
    function vertical() {
      var lo = 0, hi = 0, run = 0, bars = [];
      var isTotal = function (j) { return (data.totals || []).indexOf(labels[j]) >= 0; };
      var sums = labels.map(function (_, j) { return series.reduce(function (a, se) { return a + (se.data[j] || 0); }, 0); });
      if (type === 'stacked') hi = max(sums.concat([0]));
      else if (type === 'waterfall') series[0].data.forEach(function (v, j) {
        if (v == null) v = series[0].data[j] = Math.round(run * 1e6) / 1e6; // 合計は、前の増減から計算する
        var a = isTotal(j) ? 0 : run, b = isTotal(j) ? v : run + v;
        bars.push([a, b]); run = b; hi = Math.max(hi, a, b); lo = Math.min(lo, a, b);
      });
      else series.forEach(function (se) { hi = max(se.data.filter(function (v) { return v != null; }).concat([hi])); lo = min(se.data.concat([lo])); });
      var step = niceStep((data.max || hi) - lo, 4);
      var top = data.max || Math.ceil(hi / step) * step || step, bottom = Math.floor(lo / step) * step;
      var ticks = ticksOf(bottom, top, step);
      var x0 = max(ticks.map(function (v) { return tw(fmt(v), 12); })) + 12, y0 = 22, pw = W - x0 - 4, ph = H - y0 - 26;
      var Y = function (v) { return y0 + ph - (v - bottom) / (top - bottom) * ph; };
      ticks.forEach(function (v) { line(x0, Y(v), x0 + pw, Y(v), v === 0 ? 'chart-grid is-base' : 'chart-grid'); text(x0 - 8, Y(v) + 4, fmt(v), 'chart-tick is-y'); });
      var lined = type === 'line';
      var band = pw / Math.max(1, lined ? labels.length - 0.4 : labels.length);
      var X = function (j) { return x0 + band * (j + (lined ? 0.3 : 0.5)); };
      var every = Math.max(1, Math.ceil(max(labels.map(function (l) { return Math.min(tw(l, 12) + 6, 110); }).concat([1])) / band));
      labels.forEach(function (l, j) { if (j % every === 0) text(X(j), H - 7, fit(l, band * every), 'chart-tick is-x'); });
      var few = labels.length * (type === 'bar' ? series.length : 1) <= 14;

      if (lined) {
        // 端の値は、ほかの線の端と離れているときだけ書く (近いと重なるので、マウスを乗せて読む)
        var ends = series.map(function (se) { return Y(se.data[se.data.length - 1] || 0); });
        series.forEach(function (se, si) {
          var g = group(se.i, se.c), p = se.data.map(function (v, j) { return v == null ? null : [X(j), Y(v)]; }), runs = [[]];
          p.forEach(function (q) { if (q) runs[runs.length - 1].push(q); else if (runs[runs.length - 1].length) runs.push([]); }); // 値の抜けた所で線を切る
          runs.forEach(function (r) { if (r.length > 1) s('path', { class: 'chart-line', d: pathOf(r), pathLength: 1 }, g); });
          var alone = ends.every(function (y, o) { return o === si || Math.abs(y - ends[si]) > 16; });
          p.forEach(function (q, j) {
            if (!q) return;
            var e = part(g, j), last = j === p.length - 1;
            if (last || p.length <= 14) s('circle', { class: 'chart-dot', cx: q[0], cy: q[1], r: last ? 4.5 : 3 }, e);
            mark('circle', { class: 'chart-hit', cx: q[0], cy: q[1], r: 12 }, e, (se.name ? se.name + '  ' : '') + labels[j] + '  ' + val(se.data[j]));
            if ((!multi && few) || (last && alone)) text(q[0], q[1] - 10, fmt(se.data[j]), 'chart-value', e);
          });
        });
        return;
      }
      if (type === 'waterfall') {
        bars.forEach(function (st, j) {
          var sum = isTotal(j), up = st[1] >= st[0], e = part(group(0, sum ? 'color-mix(in srgb, var(--muted) 62%, var(--bg))' : up ? COLORS[0] : 'var(--danger)'), j);
          var w = Math.min(34, band * 0.6), x = X(j) - w / 2, a = Y(st[0]), b = Y(st[1]), v = series[0].data[j], sign = !sum && up ? '+' : '';
          mark('rect', { class: 'chart-bar', x: x, y: Math.min(a, b), width: w, height: Math.max(1, Math.abs(a - b)), rx: 2 }, e, labels[j] + '  ' + sign + val(v));
          if (j < bars.length - 1) line(x + w, b, X(j + 1) - w / 2, b, 'chart-link', e);
          text(X(j), Math.min(a, b) - 6, sign + fmt(v), 'chart-value', e);
        });
        return;
      }
      if (type === 'stacked') {
        var sw = Math.min(28, band * 0.6), acc = labels.map(function () { return 0; });
        series.forEach(function (se, si) {
          var g = group(se.i, se.c);
          se.data.forEach(function (v, j) {
            var a = acc[j];
            acc[j] += v || 0;
            if (!v) return;
            var y1 = Y(acc[j]), y2 = Y(a) - (a ? 2 : 0), x = X(j) - sw / 2; // 重なる境目に 2px のすき間
            var cap = series.slice(si + 1).every(function (o) { return !o.data[j]; });
            mark('path', { class: 'chart-bar', d: cap ? column(x, y2, sw, Math.min(y1, y2 - 1)) : 'M' + x + ' ' + y2 + 'V' + y1 + 'h' + sw + 'V' + y2 + 'Z' },
              part(g, j, j + si * 0.4), labels[j] + '  ' + se.name + '  ' + val(v) + '  (合計 ' + val(sums[j]) + ')');
          });
        });
        if (few) { var tg = s('g', { class: 'chart-totals' }, svg); labels.forEach(function (_, j) { text(X(j), Y(sums[j]) - 6, fmt(sums[j]), 'chart-value', part(tg, j)); }); }
        return;
      }
      var inner = Math.min(band * 0.74, series.length * 24 + (series.length - 1) * 2), bw = (inner - (series.length - 1) * 2) / series.length;
      series.forEach(function (se, si) {
        var g = group(se.i, se.c);
        se.data.forEach(function (v, j) {
          var e = part(g, j, j + si * 0.4), x = X(j) - inner / 2 + si * (bw + 2);
          mark('path', { class: 'chart-bar', d: column(x, Y(0), bw, Y(v)) }, e, (multi ? se.name + '  ' : '') + labels[j] + '  ' + val(v));
          if (few && (!multi || tw(fmt(v), 12) <= bw + 4)) text(x + bw / 2, v < 0 ? Y(v) + 14 : Y(v) - 6, fmt(v), 'chart-value', e);
        });
      });
    }

    // ---- 1 行に 1 項目の形 ------------------------------------------------------
    function horizontal() {
      var nx = nameWidth(labels), pw = W - nx - 46, y0 = 8, rh = (H - 34) / Math.max(1, labels.length);
      var mid = function (j) { return y0 + rh * (j + 0.5); };
      labels.forEach(function (l, j) { text(nx - 10, mid(j) + 4, fit(l, nx - 12), 'chart-name is-y'); });
      if (type === 'share') {
        labels.forEach(function (l, j) {
          var sum = series.reduce(function (a, se) { return a + (se.data[j] || 0); }, 0) || 1, x = nx, full = W - nx, hh = Math.min(26, rh - 10);
          series.forEach(function (se) {
            var v = se.data[j] || 0, w = v / sum * full, pct = Math.round(v / sum * 100) + '%';
            if (!v) return;
            var e = part(group(se.i, se.c), j);
            mark('rect', { class: 'chart-bar', x: x, y: mid(j) - hh / 2, width: Math.max(1, w - 2), height: hh, rx: 3 }, e, l + '  ' + se.name + '  ' + pct + '  (' + val(v) + ')');
            if (w > tw(pct, 12) + 12) inside(x + w / 2 - 1, mid(j) + 4.5, pct, '', e);
            x += w;
          });
        });
        return;
      }
      if (type === 'funnel') {
        var d = series[0].data, big = max(d) || 1;
        d.forEach(function (v, j) {
          var e = part(group(0, 'color-mix(in srgb, ' + COLORS[0] + ' ' + Math.round(100 - j * 55 / Math.max(1, d.length - 1)) + '%, var(--bg))'), j);
          var w = Math.max(2, v / big * (pw - 70)), hh = Math.min(28, rh - 8), pct = d[0] ? Math.round(v / d[0] * 100) + '%' : '';
          mark('path', { class: 'chart-bar', d: row(nx, mid(j) - hh / 2, nx + w, hh) }, e, labels[j] + '  ' + val(v) + '  (最初の ' + pct + ')');
          text(nx + w + 8, mid(j) + 4.5, val(v), 'chart-value is-h', e);
          if (j) text(nx + w + 18 + tw(val(v), 12.5), mid(j) + 4.5, pct, 'chart-tick is-h', e);
        });
        return;
      }
      var all = series.reduce(function (a, se) { return a.concat(se.data); }, [0]);
      var lo = min(all), hi = data.max || max(all), step = niceStep(hi - lo, W < 420 ? 2 : 4);
      var top = data.max || Math.ceil(hi / step) * step || 1, bottom = Math.floor(lo / step) * step, yb = y0 + rh * labels.length;
      var X = function (v) { return nx + (v - bottom) / (top - bottom) * pw; };
      ticksOf(bottom, top, step).forEach(function (v) { line(X(v), y0, X(v), yb, v === 0 ? 'chart-grid is-base' : 'chart-grid'); text(X(v), yb + 18, fmt(v), 'chart-tick is-x'); });
      if (type === 'bullet' || type === 'dumbbell') {
        labels.forEach(function (l, j) {
          var a = series[0].data[j], b = series[1].data[j], y = mid(j), g = part(group(0, COLORS[0]), j);
          var say = l + '  ' + (series[0].name || '1 つ目') + ' ' + val(a) + '  ' + (series[1].name || '2 つ目') + ' ' + val(b);
          if (type === 'bullet') {
            s('rect', { class: 'chart-track', x: nx, y: y - 11, width: pw, height: 22, rx: 3 }, g);
            mark('path', { class: 'chart-bar', d: row(X(0), y - 5, X(a), 10) }, g, say);
            line(X(b), y - 13, X(b), y + 13, 'chart-goal', g);
            text(nx + pw + 8, y + 4.5, fmt(a), 'chart-value is-h', g);
            return;
          }
          var down = a >= b;
          line(X(a), y, X(b), y, 'chart-span', g);
          mark('circle', { class: 'chart-ring', cx: X(a), cy: y, r: 5 }, g, say);
          mark('circle', { class: 'chart-bar', cx: X(b), cy: y, r: 6 }, g, say);
          text(X(a) + (down ? 11 : -11), y + 4.5, fmt(a), 'chart-tick ' + (down ? 'is-h' : 'is-y'), g);
          text(X(b) + (down ? -12 : 12), y + 4.5, fmt(b), 'chart-value ' + (down ? 'is-y' : 'is-h'), g);
        });
        return;
      }
      var bh = Math.min(18, (rh - 10) / series.length - 2);
      series.forEach(function (se, si) {
        var g = group(se.i, se.c);
        se.data.forEach(function (v, j) {
          var y = mid(j) - (bh + 2) * series.length / 2 + si * (bh + 2) + 1, e = part(g, j, j + si * 0.4);
          mark('path', { class: 'chart-bar', d: row(X(0), y, X(v), bh) }, e, (multi ? se.name + '  ' : '') + labels[j] + '  ' + val(v));
          if (labels.length * series.length <= 24) text(X(v) + (v < 0 ? -7 : 7), y + bh / 2 + 4.5, fmt(v), 'chart-value ' + (v < 0 ? 'is-y' : 'is-h'), e);
        });
      });
    }

    function scatter() {
      var axis = function (v, n) {
        var lo = min(v), hi = max(v);
        if (lo > 0 && lo < (hi - lo) * 1.5) lo = 0;
        var st = niceStep(hi - lo || 1, n);
        return { st: st, lo: Math.floor(lo / st) * st, hi: Math.ceil(hi / st) * st || st };
      };
      var ax = axis(series.reduce(function (a, se) { return a.concat(se.x); }, []), W < 420 ? 3 : 6), ay = axis(series.reduce(function (a, se) { return a.concat(se.data); }, []), 4);
      var x0 = tw(fmt(ay.hi), 12) + 14, y0 = 24, pw = W - x0 - 12, ph = H - y0 - 44;
      var X = function (v) { return x0 + (v - ax.lo) / (ax.hi - ax.lo) * pw; }, Y = function (v) { return y0 + ph - (v - ay.lo) / (ay.hi - ay.lo) * ph; };
      ticksOf(ay.lo, ay.hi, ay.st).forEach(function (v) { line(x0, Y(v), x0 + pw, Y(v)); text(x0 - 8, Y(v) + 4, fmt(v), 'chart-tick is-y'); });
      ticksOf(ax.lo, ax.hi, ax.st).forEach(function (v) { text(X(v), y0 + ph + 18, fmt(v), 'chart-tick is-x'); });
      if (data.yLabel) text(0, 12, data.yLabel, 'chart-tick is-h');
      if (data.xLabel) text(x0 + pw, H - 4, data.xLabel, 'chart-tick is-y');
      series.forEach(function (se) {
        var g = group(se.i, se.c);
        se.data.forEach(function (v, j) {
          mark('circle', { class: 'chart-bar is-dot', cx: X(se.x[j]), cy: Y(v), r: 5 }, part(g, j), (se.name ? se.name + '  ' : '') + (data.xLabel || 'x') + ' ' + fmt(se.x[j]) + '  ' + (data.yLabel || 'y') + ' ' + val(v));
        });
      });
    }

    function heatmap() {
      var nx = nameWidth(series.map(function (se) { return se.name; })), cw = (W - nx) / Math.max(1, labels.length), rh = (H - 34) / Math.max(1, series.length);
      var all = series.reduce(function (a, se) { return a.concat(se.data); }, []), lo = min(all), hi = data.max || max(all);
      var wide = cw >= max(all.map(function (v) { return tw(fmt(v), 12); })) + 8;
      var every = Math.max(1, Math.ceil(max(labels.map(function (l) { return tw(l, 12) + 4; })) / cw));
      series.forEach(function (se, r) {
        text(nx - 10, 4 + rh * (r + 0.5) + 4, fit(se.name, nx - 12), 'chart-name is-y');
        var g = group(se.i, COLORS[0]);
        se.data.forEach(function (v, j) {
          var e = part(g, j, j + r), f = hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 1;
          var c = mark('rect', { class: 'chart-cell', x: nx + cw * j, y: 4 + rh * r, width: Math.max(1, cw - 2), height: Math.max(1, rh - 2), rx: 2 }, e, se.name + '  ' + labels[j] + '  ' + val(v));
          c.style.setProperty('--f', Math.round(8 + f * 84) + '%');
          if (wide) inside(nx + cw * (j + 0.5) - 1, 4 + rh * (r + 0.5) + 3.5, fmt(v), '', e);
        });
      });
      labels.forEach(function (l, j) { if (j % every === 0) text(nx + cw * (j + 0.5) - 1, H - 12, l, 'chart-tick is-x'); });
    }

    function gantt() {
      var at = function (d) { return Date.parse(d + 'T00:00:00Z') / DAY; };
      var lo = min(tasks.map(function (t) { return at(t.start); })), hi = max(tasks.map(function (t) { return at(t.end); })) + 1, span = hi - lo;
      var nx = nameWidth(tasks.map(function (t) { return t.name; })), pw = W - nx - 4, rh = (H - 34) / tasks.length;
      var X = function (d) { return nx + (d - lo) / span * pw; };
      // 目盛り: 期間が短ければ日・週、長ければ月
      var ticks = [], d, dt;
      if (span <= 70) for (d = lo; d < hi; d += span <= 10 ? 1 : 7) { dt = new Date(d * DAY); ticks.push([d, (dt.getUTCMonth() + 1) + '/' + dt.getUTCDate()]); }
      else {
        var first = new Date(lo * DAY);
        for (var m = first.getUTCMonth(); ; m += span <= 400 ? 1 : 3) {
          dt = new Date(Date.UTC(first.getUTCFullYear(), m, 1));
          d = dt.getTime() / DAY;
          if (d >= hi) break;
          if (d >= lo) ticks.push([d, (dt.getUTCMonth() === 0 || !ticks.length ? dt.getUTCFullYear() + '年' : '') + (dt.getUTCMonth() + 1) + '月']);
        }
      }
      var used = -99;
      ticks.forEach(function (t) {
        var x = X(t[0]), w = tw(t[1], 12);
        line(x, 4, x, H - 28);
        if (x > used && x + w < W) { text(x, H - 12, t[1], 'chart-tick is-h'); used = x + w + 6; }
      });
      tasks.forEach(function (t, j) {
        var gi = Math.max(0, groups.indexOf(t.group || '')), g = part(group(gi, COLORS[gi % COLORS.length]), j), y = 4 + rh * (j + 0.5);
        text(nx - 10, y + 4, fit(t.name, nx - 12), 'chart-name is-y', g);
        mark('rect', { class: 'chart-bar', x: X(at(t.start)), y: y - 8, width: Math.max(3, X(at(t.end) + 1) - X(at(t.start)) - 1), height: 16, rx: 3 }, g,
          t.name + '  ' + t.start + ' 〜 ' + t.end + '  (' + (at(t.end) - at(t.start) + 1) + ' 日)' + (t.group ? '  ' + t.group : ''));
      });
    }

    function donut() {
      var d = series[0] ? series[0].data : [], sum = d.reduce(function (a, v) { return a + (v || 0); }, 0) || 1;
      var R = Math.min(H / 2 - 8, W * 0.24, 150), r0 = R * 0.62, lw = max(labels.map(function (l) { return tw(l, 13); })) + 80;
      var cx = Math.max(R + 4, (W - lw - R * 2 - 36) / 2 + R), cy = H / 2, lx = cx + R + 36, rh = Math.min(28, (H - 8) / Math.max(1, labels.length)), a0 = -Math.PI / 2;
      var P = function (r, a) { return (cx + r * Math.cos(a)) + ' ' + (cy + r * Math.sin(a)); };
      d.forEach(function (v, j) {
        var a1 = a0 + Math.PI * 2 * (v || 0) / sum - (v >= sum ? 1e-4 : 0), big = a1 - a0 > Math.PI ? 1 : 0, pct = Math.round(v / sum * 1000) / 10 + '%';
        var g = part(group(0, COLORS[j % COLORS.length]), j), y = cy + (j - (d.length - 1) / 2) * rh;
        mark('path', { class: 'chart-bar chart-slice', d: 'M' + P(R, a0) + 'A' + R + ' ' + R + ' 0 ' + big + ' 1 ' + P(R, a1) + 'L' + P(r0, a1) + 'A' + r0 + ' ' + r0 + ' 0 ' + big + ' 0 ' + P(r0, a0) + 'Z' }, g, labels[j] + '  ' + val(v) + '  (' + pct + ')');
        s('rect', { class: 'chart-bar', x: lx, y: y - 5, width: 10, height: 10, rx: 2 }, g);
        text(lx + 18, y + 4.5, labels[j], 'chart-name is-h', g);
        text(lx + lw, y + 4.5, pct, 'chart-value is-y', g);
        a0 = a1;
      });
      text(cx, cy + 4, fmt(sum), 'chart-big');
      text(cx, cy + 22, unit ? '合計 (' + unit + ')' : '合計', 'chart-tick is-x');
    }

    function radar() {
      var R = Math.min(H / 2 - 30, W / 2 - 80), cx = W / 2, cy = H / 2 + 2, hi = data.max || max(series.reduce(function (a, se) { return a.concat(se.data); }, [1]));
      var P = function (i, v) { var a = -Math.PI / 2 + i * 2 * Math.PI / labels.length; return [cx + Math.cos(a) * R * v, cy + Math.sin(a) * R * v]; };
      [0.25, 0.5, 0.75, 1].forEach(function (f) { s('path', { class: 'chart-web', d: pathOf(labels.map(function (_, i) { return P(i, f); })) + 'Z' }, svg); });
      labels.forEach(function (l, i) {
        var q = P(i, 1), t = P(i, 1 + 14 / R);
        line(cx, cy, q[0], q[1]);
        text(t[0], t[1] + 4, l, 'chart-name ' + (Math.abs(t[0] - cx) < 4 ? 'is-x' : t[0] > cx ? 'is-h' : 'is-y'));
      });
      text(cx + 6, cy - R + 12, fmt(hi), 'chart-tick is-h');
      series.forEach(function (se) {
        var g = group(se.i, se.c), p = se.data.map(function (v, i) { return P(i, v / hi); });
        s('path', { class: 'chart-fill', d: pathOf(p) + 'Z' }, g);
        s('path', { class: 'chart-line', d: pathOf(p) + 'Z', pathLength: 1 }, g);
        p.forEach(function (q, j) {
          var e = part(g, j);
          s('circle', { class: 'chart-dot', cx: q[0], cy: q[1], r: 3.5 }, e);
          mark('circle', { class: 'chart-hit', cx: q[0], cy: q[1], r: 11 }, e, (se.name ? se.name + '  ' : '') + labels[j] + '  ' + val(se.data[j]));
        });
      });
    }

    function treemap() {
      var rest = (series[0] ? series[0].data : []).map(function (v, j) { return { v: v || 0, j: j }; }).filter(function (q) { return q.v > 0; }).sort(function (a, b) { return b.v - a.v || a.j - b.j; });
      var sumOf = function (l) { return l.reduce(function (a, q) { return a + q.v; }, 0); };
      var total = sumOf(rest) || 1, left = total, x = 0, y = 4, w = W, hh = H - 8;
      // 大きい順に 1 列ずつ並べる。列は、箱が正方形から遠ざかる手前まで詰める
      while (rest.length) {
        var wide = w >= hh, side = wide ? hh : w, scale = w * hh / left, line1 = [], best = Infinity;
        while (rest.length) {
          var next = line1.concat([rest[0]]), th = sumOf(next) * scale / side;
          var worst = max(next.map(function (q) { var l = q.v * scale / th; return Math.max(l / th, th / l); }));
          if (line1.length && worst > best) break;
          best = worst; line1 = next; rest.shift();
        }
        var thick = sumOf(line1) * scale / side, off = 0;
        line1.forEach(function (q) {
          var len = q.v * scale / thick, bx = wide ? [x, y + off, thick, len] : [x + off, y, len, thick], pct = Math.round(q.v / total * 100) + '%', name = labels[q.j];
          off += len;
          var g = part(group(0, COLORS[q.j % COLORS.length]), q.j);
          mark('rect', { class: 'chart-bar', x: bx[0], y: bx[1], width: Math.max(1, bx[2] - 2), height: Math.max(1, bx[3] - 2), rx: 3 }, g, name + '  ' + val(q.v) + '  (' + pct + ')');
          if (bx[2] > tw(name, 12.5) + 18 && bx[3] > 26) {
            inside(bx[0] + 9, bx[1] + 19, name, 'is-h', g);
            if (bx[3] > 46) inside(bx[0] + 9, bx[1] + 36, pct, 'is-h is-sub', g);
          }
        });
        if (wide) { x += thick; w -= thick; } else { y += thick; hh -= thick; }
        left -= sumOf(line1);
      }
    }

    var forms = { hbar: horizontal, share: horizontal, bullet: horizontal, dumbbell: horizontal, funnel: horizontal, scatter: scatter, heatmap: heatmap, gantt: gantt, donut: donut, radar: radar, treemap: treemap };
    (forms[type] || vertical)();

    head.addEventListener('click', function (ev) {
      var b = ev.target.closest('button.chart-key');
      if (!b) return;
      var off = b.classList.toggle('is-off');
      b.setAttribute('aria-pressed', off ? 'false' : 'true');
      svg.querySelectorAll('.chart-series[data-s="' + b.getAttribute('data-s') + '"]').forEach(function (g) { g.classList.toggle('is-off', off); });
    });
    return { series: series.length, points: count || (series[0] ? series[0].data.length : 0) };
  }

  (window.JhFigures = window.JhFigures || {}).chart = function (container, data, kit) {
    var out = draw(container, data, kit), apply = null;
    // ステップ: series = 系列を 1 つずつ、points = 項目を 1 つずつ
    var mode = data.reveal;
    if (mode === 'series' || mode === 'points') {
      var stepNow = kit.addStepMarkers(container, Math.max(0, (mode === 'series' ? out.series : out.points) - 1));
      apply = function () {
        var shown = stepNow() + 1;
        container.querySelectorAll(mode === 'series' ? '.chart-series' : '.chart-part').forEach(function (e) {
          e.classList.toggle('is-pending', Number(e.getAttribute(mode === 'series' ? 'data-s' : 'data-p')) >= shown && !kit.isPrint);
        });
      };
      kit.onSlideState(container, apply);
      apply();
    }
    // 文書では、欄の幅が変わったら描き直す (文字の大きさを保つ)
    if (container.closest('.slide') || !window.ResizeObserver) return;
    var width = container.offsetWidth, timer = 0;
    new ResizeObserver(function () {
      var w = container.offsetWidth;
      if (!w || Math.abs(w - width) < 24) return;
      clearTimeout(timer);
      timer = setTimeout(function () { width = w; draw(container, data, kit); if (apply) apply(); }, 120);
    }).observe(container);
  };
})();
