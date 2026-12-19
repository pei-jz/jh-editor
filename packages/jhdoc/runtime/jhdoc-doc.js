/*!
 * JH Doc の文書型 (document) の動き
 *   - 埋め込み画像 (data-asset) を表示する
 *   - 目次: 今読んでいる章を光らせる。上の帯のボタンで隠す・出す (狭い画面では、上に重ねて開く)。見出しと本文の絞り込み。境目をつまんで幅を変える
 *   - 文の中の #ブロックid へのリンクと目次のリンクで、その場所へ移る
 *   - 図に「全画面」ボタンを付ける
 *   - JhDoc.audit(): 文書の監査 (未記入・壊れた参照・はみ出し・長すぎる文・章の組み立て)
 */
(function () {
  'use strict';

  var root = document.documentElement;
  var main = document.querySelector('.jh-doc-main');
  var nav = document.getElementById('jh-doc-nav');
  var toggle = document.querySelector('.jh-nav-toggle');
  var bar = document.querySelector('.jh-doc-bar');

  // ---- 埋め込み画像 -------------------------------------------------------
  var assets = {};
  try { assets = JSON.parse((document.getElementById('jh-assets') || {}).textContent || '{}'); } catch (e) { assets = {}; }
  function showAssets(scope) {
    scope.querySelectorAll('[data-asset]').forEach(function (e) {
      var uri = assets[e.getAttribute('data-asset')];
      if (!uri) { console.warn('[jhdoc] asset が見つかりません: ' + e.getAttribute('data-asset')); return; }
      if (e.tagName === 'IMG') e.setAttribute('src', uri);
      else if (e.tagName === 'A') e.setAttribute('href', uri); // 添付
      else e.style.backgroundImage = 'url("' + uri + '")';
    });
  }
  showAssets(document);

  // ---- 移動 ---------------------------------------------------------------
  function findTarget(id) {
    if (!id) return null;
    var safe = id.replace(/["\\]/g, '');
    return document.querySelector('[data-jh-id="' + safe + '"]') || document.querySelector('[data-jh-item="' + safe + '"]');
  }
  function offset() { return (bar ? bar.getBoundingClientRect().height : 0) + 12; }
  function jump(id, smooth) {
    var t = findTarget(id);
    if (!t) return false;
    if (t.hidden || t.closest('.is-filtered')) clearFilter();
    for (var d = t.closest('details:not([open])'); d; d = d.parentElement.closest('details:not([open])')) d.open = true; // 折りたたんだ中にあるなら開く
    var y = t.getBoundingClientRect().top + window.scrollY - offset();
    window.scrollTo({ top: y, behavior: smooth ? 'smooth' : 'auto' });
    t.classList.add('jh-flash');
    setTimeout(function () { t.classList.remove('jh-flash'); }, 1400);
    return true;
  }
  document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('a.jh-ref, a.jh-nav-link');
    if (!a) return;
    var id = (a.getAttribute('href') || '').slice(1);
    ev.preventDefault();
    if (jump(id, true)) {
      try { history.replaceState(null, '', '#' + id); } catch (e) { /* file:// など */ }
    }
    if (nav && nav.classList.contains('is-open')) setNav(false);
  });
  if (location.hash.length > 1) setTimeout(function () { jump(decodeURIComponent(location.hash.slice(1)), false); }, 0);

  // 覚えておく所。エディタの中の表示は閉じた枠で localStorage に触れないので、エディタが渡してくる所 (JhDocHostStore) を使う
  var store = window.JhDocHostStore || {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* file:// など、覚えられなくても動く */ } },
    remove: function (k) { try { localStorage.removeItem(k); } catch (e) { /* 同上 */ } },
  };

  // ---- 目次を隠す・出す。広い画面では本文の左から畳み、狭い画面では本文の上に重ねて開く -----------------
  var NAV_OFF = 'jhdoc:nav-off', wide = window.matchMedia ? window.matchMedia('(min-width: 1000px)') : { matches: true };
  function labelToggle() {
    if (!toggle || !nav) return;
    var shown = wide.matches ? !root.classList.contains('jh-nav-off') : nav.classList.contains('is-open');
    toggle.setAttribute('aria-expanded', shown ? 'true' : 'false');
    toggle.title = shown ? '目次を隠す' : '目次を表示する';
  }
  function hideNav(off) {
    if (off) clearFilter(); // 絞り込んだまま隠すと、本文が減った理由が見えなくなる
    // 本文の幅が変わって折り返しも変わる。読んでいた所を同じ高さに保つ
    var mark = null, top = 0;
    if (window.scrollY > 10) {
      Array.prototype.some.call(main.querySelectorAll('[data-jh-id]'), function (e) {
        var r = e.getBoundingClientRect();
        if (r.top < offset() || !r.height) return false;
        mark = e; top = r.top;
        return true;
      });
    }
    root.style.overflowAnchor = 'none'; // ブラウザも場所を保とうとするので、二重に動かないように止めておく
    root.classList.toggle('jh-nav-off', off);
    if (mark) window.scrollBy({ top: mark.getBoundingClientRect().top - top, behavior: 'instant' });
    requestAnimationFrame(function () { requestAnimationFrame(function () { root.style.overflowAnchor = ''; }); });
    labelToggle();
  }
  function setNav(open) {
    if (!nav) return;
    nav.classList.toggle('is-open', open);
    root.classList.toggle('jh-nav-open', open);
    labelToggle();
  }
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      if (!wide.matches) { setNav(!nav.classList.contains('is-open')); return; }
      var off = !root.classList.contains('jh-nav-off');
      hideNav(off);
      if (off) store.set(NAV_OFF, '1'); else store.remove(NAV_OFF);
    });
    root.classList.toggle('jh-nav-off', store.get(NAV_OFF) === '1');
    if (wide.addEventListener) wide.addEventListener('change', function () { setNav(false); });
    labelToggle();
  }
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && nav && nav.classList.contains('is-open')) setNav(false); });
  document.addEventListener('click', function (ev) {
    if (!nav || !nav.classList.contains('is-open')) return;
    if (ev.target.closest('.jh-doc-nav, .jh-nav-toggle')) return;
    setNav(false);
  });

  // ---- 目次の幅 (境目をつまんで変える。ダブルクリックで元の幅。決めた幅はこのブラウザに覚える) ----
  var NAV_KEY = 'jhdoc:nav-width', NAV_MIN = 160;
  var layout = nav && nav.parentElement;
  if (layout && layout.classList.contains('jh-doc-layout')) {
    var handle = document.createElement('div');
    handle.className = 'jh-nav-resizer';
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    handle.setAttribute('aria-controls', 'jh-doc-nav');
    handle.setAttribute('aria-label', '目次の幅');
    handle.title = 'ドラッグで目次の幅を変える (ダブルクリックで元に戻す)';
    handle.tabIndex = 0;
    layout.appendChild(handle);
    var navMax = function () { return Math.max(NAV_MIN, Math.min(640, Math.round(window.innerWidth * 0.5))); };
    var setNavWidth = function (w, keep) {
      w = Math.round(Math.min(navMax(), Math.max(NAV_MIN, w)));
      root.style.setProperty('--nav-width', w + 'px');
      handle.setAttribute('aria-valuenow', String(w));
      handle.setAttribute('aria-valuemin', String(NAV_MIN));
      handle.setAttribute('aria-valuemax', String(navMax()));
      if (keep) store.set(NAV_KEY, String(w));
    };
    var resetNavWidth = function () {
      root.style.removeProperty('--nav-width');
      store.remove(NAV_KEY);
      handle.setAttribute('aria-valuenow', String(Math.round(nav.getBoundingClientRect().width)));
    };
    var saved = Number(store.get(NAV_KEY));
    if (saved > 0) setNavWidth(saved, false);
    else handle.setAttribute('aria-valuenow', String(Math.round(nav.getBoundingClientRect().width)));
    var dragging = false;
    handle.addEventListener('pointerdown', function (ev) {
      if (ev.button !== 0) return;
      dragging = true;
      handle.setPointerCapture(ev.pointerId);
      root.classList.add('jh-nav-resizing');
      ev.preventDefault();
    });
    handle.addEventListener('pointermove', function (ev) {
      if (!dragging) return;
      var hb = handle.getBoundingClientRect();
      setNavWidth(nav.getBoundingClientRect().width + ev.clientX - (hb.left + hb.width / 2), true);
    });
    var endDrag = function () { if (!dragging) return; dragging = false; root.classList.remove('jh-nav-resizing'); };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
    handle.addEventListener('lostpointercapture', endDrag);
    handle.addEventListener('dblclick', resetNavWidth);
    handle.addEventListener('keydown', function (ev) {
      var step = ev.shiftKey ? 64 : 16, w = nav.getBoundingClientRect().width;
      if (ev.key === 'ArrowLeft') setNavWidth(w - step, true);
      else if (ev.key === 'ArrowRight') setNavWidth(w + step, true);
      else if (ev.key === 'Home') resetNavWidth();
      else return;
      ev.preventDefault();
    });
  }

  // ---- 今読んでいる章 -------------------------------------------------------
  var links = [], sections = [];
  function readNav() {
    links = nav ? Array.prototype.slice.call(nav.querySelectorAll('.jh-nav-link')) : [];
    sections = links.map(function (l) { return { link: l, el: findTarget(l.getAttribute('data-target')) }; }).filter(function (x) { return x.el; });
  }
  readNav();
  var ticking = false;
  function markActive() {
    ticking = false;
    var limit = offset() + 40, current = null;
    sections.forEach(function (sct) {
      if (sct.el.offsetParent === null) return; // 絞り込みで隠れている
      if (sct.el.getBoundingClientRect().top <= limit) current = sct;
    });
    // いちばん下まで読んだときは、最後の章を光らせる (最後の章は上端まで来ないことがある)
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
      for (var i = sections.length - 1; i >= 0; i--) if (sections[i].el.offsetParent !== null) { current = sections[i]; break; }
    }
    if (!current && sections.length) current = sections[0];
    links.forEach(function (l) { l.classList.toggle('is-active', !!current && l === current.link); });
  }
  window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(markActive); } }, { passive: true });
  markActive();

  // ---- 絞り込み -------------------------------------------------------------
  var search = nav ? nav.querySelector('.jh-nav-search') : null;
  var count = nav ? nav.querySelector('.jh-nav-count') : null;
  function clearFilter() { if (search && search.value) { search.value = ''; applyFilter(); } }
  function applyFilter() {
    var q = (search.value || '').trim().toLowerCase();
    var secs = Array.prototype.slice.call(main.querySelectorAll('.jh-section'));
    var shown = 0;
    secs.forEach(function (sec) {
      var hit = !q || sec.textContent.toLowerCase().indexOf(q) >= 0;
      sec.classList.toggle('is-filtered', !hit);
      if (hit && q) shown++;
    });
    // 章の外のブロック (表紙・目次・改訂履歴) は、絞り込み中は隠す
    Array.prototype.forEach.call(main.children, function (el) {
      if (!el.classList.contains('jh-section')) el.classList.toggle('is-filtered', !!q && el.textContent.toLowerCase().indexOf(q) < 0);
    });
    links.forEach(function (l) {
      var t = findTarget(l.getAttribute('data-target'));
      l.parentElement.classList.toggle('is-filtered', !!q && (!t || t.classList.contains('is-filtered')));
    });
    if (count) count.textContent = q ? (shown ? shown + ' 件の章が見つかりました' : '見つかりません') : '';
    markActive();
  }
  if (search) search.addEventListener('input', applyFilter);

  // ---- 図の全画面 ------------------------------------------------------------
  var FIGS = '.diagram, .er-diagram, .seq-diagram, .chart, .swimlane, .iso, .compare';
  function fullButtons(scope) {
    scope.querySelectorAll('.jh-fig').forEach(function (fig) {
      if (!fig.querySelector(FIGS) || fig.querySelector('.jh-fig-full')) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'jh-fig-full';
      btn.textContent = '全画面';
      btn.addEventListener('click', function () {
        var full = document.fullscreenElement === fig || fig.classList.contains('is-full');
        if (full) {
          if (document.fullscreenElement) document.exitFullscreen(); else fig.classList.remove('is-full');
        } else if (fig.requestFullscreen) {
          fig.requestFullscreen().catch(function () { fig.classList.add('is-full'); });
        } else fig.classList.add('is-full');
      });
      fig.insertBefore(btn, fig.firstChild);
    });
  }
  fullButtons(document);
  function syncFull() {
    document.querySelectorAll('.jh-fig-full').forEach(function (b) {
      var fig = b.parentElement;
      b.textContent = document.fullscreenElement === fig || fig.classList.contains('is-full') ? '閉じる' : '全画面';
    });
  }
  document.addEventListener('fullscreenchange', syncFull);
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    document.querySelectorAll('.jh-fig.is-full').forEach(function (f) { f.classList.remove('is-full'); });
    syncFull();
  });

  // 印刷では、折りたたんだ細かい話 (more) も開いて出し、終わったら戻す
  var opened = [];
  window.addEventListener('beforeprint', function () { opened = Array.prototype.filter.call(document.querySelectorAll('details.jh-more:not([open])'), function (d) { d.open = true; return true; }); });
  window.addEventListener('afterprint', function () { opened.forEach(function (d) { d.open = false; }); opened = []; });

  // ---- 監査 (仕様 14.4) -------------------------------------------------------
  var LONG = { text: 300, card: 120, callout: 120 };
  function audit() {
    var out = [];
    function add(type, el, message) {
      var holder = el.closest('[data-jh-id]');
      out.push({ type: type, id: holder ? holder.getAttribute('data-jh-id') : null, element: el, message: message });
    }
    document.querySelectorAll('.jh-placeholder').forEach(function (el) {
      var intent = el.querySelector('[data-jh-field="intent"]');
      add('placeholder', el, '未記入の場所が残っています: ' + (intent ? intent.textContent : el.textContent).trim());
    });
    document.querySelectorAll('a.jh-ref').forEach(function (a) {
      if (!findTarget((a.getAttribute('href') || '').slice(1))) add('ref', a, '参照先がありません: ' + a.getAttribute('href'));
    });
    document.querySelectorAll('.jh-doc-main table, .jh-doc-main pre').forEach(function (el) {
      var box = el.closest('.jh-table-scroll, .jh-fig, .jh-table, .jh-code') || el;
      if (el.scrollWidth > (box === el ? el.clientWidth : box.clientWidth) + 1) add('wide', el, '本文の幅を超えて横スクロールになります (印刷で切れます)');
    });
    document.querySelectorAll('[data-jh-part]').forEach(function (el) {
      var part = el.getAttribute('data-jh-part');
      if (LONG[part] && el.textContent.trim().length > LONG[part]) add('long', el, part + ' の文が長すぎます (' + el.textContent.trim().length + ' 文字)');
    });
    document.querySelectorAll('.jh-proc-body').forEach(function (el) {
      if (el.textContent.trim().length > 120) add('long', el, '手順の本文が長すぎます (1 つの手順には 1 つの操作)');
    });
    document.querySelectorAll('.jh-section').forEach(function (sec) {
      var kids = Array.prototype.filter.call(sec.children, function (c) { return !c.classList.contains('jh-section-title'); });
      var subs = kids.filter(function (c) { return c.classList.contains('jh-section'); });
      if (!kids.length) add('structure', sec, '見出しだけで本文のない章です');
      if (subs.length === 1) add('structure', sec, '節が 1 つだけの階層です');
      if (Number(sec.getAttribute('data-depth')) >= 3) add('structure', sec, '章の深さが 4 以上です');
    });
    // 図の監査 (データの誤り・隠れたままの段・空の図)。図の仕組みは diagrams.js が持つ
    if (window.JhDiagrams) window.JhDiagrams.audit().forEach(function (d) { add(d.type, d.container, d.message); });
    return out;
  }
  /** 本文か目次を差し替えたあとに呼ぶ (エディタのプレビュー)。scope は新しく入れた要素の入れ物 */
  function refresh(scope) {
    if (scope) { showAssets(scope); fullButtons(scope); }
    readNav();
    markActive();
  }
  window.JhDoc = { audit: audit, jump: jump, refresh: refresh };
  root.classList.add('jh-ready');
})();
