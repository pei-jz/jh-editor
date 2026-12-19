/*!
 * 図の部品を見つけて描く (依存なし)。描き方は種類ごとのファイルが持つ
 *   .diagram       箱と線の図 (diagram-flow.js)
 *   .er-diagram    表の関係 (diagram-records.js)
 *   .seq-diagram   やり取りの順番 (diagram-records.js)
 *   .chart         グラフ (charts.js)
 *   .compare       変える前と後を重ねて、境界を動かして比べる (ここ)
 *   .swimlane      業務の流れ (swimlane.js が自分で描く)
 *
 * 資料が持つのはデータだけ: 要素の中の <script type="application/json">。
 * 共通の仕組み:
 *   - 番号の付いた説明 (steps) は図の下に並び、押すとその所だけが目立つ。スライドでは → キーで進む
 *   - 箱を押すと説明が出る。Esc・背景を押すと戻る
 *   - 印刷 (PDF)・一覧では、全体を表示した止まった図になる
 */
(function () {
  'use strict';

  var Deck = window.Deck, kit = window.JhFigures.kit, h = kit.h;
  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  // ------------------------------------------------------------------
  // 変える前と後 (.compare)
  //   <div class="compare" data-before="変える前" data-after="変えた後">
  //     <div>…前…</div><div>…後…</div>
  //   </div>
  //   境界をドラッグして比べる。data-reveal="step" で → キーを押すと後のほうへ動く。印刷では左右に並べる
  // ------------------------------------------------------------------
  function renderCompare(container) {
    var items = Array.prototype.slice.call(container.children).filter(function (e) { return e.tagName !== 'SCRIPT' && !e.classList.contains('dg-step'); });
    if (items.length < 2) { console.warn('[compare] 子要素を 2 つ (改善前・改善後) 置いてください'); return; }
    container.classList.add('dg-compare', 'allow-overlap'); // 2 つを重ねて表示するのは意図どおり
    items[0].classList.add('compare-item', 'is-before');
    items[1].classList.add('compare-item', 'is-after');
    // ラベルは項目の外 (枠) に置く。項目の中に入れると、文字編集の保存でソースに書き込まれてしまう
    [['is-before', container.getAttribute('data-before') || 'Before'], ['is-after', container.getAttribute('data-after') || 'After']].forEach(function (p) {
      h('span', 'compare-label ' + p[0], container).textContent = p[1];
    });
    h('div', 'compare-handle', container);
    h('span', 'compare-knob', container, '⇔'); // つまみは枠の外に出ないよう、線とは別に位置を決める
    var byStep = container.getAttribute('data-reveal') === 'step';
    var base = 50;
    var stepNow = byStep ? kit.addStepMarkers(container, 1) : null;
    var pos = base, raf = 0;

    function set(p) {
      pos = Math.max(0, Math.min(100, p));
      container.style.setProperty('--pos', pos + '%');
    }
    function animateTo(target) {
      cancelAnimationFrame(raf);
      if (kit.isPrint) { set(target); return; }
      var from = pos, start = null;
      kit.track(new Promise(function (resolve) {
        function frame(t) {
          if (start == null) start = t;
          var k = Math.min(1, (t - start) / 900);
          set(from + (target - from) * ease(k));
          if (k < 1) raf = requestAnimationFrame(frame); else resolve();
        }
        raf = requestAnimationFrame(frame);
      }));
    }
    function apply(animate) {
      var target = byStep ? (stepNow() > 0 ? 0 : 100) : base;
      if (animate && byStep) animateTo(target); else { cancelAnimationFrame(raf); set(target); }
    }
    var dragging = false;
    function fromEvent(ev) {
      var r = container.getBoundingClientRect();
      set(((ev.clientX - r.left) / r.width) * 100);
    }
    container.addEventListener('pointerdown', function (ev) {
      if (document.body.classList.contains('deck-editing') || kit.editing()) return;
      dragging = true;
      cancelAnimationFrame(raf);
      fromEvent(ev);
      ev.preventDefault();
    });
    window.addEventListener('pointermove', function (ev) { if (dragging) fromEvent(ev); });
    window.addEventListener('pointerup', function () { dragging = false; });
    kit.onSlideState(container, function () { apply(true); });
    apply(false);
  }

  // ------------------------------------------------------------------
  // 初期化 (エンジンがステップを数える前に、目印を作っておく)
  // ------------------------------------------------------------------
  function each(root, selector, draw) {
    root.querySelectorAll(selector).forEach(function (el) {
      try {
        if (selector === '.compare') { draw(el); return; }
        var data = kit.readData(el);
        if (data) draw(el, data);
      } catch (e) {
        console.error('[diagram] 描画に失敗しました', e);
        h('div', 'dg-error', el, '図を描画できません: ' + e.message);
      }
    });
  }
  // 新しく差し込んだ図は、入れ物を渡して描く (エディタのプレビュー)
  function drawAll(root) {
    each(root, '.diagram', window.JhFigures.diagram);
    each(root, '.er-diagram', window.JhFigures.er);
    each(root, '.seq-diagram', window.JhFigures.seq);
    each(root, '.chart', function (el, data) { window.JhFigures.chart(el, data, kit); });
    each(root, '.compare', renderCompare);
  }
  drawAll(document);

  /**
   * 図の監査。スライドと文書の両方から呼ぶ。{ type, container, message } の並びを返す
   *   hidden : 文書の中で、図の一部が隠れたまま (段階表示の残り)
   *   empty  : 描いた結果が空
   */
  function auditFigures() {
    var out = [];
    function visible(el) { var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }
    document.querySelectorAll('.dg, :is(.diagram, .er-diagram, .seq-diagram, .chart):not(.dg)').forEach(function (c) {
      if (c.querySelector('.dg-error')) { out.push({ type: 'data', container: c, message: c.querySelector('.dg-error').textContent }); return; }
      if (c.querySelector('.dg-step:not(.visible)')) return; // スライドで → キーを待っている段がある
      if (kit.inDoc && c.querySelector('.is-hidden')) out.push({ type: 'hidden', container: c, message: '図の一部が隠れたまま描かれています (段階表示の残り)' });
      var svg = c.querySelector('svg');
      if (svg && visible(svg)) {
        var drawn = Array.prototype.some.call(svg.querySelectorAll('text, rect, path, circle, line, polygon, ellipse'), function (e) {
          return !e.closest('.is-hidden, defs, marker') && visible(e);
        });
        if (!drawn) out.push({ type: 'empty', container: c, message: '図に何も描かれていません' });
      }
    });
    return out;
  }
  window.JhDiagrams = { audit: auditFigures, draw: drawAll };
  if (Deck && Deck.addAuditor) {
    Deck.addAuditor(function () {
      return auditFigures().map(function (d) {
        var sec = d.container.closest('section.slide');
        return { type: d.type, slide: sec ? Deck.slides.indexOf(sec) + 1 : 0, element: 'div.' + (d.container.className.split(' ')[0] || 'diagram'), id: (d.container.closest('[data-jh-id]') || { getAttribute: function () { return null; } }).getAttribute('data-jh-id'), message: d.message };
      });
    });
  }
})();
