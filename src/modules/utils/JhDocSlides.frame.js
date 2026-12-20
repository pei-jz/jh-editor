/**
 * JhDocSlides.frame.js — スライドのプレビューの中で、部品と欄を足す入口。
 *
 * このファイルは import せず、文字として (?raw) プレビューの枠 (iframe) に入れる。文書では何もしない。
 * - 中身のないスライドの本文に「部品を足す」のボタンを出す
 * - 未記入の所に「部品を選ぶ」のボタンを出す。それ以外の所を押すと、文で書き始める
 * - スライドの取っ手に、まだ書いていない欄 (題・副題など) を足すボタンを出す
 * エディタへは block-action (add / fill) と edit-start を送る。
 */
(function () {
  'use strict';
  var H = window.JhDocHostBridge;
  if (!H || !document.querySelector('.deck')) return;

  var css = document.createElement('style');
  css.textContent = [
    // スライドは 1920x1080 で組んで縮めるので、文字は大きめに書く
    '.jh-host-slide-btn{display:none;box-sizing:border-box;align-items:center;justify-content:center;gap:.4em;margin:0;border:2px dashed rgba(127,127,127,.6);border-radius:14px;background:transparent;color:var(--muted,#646e7d);font:30px/1.3 system-ui,"Yu Gothic UI",Meiryo,sans-serif;cursor:pointer}',
    'html.jh-host-edit .slide.active .jh-host-slide-btn{display:flex}',
    '.jh-host-slide-btn:hover{border-color:#2563eb;color:var(--fg,#1e2530);background:rgba(37,99,235,.08)}',
    '.jh-host-slide-btn:focus-visible{outline:4px solid #2563eb;outline-offset:3px}',
    '.jh-slide-body > .jh-host-slide-btn{width:100%;min-height:220px}',
    '.jh-placeholder > .jh-host-slide-btn{flex:none;margin-left:auto;padding:8px 22px;font-size:26px;border-style:solid}',
    'html.jh-host-edit .jh-placeholder{cursor:text}',
    '@media print{.jh-host-slide-btn{display:none !important}}'
  ].join('\n');
  (document.head || document.documentElement).appendChild(css);

  function idOf(el) { return el.getAttribute('data-jh-id'); }
  function own(slide, field) {
    return Array.prototype.filter.call(slide.querySelectorAll('[data-jh-field="' + field + '"]'), function (e) { return idOf(e) === idOf(slide); })[0] || null;
  }
  function button(label, action, id) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'jh-host-slide-btn'; b.textContent = label;
    b.addEventListener('click', function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      if (H.cur()) H.commit();
      H.tell({ type: 'block-action', id: id, action: action });
    });
    return b;
  }
  function ready() {
    Array.prototype.forEach.call(document.querySelectorAll('.jh-slide-body'), function (body) {
      var slide = H.blockEl(body);
      if (slide && !body.firstElementChild) body.appendChild(button(H.L['slide.add'] || '+', 'add', idOf(slide)));
    });
    Array.prototype.forEach.call(document.querySelectorAll('.slide .jh-placeholder'), function (p) {
      if (H.blockEl(p) === p && !p.querySelector('.jh-host-slide-btn')) p.appendChild(button(H.L['slide.fill'] || '+', 'fill', idOf(p)));
    });
  }

  // ---- まだ書いていない欄 ---------------------------------------------------------
  var LAYOUTS = {
    title: [['eyebrow', 'div', 'eyebrow'], ['title', 'h1', ''], ['subtitle', 'div', 'subtitle'], ['meta', 'div', 'meta']],
    section: [['eyebrow', 'div', 'section-no'], ['title', 'h2', ''], ['subtitle', 'p', '']],
    end: [['title', 'h1', ''], ['subtitle', 'p', 'subtitle']]
  };
  var PLAIN = [['title', 'h2', 'slide-title']];
  function fieldsOf(slide) {
    var m = /(?:^|\s)layout-(title|section|end)(?:\s|$)/.exec(slide.className);
    return m ? LAYOUTS[m[1]] : PLAIN;
  }
  /** 取っ手の「消す」の前に、まだ書いていない欄のボタンを並べる */
  function bar(el, box) {
    Array.prototype.forEach.call(box.querySelectorAll('[data-act="slide-field"]'), function (b) { b.remove(); });
    if (el.getAttribute('data-jh-part') !== 'slide') return;
    var last = box.querySelector('[data-act="delete"]');
    fieldsOf(el).forEach(function (f) {
      if (own(el, f[0])) return;
      var b = document.createElement('button');
      b.type = 'button'; b.setAttribute('data-act', 'slide-field'); b.setAttribute('data-field', f[0]);
      b.textContent = H.L['slide.' + f[0]] || '+ ' + f[0];
      box.insertBefore(b, last);
    });
  }
  /** 空の欄を、描いたときと同じ場所に作って書き始める (確定するまで原文は変えない。やめると消える) */
  function add(slide, name) {
    var list = fieldsOf(slide), i = list.findIndex(function (f) { return f[0] === name; }), prev = null, k;
    if (i < 0) return;
    for (k = i - 1; k >= 0 && !prev; k--) prev = own(slide, list[k][0]);
    var el = document.createElement(list[i][1]);
    el.className = list[i][2];
    el.setAttribute('data-jh-id', idOf(slide)); el.setAttribute('data-jh-field', name);
    el._jhTemp = el;
    slide.insertBefore(el, prev ? prev.nextSibling : slide.firstChild);
    H.hideBar();
    H.begin(el, 'all');
  }

  // 未記入の所は、説明の文字でない所 (「未記入」の札や余白) を押しても書き始める
  document.addEventListener('click', function (ev) {
    if (!H.editing() || ev.defaultPrevented || H.cur() || H.isTool(ev.target)) return;
    var p = ev.target.closest && ev.target.closest('.slide .jh-placeholder');
    var f = p && H.blockEl(p) === p && own(p, 'intent');
    if (!f) return;
    ev.preventDefault(); ev.stopPropagation();
    H.hideBar();
    H.begin(f, 'all');
  }, true);

  /** ブロックのあるスライドへ移る (足した・動かしたスライドを見せる) */
  function show(el) {
    var D = window.Deck, s = el.closest('section.slide'), i = s && D && D.slides ? Array.prototype.indexOf.call(D.slides, s) : -1;
    if (i >= 0 && i !== D.index) D.goto(i, Infinity);
  }

  H.slides = { ready: ready, bar: bar, add: add, show: show };
})();
