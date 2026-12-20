/**
 * JhDocFormat.frame.js — プレビューの中の書式バー。
 *
 * このファイルは import せず、文字として (?raw) プレビューの枠 (iframe) に入れる。JhDocBridge.js の H と、
 * 記法の付け外しの計算 (JhDocInlineMarks.js。枠の中では window.JhDocInlineMarks) を使う。書き出す HTML には入らない。
 *
 * - 直している欄と書きかけの行では、原文の選択範囲に記号を付け外しする
 * - 描いた文字を選んだだけのとき (まだ直していないとき) は、直し始めてから、選んだ所に当たる原文に付ける
 * - 「AI に頼む」のボタンは、バーの右に並べる (重ねない)
 */
(function () {
  'use strict';
  var H = window.JhDocHostBridge, M = window.JhDocInlineMarks;
  if (!H || !M) return;

  var DRAFTS = { text: 1, list: 1, num: 1, check: 1, step: 1, callout: 1 }; // 記法が効く、書きかけの行
  var BUTTONS = [['strong', 'B', 'Ctrl+B'], ['em', 'I', 'Ctrl+I'], ['strike', 'S', ''], ['code', '</>', ''], ['role', 'A', ''], ['link', '', 'Ctrl+K']];
  var KEYS = { b: 'strong', i: 'em', k: 'link' };
  var composing = false, typing = false, timer = 0, linking = null, rect = null;

  var css = document.createElement('style');
  css.textContent = [
    '#jh-host-fmt{position:fixed;z-index:2147483647;display:none;font:13px/1.2 system-ui,sans-serif;color:#e5e7eb}',
    '#jh-host-fmt .row,#jh-host-fmt .pop{display:flex;align-items:center;gap:1px;padding:3px;border-radius:6px;background:#1f2937;box-shadow:0 2px 8px rgba(0,0,0,.25)}',
    '#jh-host-fmt button{all:unset;box-sizing:border-box;min-width:28px;height:27px;padding:0 7px;border-radius:4px;text-align:center;cursor:pointer;white-space:nowrap}',
    '#jh-host-fmt button:hover{background:#374151;color:#fff}',
    '#jh-host-fmt button.is-on{background:#2563eb;color:#fff}',
    '#jh-host-fmt button[data-fmt=strong]{font-weight:700}',
    '#jh-host-fmt button[data-fmt=em]{font-style:italic;font-family:Georgia,serif}',
    '#jh-host-fmt button[data-fmt=strike]{text-decoration:line-through}',
    '#jh-host-fmt button[data-fmt=code]{font:11px/27px ui-monospace,Consolas,monospace}',
    '#jh-host-fmt button[data-fmt=role] u{text-decoration-thickness:3px;text-decoration-color:#60a5fa;text-underline-offset:2px}',
    '#jh-host-fmt svg{display:inline-block;width:14px;height:14px;vertical-align:-2px}',
    '#jh-host-fmt .pop{position:absolute;left:0;top:calc(100% + 4px)}',
    '#jh-host-fmt.is-up .pop{top:auto;bottom:calc(100% + 4px)}',
    '#jh-host-fmt .pop[hidden]{display:none}',
    '#jh-host-fmt .roles{flex-direction:column;align-items:stretch;min-width:150px}',
    '#jh-host-fmt .roles button{display:flex;align-items:center;gap:8px;text-align:left}',
    // 見本は資料の地の色の上に出す (どの役割も、資料の中と同じ見え方になる)
    '#jh-host-fmt .sw{flex:none;display:inline-grid;place-items:center;min-width:24px;height:20px;padding:0 3px;border-radius:3px;background:var(--bg,#fff);color:var(--fg,#111);font-weight:600}',
    '#jh-host-fmt input{box-sizing:border-box;width:250px;height:27px;padding:0 8px;border:1px solid #4b5563;border-radius:4px;background:#111827;color:#fff;font:13px/1 system-ui,sans-serif;outline:none}',
    '#jh-host-fmt input:focus{border-color:#60a5fa}',
    '#jh-host-fmt input.is-bad{border-color:#f87171}',
    '#jh-host-fmt .bad{position:absolute;left:0;top:calc(100% + 4px);padding:4px 8px;border-radius:4px;background:#7f1d1d;color:#fff;font-size:12px;white-space:nowrap}',
    '@media print{#jh-host-fmt{display:none !important}}'
  ].join('\n');
  (document.head || document.documentElement).appendChild(css);

  // ---- 欄の中の文字と場所。改行は \n の文字か <br> ---------------------------------------
  function textIn(node) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeName === 'BR') return '\n';
    return Array.prototype.map.call(node.childNodes, textIn).join('');
  }
  /** el の初めから (node, offset) までの文字の数 */
  function countTo(el, node, offset) {
    var r = document.createRange(); r.selectNodeContents(el); r.setEnd(node, offset);
    return textIn(r.cloneContents()).length;
  }
  function pointAt(el, at) {
    var left = at, found = null;
    (function walk(n) {
      for (var i = 0; i < n.childNodes.length && !found; i++) {
        var k = n.childNodes[i], len = textIn(k).length;
        if (k.nodeType === 3 && left <= len) found = [k, left];
        else if (k.nodeName === 'BR' && left === 0) found = [n, i];
        else if (k.nodeType === 1 && k.nodeName !== 'BR' && left <= len) walk(k);
        if (!found) left -= len;
      }
    })(el);
    return found || [el, el.childNodes.length];
  }
  function select(el, from, to) {
    var a = pointAt(el, from), b = pointAt(el, to), s = window.getSelection(), r = document.createRange();
    r.setStart(a[0], a[1]); r.setEnd(b[0], b[1]);
    s.removeAllRanges(); s.addRange(r);
  }
  /** 違う所だけを入れ替える (ブラウザの元に戻すが 1 回で効くように、打ったのと同じ扱いで) */
  function write(el, next) {
    var now = textIn(el), p = 0, q = 0;
    while (p < now.length && p < next.length && now[p] === next[p]) p++;
    while (q < now.length - p && q < next.length - p && now[now.length - 1 - q] === next[next.length - 1 - q]) q++;
    var put = next.slice(p, next.length - q);
    select(el, p, now.length - q);
    typing = true;
    try { document.execCommand(put ? 'insertText' : 'delete', false, put); } catch (e) { /* 下で入れる */ }
    typing = false;
    if (textIn(el) !== next) el.textContent = next;
  }

  // ---- どこを選んでいるか ---------------------------------------------------------------
  /** 記法が効く欄か */
  function canFormat(el) {
    var w = H.where(el), b = H.blockEl(el);
    if (w.doc) return /^meta\.(focus\.points\.\d+\.text|revisions\.\d+\.summary)$/.test(w.doc);
    if (!b || !w.field || b.getAttribute('data-jh-id') !== w.id) return false;
    return (',' + (H.L.formats || '') + ',').indexOf(',' + b.getAttribute('data-jh-part') + '/' + H.shapeOf(w.field) + ',') >= 0;
  }
  function fieldOf(node) { return H.fieldEl(node && (node.nodeType === 1 ? node : node.parentNode)); }
  /** 直している所 (書きかけの行か、直している欄)。記法が効かない欄なら ok が false */
  function writing() {
    var d = H.writer && H.writer.draft(), c = H.cur();
    if (d) return { el: d.el, ok: !!DRAFTS[d.kind] };
    return c ? { el: c.el, ok: canFormat(c.el) } : null;
  }
  /** @returns {{ el, raw: 原文を見せている欄か, from, to }} か null */
  function target() {
    var s = window.getSelection(), w = writing();
    if (!s || !s.rangeCount || !H.editing()) return null;
    var r = s.getRangeAt(0), el = w ? w.el : fieldOf(r.startContainer);
    if (!el || !el.contains(r.startContainer) || (w ? !w.ok : s.isCollapsed || !canFormat(el))) return null;
    // 3 回押して段落を選ぶと、終わりが次の段落の先頭になる
    var out = !el.contains(r.endContainer);
    if (out && r.endOffset !== 0) return null;
    return { el: el, raw: !!w, from: countTo(el, r.startContainer, r.startOffset), to: out ? textIn(el).length : countTo(el, r.endContainer, r.endOffset), range: r };
  }
  var DOM_MARKS = { strong: 'strong', em: 'em', strike: 's', code: 'code', link: 'a[href]' };
  /** 描いた文字の、今の書式 (選んだ文字のどれにもかかっているもの) */
  function shownMarks(t) {
    var tw = document.createTreeWalker(t.el, NodeFilter.SHOW_TEXT, null), n, nodes = [], out = {}, q = document.createRange();
    while ((n = tw.nextNode())) {
      q.selectNodeContents(n);
      if (n.nodeValue.trim() && t.range.compareBoundaryPoints(Range.END_TO_START, q) < 0 && t.range.compareBoundaryPoints(Range.START_TO_END, q) > 0) nodes.push(n.parentNode);
    }
    function all(sel) { return nodes.length > 0 && nodes.every(function (p) { var m = p.closest(sel); return !!m && t.el.contains(m) && m !== t.el; }); }
    Object.keys(DOM_MARKS).forEach(function (k) { out[k] = all(DOM_MARKS[k]); });
    out.role = M.ROLE_NAMES.filter(function (r) { return all('span.' + r); })[0] || null;
    return out;
  }

  // ---- 付け外し -----------------------------------------------------------------------
  /** 描いた文字を選んだだけなら、直し始めて、同じ文字を原文で選んでから続ける */
  function withRaw(t, fn) {
    if (t.raw) { fn(t); return; }
    var shown = t.el.textContent, r = t.range, w = H.where(t.el);
    var q = document.createRange(); q.selectNodeContents(t.el); q.setEnd(r.startContainer, r.startOffset);
    var from = q.toString().length, to = from + (t.to === textIn(t.el).length ? shown.length - from : r.toString().length);
    var go = function () {
      var el = t.el.isConnected ? t.el : Array.prototype.filter.call(document.querySelectorAll('[data-jh-field],[data-jh-doc]'), function (e) { var x = H.where(e); return x.id === w.id && x.field === w.field && x.doc === w.doc; })[0];
      if (!el) return;
      H.begin(el, 'end', function (ed) {
        var at = M.rawRange(textIn(ed), shown, from, to);
        if (!at) return;
        select(ed, at.from, at.to);
        fn({ el: ed, raw: true, from: at.from, to: at.to });
      });
    };
    if (H.writer) H.writer.later(go); else go();
  }
  function put(t, r) {
    if (!r) return;
    if (textIn(t.el) !== r.text) write(t.el, r.text);
    select(t.el, r.from, r.to);
    if (H.cur()) H.cur().whole = false;
    update();
  }
  /** @returns {boolean} 受け持ったか */
  function apply(kind, arg) {
    var t = composing ? null : target();
    if (!t) return false;
    if (kind === 'link' && arg === undefined) { withRaw(t, openLink); return true; }
    withRaw(t, function (x) { put(x, M.toggleMark(textIn(x.el), x.from, x.to, kind, arg == null ? null : arg)); });
    return true;
  }

  // ---- バー ---------------------------------------------------------------------------
  var box = null, row, roles, form, input, bad, unlink;
  function make(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function button(text, title, data) {
    var b = make('button', '', text); b.type = 'button'; b.title = title;
    for (var k in data) b.setAttribute('data-' + k, data[k]);
    return b;
  }
  function build() {
    box = make('div'); box.id = 'jh-host-fmt'; box.setAttribute('role', 'toolbar');
    row = make('div', 'row'); box.appendChild(row);
    BUTTONS.forEach(function (b) {
      var e = button(b[1], '', { fmt: b[0] });
      if (b[0] === 'role') { e.textContent = ''; e.appendChild(make('u', '', 'A')); e.setAttribute('aria-haspopup', 'true'); }
      if (b[0] === 'link') e.innerHTML = (H.icons || {}).link || '';
      row.appendChild(e);
    });
    roles = make('div', 'pop roles'); roles.hidden = true; box.appendChild(roles);
    [''].concat(M.ROLE_NAMES).forEach(function (r) {
      var e = button('', '', { role: r }), sw = make('span', 'sw');
      sw.appendChild(make('span', r, 'A')); e.appendChild(sw); e.appendChild(make('span', 'n'));
      roles.appendChild(e);
    });
    form = make('div', 'pop'); form.hidden = true; box.appendChild(form);
    input = make('input'); input.type = 'text'; input.spellcheck = false; form.appendChild(input);
    form.appendChild(button('', '', { link: 'apply' }));
    unlink = button('', '', { link: 'remove' }); form.appendChild(unlink);
    bad = make('div', 'bad'); bad.hidden = true; form.appendChild(bad);
    input.addEventListener('input', function () { bad.hidden = true; input.classList.remove('is-bad'); });
    // 選んだ所が外れないように、焦点を移さない (行き先の欄だけは別)
    box.addEventListener('mousedown', function (ev) { if (ev.target !== input) ev.preventDefault(); ev.stopPropagation(); }, true);
    box.addEventListener('click', function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      var b = ev.target.closest('button'); if (!b) return;
      var kind = b.getAttribute('data-fmt'), act = b.getAttribute('data-link'), role = b.getAttribute('data-role');
      if (act) { if (act === 'apply') applyLink(); else dropLink(); return; }
      if (kind === 'role') { closeLink(true); roles.hidden = !roles.hidden; layout(rect); return; }
      roles.hidden = true;
      if (role != null) apply('role', role || null);
      else if (kind !== 'link') { closeLink(true); apply(kind); }
      else if (linking) closeLink(true); else apply('link');
    }, true);
    document.body.appendChild(box);
  }
  function words() {
    var L = H.L;
    box.setAttribute('aria-label', L['fmt.bar'] || '');
    BUTTONS.forEach(function (b, i) { var e = row.children[i], n = L['fmt.' + b[0]] || b[0]; e.title = b[2] ? n + ' (' + b[2] + ')' : n; e.setAttribute('aria-label', n); });
    Array.prototype.forEach.call(roles.children, function (e) { var r = e.getAttribute('data-role'); e.lastChild.textContent = L['fmt.role.' + r] || r; });
    input.placeholder = L['fmt.url'] || '';
    form.children[1].textContent = L['fmt.apply'] || 'OK'; unlink.textContent = L['fmt.unlink'] || '×';
    bad.textContent = L['fmt.bad'] || '';
  }
  function hide() { if (!box || box.style.display === 'none') return; box.style.display = 'none'; roles.hidden = true; }
  function update() {
    if (linking) { layout(linking.rect); return; }
    var t = composing || H.dragging() ? null : target(), c = H.cur();
    // 直し始めに全体が選ばれているだけのときは出さない (続けて打つ邪魔になる)
    var text = t ? textIn(t.el) : '';
    if (!t || !text.slice(t.from, t.to).trim() || (c && c.whole && t.from === 0 && t.to === text.length) || (H.writer && H.writer.listing())) { hide(); return; }
    show(t);
  }
  function show(t) {
    if (!box) build();
    words();
    var on = t.raw ? M.marksAt(textIn(t.el), t.from, t.to) : shownMarks(t);
    BUTTONS.forEach(function (b, i) { row.children[i].classList.toggle('is-on', !!on[b[0]]); row.children[i].setAttribute('aria-pressed', String(!!on[b[0]])); });
    Array.prototype.forEach.call(roles.children, function (e) { e.classList.toggle('is-on', (on.role || '') === e.getAttribute('data-role')); });
    H.hideBar();
    layout(H.nearRect(window.getSelection().getRangeAt(0)));
  }
  /** 選んだ所のすぐ上 (入らなければ下) に置き、「AI に頼む」を右に並べる */
  function layout(r) {
    box.style.display = 'block';
    var ask = H.ask, withAsk = ask.style.display === 'block', w = box.offsetWidth, h = box.offsetHeight, aw = withAsk ? ask.offsetWidth + 4 : 0;
    var top = r.top - h - 6, up = top >= 2;
    if (!up) top = Math.min(r.bottom + 6, window.innerHeight - h - 4);
    var left = Math.max(4, Math.min(window.innerWidth - w - aw - 4, r.x - (w + aw) / 2));
    H.place(box, left, top);
    if (withAsk) H.place(ask, left + w + 4, top + (h - ask.offsetHeight) / 2);
    // 開く一覧と行き先の欄は、選んだ文字に重ねない: バーの上、入らなければ選んだ行の下
    var pop = roles.hidden ? form : roles, above = up && top > pop.offsetHeight + 8;
    box.classList.toggle('is-up', above);
    pop.style.top = up && !above ? r.bottom - top + 6 + 'px' : '';
    rect = r;
  }

  // ---- リンク: 行き先の欄に焦点を移している間も、文字の欄は直しているままにする ------------------
  function openLink(t) {
    if (linking) return;
    if (!box) build();
    var text = textIn(t.el), old = M.linkAt(text, t.from, t.to), s = window.getSelection();
    var at = H.nearRect(s.getRangeAt(0));
    if (!at.top && !at.bottom) { var q = t.el.getBoundingClientRect(); at = { top: q.top, bottom: q.bottom, x: q.left + 130 }; } // 空の行のカーソル
    show({ el: t.el, raw: true, from: t.from, to: t.to });
    linking = { el: t.el, from: t.from, to: t.to, rect: at, old: old };
    H.hold(true);
    roles.hidden = true; form.hidden = false; bad.hidden = true; input.classList.remove('is-bad');
    unlink.style.display = old ? '' : 'none';
    input.value = old ? old.href : '';
    layout(at);
    input.focus(); input.select();
  }
  /** 文字の欄に戻る。back が false なら、焦点を戻さずに終える */
  function closeLink(back) {
    var l = linking; if (!l) return null;
    linking = null; form.hidden = true;
    if (back && l.el.isConnected && l.el.isContentEditable !== false) { l.el.focus({ preventScroll: true }); select(l.el, l.from, l.to); }
    H.hold(false);
    return l;
  }
  function applyLink() {
    var l = linking, url = input.value.trim();
    if (!l) return;
    if (!url && l.old) { dropLink(); return; }
    var text = textIn(l.el), same = l.old && M.linkTarget(url) === l.old.href, r = same ? null : M.setLink(text, l.from, l.to, url);
    if (!r && !same) { bad.hidden = false; input.classList.add('is-bad'); input.focus(); return; }
    closeLink(true);
    put({ el: l.el }, r);
    update();
  }
  function dropLink() {
    var l = closeLink(true);
    if (l && l.old) put({ el: l.el }, M.toggleMark(textIn(l.el), l.old.from, l.old.to, 'link', null));
  }

  // ---- キーと知らせ --------------------------------------------------------------------
  /** @returns {boolean} ここで受け持ったか (エディタのショートカットにも、続けて書く操作にも渡さない) */
  function key(ev) {
    var k = ev.key, mod = ev.ctrlKey || ev.metaKey;
    if (linking && ev.target === input) {
      if (ev.isComposing || ev.keyCode === 229) return true;
      if (k === 'Enter') { ev.preventDefault(); applyLink(); return true; }
      if (k === 'Escape' || k === 'Tab') { ev.preventDefault(); closeLink(true); update(); return true; }
      if (mod && /^s$/i.test(k)) { closeLink(true); return false; } // 保存は、書いたものを入れ終えてから
      if (mod && KEYS[String(k).toLowerCase()]) ev.preventDefault(); // エディタの Ctrl+K (次を検索) などに渡さない
      ev.stopPropagation();
      return true;
    }
    if (ev.isComposing || composing || ev.keyCode === 229) return false;
    if (k === 'Escape' && box && !roles.hidden) { ev.preventDefault(); ev.stopPropagation(); roles.hidden = true; return true; }
    // 選ぶキーを使ったら、直し始めの「全体が選ばれているだけ」ではなくなる
    if (H.cur() && ((ev.shiftKey && /^(Arrow|Home|End)/.test(k)) || (mod && /^a$/i.test(k)))) { H.cur().whole = false; return false; }
    var kind = mod && !ev.altKey && !ev.shiftKey && KEYS[String(k).toLowerCase()];
    if (!kind || !apply(kind)) return false;
    ev.preventDefault(); ev.stopPropagation();
    return true;
  }
  function soon() { clearTimeout(timer); timer = setTimeout(update, 0); }
  document.addEventListener('compositionstart', function () { composing = true; hide(); }, true);
  document.addEventListener('compositionend', function () { composing = false; }, true);
  document.addEventListener('mousedown', function (ev) {
    if (box && box.contains(ev.target)) return;
    if (box) roles.hidden = true;
    if (linking) closeLink(true);
  }, true);
  document.addEventListener('mouseup', function (ev) { var c = H.cur(); if (c && c.el.contains(ev.target)) c.whole = false; }, true);
  window.addEventListener('scroll', function () { if (box && box.style.display === 'block' && !linking) soon(); }, { passive: true, capture: true });
  window.addEventListener('resize', soon);

  H.format = { key: key, update: update, typing: function () { return typing; }, close: function () { closeLink(true); } };
})();
