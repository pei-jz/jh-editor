/*!
 * 読む人が操作する部品の実行部品 (catalog.json の runtimes.interact)
 *   - コピー:   .jh-copy を押すと、近くの .jh-copy-src の文字 (変数は入れた値) をクリップボードへ
 *   - 変数:     vars 部品の入力を、文書の中の .jh-var[data-var] に反映する。値はその人のブラウザにだけ残す
 *   - 手順:     procedure (interactive) の「完了」。チェック・進み具合・次の未完了へ。状態はブラウザにだけ残す
 *   - タブ:     tabs 部品。同じ group のタブは一緒に切り替わり、選んだものを覚える
 *   - 表の絞り込み: table (filter) の入力で行を絞る
 * 状態のキーは 文書番号 (なければ題) + 版。版が上がると消える (checklist と同じ考え方)
 */
(function () {
  'use strict';

  var store = {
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
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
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
      warns.some(function (w) { if ((w.values || []).indexOf(v) >= 0) { msg = w.message; return true; } return false; });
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
  document.querySelectorAll('.jh-procedure.is-interactive').forEach(function (proc) {
    var id = (proc.closest('[data-jh-id]') || proc).getAttribute('data-jh-id') || '';
    var key = KEY + 'proc:' + id;
    var done = readJson(key, {});
    var steps = Array.prototype.slice.call(proc.querySelectorAll('.jh-proc-step[data-step-key]'));
    var bar = proc.querySelector('.jh-proc-bar');
    function save() { store.set(key, JSON.stringify(done)); }
    function refresh() {
      var n = 0;
      steps.forEach(function (st) {
        var on = !!done[st.getAttribute('data-step-key')];
        if (on) n++;
        st.classList.toggle('is-done', on);
        var box = st.querySelector(':scope > .jh-proc-content > .jh-proc-head .jh-proc-check');
        if (box) box.checked = on;
        var b = st.querySelector(':scope > .jh-proc-content > .jh-proc-done-row .jh-proc-done');
        if (b) b.textContent = on ? '完了を取り消す' : '完了';
      });
      // 下位の手順を持つ手順は、下位が全部終わったら完了の見た目にする
      proc.querySelectorAll('.jh-proc-step:not([data-step-key])').forEach(function (parent) {
        var kids = parent.querySelectorAll('.jh-proc-step[data-step-key]');
        var all = kids.length > 0 && Array.prototype.every.call(kids, function (k) { return !!done[k.getAttribute('data-step-key')]; });
        parent.classList.toggle('is-done', all);
      });
      if (!bar) return;
      bar.querySelector('.jh-proc-count').textContent = n + ' / ' + steps.length;
      bar.querySelector('.jh-proc-meter > i').style.width = (steps.length ? n / steps.length * 100 : 0) + '%';
      bar.classList.toggle('is-complete', n === steps.length && n > 0);
    }
    function next(from) {
      var after = steps.indexOf(from);
      var target = steps.filter(function (st, i) { return i > after && !done[st.getAttribute('data-step-key')]; })[0]
        || steps.filter(function (st) { return !done[st.getAttribute('data-step-key')]; })[0];
      if (target) {
        target.classList.remove('is-collapsed');
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        target.classList.add('is-next');
        setTimeout(function () { target.classList.remove('is-next'); }, 1400);
      }
    }
    function set(st, on) {
      var k = st.getAttribute('data-step-key');
      if (on) done[k] = 1; else delete done[k];
      save();
      refresh();
    }
    proc.addEventListener('change', function (ev) {
      var box = ev.target.closest('.jh-proc-check');
      if (!box || editing()) return;
      set(box.closest('.jh-proc-step'), box.checked);
    });
    proc.addEventListener('click', function (ev) {
      if (editing()) return;
      var b = ev.target.closest('.jh-proc-done');
      if (b) {
        var st = b.closest('.jh-proc-step'), on = !done[st.getAttribute('data-step-key')];
        set(st, on);
        if (on) { st.classList.add('is-collapsed'); next(st); }
        return;
      }
      var fold = ev.target.closest('.jh-proc-fold');
      if (fold) { fold.closest('.jh-proc-step').classList.toggle('is-collapsed'); return; }
      if (ev.target.closest('.jh-proc-next')) { next(null); return; }
      if (ev.target.closest('.jh-proc-reset')) { done = {}; store.remove(key); steps.forEach(function (st) { st.classList.remove('is-collapsed'); }); refresh(); }
    });
    refresh();
  });

  // ---- タブ -------------------------------------------------------------------
  var tabKey = KEY + 'tabs';
  var chosen = readJson(tabKey, {});
  function showTab(tabs, i) {
    tabs.querySelectorAll(':scope > .jh-tab-bar > .jh-tab').forEach(function (t, j) {
      t.classList.toggle('is-active', i === j);
      t.setAttribute('aria-selected', i === j ? 'true' : 'false');
    });
    tabs.querySelectorAll(':scope > .jh-tab-panel').forEach(function (p, j) { p.hidden = !isPrint && i !== j; });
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
