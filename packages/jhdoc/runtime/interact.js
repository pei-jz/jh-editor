/*!
 * 読む人が操作する部品の実行部品 (catalog.json の runtimes.interact)
 *   - コピー:   .jh-copy を押すと、近くの .jh-copy-src の文字 (変数は入れた値) をクリップボードへ
 *   - 変数:     vars 部品の入力を、文書の中の .jh-var[data-var] に反映する。値はその人のブラウザにだけ残す
 *   - 手順:     procedure (interactive) の完了の丸。完了した手順は 1 行に畳む。進み具合と「次へ」は版の帯 (vars) にまとめる。状態はブラウザにだけ残す
 *   - タブ:     tabs 部品。同じ group のタブは一緒に切り替わり、選んだものを覚える
 *   - 表の絞り込み: table (filter) の入力で行を絞る
 * 状態のキーは 文書番号 (なければ題) + 版。版が上がると消える (checklist と同じ考え方)
 */
(function () {
  'use strict';

  // エディタの中の表示は閉じた枠で localStorage に触れない。エディタが覚える所 (JhDocHostStore) を渡してくる
  var store = window.JhDocHostStore || {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* 保存できない環境 */ } },
    remove: function (k) { try { window.localStorage.removeItem(k); } catch (e) { /* 同上 */ } },
  };
  function readJson(k, fallback) {
    var raw = store.get(k);
    if (!raw) return fallback;
    try { return JSON.parse(raw); } catch (e) { return fallback; }
  }
  var KEY = (document.documentElement.getAttribute('data-jh-store') || 'jhdoc:' + document.title) + ':';
  var isPrint = /[?&]print\b/.test(location.search) || (window.Deck && window.Deck.mode === 'print');

  function copyText(text) {
    // エディタの中の表示は閉じた枠なのでクリップボードに触れない。エディタに渡して書いてもらう
    if (window.JhDocHostCopy) return window.JhDocHostCopy(text);
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).catch(function () { return oldCopy(text); });
    return oldCopy(text);
  }
  // 古いやり方 (選んでコピー)。クリップボードの API が断られたときにも使う
  function oldCopy(text) {
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      if (ok) resolve(); else reject(new Error('copy failed'));
    });
  }
  // 編集中 (エディタの表示・ブラウザの「直す」) は操作を止める
  // 文字を打っている間だけ操作を止める。エディタの「直す」モード (jh-host-edit) そのものでは止めない
  // (再生・タブ・コピーなどは文書を書き換えないので、直しながらでも使えるようにする)
  function editing() { return !!document.querySelector('[data-jh-editing], [data-jh-host-editing]'); }

  // ---- コピー -----------------------------------------------------------------
  document.addEventListener('click', function (ev) {
    var btn = ev.target.closest && ev.target.closest('.jh-copy');
    if (!btn || editing()) return;
    var box = btn.closest('.jh-copy-box');
    var src = box && box.querySelector('.jh-copy-src');
    if (!src) return;
    var label = btn.getAttribute('data-label') || btn.textContent;
    btn.setAttribute('data-label', label);
    copyText(src.innerText.replace(/\n+$/, '')).then(function () {
      btn.textContent = 'コピーしました';
      btn.classList.add('is-done');
    }, function () {
      btn.textContent = 'コピーできません';
    }).then(function () {
      setTimeout(function () { btn.textContent = label; btn.classList.remove('is-done'); }, 1600);
    });
  });

  // ---- 変数 -------------------------------------------------------------------
  var varKey = KEY + 'vars';
  var values = readJson(varKey, {});
  var defaults = {};
  function applyVar(name, value) {
    document.querySelectorAll('.jh-var[data-var="' + name + '"]').forEach(function (s) {
      if (s.closest('[data-jh-editing], [data-jh-host-editing]')) return;
      s.textContent = value;
      s.classList.toggle('is-changed', value !== defaults[name]);
    });
  }
  function checkVar(input) {
    var v = input.value, msg = '';
    var pattern = input.getAttribute('data-pattern');
    if (pattern) { try { if (!new RegExp(pattern).test(v)) msg = input.getAttribute('data-pattern-msg') || '形式が違います'; } catch (e) { /* 不正な正規表現は無視 */ } }
    if (!msg) {
      var warns = [];
      try { warns = JSON.parse(input.getAttribute('data-warn') || '[]'); } catch (e) { warns = []; }
      warns.some(function (w) { if ((w.values || []).indexOf(v) >= 0) { msg = w.text; return true; } return false; });
    }
    var out = input.closest('.jh-var-item').querySelector('.jh-var-msg');
    if (out) out.textContent = msg;
    input.classList.toggle('is-invalid', !!msg);
  }
  document.querySelectorAll('.jh-vars input[data-var]').forEach(function (input) {
    var name = input.getAttribute('data-var');
    defaults[name] = input.getAttribute('data-default') || '';
    if (values[name] != null) input.value = values[name];
    applyVar(name, input.value);
    checkVar(input);
    input.addEventListener('input', function () {
      values[name] = input.value;
      if (input.value === defaults[name]) delete values[name];
      store.set(varKey, JSON.stringify(values));
      applyVar(name, input.value);
      checkVar(input);
    });
  });
  document.querySelectorAll('.jh-vars-reset').forEach(function (btn) {
    btn.addEventListener('click', function () {
      values = {};
      store.remove(varKey);
      document.querySelectorAll('.jh-vars input[data-var]').forEach(function (input) {
        input.value = defaults[input.getAttribute('data-var')];
        applyVar(input.getAttribute('data-var'), input.value);
        checkVar(input);
      });
    });
  });

  // ---- 手順の完了 ---------------------------------------------------------------
  // 版の帯 (vars) があれば、文書全体の進み具合を帯に出し、手順ごとの進み具合の行は出さない
  var strip = document.querySelector('.jh-vars .jh-vars-progress');
  var procs = [];
  function shown(el) { return !el.closest('.jh-tab-panel[hidden]'); } // 選んでいないタブの手順は数えない
  function total() {
    if (!strip) return;
    var all = [], n = 0;
    procs.forEach(function (p) { p.steps.forEach(function (st) { if (!shown(st)) return; all.push(st); if (p.isDone(st)) n++; }); });
    strip.hidden = !all.length;
    strip.closest('.jh-vars').querySelector('.jh-vars-clear').hidden = !all.length;
    document.documentElement.classList.toggle('jh-has-progress', all.length > 0);
    strip.querySelector('.jh-vars-count').textContent = n + ' / ' + all.length;
    strip.querySelector('.jh-vars-meter > i').style.width = (all.length ? n / all.length * 100 : 0) + '%';
    strip.querySelector('.jh-vars-next').disabled = n === all.length;
  }
  document.querySelectorAll('.jh-procedure.is-interactive').forEach(function (proc) {
    var id = (proc.closest('[data-jh-id]') || proc).getAttribute('data-jh-id') || '';
    var key = KEY + 'proc:' + id;
    var done = readJson(key, {});
    var steps = Array.prototype.slice.call(proc.querySelectorAll('.jh-proc-step[data-step-key]'));
    var bar = proc.querySelector('.jh-proc-bar');
    function isDone(st) { return !!done[st.getAttribute('data-step-key')]; }
    function refresh() {
      var n = 0;
      steps.forEach(function (st) {
        var on = isDone(st);
        if (on) n++; else st.classList.remove('is-open');
        st.classList.toggle('is-done', on);
        st.querySelector(':scope > .jh-proc-check').checked = on;
      });
      // 下位の手順を持つ手順は、下位が全部終わったら完了の見た目にする
      proc.querySelectorAll('.jh-proc-step:not([data-step-key])').forEach(function (parent) {
        var kids = parent.querySelectorAll('.jh-proc-step[data-step-key]');
        parent.classList.toggle('is-done', kids.length > 0 && Array.prototype.every.call(kids, isDone));
      });
      bar.querySelector('.jh-proc-count').textContent = n + ' / ' + steps.length;
      bar.querySelector('.jh-proc-meter > i').style.width = (steps.length ? n / steps.length * 100 : 0) + '%';
      total();
    }
    function clear() { done = {}; store.remove(key); refresh(); }
    proc.addEventListener('change', function (ev) {
      var box = ev.target.closest('.jh-proc-check');
      if (!box) return;
      if (editing()) { refresh(); return; }
      var k = box.closest('.jh-proc-step').getAttribute('data-step-key');
      if (box.checked) done[k] = 1; else delete done[k];
      store.set(key, JSON.stringify(done));
      refresh();
    });
    proc.addEventListener('click', function (ev) {
      if (editing()) return;
      var fold = ev.target.closest('.jh-proc-fold');
      if (fold) {
        var open = fold.closest('.jh-proc-step').classList.toggle('is-open');
        fold.textContent = open ? '閉じる' : '中を見る';
        fold.setAttribute('aria-expanded', open ? 'true' : 'false');
      } else if (ev.target.closest('.jh-proc-reset')) clear();
    });
    procs.push({ steps: steps, isDone: isDone, clear: clear });
    refresh();
  });
  if (strip) {
    strip.querySelector('.jh-vars-next').addEventListener('click', function () {
      var target = null;
      procs.some(function (p) { target = p.steps.filter(function (st) { return shown(st) && !p.isDone(st); })[0]; return !!target; });
      if (!target) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      target.classList.add('is-next');
      setTimeout(function () { target.classList.remove('is-next'); }, 1400);
    });
    strip.closest('.jh-vars').querySelector('.jh-vars-clear').addEventListener('click', function () { procs.forEach(function (p) { p.clear(); }); });
  }

  // ---- タブ -------------------------------------------------------------------
  var tabKey = KEY + 'tabs';
  var chosen = readJson(tabKey, {});
  function showTab(tabs, i) {
    tabs.querySelectorAll(':scope > .jh-tab-bar > .jh-tab').forEach(function (t, j) {
      t.classList.toggle('is-active', i === j);
      t.setAttribute('aria-selected', i === j ? 'true' : 'false');
    });
    tabs.querySelectorAll(':scope > .jh-tab-panel').forEach(function (p, j) { p.hidden = !isPrint && i !== j; });
    total();
  }
  function choose(group, label) {
    document.querySelectorAll('.jh-tabs').forEach(function (tabs) {
      if ((tabs.getAttribute('data-group') || '') !== group) return;
      var labels = Array.prototype.map.call(tabs.querySelectorAll(':scope > .jh-tab-bar > .jh-tab'), function (t) { return t.textContent.trim(); });
      var i = labels.indexOf(label);
      if (i >= 0) showTab(tabs, i);
    });
  }
  document.querySelectorAll('.jh-tabs').forEach(function (tabs) {
    var group = tabs.getAttribute('data-group') || '';
    var tabsEls = tabs.querySelectorAll(':scope > .jh-tab-bar > .jh-tab');
    var saved = group && chosen[group];
    var i = 0;
    tabsEls.forEach(function (t, j) { if (saved && t.textContent.trim() === saved) i = j; });
    showTab(tabs, i);
    tabsEls.forEach(function (t, j) {
      t.addEventListener('click', function () {
        if (editing()) return;
        if (group) {
          chosen[group] = t.textContent.trim();
          store.set(tabKey, JSON.stringify(chosen));
          choose(group, chosen[group]);
        } else showTab(tabs, j);
      });
    });
  });

  // ---- 表の絞り込み -------------------------------------------------------------
  document.querySelectorAll('.jh-table-filter').forEach(function (input) {
    var holder = input.closest('.jh-table');
    var rows = holder ? holder.querySelectorAll('tbody > tr') : [];
    var count = holder.querySelector('.jh-table-filter-count');
    input.addEventListener('input', function () {
      var words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
      var n = 0;
      rows.forEach(function (tr) {
        var text = tr.textContent.toLowerCase();
        var hit = words.every(function (w) { return text.indexOf(w) >= 0; });
        tr.hidden = !hit;
        if (hit) n++;
      });
      if (count) count.textContent = words.length ? n + ' / ' + rows.length + ' 件' : '';
    });
  });
})();
