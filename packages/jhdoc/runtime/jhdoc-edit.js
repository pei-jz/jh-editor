/*!
 * JH Doc: ブラウザだけで文言を直す (エディタがなくても、書き出した HTML の文字を直して保存できる)
 *   - 右下の「直す」で始める。文字の欄を押すと、その場で直せる (Enter で確定、Esc でやめる。複数行の欄は Ctrl+Enter)
 *   - 直した文言は画面に出し、script#jhdoc-edits に操作 (set / set-doc) として残す。
 *     原文 (script#jhdoc-yaml) には触らない。エディタや MCP が開くときに原文へ当てて、描き直すと記録は消える
 *   - 「保存」で HTML を書く。上書きできるブラウザ (Chromium 系) は保存先を選んで書き、ほかはダウンロードになる
 *   - エディタのプレビュー (iframe の中) では動かない (エディタの側が直す)
 */
(function () {
  'use strict';
  if (window.top !== window) return;
  // 元の値は、読んだデータ (script#jhdoc-source) か、ブラウザで描く束が原文の YAML から読んだ文書 (window.JhDocSource) から引く。
  // 束はこのスクリプトのあとで動くので、YAML だけの HTML では使うときに取りに行く
  var srcEl = document.getElementById('jhdoc-source');
  var yamlEl = document.getElementById('jhdoc-yaml');
  if ((!srcEl && !yamlEl) || !document.body.classList.contains('jh-doc')) return;

  // 描く前の HTML (このあとの部品のスクリプトが図などを描き足す前)。保存はこれに直した文言を当てて書く
  var original = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;

  var data = null;
  if (srcEl) { try { data = JSON.parse(srcEl.textContent); } catch (e) { return; } }
  function getData() {
    if (!data && window.JhDocSource) data = window.JhDocSource.doc;
    return data;
  }
  var edits = [];
  try {
    var prev = document.getElementById('jhdoc-edits');
    if (prev) edits = JSON.parse(prev.textContent) || [];
  } catch (e) { edits = []; }

  // まだ保存していない直し (頭の Markdown 版に、前の文と新しい文を書き添えるため)
  var fresh = [];

  var ja = /^ja/i.test(document.documentElement.lang || '');
  var L = ja
    ? { edit: '直す', save: '保存', done: '終える', unsaved: '保存していない直しがあります', saved: '保存しました', hint: '文字を押すと直せます' }
    : { edit: 'Edit', save: 'Save', done: 'Done', unsaved: 'You have unsaved edits', saved: 'Saved', hint: 'Click any text to edit it' };

  // ---- 元の値を引く ----------------------------------------------------------
  function findBlock(node, id) {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) { var r = findBlock(node[i], id); if (r) return r; }
      return null;
    }
    if (node.id === id && typeof node.part === 'string') return node;
    for (var k in node) {
      if (Object.prototype.hasOwnProperty.call(node, k) && node[k] && typeof node[k] === 'object') {
        var f = findBlock(node[k], id); if (f) return f;
      }
    }
    return null;
  }
  // 元の文書の名前 (書き出したときに入る)。ここで直せるのは文字だけなので、ほかを直す場所を伝える
  var fileMeta = document.querySelector('meta[name="jhdoc-file"]');
  if (fileMeta) {
    L.hint += ja ? '。図や構成は、JH Editor で ' + fileMeta.content + ' を開いて直します' : '. To change figures or structure, open ' + fileMeta.content + ' in JH Editor';
  }
  function getPath(obj, path) {
    var parts = String(path).split('.');
    for (var i = 0; i < parts.length; i++) {
      if (obj == null) return undefined;
      obj = obj[/^\d+$/.test(parts[i]) ? Number(parts[i]) : parts[i]];
    }
    return obj;
  }
  function setPath(obj, path, value) {
    var parts = String(path).split('.');
    for (var i = 0; i < parts.length - 1; i++) {
      obj = obj[/^\d+$/.test(parts[i]) ? Number(parts[i]) : parts[i]];
      if (obj == null) return;
    }
    obj[/^\d+$/.test(parts[parts.length - 1]) ? Number(parts[parts.length - 1]) : parts[parts.length - 1]] = value;
  }
  function target(el) {
    // 自由なブロック (markdown / html) は、直したあとに描き直せないので、ブラウザだけでは直さない
    if (el.hasAttribute('data-jh-free')) return null;
    if (!getData()) return null;
    var doc = el.getAttribute('data-jh-doc');
    if (doc) return { doc: doc, value: getPath(data, doc) };
    var id = el.getAttribute('data-jh-id'), field = el.getAttribute('data-jh-field');
    var b = id && field ? findBlock(data.body, id) : null;
    return b ? { id: id, field: field, value: getPath(b, field), block: b } : null;
  }

  // ---- 文の中の書き方 (太字・コード・取り消し・リンク) を、見た目だけ描く ----------------
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function inline(s, multi) {
    var h = esc(s);
    h = h.replace(/`([^`]+)`/g, '<code>$1</code>');
    h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    h = h.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    h = h.replace(/\[([^\]]+)\]\((https?:[^)\s]+|#[^)\s]+)\)/g, '<a href="$2">$1</a>');
    return multi ? h : h.replace(/\n/g, '<br>');
  }

  // ---- 画面の部品 --------------------------------------------------------------
  var css = document.createElement('style');
  css.textContent = [
    '#jh-edit-bar{position:fixed;right:16px;bottom:16px;z-index:2147483000;display:flex;gap:6px;align-items:center;font:13px/1.2 system-ui,sans-serif}',
    '#jh-edit-bar button{padding:7px 14px;border-radius:7px;border:1px solid rgba(0,0,0,.18);background:#fff;color:#1f2937;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.15)}',
    '#jh-edit-bar button.primary{background:#1f2937;color:#fff;border-color:#1f2937}',
    '#jh-edit-bar .msg{padding:5px 9px;border-radius:6px;background:rgba(31,41,55,.85);color:#fff}',
    'body.jh-editing [data-jh-field]:hover,body.jh-editing [data-jh-doc]:hover{outline:1px dashed rgba(217,119,6,.8);outline-offset:2px;cursor:text}',
    'body.jh-editing [data-jh-free]:hover{outline:none;cursor:auto}',
    '[data-jh-editing]{outline:2px solid #d97706 !important;outline-offset:2px;background:rgba(251,191,36,.08);white-space:pre-wrap}',
    '@media print{#jh-edit-bar{display:none}}'
  ].join('\n');
  document.head.appendChild(css);

  var bar = document.createElement('div');
  bar.id = 'jh-edit-bar';
  var msg = document.createElement('span'); msg.className = 'msg'; msg.hidden = true;
  var editBtn = document.createElement('button'); editBtn.type = 'button'; editBtn.textContent = L.edit;
  var saveBtn = document.createElement('button'); saveBtn.type = 'button'; saveBtn.className = 'primary'; saveBtn.textContent = L.save; saveBtn.hidden = true;
  bar.append(msg, saveBtn, editBtn);
  document.body.appendChild(bar);

  var on = false, cur = null, dirty = false, msgTimer = null;
  function say(text, ms) {
    msg.textContent = text; msg.hidden = false;
    clearTimeout(msgTimer);
    if (ms) msgTimer = setTimeout(function () { msg.hidden = true; }, ms);
  }
  function setOn(v) {
    if (!v && cur) commit();
    on = v;
    document.body.classList.toggle('jh-editing', on);
    editBtn.textContent = on ? L.done : L.edit;
    saveBtn.hidden = !on && !dirty;
    if (on) say(L.hint, fileMeta ? 6000 : 2500); else msg.hidden = true;
  }
  editBtn.addEventListener('click', function () { setOn(!on); });

  function sameOp(a, b) { return a.op === b.op && a.id === b.id && a.field === b.field && a.path === b.path; }

  // ---- 直す -------------------------------------------------------------------
  function start(el) {
    var t = target(el);
    if (!t || typeof t.value !== 'string') return;
    cur = { el: el, t: t, html: el.innerHTML, multi: el.hasAttribute('data-jh-multi') };
    el.setAttribute('data-jh-editing', '');
    el.textContent = t.value;
    try { el.contentEditable = 'plaintext-only'; } catch (e) { el.contentEditable = 'true'; }
    if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
    el.focus();
  }
  function finish(c) {
    c.el.removeAttribute('contenteditable');
    c.el.removeAttribute('data-jh-editing');
  }
  function cancel() {
    if (!cur) return;
    var c = cur; cur = null;
    finish(c); c.el.innerHTML = c.html;
  }
  function commit() {
    if (!cur) return;
    var c = cur; cur = null;
    var value = (c.el.innerText || c.el.textContent || '').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    finish(c);
    if (value === c.t.value) { c.el.innerHTML = c.html; return; }
    var op = c.t.doc ? { op: 'set-doc', path: c.t.doc, value: value } : { op: 'set', id: c.t.id, field: c.t.field, value: value };
    // 同じ欄の前の直しは、新しい値で置き換える
    edits = edits.filter(function (e) { return !sameOp(e, op); });
    edits.push(op);
    var seen = fresh.filter(function (f) { return sameOp(f.op, op); })[0];
    if (seen) seen.now = value; else fresh.push({ op: op, was: c.t.value, now: value });
    if (c.t.doc) setPath(data, c.t.doc, value); else setPath(c.t.block, c.t.field, value);
    c.el.innerHTML = inline(value, c.multi);
    dirty = true; saveBtn.hidden = false;
  }
  document.addEventListener('click', function (ev) {
    if (!on || bar.contains(ev.target)) return;
    var el = ev.target.closest && ev.target.closest('[data-jh-field],[data-jh-doc]');
    if (cur && cur.el === el) return;
    if (cur) commit();
    if (!el) return;
    ev.preventDefault();
    start(el);
  }, true);
  document.addEventListener('keydown', function (ev) {
    if (!cur) return;
    if (ev.key === 'Escape') { ev.preventDefault(); cancel(); }
    else if (ev.key === 'Enter' && (!cur.multi || ev.ctrlKey || ev.metaKey) && !ev.isComposing) { ev.preventDefault(); commit(); }
  }, true);

  // ---- 保存 -------------------------------------------------------------------
  function jsonText(v) {
    return JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
  }
  function sameField(el, e) {
    if (e.op === 'set-doc') return el.getAttribute('data-jh-doc') === e.path;
    return el.getAttribute('data-jh-id') === e.id && el.getAttribute('data-jh-field') === e.field;
  }
  // 頭の Markdown 版はここでは書き直せないので、直した文言を終わりに書き添える (本文と食い違ったまま読まれないように)
  var NOTE = '## 書き出したあとに直した文言 (上の本文よりこちらが正しい)';
  function noteText(el) {
    var list = fresh.filter(function (f) { return f.was !== f.now; });
    if (!el || !list.length) return;
    var flat = function (s) { return String(s).replace(/\s+/g, ' ').trim().replace(/<(?=\/?script|!--)/gi, '<\\'); };
    var text = el.textContent.replace(/\n+$/, '');
    if (text.indexOf(NOTE) < 0) text += '\n\n' + NOTE + '\n';
    list.forEach(function (f) { text += '\n- 「' + flat(f.was) + '」→「' + flat(f.now) + '」'; });
    el.textContent = text + '\n';
  }
  function build() {
    var d = new DOMParser().parseFromString(original, 'text/html');
    var fields = d.querySelectorAll('[data-jh-field],[data-jh-doc]');
    edits.forEach(function (e) {
      for (var i = 0; i < fields.length; i++) {
        if (sameField(fields[i], e)) fields[i].innerHTML = inline(e.value == null ? '' : e.value, fields[i].hasAttribute('data-jh-multi'));
      }
    });
    // 読んだデータ (JSON) があれば、直した値を当てたものにする。YAML だけの HTML では原文に触らず、記録だけを書く
    var src = d.getElementById('jhdoc-source');
    if (src) src.textContent = jsonText(data);
    var log = d.getElementById('jhdoc-edits');
    if (!log) {
      log = d.createElement('script');
      log.type = 'application/json'; log.id = 'jhdoc-edits';
      var at = src || d.getElementById('jhdoc-yaml');
      at.parentNode.insertBefore(log, at);
    }
    log.textContent = jsonText(edits);
    noteText(d.getElementById('jhdoc-text'));
    return '<!DOCTYPE html>\n' + d.documentElement.outerHTML;
  }
  function fileName() {
    var n = decodeURIComponent((location.pathname || '').split('/').pop() || '');
    return /\.html?$/i.test(n) ? n : 'document.html';
  }
  var handle = null;
  async function save() {
    if (cur) commit();
    var html = build();
    try {
      if (window.showSaveFilePicker) {
        if (!handle) handle = await window.showSaveFilePicker({ suggestedName: fileName(), types: [{ description: 'HTML', accept: { 'text/html': ['.html', '.htm'] } }] });
        var w = await handle.createWritable();
        await w.write(html); await w.close();
      } else {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
        a.download = fileName();
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      say(String((e && e.message) || e), 4000);
      return;
    }
    original = html;
    fresh = [];
    dirty = false;
    say(L.saved, 2000);
    if (!on) saveBtn.hidden = true;
  }
  saveBtn.addEventListener('click', save);
  document.addEventListener('keydown', function (ev) {
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === 's' || ev.key === 'S') && (on || dirty)) { ev.preventDefault(); save(); }
  });
  window.addEventListener('beforeunload', function (ev) {
    if (!dirty) return;
    ev.preventDefault(); ev.returnValue = L.unsaved;
  });

  window.JhDocEdit = { edits: function () { return edits.slice(); }, build: build };
})();
