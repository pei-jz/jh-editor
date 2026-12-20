/**
 * JhDocFind.frame.js — プレビューの中の検索。検索欄はエディタのもの (ui/Search.js) を使う。
 *
 * このファイルは import せず、文字として (?raw) プレビューの枠 (iframe) に入れる。
 * 印は CSS のハイライトで付け、文書の中身には触らない (直している欄や、差し込みの比較を壊さないため)。
 * 選ばれていないタブ・閉じた折りたたみ・見えていない場面やスライドの中も探し、移るときに開く。
 */
(function () {
  'use strict';
  var H = window.JhDocHostBridge, F = window.JhDocFind;
  if (!H || !F) return;
  var SKIP = 'script,style,noscript,textarea,select,aside.notes,.katex-mathml,.fl-player,.jh-nav-toggle,.jh-doc-nav,.jh-host-tools,.jh-host-bubble,[id^="jh-host-"]';
  // 今は見えなくても、移るときに開ける所
  var FOLDED = 'section.slide,details:not([open]),.jh-tab-panel[hidden],.jh-frame,.jh-proc-step';
  var asked = null, hits = [], now = -1, timer = null;

  var css = document.createElement('style');
  css.textContent = '::highlight(jh-find){background-color:#fde047;color:#111}::highlight(jh-find-now){background-color:#fb923c;color:#111}';
  (document.head || document.documentElement).appendChild(css);

  function slides() { return document.querySelector('.deck') && window.Deck && window.Deck.slides ? Array.prototype.slice.call(window.Deck.slides) : null; }
  function seen(el) { return el.getClientRects().length > 0; }

  /** 続けて読む文字のまとまり。太字やリンクの境目では切らない */
  function holder(node, known) {
    var el = node.parentElement, list = [], found = el.closest('svg text');
    while (!found) {
      if (known.has(el)) { found = known.get(el); break; }
      list.push(el);
      if (!/^(inline|contents|ruby)/.test(getComputedStyle(el).display) || !el.parentElement || /^inline-(block|flex|grid)$/.test(getComputedStyle(el).display)) found = el;
      else el = el.parentElement;
    }
    list.forEach(function (e) { known.set(e, found); });
    return found;
  }
  function scan() {
    var known = new Map(), groups = new Map(), regex = new RegExp(asked.source, asked.flags);
    hits = [];
    (slides() || [document.querySelector('.jh-doc-main') || document.body]).forEach(function (top) {
      var tw = document.createTreeWalker(top, NodeFilter.SHOW_TEXT, null), n;
      while ((n = tw.nextNode())) {
        var el = n.parentElement;
        if (!n.nodeValue || el.closest(SKIP) || (!seen(el) && !el.closest(FOLDED))) continue;
        var h = holder(n, known);
        if (groups.has(h)) groups.get(h).push(n); else groups.set(h, [n]);
      }
    });
    groups.forEach(function (nodes) {
      F.findInParts(nodes.map(function (n) { return n.nodeValue; }), regex, F.FIND_LIMIT - hits.length).forEach(function (m) {
        var r = document.createRange();
        r.setStart(nodes[m.from[0]], m.from[1]); r.setEnd(nodes[m.to[0]], m.to[1]);
        hits.push(r);
      });
    });
  }
  function paint() {
    if (!window.CSS || !CSS.highlights) return;
    CSS.highlights.delete('jh-find'); CSS.highlights.delete('jh-find-now');
    if (!hits.length) return;
    var all = new Highlight();
    hits.forEach(function (r) { all.add(r); });
    CSS.highlights.set('jh-find', all);
    if (!hits[now]) return;
    var one = new Highlight(hits[now]);
    one.priority = 1;
    CSS.highlights.set('jh-find-now', one);
  }
  function within(r) { return r.startContainer.parentElement; }

  /** 今見ている所から先の、最初のヒット */
  function fromHere() {
    var list = slides(), i;
    for (i = 0; i < hits.length; i++) {
      var el = within(hits[i]);
      if (list ? list.indexOf(el.closest('section.slide')) >= window.Deck.index : seen(el) && hits[i].getBoundingClientRect().bottom > 0) return i;
    }
    return 0;
  }

  /** 隠れている所を、外側から順に開く */
  function open(el) {
    var list = slides(), up = [], e;
    if (list) { var s = list.indexOf(el.closest('section.slide')); if (s >= 0 && s !== window.Deck.index) window.Deck.goto(s, Infinity); }
    for (e = el; e; e = e.parentElement) up.unshift(e);
    up.forEach(function (e) {
      if (e.matches('details:not([open])')) e.open = true;
      else if (e.matches('.jh-tab-panel[hidden]')) {
        var tabs = e.parentElement, i = Array.prototype.indexOf.call(tabs.querySelectorAll(':scope > .jh-tab-panel'), e);
        tabs.querySelectorAll(':scope > .jh-tab-panel').forEach(function (p, j) { p.hidden = i !== j; });
        tabs.querySelectorAll(':scope > .jh-tab-bar > .jh-tab').forEach(function (t, j) { t.classList.toggle('is-active', i === j); t.setAttribute('aria-selected', String(i === j)); });
      } else if (e.matches('.is-live > .jh-frames > .jh-frame:not(.is-now)')) {
        var tick = e.parentElement.parentElement.querySelectorAll(':scope > .fl-player .fl-track button')[Array.prototype.indexOf.call(e.parentElement.children, e)];
        if (tick) tick.click();
      }
    });
    var step = !seen(el) && el.closest('.jh-proc-step:not(.is-open)'), fold = step && step.querySelector('.jh-proc-fold');
    if (fold) fold.click();
  }
  function go(i) {
    if (!hits[i]) return;
    now = i;
    var el = within(hits[i]), box, r;
    open(el);
    paint();
    if (!slides()) {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      r = hits[i].getBoundingClientRect(); // 長い段落では、欄の真ん中に文字があるとは限らない
      if (r.top < 60 || r.bottom > window.innerHeight - 30) window.scrollBy({ top: r.top - window.innerHeight / 2, behavior: 'instant' });
    }
    // 横に長いコードや表の中
    for (box = el; box && box !== document.body; box = box.parentElement) {
      if (box.scrollWidth <= box.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(box).overflowX)) continue;
      var b = box.getBoundingClientRect();
      r = hits[i].getBoundingClientRect();
      if (r.left < b.left || r.right > b.right) box.scrollLeft += r.left - b.left - box.clientWidth / 2;
    }
  }
  function clear() { asked = null; hits = []; now = -1; clearTimeout(timer); paint(); }
  function answer(quiet) { H.tell({ type: 'found', seq: asked.seq, count: hits.length, index: Math.max(0, now), quiet: quiet }); }

  // 文字を直した・差し込まれた: 今の場所のまま印を付け直し、件数を知らせる
  new MutationObserver(function (list) {
    if (!asked) return;
    var ours = list.some(function (m) { var e = m.target.nodeType === 1 ? m.target : m.target.parentElement; return e && e !== document.body && !e.closest(SKIP); });
    if (!ours) return;
    clearTimeout(timer);
    timer = setTimeout(function () { scan(); now = Math.min(now, hits.length - 1); paint(); answer(true); }, 200);
  }).observe(document.body, { childList: true, characterData: true, subtree: true });

  // 枠の中で、ほかに使われなかった Esc は検索を終える
  window.addEventListener('keydown', function (ev) {
    var t = ev.target;
    if (ev.key !== 'Escape' || !asked || ev.defaultPrevented || ev.isComposing || H.cur() || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
    H.tell({ type: 'find-end' });
  });

  H.find = {
    message: function (d) {
      if (d.type === 'find') {
        asked = { source: String(d.source), flags: String(d.flags), seq: d.seq };
        clearTimeout(timer);
        scan();
        now = d.quiet ? Math.min(d.index || 0, hits.length - 1) : hits.length ? fromHere() : -1;
        paint();
        answer(!!d.quiet);
      } else if (d.type === 'find-go') go(d.index);
      else if (d.type === 'find-clear') clear();
      else return false;
      return true;
    }
  };
})();
