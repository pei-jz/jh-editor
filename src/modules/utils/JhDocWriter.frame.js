/**
 * JhDocWriter.frame.js — プレビューの中で、続けて書く。
 *
 * このファイルは import せず、文字として (?raw) プレビューの枠 (iframe) に入れる。JhDocBridge.js の H を使う。
 * 書き出す HTML には入らない。
 *
 * - 空白を押すと、その場所に書きかけの行 (draft) ができる。Enter で確定して、すぐ次の行を開く
 * - 行の頭の記号 (# - 1. [] > ```) を、その場で見出しや箇条書きに変える。日本語の変換中は変えない
 * - / か Ctrl+Space で部品の一覧
 * - 確定した行は、エディタが書き換えて描き直すまで薄く残す (ghost)。描き直したものは枠を読み直さずに差し込むので、
 *   打っている途中の行は消えない
 *
 * どの部品になるか・どの章に入るか・id は、エディタ (utils/JhDocWrite.js) が決める。
 * エディタへ: write / join / indent / turn / paste / cells / figure-preview / starter / busy / idle (どれも key を付け、patch の done で返る)
 * エディタから: patch { patch, done: [{ key, ok, id, next, after, focus, open }] } / preview / begin
 */
(function () {
  'use strict';
  var H = window.JhDocHostBridge;
  var main = document.querySelector('.jh-doc-main');
  if (!H || !main) return;

  var FLOW = { text: /^text$/, callout: /^text$/, section: /^title$/, list: /^(items\.\d+\.)*items\.\d+(\.text)?$/, checklist: /^items\.\d+\.label$/, procedure: /^(items\.\d+\.)*items\.\d+\.title$/, placeholder: /^intent$/ };
  var ITEMS = { list: 1, num: 1, check: 1, step: 1 };
  var D = null;              // 書きかけの行 { root, el, kind, place, depth, indent, shown, lang, hides }
  var ghosts = {}, seq = 0, inflight = {}, waiting = [], held = [], composing = false;
  var pal = null, palEl = null, palList = null, palCats = null, starter = null, wasActive = false, wasBusy = false, idleTimer = 0, figTimer = 0;

  var css = document.createElement('style');
  css.textContent = [
    'html.jh-host-edit .jh-doc-main{min-height:100vh;padding-bottom:45vh;cursor:text}',
    '.jh-host-draft{outline:none;white-space:pre-wrap;min-height:1.5em;cursor:text}',
    '.jh-host-draft:empty::before{content:attr(data-ph);opacity:.45;pointer-events:none}',
    '.jh-host-draftbox{position:relative}',
    '.jh-host-sent{opacity:.6}',
    '.jh-host-failed{outline:1px dashed #b91c1c;outline-offset:3px;cursor:pointer}',
    'pre.jh-host-draft,.jh-host-fig .jh-host-draft{font:14px/1.6 ui-monospace,Consolas,monospace;padding:10px 12px;border-radius:6px;background:rgba(127,127,127,.12);margin:8px 0}',
    '.jh-host-hidden{display:none !important}',
    '.jh-host-range{box-shadow:inset 0 0 0 999px rgba(37,99,235,.18) !important}',
    '.jh-host-sink{position:fixed;left:0;top:0;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none}',
    // 部品の一覧: 資料のテーマの色で出す (暗いテーマでは暗く)
    '#jh-host-pal{position:fixed;z-index:2147483647;display:none;flex-direction:column;box-sizing:border-box;width:440px;max-width:calc(100vw - 16px);border:1px solid var(--border,#d9dde4);border-radius:10px;background:var(--bg,#fff);color:var(--fg,#1e2530);box-shadow:0 2px 6px rgba(0,0,0,.08),0 12px 32px rgba(0,0,0,.16);font:14px/1.4 system-ui,"Yu Gothic UI",Meiryo,sans-serif;overflow:hidden}',
    '#jh-host-pal .list{position:relative;flex:1;min-height:0;overflow:auto;padding:6px}',
    '#jh-host-pal .group{padding:10px 8px 4px;font-size:12px;font-weight:600;color:var(--muted,#646e7d)}',
    '#jh-host-pal .group:first-child{padding-top:4px}',
    '#jh-host-pal .panes{display:flex;min-height:0}',
    '#jh-host-pal .cats{flex:none;width:128px;box-sizing:border-box;overflow:auto;padding:6px;border-right:1px solid var(--border,#d9dde4);scrollbar-width:none}',
    '#jh-host-pal .cats button{height:32px;font-size:13px;color:var(--muted,#646e7d);white-space:nowrap}',
    '#jh-host-pal .cats button:hover{background:var(--surface,rgba(127,127,127,.1))}',
    '#jh-host-pal .cats button.is-on{background:var(--accent-soft,rgba(37,99,235,.1));color:var(--fg,#1e2530);font-weight:600}',
    '#jh-host-pal .cats .i{display:none}',
    '#jh-host-pal .cats u{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}',
    '#jh-host-pal.is-narrow .cats{width:46px}',
    '#jh-host-pal.is-narrow .cats .i{display:grid}',
    '#jh-host-pal.is-narrow .cats .c{display:none}',
    '#jh-host-pal button{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:10px;width:100%;height:34px;padding:0 8px;border-radius:6px;cursor:pointer}',
    '#jh-host-pal button.is-at{background:var(--accent-soft,rgba(37,99,235,.1))}',
    '#jh-host-pal .i{flex:none;display:grid;place-items:center;width:18px;height:18px;color:var(--muted,#646e7d)}',
    '#jh-host-pal .i svg{width:18px;height:18px}',
    '#jh-host-pal .is-at .i{color:var(--accent,#2563eb)}',
    '#jh-host-pal .n{flex:none;white-space:nowrap}',
    '#jh-host-pal .u{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted,#646e7d);font-size:12px}',
    '#jh-host-pal .k{flex:none;min-width:22px;padding:1px 6px;border:1px solid var(--border,#d9dde4);border-radius:4px;color:var(--muted,#646e7d);font:12px/1.4 ui-monospace,Consolas,monospace;text-align:center;box-sizing:border-box}',
    '#jh-host-pal .none{padding:10px 8px;color:var(--muted,#646e7d)}',
    '#jh-host-pal .foot{flex:none;padding:6px 14px;border-top:1px solid var(--border,#d9dde4);color:var(--muted,#646e7d);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.jh-host-starter{max-width:none !important;margin:8px 0 20px;padding:14px 0;border-block:1px solid rgba(127,127,127,.35);font-size:14px;cursor:default}',
    '.jh-host-starter p{margin:0 0 10px;opacity:.75}',
    '.jh-host-starter div{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:6px}',
    '.jh-host-starter span{min-width:10em;white-space:nowrap;opacity:.75;font-size:13px}',
    '.jh-host-starter button,.jh-host-ph button{all:unset;box-sizing:border-box;padding:5px 12px;border:1px solid rgba(127,127,127,.5);border-radius:6px;cursor:pointer;font-size:13px}',
    '.jh-host-starter button:hover,.jh-host-ph button:hover{background:rgba(37,99,235,.1)}',
    '.jh-host-starter button:focus-visible,.jh-host-ph button:focus-visible{outline:2px solid #2563eb;outline-offset:1px}',
    '.jh-host-starter button.is-main{background:#2563eb;border-color:#2563eb;color:#fff}',
    '.jh-host-rev{display:none;margin:8px 0 0}html.jh-host-edit .jh-host-rev{display:block}',
    '.jh-host-rev button{all:unset;box-sizing:border-box;padding:4px 10px;border-radius:6px;font-size:13px;color:var(--muted,#646e7d);background:var(--surface,rgba(127,127,127,.1));cursor:pointer}',
    '.jh-host-rev button:hover{color:var(--fg,#1e2530);background:var(--surface-2,rgba(127,127,127,.2))}',
    '.jh-host-rev button:focus-visible{outline:2px solid #2563eb;outline-offset:1px}',
    '.jh-host-ph{display:none;gap:6px;margin-left:10px}html.jh-host-edit .jh-host-ph{display:inline-flex}',
    '@media print{.jh-host-starter,.jh-host-draft,.jh-host-ph,.jh-host-rev{display:none !important}}'
  ].join('\n');
  (document.head || document.documentElement).appendChild(css);

  // ---- 小さな道具 -------------------------------------------------------------
  function make(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function esc(s) { return String(s).replace(/["\\]/g, ''); }
  function partOf(el) { return el ? el.getAttribute('data-jh-part') || '' : ''; }
  function block(id) { return main.querySelector('[data-jh-part][data-jh-id="' + esc(id) + '"]'); }
  function field(w) {
    if (w.doc) return main.querySelector('[data-jh-doc="' + esc(w.doc) + '"]');
    return main.querySelector('[data-jh-id="' + esc(w.id) + '"][data-jh-field="' + esc(w.field) + '"]');
  }
  function isBlock(el) { return el.nodeType === 1 && el.hasAttribute('data-jh-part') && !!el.getAttribute('data-jh-id'); }
  function blocksIn(box) { return Array.prototype.filter.call(box.children, isBlock); }
  function textOf(el) { return (el.innerText || el.textContent || '').replace(/\r\n/g, '\n'); }
  /** 続けて書ける欄か。ほかの欄 (カードの題など) は、今までどおり Enter で確定するだけ */
  function isFlow(el) {
    if (!el || !main.contains(el)) return false;
    var b = H.blockEl(el), re = b && b.getAttribute('data-jh-id') === el.getAttribute('data-jh-id') && FLOW[partOf(b)];
    return !!re && re.test(el.getAttribute('data-jh-field') || '');
  }
  function itemPath(f) { var m = /^((?:items\.\d+\.)*items)\.(\d+)(?:\.(?:text|label|title))?$/.exec(f || ''); return m ? { list: m[1], index: Number(m[2]) } : null; }
  function label(kind) { return H.L['k.' + kind] || kind; }
  function hint(kind) { return H.L['h.' + kind] || ''; }

  /** 欄の中のカーソルの位置 (文字の数)。選んでいるときはその始め */
  function offsetIn(el) {
    var s = window.getSelection();
    if (!s || !s.rangeCount || !el.contains(s.anchorNode)) return textOf(el).length;
    var q = s.getRangeAt(0), r = document.createRange();
    r.selectNodeContents(el); r.setEnd(q.startContainer, q.startOffset);
    return r.toString().length;
  }
  function collapsed() { var s = window.getSelection(); return !!s && s.isCollapsed; }
  function setCaret(el, at) {
    el.focus({ preventScroll: true });
    var left = at, tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null), n, last = null;
    while ((n = tw.nextNode())) { last = n; if (left <= n.nodeValue.length) break; left -= n.nodeValue.length; }
    var r = document.createRange();
    if (last) r.setStart(last, Math.min(left, last.nodeValue.length)); else r.selectNodeContents(el);
    r.collapse(true);
    var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  /** カーソルが欄の最初 (最後) の行にあるか */
  function atEdge(el, up) {
    var s = window.getSelection();
    if (!s || !s.rangeCount || !s.isCollapsed) return false;
    var r = s.getRangeAt(0), q = r.getBoundingClientRect ? r.getBoundingClientRect() : null, b = el.getBoundingClientRect();
    if (!q || !q.height) { var o = offsetIn(el), t = textOf(el); return up ? t.lastIndexOf('\n', o - 1) < 0 : t.indexOf('\n', o) < 0; }
    return up ? q.top - b.top < q.height * .9 : b.bottom - q.bottom < q.height * .9;
  }

  // ---- 待ち: 書き換えが済むまでは、欄の番号や id が決まらない --------------------------
  function track() { var k = 'w' + (++seq); inflight[k] = 1; return k; }
  function pendingAny() { return Object.keys(inflight).length > 0; }
  function later(fn) { if (pendingAny()) waiting.push(fn); else fn(null); }
  function send(m) { m.key = track(); H.tell(m); sync(); return m.key; }
  function busy() { return !!(D || H.cur() || pendingAny()); }
  /** 書いている最中かをエディタに知らせる。エディタは、その間は枠を読み直さない */
  function sync() {
    var b = busy();
    if (b !== wasBusy) { wasBusy = b; H.tell({ type: 'busy', on: b }); }
    clearTimeout(idleTimer);
    if (!b) idleTimer = setTimeout(function () { if (!busy()) H.tell({ type: 'idle' }); }, 500);
    showStarter();
  }

  // ---- 書きかけの行 -------------------------------------------------------------
  function open(place, kind, value, o) {
    o = o || {};
    if (H.cur()) H.commit();
    if (D) commitDraft();
    D = { place: place, kind: kind || 'text', depth: o.depth || 1, indent: o.indent || 0, shown: o.shown || 0, lang: o.lang || '', hides: o.hides || null, own: !!o.own, hint: o.hint || '' };
    build(value || '', o.caret);
    H.hideBar();
    sync();
    return D;
  }
  function build(value, caret) {
    var d = D, kind = d.kind, root, el;
    if (kind === 'section') {
      root = el = make('h' + Math.min(6, d.depth + 1), 'jh-section-title');
    } else if (ITEMS[kind]) {
      var list = hostList(d);
      var li = make('li', kind === 'check' ? 'jh-check-item' : '');
      if (kind === 'check') {
        var lab = make('div', 'jh-check-label'); lab.appendChild(make('span', 'jh-check-box')); el = make('span', 'jh-check-text'); lab.appendChild(el); li.appendChild(lab);
      } else if (kind === 'step') {
        var body = make('div', 'jh-proc-content');
        li.className = 'jh-proc-step';
        li.appendChild(make('div', 'jh-proc-no', d.place.item ? String(d.place.item.index + 1) : '・')); el = make('div', 'jh-proc-title'); body.appendChild(el); li.appendChild(body);
      } else el = li;
      if (list) root = li;
      else { root = make(kind === 'num' || kind === 'step' ? 'ol' : 'ul', kind === 'check' ? 'jh-check-list' : kind === 'step' ? 'jh-proc-list' : 'jh-list'); root.appendChild(li); }
      if (d.indent + d.shown > 0) li.style.marginLeft = (d.indent + d.shown) * 1.6 + 'em';
    } else if (kind === 'callout') {
      root = make('div', 'callout is-warn'); root.appendChild(make('div', 'callout-kind', label('callout'))); el = make('div', 'callout-text'); root.appendChild(el);
    } else if (kind === 'code') {
      root = el = make('pre');
    } else if (kind === 'diagram') {
      root = make('div', 'jh-host-fig'); root.appendChild(make('div', 'jh-host-figview')); el = make('div'); root.appendChild(el);
    } else root = el = make('p', 'jh-text');
    root.classList.add('jh-host-draftbox');
    el.classList.add('jh-host-draft');
    el.setAttribute('data-ph', (kind === 'text' && d.hint) || hint(kind));
    el.textContent = value;
    d.root = root; d.el = el; d.multi = kind === 'code' || kind === 'diagram';
    H.quiet(function () {
      mount(d);
      try { el.contentEditable = 'plaintext-only'; } catch (e) { el.contentEditable = 'true'; }
      if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
      if (d.hides && block(d.hides)) block(d.hides).classList.add('jh-host-hidden');
      setCaret(el, caret == null ? value.length : caret);
    });
    if (el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    if (kind === 'diagram' && value) preview();
  }
  /** 項目を差し込む、今ある箇条書きの要素 { box, before }。なければ null (新しい箇条書きになる) */
  function hostList(d) {
    var p = d.place, g = p.ref && ghosts[p.ref];
    if (p.ref) return g && p.mode === 'next' && ITEMS[g.kind] ? { box: g.li.parentNode, before: g.li.nextSibling } : null;
    if (!p.item) return null;
    var b = block(p.item.id);
    if (!b) return null;
    var at = function (i) { return field({ id: p.item.id, field: p.item.list + '.' + i }) || field({ id: p.item.id, field: p.item.list + '.' + i + '.text' }) || field({ id: p.item.id, field: p.item.list + '.' + i + '.label' }) || field({ id: p.item.id, field: p.item.list + '.' + i + '.title' }); };
    var here = at(p.item.index), prev = at(p.item.index - 1), li = (here || prev) && (here || prev).closest('li');
    return li ? { box: li.parentNode, before: here ? li : li.nextSibling } : null;
  }
  /** 章の中の、最初のブロックの前 (題とひとことの後ろ) */
  function firstIn(box) { return blocksIn(box)[0] || null; }
  function mount(d) {
    var p = d.place, g = p.ref && ghosts[p.ref], list = ITEMS[d.kind] ? hostList(d) : null, b;
    d.li = ITEMS[d.kind] ? (d.root.tagName === 'LI' ? d.root : d.root.firstChild) : null;
    if (list) { list.box.insertBefore(d.root, list.before); return; }
    if (g) { var top = g.root.tagName === 'LI' ? g.root.closest('.jh-host-draftbox:not(li),[data-jh-part]') || g.root.parentNode : g.root; top.parentNode.insertBefore(d.root, top.nextSibling); return; }
    if (p.into && (b = block(p.into))) { b.insertBefore(d.root, firstIn(b)); return; }
    b = block(p.after || (p.item && p.item.id));
    if (b) { b.parentNode.insertBefore(d.root, b.nextSibling); return; }
    if (p.first) { main.insertBefore(d.root, firstIn(main)); return; }
    main.insertBefore(d.root, notesEl());
  }
  function dropDraft() {
    var d = D; if (!d) return;
    D = null; closePal();
    H.quiet(function () { if (d.root.parentNode) d.root.parentNode.removeChild(d.root); });
    if (d.hides && block(d.hides)) block(d.hides).classList.remove('jh-host-hidden');
    sync();
  }
  /** 種類を変える (文とカーソルはそのまま) */
  function setKind(kind, o) {
    var d = D, value = o && o.value != null ? o.value : textOf(d.el), at = o && o.caret != null ? o.caret : Math.min(offsetIn(d.el), value.length);
    closePal();
    H.quiet(function () { d.root.parentNode.removeChild(d.root); });
    // 箇条書きをやめたら、その箇条書きの後ろに書く
    if (ITEMS[d.kind] && !ITEMS[kind]) { d.indent = 0; d.shown = 0; if (d.place.ref) d.place = { ref: d.place.ref, mode: 'after' }; else if (d.place.item) d.place = { after: d.place.item.id }; }
    d.kind = kind;
    if (o && o.depth) d.depth = o.depth;
    if (o && o.lang != null) d.lang = o.lang;
    build(value, at);
    sync();
  }
  /** 確定して送る。空なら捨てる。@returns 送った key か null */
  function commitDraft() {
    var d = D; if (!d) return null;
    var value = textOf(d.el).replace(/\n+$/, '');
    if (!value.trim()) {
      var own = d.own && d.hides;
      dropDraft();
      if (own) send({ type: 'remove', id: own }); // 元からある文を空にしたので、消す
      return null;
    }
    D = null; closePal(); clearTimeout(figTimer);
    var key = send({ type: 'write', place: d.place, kind: d.kind, value: value, depth: d.depth, indent: d.indent, lang: d.lang, replace: d.hides });
    d.value = value;
    toGhost(key, d);
    sync();
    return key;
  }
  function toGhost(key, d) {
    H.quiet(function () { d.el.removeAttribute('contenteditable'); d.el.classList.remove('jh-host-draft'); d.root.classList.add('jh-host-sent'); });
    ghosts[key] = d;
  }

  // ---- 行の頭の記号と、/ の一覧 ------------------------------------------------------
  /** 行の頭の記号を読む。@returns { n 記号の長さ, kind, depth?, lang? } か null。全角の記号と空白も受ける */
  function mark(text) {
    var s = text.replace(/[\u3000\u00a0]/g, ' '), m;
    if ((m = /^([#＃]{1,3}) /.exec(s))) return { n: m[0].length, kind: 'section', depth: m[1].length };
    if ((m = /^[-*・ー－＊] /.exec(s))) return { n: m[0].length, kind: 'list' };
    if ((m = /^[1１][.．)） ]? /.exec(s)) && /[.．)）]/.test(m[0])) return { n: m[0].length, kind: 'num' };
    if ((m = /^[[［「] ?[\]］」] /.exec(s))) return { n: m[0].length, kind: 'check' };
    if ((m = /^[>＞] /.exec(s))) return { n: m[0].length, kind: 'callout' };
    if ((m = /^(?:```|｀｀｀)([\w-]*)[ \n]/.exec(s))) return { n: m[0].length, kind: 'code', lang: m[1] };
    return null;
  }
  /**
   * カーソルの前の / を探す。行の頭か空白の後ろだけ (URL や日付では開かない)。@returns 始まりの位置か -1。
   * 日本語・中国語の入力では / のキーで ・ や 、 が入るので、行の頭のそれも / と見る
   */
  function slashAt(head) {
    var m = /(^|[\s\u3000])[/／]([^\s\u3000/／]{0,20})$/.exec(head);
    if (m) return m.index + m[1].length;
    return /^[・、][^\s\u3000]{0,12}$/.test(head) ? 0 : -1;
  }
  /** 今書いている欄 (新しい行か、直している文) */
  function writing() { var c = H.cur(); return D ? D.el : c && isFlow(c.el) ? c.el : null; }
  function auto() {
    var el = writing();
    if (H.format && H.format.typing()) return; // 書式の付け外しは、行の頭の記号や / と見ない
    if (!el || composing || (D && D.multi)) { if (pal) closePal(); return; }
    var text = textOf(el), at = offsetIn(el), m = mark(text);
    if (m && at >= m.n && (D ? D.kind === 'text' : /^(text|placeholder)$/.test(partOf(H.blockEl(el))))) {
      var rest = text.slice(m.n);
      if (D) setKind(m.kind, { depth: m.depth, lang: m.lang, value: rest, caret: at - m.n });
      else remake(m.kind, rest, { depth: m.depth, lang: m.lang, caret: at - m.n });
      return;
    }
    var head = text.slice(0, at);
    if (pal && pal.fixed) { // Ctrl+Space で開いたときは、そこから後ろが絞り込む文字
      if (at >= pal.from && !/\s/.test(head.slice(pal.from))) openPal(pal.from, true); else closePal();
      return;
    }
    var from = slashAt(head);
    if (from >= 0) openPal(from, false); else if (pal) closePal();
  }
  /** 直している文を、別の種類の行として書き直す (元のブロックと入れ替わる) */
  function remake(kind, value, o) {
    var b = H.blockEl(H.cur().el), id = b.getAttribute('data-jh-id'), place = placeBefore(b);
    H.cancel();
    open(place, kind, value, { depth: o.depth, lang: o.lang, caret: o.caret, hides: id, own: partOf(b) !== 'placeholder' });
  }
  function flush() { var q = held; held = []; q.forEach(apply); }
  document.addEventListener('compositionstart', function () { composing = true; }, true);
  document.addEventListener('compositionend', function () {
    composing = false;
    // 変換が確定した文字が入ってから
    setTimeout(function () { auto(); flush(); }, 0);
  }, true);
  document.addEventListener('input', function (ev) {
    var el = writing();
    if (!el || ev.target !== el) return;
    if (D && textOf(D.el) === '\n') D.el.textContent = '';
    auto();
    if (D && D.kind === 'diagram') { clearTimeout(figTimer); figTimer = setTimeout(preview, 250); }
    showStarter(); placePal(); // 始め方の案内が消えると、行の位置が変わる
  }, true);
  function preview() { if (D && D.kind === 'diagram') H.tell({ type: 'figure-preview', text: textOf(D.el) }); }

  // ---- 部品の一覧 -----------------------------------------------------------------
  function parts(key) { try { return JSON.parse(H.L[key] || '[]'); } catch (e) { return []; } }
  function iconEl(name) { var ic = make('span', 'i'); ic.innerHTML = (H.icons || {})[name] || ''; return ic; }
  function buildPal() {
    palEl = make('div'); palEl.id = 'jh-host-pal'; document.body.appendChild(palEl);
    var panes = make('div', 'panes'); palEl.appendChild(panes);
    palCats = make('div', 'cats'); panes.appendChild(palCats);
    palList = make('div', 'list'); palList.setAttribute('role', 'listbox'); panes.appendChild(palList);
    palEl.appendChild(make('div', 'foot', H.L['pal.keys'] || ''));
    var at = function (ev, box) { var b = ev.target.closest('button'); return pal && b && box.contains(b) ? Number(b.getAttribute('data-i')) : -1; };
    palEl.addEventListener('mousedown', function (ev) { ev.preventDefault(); ev.stopPropagation(); }, true);
    palEl.addEventListener('mousemove', function (ev) { var i = at(ev, palList); if (i >= 0) markPal(i, false); });
    palEl.addEventListener('click', function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      var i = at(ev, palList), c = at(ev, palCats);
      if (i >= 0) pick(pal.items[i]); else if (c >= 0) showCat(c);
    }, true);
  }
  /** 種類を切り替える。そこまでに打った文字は絞り込みに使わない (入れるときに / と一緒に消える) */
  function showCat(i) { pal.home = i; pal.skip = pal.typed; pal.at = 0; openPal(pal.from, pal.fixed); }
  /**
   * 左に種類、右に部品。/ の直後は「よく使う」。打った文字が種類の文字 (図・表など) ならその種類を、ほかは全部の種類から名前で探す。
   * from: 絞り込む文字の始まり (/ の位置)。fixed: Ctrl+Space で開いた (/ はない)
   */
  function openPal(from, fixed) {
    var el = writing(); if (!el) return;
    if (!palEl) buildPal();
    var text = textOf(el), to = offsetIn(el), slash = !fixed && /[/／]/.test(text.charAt(from));
    var typed = text.slice(from + (fixed ? 0 : 1), to), same = pal && pal.from === from && pal.el === el ? pal : null;
    var skip = same && typed.length >= same.skip ? same.skip : 0, q = typed.slice(skip).trim().toLowerCase();
    var all = parts('palette'), cats = parts('cats').filter(function (g) { return g.fav || all.some(function (c) { return c.group === g.name; }); });
    var home = same ? same.home : 0, cat = home, inCat = function (c) { return cats[cat].fav ? c.fav : c.group === cats[cat].name; };
    var has = function (v) { return String(v || '').toLowerCase().indexOf(q) >= 0; }, named = function (c) { return has(c.name) || has(c.part || c.kind) || has(c.also); };
    var items, extra = -1, word = !q ? -1 : cats.findIndex(function (g) { return !g.fav && [g.key].concat((g.also || '').split(' ')).some(function (w) { return w && w.toLowerCase() === q; }); });
    if (!cats.length) { closePal(); return; }
    if (!q) items = all.filter(inCat); else {
      // 名前が合うものを先に、説明だけが合うものは後に
      items = all.filter(named).concat(all.filter(function (c) { return !named(c) && has(c.use); }));
      items.sort(function (a, b) { return (b.name.toLowerCase().indexOf(q) === 0) - (a.name.toLowerCase().indexOf(q) === 0); });
      if (word >= 0) {
        cat = word;
        var own = all.filter(inCat); extra = own.length;
        items = own.concat(items.filter(function (c) { return named(c) && !inCat(c); }));
      }
    }
    if (!items.length && !slash) { closePal(); return; } // ・ や 、 で始まるふつうの文
    pal = { items: items, at: same && same.q === q && same.cat === cat ? same.at : 0, q: q, typed: typed.length, skip: skip, home: home, cat: cat, cats: cats, from: from, to: to, fixed: !!fixed, el: el, left: same ? same.left : null }; // 左の位置は打つたびに動かさない
    palCats.textContent = '';
    cats.forEach(function (g, i) {
      var b = make('button'), n = make('span', 'c'), k = g.key ? g.name.toLowerCase().indexOf(g.key.toLowerCase()) : -1;
      b.type = 'button'; b.title = g.name; b.setAttribute('data-i', String(i)); b.appendChild(iconEl(g.icon));
      if (k < 0) n.textContent = g.name; else { // 打てば開く文字に下線を付ける
        n.appendChild(document.createTextNode(g.name.slice(0, k))); n.appendChild(make('u', '', g.name.slice(k, k + g.key.length))); n.appendChild(document.createTextNode(g.name.slice(k + g.key.length)));
      }
      b.appendChild(n); palCats.appendChild(b);
    });
    palList.textContent = ''; palList.scrollTop = 0;
    items.forEach(function (c, i) {
      if (i === extra) palList.appendChild(make('div', 'group', H.L['pal.more'] || ''));
      var b = make('button'); b.type = 'button'; b.setAttribute('data-i', String(i)); b.setAttribute('role', 'option');
      b.appendChild(iconEl(c.icon)); b.appendChild(make('span', 'n', c.name)); b.appendChild(make('span', 'u', c.use || '')); if (c.mark) b.appendChild(make('span', 'k', c.mark));
      b.title = c.use || '';
      palList.appendChild(b);
    });
    if (!items.length) palList.appendChild(make('div', 'none', H.L['pal.none'] || ''));
    palEl.classList.toggle('is-narrow', window.innerWidth < 420);
    palEl.style.display = 'flex';
    placePal();
    markPal(pal.at, true);
  }
  function placePal() {
    if (!pal) return;
    var el = pal.el, cats = pal.cats;
    // カーソルの下に出す。下に入らなければ広いほうに。高さは種類の列に合わせ、中身が替わっても変えない
    var s = window.getSelection(), c = s && s.rangeCount ? s.getRangeAt(0).getBoundingClientRect() : null, r = el.getBoundingClientRect();
    if (!c || !c.height) c = r;
    var panes = palCats.parentNode; panes.style.height = '';
    var foot = palEl.lastChild.offsetHeight + 2, want = Math.max(cats.length * 32, 8 * 34) + 12, below = window.innerHeight - c.bottom - 16, above = c.top - 16;
    var under = want + foot <= below || below >= above, h = Math.max(110, Math.min(want, (under ? below : above) - foot));
    panes.style.height = h + 'px';
    if (pal.left == null) pal.left = Math.max(8, Math.min((c === r ? r.left : c.left) - 12, window.innerWidth - palEl.offsetWidth - 8));
    H.place(palEl, pal.left, under ? c.bottom + 8 : Math.max(8, c.top - h - foot - 8));
  }
  // 一覧を開いたあとに行が動いても、書いている行に重ねない
  window.addEventListener('scroll', function (ev) { if (pal && !(ev.target.nodeType === 1 && palEl.contains(ev.target))) placePal(); }, { passive: true, capture: true });
  window.addEventListener('resize', placePal);
  function closePal() { pal = null; if (palEl) palEl.style.display = 'none'; }
  function markPal(at, scroll) {
    pal.at = at;
    // 名前で探しているときは、選んでいる部品の種類を左に示す
    var it = pal.items[at], on = pal.q && it ? pal.cats.findIndex(function (g) { return g.name === it.group; }) : pal.cat;
    Array.prototype.forEach.call(palCats.children, function (b, i) { b.classList.toggle('is-on', i === on); });
    Array.prototype.forEach.call(palList.querySelectorAll('button'), function (b, i) {
      var on = i === at; b.classList.toggle('is-at', on); b.setAttribute('aria-selected', String(on));
      if (!on || !scroll) return;
      var top = b.offsetTop - (b.previousElementSibling && b.previousElementSibling.className === 'group' ? b.previousElementSibling.offsetHeight : 0);
      if (top < palList.scrollTop) palList.scrollTop = top;
      else if (b.offsetTop + b.offsetHeight > palList.scrollTop + palList.clientHeight) palList.scrollTop = b.offsetTop + b.offsetHeight - palList.clientHeight;
    });
  }
  function movePal(dir) { var n = pal.items.length; if (n) markPal((pal.at + dir + n) % n, true); }
  /** 選んだ部品を入れる。行に / だけならその行が、文があれば文を残して次の行がその部品になる */
  function pick(c) {
    var p = pal, el = writing();
    if (!c || !p || !el) return;
    H.tell({ type: 'part-used', id: c.id });
    var text = textOf(el), rest = text.slice(0, p.from) + text.slice(p.to), o = { depth: c.depth }, place, hides = null;
    closePal();
    if (D) {
      place = D.place; hides = D.hides;
      if (rest.trim()) {
        if (c.kind && p.fixed && c.kind !== 'table' && D.kind === 'text' && !text.slice(0, p.from).trim()) { setKind(c.kind, { value: rest, depth: c.depth, caret: 0 }); return; }
        D.el.textContent = rest.replace(/\s+$/, '');
        var wrote = D.kind === 'section' ? 'next' : 'after'; place = { ref: commitDraft(), mode: wrote }; hides = null;
      } else if (c.kind && c.kind !== 'table') { setKind(c.kind, { value: '', depth: c.depth, caret: 0 }); return; } else {
        var d = D; D = null;
        H.quiet(function () { if (d.root.parentNode) d.root.parentNode.removeChild(d.root); });
        if (ITEMS[d.kind]) place = place.ref ? { ref: place.ref, mode: 'after' } : place.item ? { after: place.item.id } : place;
      }
    } else {
      var b = H.blockEl(el), id = b.getAttribute('data-jh-id'), part = partOf(b);
      if (!rest.trim() && part === 'text') { place = placeBefore(b); hides = id; H.cancel(); } else {
        place = part === 'section' ? { into: id } : { after: id };
        if (rest.trim()) { el.textContent = rest.replace(/\s+$/, ''); H.commit(); } else H.cancel();
      }
      o.own = !!hides;
    }
    if (c.kind && c.kind !== 'table') { o.hides = hides; open(place, c.kind, '', o); return; }
    // 表とほかの部品は、見本を入れてから中を直す
    send(c.part ? { type: 'write', place: place, part: c.part, replace: hides } : { type: 'write', place: place, kind: 'table', value: '', replace: hides });
  }

  // ---- キー ----------------------------------------------------------------------
  function stop(ev) { ev.preventDefault(); ev.stopPropagation(); }
  /** @returns {boolean} ここで受け持ったか */
  function key(ev) {
    if (R && ev.target === sink) return rangeKey(ev);
    var cur = H.cur(), el = D ? D.el : cur ? cur.el : null;
    if (!el || !(ev.target === el || el.contains(ev.target))) return false;
    if (ev.isComposing || composing || ev.keyCode === 229) { ev.stopPropagation(); return true; }
    var k = ev.key, mod = ev.ctrlKey || ev.metaKey;
    if (pal) {
      if (k === 'ArrowDown' || k === 'ArrowUp') { stop(ev); movePal(k === 'ArrowDown' ? 1 : -1); return true; }
      // 左右は、文字を打つ前だけ種類の切り替え。打ったあとはカーソルを動かす
      if ((k === 'ArrowLeft' || k === 'ArrowRight') && !pal.q && !ev.shiftKey && !mod && !ev.altKey) { stop(ev); showCat((pal.cat + (k === 'ArrowRight' ? 1 : -1) + pal.cats.length) % pal.cats.length); return true; }
      if ((k === 'Enter' || k === 'Tab') && pal.items.length) { stop(ev); pick(pal.items[pal.at]); return true; }
      if (k === 'Escape') { stop(ev); closePal(); return true; }
    }
    if (D) return draftKey(ev, k, mod);
    return fieldKey(ev, k, mod, cur);
  }
  function draftKey(ev, k, mod) {
    var d = D, text = textOf(d.el);
    if ((k === ' ' || ev.code === 'Space') && ev.ctrlKey) { stop(ev); if (pal) closePal(); else if (!d.multi) openPal(offsetIn(d.el), true); return true; }
    if (k === 'Enter' && (d.multi ? mod : !ev.shiftKey)) { stop(ev); enter(); return true; }
    if (k === 'Enter') { stop(ev); document.execCommand('insertText', false, '\n'); return true; }
    if (k === 'Escape') { stop(ev); commitDraft(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); return true; }
    if (k === 'Tab') {
      stop(ev);
      var dir = ev.shiftKey ? -1 : 1;
      if (d.kind === 'section') setKind('section', { depth: Math.max(1, Math.min(3, d.depth + dir)) });
      else if (d.kind === 'list' || d.kind === 'num') { d.indent = Math.max(-2, Math.min(2, d.indent + dir)); d.li.style.marginLeft = Math.max(0, d.indent + d.shown) * 1.6 + 'em'; }
      else if (d.multi) document.execCommand('insertText', false, '  ');
      return true;
    }
    if (k === 'Backspace' && !mod && collapsed() && offsetIn(d.el) === 0) {
      stop(ev);
      if (d.kind !== 'text') { setKind('text', { caret: 0 }); return true; }
      var to = flowBefore(d.root);
      if (!text.trim()) { dropDraft(); if (to) goTo(to, 'end'); return true; }
      if (!to) return true;
      var w = H.where(to);
      D = null; d.value = text;
      toGhost(send({ type: 'join', to: { id: w.id, field: w.field }, value: text }), d);
      return true;
    }
    if ((k === 'ArrowUp' || k === 'ArrowDown') && !mod && !ev.shiftKey && !ev.altKey && atEdge(d.el, k === 'ArrowUp')) { stop(ev); step(d.root, k === 'ArrowUp' ? -1 : 1); return true; }
    if (mod && /^[szySZY]$/.test(k)) {
      // Ctrl+Z は、打った文字があればその中で戻す
      if (/^[zyZY]$/.test(k) && text) { ev.stopPropagation(); return true; }
      commitDraft();
      return false; // 保存・元に戻すは、エディタへ渡す
    }
    ev.stopPropagation();
    return true;
  }
  function enter() {
    var d = D, text = textOf(d.el).replace(/\n$/, ''), at = d.multi ? text.length : offsetIn(d.el), rest = text.slice(at), item = ITEMS[d.kind];
    if (!text.trim()) {
      if (item && d.indent + d.shown > 0) { d.indent--; d.li.style.marginLeft = Math.max(0, d.indent + d.shown) * 1.6 + 'em'; }
      else if (d.kind !== 'text') setKind('text', { value: '' });
      return;
    }
    if (!text.slice(0, at).trim()) return;
    d.el.textContent = text.slice(0, at);
    var shown = d.indent + d.shown, kind = item ? d.kind : 'text', k = commitDraft();
    open({ ref: k, mode: 'next' }, kind, rest, { caret: 0, shown: item ? shown : 0 });
  }
  function fieldKey(ev, k, mod, cur) {
    var el = cur.el, w = H.where(el), flow = isFlow(el);
    if (k === 'Enter' && !ev.shiftKey && !mod && w.doc === 'meta.title') {
      stop(ev); H.commit();
      if (!firstIn(main)) open({}, 'text', '');
      return true;
    }
    if (isCell(el, w)) return cellKey(ev, k, mod, el, w);
    if (!flow) return false;
    var at = offsetIn(el), text = textOf(el), item = itemPath(w.field), b = H.blockEl(el), part = partOf(b);
    if (k === 'Enter' && !ev.shiftKey && !mod) {
      stop(ev);
      var kind = part === 'checklist' ? 'check' : part === 'procedure' ? 'step' : part === 'list' ? (b.tagName === 'OL' ? 'num' : 'list') : 'text';
      var head = text.slice(0, at), rest = text.slice(at);
      if (!text.trim()) { // 空にした項目・文は消して、そこから続ける
        if (part === 'placeholder' || part === 'section' || part === 'checklist' || part === 'procedure') { H.cancel(); return true; }
        var prev = placeBefore(b);
        H.commit();
        later(function () { open(item ? { after: w.id } : prev, 'text', ''); });
        return true;
      }
      if (!head.trim()) { // 行頭の Enter は、前に 1 行あける
        var ahead = item ? { item: { id: w.id, list: item.list, index: item.index } } : placeBefore(b);
        H.commit();
        open(ahead, kind, '');
        return true;
      }
      el.textContent = head;
      H.commit();
      open(item ? { item: { id: w.id, list: item.list, index: item.index + 1 } } : part === 'section' ? { into: w.id } : { after: w.id }, kind, rest, { caret: 0 });
      return true;
    }
    if ((k === ' ' || ev.code === 'Space') && ev.ctrlKey) {
      stop(ev);
      if (pal) closePal(); else openPal(at, true);
      return true;
    }
    if (k === 'Tab') {
      stop(ev);
      if (part !== 'list') return true;
      H.commit();
      later(function () { send({ type: 'indent', id: w.id, field: w.field, dir: ev.shiftKey ? -1 : 1 }); });
      return true;
    }
    if (k === 'Backspace' && !mod && collapsed() && at === 0 && text && part !== 'placeholder') {
      var to = item && item.index === 0 ? null : flowBefore(item ? el : b);
      if (part === 'section' || part === 'callout') { stop(ev); H.commit(); later(function () { send({ type: 'turn', id: w.id, kind: 'text' }); }); return true; }
      stop(ev);
      if (!to) return true;
      var q = H.where(to);
      H.cancel();
      send({ type: 'join', to: { id: q.id, field: q.field }, value: text, from: { id: w.id, field: w.field } });
      return true;
    }
    if ((k === 'ArrowUp' || k === 'ArrowDown') && !mod && !ev.shiftKey && !ev.altKey && atEdge(el, k === 'ArrowUp')) { stop(ev); step(el, k === 'ArrowUp' ? -1 : 1); return true; }
    return false;
  }

  // ---- 場所と移動 ------------------------------------------------------------------
  function placeBefore(b) {
    var p = b.previousElementSibling;
    while (p && !isBlock(p)) p = p.previousElementSibling;
    if (p) return { after: p.getAttribute('data-jh-id') };
    var up = b.parentNode.closest('[data-jh-part]');
    return up ? { into: up.getAttribute('data-jh-id') } : { first: true };
  }
  function flowFields() { return Array.prototype.filter.call(main.querySelectorAll('[data-jh-field]'), function (e) { return isFlow(e) && (e.offsetParent !== null || !e.getClientRects().length); }); }
  /** すぐ前の続けて書ける欄。間に図や表があれば null (つなぐと、図をまたいでしまうため) */
  function flowBefore(el) {
    var all = flowFields().filter(function (f) { return f !== el && !!(f.compareDocumentPosition(el) & 4) && !f.contains(el); });
    var f = all[all.length - 1];
    if (!f) return null;
    var between = Array.prototype.some.call(main.querySelectorAll('[data-jh-part]'), function (b) {
      return !FLOW[partOf(b)] && !b.contains(el) && !!(f.compareDocumentPosition(b) & 4) && !!(b.compareDocumentPosition(el) & 4);
    });
    return between || partOf(H.blockEl(f)) === 'placeholder' ? null : f;
  }
  function step(from, dir) {
    var all = [document.querySelector('.jh-cover [data-jh-doc="meta.title"]')].filter(Boolean).concat(flowFields());
    var side = all.filter(function (f) { return f !== from && !f.contains(from) && !!(from.compareDocumentPosition(f) & (dir > 0 ? 4 : 2)); });
    var to = dir > 0 ? side[0] : side[side.length - 1];
    if (to) goTo(to, dir > 0 ? 'start' : 'end');
    else if (dir > 0 && (!D || textOf(D.el).trim())) open(placeAt(Infinity), 'text', '');
  }
  /** 今の欄を確定してから、別の欄を直し始める。確定で番号がずれる項目は、ずれた番号を追う */
  function goTo(el, caret) {
    var w = H.where(el), p = D && textOf(D.el).trim() && D.place.item, it = itemPath(w.field);
    if (p && it && p.id === w.id && p.list === it.list && it.index >= p.index) w.field = w.field.replace(/(\d+)(\.(?:text|label|title))?$/, function (_, n, t) { return Number(n) + 1 + (t || ''); });
    if (D) commitDraft(); else if (H.cur()) H.commit();
    later(function () {
      var f = field(w);
      if (f && partOf(H.blockEl(f)) === 'placeholder') fillPlaceholder(w.id, 'text'); else if (f) H.begin(f, caret);
    });
  }
  // ---- 表のセル: Markdown 表示の表 (MarkdownTableEdit.js) と同じキー ---------------------
  var ARROWS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  function isCell(el, w) { return /^(rows\.\d+\.\d+|columns\.\d+(\.label)?)$/.test(w.field || '') && partOf(H.blockEl(el)) === 'table'; }
  /** 行・列のキー。Shift がなければ行、あれば列。足すキー (; と +) は配列で + ; : = になり、Shift+- は物理キーで見る */
  function structure(ev) {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return null;
    if (ev.shiftKey && ev.code === 'Minus') return 'col-del';
    if (ev.shiftKey && /^[+;:=]$/.test(ev.key)) return 'col-add';
    if (!ev.shiftKey && /^[+;=]$/.test(ev.key)) return 'row-add';
    if (!ev.shiftKey && ev.key === '-') return 'row-del';
    return null;
  }
  /** 表の升目。g[行][列] にそこを占めるセル */
  function gridOf(table) {
    var g = Array.prototype.map.call(table.rows, function () { return []; });
    Array.prototype.forEach.call(table.rows, function (tr, y) {
      var x = 0;
      Array.prototype.forEach.call(tr.cells, function (cell) {
        while (g[y][x]) x++;
        for (var i = 0; i < cell.rowSpan && g[y + i]; i++) for (var j = 0; j < cell.colSpan; j++) g[y + i][x + j] = cell;
      });
    });
    return g;
  }
  function cellKey(ev, k, mod, el, w) {
    var td = el.closest('td,th'), tr = td && td.parentNode, table = tr && tr.closest('table');
    if (!table) return false;
    // つながったセルがあると、並びの何番目かと列の番号が合わない。升目に置き直して数える
    var g = gridOf(table), rows = table.rows, r = tr.rowIndex, c = g[r].indexOf(td), cols = g[0].length, head = table.tHead ? 1 : 0;
    var at = function (y, x) { var cell = g[y] && g[y][x]; return cell ? (cell.hasAttribute('data-jh-field') ? cell : cell.querySelector('[data-jh-field]')) : null; };
    var act = structure(ev), arrow = ARROWS[k], n = r - head; // n はデータの行の番号 (見出しは -1)
    if (act) {
      stop(ev);
      if ((act === 'row-del' && n < 0) || (act === 'col-del' && cols < 2)) return true;
      var y = act === 'row-add' ? n + 1 : act === 'row-del' ? Math.min(n, rows.length - head - 2) : n;
      change(w, act, w.field, y, act === 'col-add' ? c + 1 : act === 'col-del' ? Math.min(c, cols - 2) : c);
      return true;
    }
    if (arrow && ev.shiftKey && !mod && !ev.altKey && textEnd(el, arrow)) { // セルの端まで文字を選んだら、セルの範囲へ
      var y4 = r + (arrow[0] > 0 ? td.rowSpan : arrow[0]), x4 = c + (arrow[1] > 0 ? td.colSpan : arrow[1]);
      stop(ev);
      if (g[y4] && g[y4][x4]) setRange(w.id, [r, c], [y4, x4]);
      return true;
    }
    if (arrow && mod && !ev.altKey && !ev.shiftKey) { // カーソルがどこにあっても隣のセルへ。端では何もしない
      stop(ev);
      var to = at(r + (arrow[0] > 0 ? td.rowSpan : arrow[0]), c + (arrow[1] > 0 ? td.colSpan : arrow[1])); if (to) goTo(to, 'end');
      return true;
    }
    if (k === 'Tab' && !mod) {
      stop(ev);
      var y2 = r, x = c + (ev.shiftKey ? -1 : td.colSpan);
      while (!ev.shiftKey && x < cols && g[y2][x].parentNode !== tr) x++; // 上の行から続くセルは、もう通った
      if (x >= cols) { x = 0; y2++; }
      if (x < 0) { x = cols - 1; y2--; }
      if (y2 >= rows.length) change(w, 'row-add', w.field, rows.length - head, 0); // 最後のセルの Tab は行を足す
      else { var t = at(y2, x); if (t) goTo(t, 'all'); }
      return true;
    }
    if (k === 'Enter' && !mod && !ev.altKey) {
      stop(ev);
      if (ev.shiftKey) { document.execCommand('insertText', false, '\n'); return true; }
      var below = at(r + td.rowSpan, c); if (below) goTo(below, 'end'); else H.commit();
      return true;
    }
    if (arrow && !mod && !ev.altKey && !ev.shiftKey) {
      var dir = arrow[0] || arrow[1];
      if (arrow[0] ? !atEdge(el, dir < 0) : !collapsed() || offsetIn(el) !== (dir < 0 ? 0 : textOf(el).length)) return false;
      var y3 = r + (arrow[0] > 0 ? td.rowSpan : arrow[0]), x3 = c + (arrow[1] > 0 ? td.colSpan : arrow[1]);
      if (x3 >= cols) { x3 = 0; y3++; }
      if (x3 < 0) { x3 = cols - 1; y3--; }
      var near = at(y3, x3);
      stop(ev);
      if (near) goTo(near, arrow[0] || dir < 0 ? 'end' : 'start');
      else if (arrow[0]) step(table, dir); // 表の上・下へ出る
      return true;
    }
    return false;
  }
  // ---- 表のセルの範囲選択: ドラッグ・Shift+クリック・Shift+矢印 (Markdown 表示の表と同じ) ---------
  // 見えない入力欄 (sink) がキーとコピー・貼り付けを受ける。場所は升目の [行, 列] で持ち、描き直されても塗り直せるようにする
  var R = null, sink = null, dragFrom = null, dropClick = false;
  function cellAt(t) {
    var td = t && t.closest ? t.closest('td,th') : null, b = td && main.contains(td) ? H.blockEl(td) : null;
    if (!b || partOf(b) !== 'table') return null;
    var g = gridOf(td.closest('table')), r = td.parentNode.rowIndex;
    return { id: b.getAttribute('data-jh-id'), at: [r, g[r].indexOf(td)] };
  }
  function tableOf(id) { var b = block(id); return b ? b.querySelector('table') : null; }
  function areaOf(g, a, f) {
    var clampY = function (v) { return Math.max(0, Math.min(g.length - 1, v)); }, clampX = function (v) { return Math.max(0, Math.min(g[0].length - 1, v)); };
    var q = { y1: clampY(Math.min(a[0], f[0])), y2: clampY(Math.max(a[0], f[0])), x1: clampX(Math.min(a[1], f[1])), x2: clampX(Math.max(a[1], f[1])) };
    for (var grew = true; grew;) { // つながったセルは、まるごと入れる
      grew = false;
      g.forEach(function (row, y) {
        row.forEach(function (cell, x) {
          if (y >= q.y1 && y <= q.y2 && x >= q.x1 && x <= q.x2) return;
          for (var i = q.y1; i <= q.y2; i++) for (var j = q.x1; j <= q.x2; j++) if (g[i][j] === cell) {
            q.y1 = Math.min(q.y1, y); q.y2 = Math.max(q.y2, y); q.x1 = Math.min(q.x1, x); q.x2 = Math.max(q.x2, x); grew = true; return;
          }
        });
      });
    }
    return q;
  }
  function paintRange() {
    Array.prototype.forEach.call(main.querySelectorAll('.jh-host-range'), function (c) { c.classList.remove('jh-host-range'); });
    var table = R && tableOf(R.id);
    if (!table || !table.rows.length) { R = null; return; }
    var g = gridOf(table); R.area = areaOf(g, R.a, R.f); R.head = table.tHead ? 1 : 0; R.h = g.length; R.w = g[0].length;
    for (var y = R.area.y1; y <= R.area.y2; y++) for (var x = R.area.x1; x <= R.area.x2; x++) if (g[y][x]) g[y][x].classList.add('jh-host-range');
  }
  function setRange(id, a, f) {
    if (D) commitDraft(); else if (H.cur()) H.commit();
    R = { id: id, a: a, f: f };
    paintRange();
    if (!R) return;
    if (!sink) {
      sink = make('textarea', 'jh-host-sink'); sink.setAttribute('aria-hidden', 'true'); sink.tabIndex = -1;
      sink.addEventListener('blur', function () { setTimeout(function () { if (R && document.activeElement !== sink) clearRange(); }, 0); });
      sink.addEventListener('input', function () { sink.value = ' '; sink.select(); });
      document.body.appendChild(sink);
    }
    var s = window.getSelection(); if (s) s.removeAllRanges();
    sink.value = ' '; sink.focus({ preventScroll: true }); sink.select(); // 何か選んでいないと、コピーの知らせが来ない
    H.hideBar();
  }
  function clearRange() { if (!R) return; R = null; paintRange(); }
  /** 選んだ文字の端が、欄のその向きの端にあるか */
  function textEnd(el, arrow) {
    var s = window.getSelection(); if (!s || !s.focusNode || !el.contains(s.focusNode)) return false;
    var r = document.createRange(); r.selectNodeContents(el); r.setEnd(s.focusNode, s.focusOffset);
    var off = r.toString().length, len = textOf(el).length;
    if ((arrow[0] || arrow[1]) < 0 ? off === 0 : off >= len) return true;
    return !!arrow[0] && textOf(el).indexOf('\n') < 0 && el.offsetHeight < 2 * (parseFloat(getComputedStyle(el).lineHeight) || 20);
  }
  function nameOf(y, x) { return y < R.head ? 'columns.' + x : 'rows.' + (y - R.head) + '.' + x; }
  function rangeText() {
    var g = gridOf(tableOf(R.id)), q = R.area, out = [];
    for (var y = q.y1; y <= q.y2; y++) {
      var line = [];
      for (var x = q.x1; x <= q.x2; x++) {
        var cell = g[y][x], own = cell && !(g[y - 1] && g[y - 1][x] === cell) && g[y][x - 1] !== cell; // つながりの左上だけ
        var f = own ? (cell.hasAttribute('data-jh-field') ? cell : cell.querySelector('[data-jh-field]')) : null, v = f ? textOf(f).replace(/\n+$/, '') : '';
        line.push(/[\t\n"]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
      }
      out.push(line.join('\t'));
    }
    return out.join('\n');
  }
  function eraseRange() { var q = R.area; send({ type: 'cells', id: R.id, field: nameOf(q.y1, q.x1), clear: true, size: [q.y2 - q.y1 + 1, q.x2 - q.x1 + 1] }); }
  function copyRange(ev) {
    var q = R.area, text = rangeText();
    ev.preventDefault(); ev.stopPropagation();
    ev.clipboardData.setData('text/plain', text);
    // 太字などの記号は画面の文字にはないので、元の値はエディタが覚えておく (JH Doc の表に貼るときに使う)
    H.tell({ type: 'cells-copy', id: R.id, field: nameOf(q.y1, q.x1), size: [q.y2 - q.y1 + 1, q.x2 - q.x1 + 1], text: text });
    if (ev.type === 'cut') eraseRange();
  }
  ['copy', 'cut'].forEach(function (type) { document.addEventListener(type, function (ev) { if (R && ev.target === sink && ev.clipboardData) copyRange(ev); }, true); });
  function rangeKey(ev) {
    var k = ev.key, mod = ev.ctrlKey || ev.metaKey, arrow = ARROWS[k], act = structure(ev), q = R.area, id = R.id, i, n;
    if (ev.isComposing || ev.keyCode === 229) { ev.stopPropagation(); return true; }
    if (act) {
      stop(ev);
      // 見出しから最後の行まで選んでいれば、Shift がなくても列として扱う
      if (/^row/.test(act) && R.h > 1 && q.y1 === 0 && q.y2 === R.h - 1) act = act.replace('row', 'col');
      var first = Math.max(q.y1, R.head), rows = q.y2 - first + 1, cols = q.x2 - q.x1 + 1, y0 = q.y1, y9 = q.y2;
      if ((act === 'row-del' && rows < 1) || (act === 'col-del' && cols >= R.w)) return true;
      n = /^row/.test(act) ? Math.max(1, rows) : cols;
      var name = act === 'row-add' ? nameOf(q.y2, q.x1) : act === 'row-del' ? nameOf(first, q.x1) : nameOf(q.y2, act === 'col-add' ? q.x2 : q.x1);
      for (i = 0; i < n; i++) send({ type: 'block-action', id: id, action: act, cell: name, blank: true });
      if (act === 'row-add') { R.a = [Math.max(q.y2 + 1, R.head), 0]; R.f = [R.a[0] + n - 1, R.w - 1]; }
      else if (act === 'col-add') { R.a = [y0, q.x2 + 1]; R.f = [y9, q.x2 + n]; }
      else if (act === 'row-del') { R.a = [first, q.x1]; R.f = [first, q.x2]; }
      else { R.a = [y0, q.x1]; R.f = [y9, q.x1]; }
      return true;
    }
    if (mod && !ev.altKey && !ev.shiftKey && /^[cxv]$/i.test(k)) { ev.stopPropagation(); return true; } // この後に来る copy・cut・paste で扱う
    if (mod && !ev.shiftKey && /^a$/i.test(k)) { stop(ev); setRange(id, [0, 0], [R.h - 1, R.w - 1]); return true; }
    if (arrow && ev.shiftKey && !ev.altKey) {
      stop(ev);
      var f = mod ? [arrow[0] ? (arrow[0] < 0 ? 0 : R.h - 1) : R.f[0], arrow[1] ? (arrow[1] < 0 ? 0 : R.w - 1) : R.f[1]] : [R.f[0] + arrow[0], R.f[1] + arrow[1]];
      setRange(id, R.a, [Math.max(0, Math.min(R.h - 1, f[0])), Math.max(0, Math.min(R.w - 1, f[1]))]);
      return true;
    }
    if (mod) return false; // 元に戻す・保存などは、エディタへ渡す
    if (k === ' ' && ev.shiftKey) { stop(ev); setRange(id, [q.y1, 0], [q.y2, R.w - 1]); return true; }
    if (k === 'Delete' || k === 'Backspace') { stop(ev); eraseRange(); return true; }
    if (k === 'Escape') { stop(ev); clearRange(); sink.blur(); return true; }
    if (arrow || k === 'Enter' || k === 'F2' || k === 'Tab') {
      stop(ev);
      var to = arrow ? [R.f[0] + arrow[0], R.f[1] + arrow[1]] : R.a, g = gridOf(tableOf(id)), cell = g[to[0]] && g[to[0]][to[1]];
      if (!cell) return true;
      clearRange();
      goTo(cell.hasAttribute('data-jh-field') ? cell : cell.querySelector('[data-jh-field]') || cell, 'all');
      return true;
    }
    if (k.length === 1) { stop(ev); return true; }
    return false;
  }
  document.addEventListener('mousedown', function (ev) {
    dropClick = false; dragFrom = null;
    if (!H.editing() || ev.button || H.isTool(ev.target)) return;
    var c = cellAt(ev.target), cur = H.cur();
    if (c && ev.shiftKey) {
      var from = R && R.id === c.id ? { id: R.id, at: R.a } : cur ? cellAt(cur.el) : null;
      if (from && from.id === c.id) { stop(ev); dropClick = true; setRange(c.id, from.at, c.at); return; }
    }
    clearRange();
    dragFrom = c;
  }, true);
  document.addEventListener('mousemove', function (ev) {
    if (!dragFrom) return;
    if (!(ev.buttons & 1)) { dragFrom = null; return; }
    var c = cellAt(ev.target);
    if (!c || c.id !== dragFrom.id) { if (R) stop(ev); return; }
    if (!R && c.at.join() === dragFrom.at.join()) return; // 1 つのセルの中では、今までどおり文字を選ぶ
    stop(ev);
    dropClick = true;
    if (!R || R.f.join() !== c.at.join()) setRange(c.id, dragFrom.at, c.at);
  }, true);
  document.addEventListener('mouseup', function () { dragFrom = null; }, true);

  /** 行・列を変えて、y 行 x 列 (y は -1 が見出し) のセルを直し始める */
  function change(w, action, cell, y, x) {
    H.commit();
    later(function () {
      send({ type: 'block-action', id: w.id, action: action, cell: cell, blank: true });
      later(function () {
        var f = y < 0 ? field({ id: w.id, field: 'columns.' + x }) || field({ id: w.id, field: 'columns.' + x + '.label' }) : field({ id: w.id, field: 'rows.' + y + '.' + x });
        if (f) H.begin(f, 'end');
      });
    });
  }
  /** 押した高さ y の場所 */
  function placeAt(y) {
    var box = main, place = firstIn(main) ? { first: true } : {};
    for (;;) {
      var hit = null;
      blocksIn(box).forEach(function (b) { var r = b.getBoundingClientRect(); if (r.top < y && !b.classList.contains('jh-host-hidden')) hit = b; });
      if (!hit) return place;
      if (partOf(hit) !== 'section') return { after: hit.getAttribute('data-jh-id') };
      place = { into: hit.getAttribute('data-jh-id') };
      box = hit;
    }
  }
  function isBlank(t) {
    if (!t || !t.classList) return false;
    return t === main || t === document.body || t === document.documentElement || t.classList.contains('jh-section') || t.classList.contains('jh-doc-layout');
  }
  document.addEventListener('mousedown', function (ev) {
    // 何も書いていない行は、書いている最中と見ない (別の空白を押せば、そこへ移る)
    wasActive = !!((D && textOf(D.el).trim()) || H.cur());
    if (pal && !(palEl && palEl.contains(ev.target))) closePal();
  }, true);
  /** @returns {boolean} ここで受け持ったか */
  function click(ev) {
    var t = ev.target, own;
    if (!t.closest) return false;
    if (dropClick) { dropClick = false; ev.preventDefault(); ev.stopPropagation(); return true; } // セルを選ぶドラッグの終わり
    if ((palEl && palEl.contains(t)) || t.closest('.jh-host-starter')) return true;
    if (D && D.root.contains(t)) return true;
    if (t.closest('.jh-host-rev')) {
      ev.preventDefault(); ev.stopPropagation();
      if (!t.closest('button')) return true;
      if (D) commitDraft(); else if (H.cur()) H.commit();
      later(function () { send({ type: 'revision' }); });
      return true;
    }
    if ((own = t.closest('.jh-host-ph button'))) {
      ev.preventDefault(); ev.stopPropagation();
      var id = H.blockEl(own).getAttribute('data-jh-id');
      fillPlaceholder(id, own.getAttribute('data-kind'));
      return true;
    }
    // 未記入の所は、ふつうの新しい行として書き始める。# や - などの記号、/ の一覧、貼り付けも同じように効く
    if ((own = t.closest('.jh-placeholder')) && H.blockEl(own)) {
      ev.preventDefault(); ev.stopPropagation();
      var ph = H.blockEl(own).getAttribute('data-jh-id');
      if (D) commitDraft(); else if (H.cur()) H.commit();
      later(function () { if (block(ph)) fillPlaceholder(ph, 'text'); });
      return true;
    }
    if ((own = t.closest('.jh-host-failed'))) { // 書けなかった行は、押すと書き直せる
      Object.keys(ghosts).forEach(function (k) {
        var g = ghosts[k]; if (g.root !== own) return;
        delete ghosts[k]; own.parentNode.removeChild(own);
        open(g.place.ref ? placeAt(ev.clientY) : g.place, g.kind, g.value, g);
      });
      return true;
    }
    if (D) commitDraft();
    var el = H.fieldEl(t);
    if (el && pendingAny() && (el.getAttribute('data-jh-id') || el.getAttribute('data-jh-doc'))) {
      // 前の行の書き換えが済んでから、同じ場所の欄を直し始める (それまでに番号や要素が変わるため)
      ev.preventDefault(); ev.stopPropagation();
      if (H.cur()) H.commit();
      var x = ev.clientX, y = ev.clientY, w = H.where(el);
      later(function () {
        var hit = document.elementFromPoint ? document.elementFromPoint(x, y) : null, f = H.fieldEl(hit);
        f = f && !H.isTool(hit) ? f : field(w);
        if (f) H.begin(f, { x: x, y: y });
      });
      return true;
    }
    if (!el && isBlank(t) && !wasActive && !H.cur()) {
      ev.preventDefault(); ev.stopPropagation();
      open(placeAt(ev.clientY), 'text', '');
      return true;
    }
    return false;
  }
  document.addEventListener('dblclick', function (ev) {
    if (!H.editing() || D || H.cur() || !isBlank(ev.target)) return;
    ev.preventDefault();
    open(placeAt(ev.clientY), 'text', '');
  }, true);
  document.addEventListener('focusout', function (ev) {
    if (H.isQuiet()) return;
    if (pal && ev.target === pal.el) closePal();
    if (D && ev.target === D.el) commitDraft();
  }, true);

  // ---- 未記入の所・白紙の案内 ----------------------------------------------------------
  function fillPlaceholder(id, kind) {
    var place = placeBefore(block(id)), want = block(id).querySelector('[data-jh-field="intent"]');
    if (kind === 'table') { if (D) commitDraft(); send({ type: 'write', place: place, kind: 'table', value: '', replace: id }); return; }
    open(place, kind, '', { hides: id, hint: want ? textOf(want) : '' });
  }
  // 未記入の所の説明に部品の名前があれば、その部品で書き始めるボタンを出す
  var WANTS = [['step', /\bprocedure\b/i], ['check', /\bchecklist\b|チェックリスト/i], ['table', /\btable\b/i], ['diagram', /\bdiagram\b|構成図/i], ['list', /\blist\b|箇条書き/i]];
  function decorate() {
    Array.prototype.forEach.call(main.querySelectorAll('.jh-placeholder'), function (p) {
      if (p.querySelector('.jh-host-ph') || !H.L['ph.write']) return;
      var text = p.textContent, box = make('span', 'jh-host-ph');
      WANTS.forEach(function (q) {
        if (!q[1].test(text)) return;
        var b = make('button', '', String(H.L['ph.write']).replace('{kind}', label(q[0]))); b.type = 'button'; b.setAttribute('data-kind', q[0]); box.appendChild(b);
      });
      if (box.firstChild) p.appendChild(box);
    });
    // 改訂履歴: 版を 1 つ上げて、内容を書き始めるボタン
    Array.prototype.forEach.call(main.querySelectorAll('.jh-revisions'), function (r) {
      if (r.querySelector('.jh-host-rev') || !H.L['rev.add']) return;
      var row = make('div', 'jh-host-rev'), b = make('button', '', H.L['rev.add']);
      b.type = 'button'; b.title = H.L['rev.title'] || ''; row.appendChild(b); r.appendChild(row);
    });
  }
  function showStarter() {
    var blank = H.editing() && !firstIn(main) && !Object.keys(ghosts).length && !(D && textOf(D.el).trim());
    if (!blank) { if (starter) { starter.remove(); starter = null; } return; }
    if (starter) return;
    var s; try { s = JSON.parse(H.L.starter || 'null'); } catch (e) { s = null; }
    if (!s) return;
    starter = make('div', 'jh-host-starter');
    starter.appendChild(make('p', '', s.note));
    (s.groups || []).forEach(function (g) {
      var row = make('div'); row.appendChild(make('span', '', g.name));
      g.items.forEach(function (it) { var b = make('button', '', it.label); b.type = 'button'; b.title = it.use || ''; b.onclick = function () { begin({ type: 'starter', id: it.id }); }; row.appendChild(b); });
      starter.appendChild(row);
    });
    if (s.ai) { var row = make('div'); var b = make('button', 'is-main', s.ai); b.type = 'button'; b.onclick = function () { begin({ type: 'ask-write' }); }; row.appendChild(b); starter.appendChild(row); }
    starter.addEventListener('mousedown', function (ev) { if (ev.target.closest('button')) ev.preventDefault(); });
    var cover = main.querySelector('.jh-cover');
    main.insertBefore(starter, cover ? cover.nextSibling : main.firstChild);
  }
  function begin(m) { if (D) dropDraft(); if (H.cur()) H.commit(); later(function () { H.tell(m); }); }

  // ---- 貼り付け ------------------------------------------------------------------------
  /** 貼り付けた画像。クリップボードに文字もあるとき (表計算のセルなど) は、文字のほうを使う */
  function pastedImage(ev) {
    var d = ev.clipboardData; if (!d || (d.getData('text/plain') || '').trim()) return null;
    var it = Array.prototype.filter.call(d.items || [], function (x) { return x.kind === 'file' && /^image\//.test(x.type); })[0];
    return it ? it.getAsFile() : null;
  }
  function pasteImage(ev, file) {
    ev.preventDefault(); ev.stopPropagation();
    var place, hides = null, cur = H.cur();
    if (D) {
      if (textOf(D.el).trim()) place = { ref: commitDraft(), mode: 'after' };
      else { if (ITEMS[D.kind]) setKind('text', { value: '' }); place = D.place; hides = D.hides; dropDraft(); }
    } else if (cur && main.contains(cur.el)) { var w = H.where(cur.el), b = H.blockEl(cur.el); H.commit(); place = partOf(b) === 'section' ? { into: w.id } : { after: w.id }; }
    else place = placeAt(window.innerHeight * .6);
    var r = new FileReader();
    r.onload = function () { send({ type: 'write', place: place, part: 'image', data: String(r.result), replace: hides }); };
    r.readAsDataURL(file);
  }
  document.addEventListener('paste', function (ev) {
    if (R && ev.target === sink && ev.clipboardData) {
      var q = R.area, put = ev.clipboardData.getData('text/plain');
      ev.preventDefault(); ev.stopPropagation();
      if (put) send({ type: 'cells', id: R.id, field: nameOf(q.y1, q.x1), text: put, size: [q.y2 - q.y1 + 1, q.x2 - q.x1 + 1], range: true });
      return;
    }
    var img = pastedImage(ev);
    if (img && document.documentElement.classList.contains('jh-host-edit')) { pasteImage(ev, img); return; }
    var cur = H.cur(), cell = cur && !D && cur.el.contains(ev.target) && ev.clipboardData ? H.where(cur.el) : null;
    if (cell && isCell(cur.el, cell)) { // 表計算から写した複数のセルは、このセルから書き込む
      var grid = ev.clipboardData.getData('text/plain');
      if (!/\t|\n[^]*\S/.test(grid)) return;
      ev.preventDefault(); ev.stopPropagation();
      H.cancel();
      send({ type: 'cells', id: cell.id, field: cell.field, text: grid });
      return;
    }
    var el = D ? D.el : cur && isFlow(cur.el) ? cur.el : null;
    if (!el || !el.contains(ev.target) || (D && D.multi) || !ev.clipboardData) return;
    var text = ev.clipboardData.getData('text/plain');
    // 見出し・箇条書き・表・段落の区切りがあるものだけを部品にする。ただの文はそのまま入る
    if (!/\n\s*\n|\t.*\n|\n.*\t|^\s*(#{1,6} |[-*+] |\d+[.)] |> |```|\|.*\|)/m.test(text) || !/\n|^\s*#{1,6} /.test(text.trim())) return;
    ev.preventDefault(); ev.stopPropagation();
    var place, w;
    if (D) {
      place = D.place;
      if (textOf(D.el).trim()) { var key = commitDraft(); place = { ref: key, mode: 'after' }; } else { if (ITEMS[D.kind]) setKind('text', { value: '' }); place = D.place; dropDraft(); }
    } else { w = H.where(cur.el); H.commit(); place = partOf(block(w.id)) === 'section' ? { into: w.id } : { after: w.id }; }
    send({ type: 'paste', place: place, text: text });
  }, true);

  // ---- エディタから -----------------------------------------------------------------------
  function parse(html) { var t = document.createElement('template'); t.innerHTML = html; return t.content; }
  function ownPart(el) { return el.classList.contains('jh-host-draftbox') || el.classList.contains('jh-host-starter'); }
  /** 文書の終わりの注。本文はいつもこの前に入れる */
  function notesEl() { return main.querySelector(':scope > .jh-notes'); }
  function applyOp(op, fresh) {
    var box = op.id == null ? main : fresh[op.id] || block(op.id);
    if (!box) return;
    if (op.tag) { var t = parse(op.tag).firstElementChild; Array.prototype.forEach.call(t.attributes, function (a) { box.setAttribute(a.name, a.value); }); }
    if (op.head != null) {
      Array.prototype.slice.call(box.children).forEach(function (c) { if (!isBlock(c) && !ownPart(c) && !c.classList.contains('jh-notes')) box.removeChild(c); });
      box.insertBefore(parse(op.head), box.firstChild);
    }
    // 並びを、ブロックの後ろから順に決める (動かないものは触らない)
    var at = box === main ? notesEl() : null;
    for (var i = op.order.length - 1; i >= 0; i--) {
      var id = op.order[i], el;
      if (op.html[id] != null) {
        el = parse(op.html[id]).firstElementChild;
        var old = block(id); if (old) old.parentNode.removeChild(old);
        fresh[id] = el;
      } else el = fresh[id] || block(id);
      if (!el) continue;
      if (el.parentNode !== box || el.nextElementSibling !== at) box.insertBefore(el, at);
      at = el;
    }
    blocksIn(box).forEach(function (c) { if (op.order.indexOf(c.getAttribute('data-jh-id')) < 0) box.removeChild(c); });
  }
  function apply(m) {
    if (composing || H.holding()) { held.push(m); return; } // 変換中に DOM を動かすと、変換が切れる。リンクの行き先を書いている間も待つ
    var results = {}, next = null, d = D, at = d ? offsetIn(d.el) : 0, typed = d ? textOf(d.el) : '', focus = null, y = window.scrollY;
    (m.done || []).forEach(function (r) { results[r.key] = r; if (r.focus) focus = r.focus; if (r.open) next = r.open; });
    H.quiet(function () {
      var edit = H.snapshot();
      if (d && d.root.parentNode) d.root.parentNode.removeChild(d.root);
      Object.keys(results).forEach(function (k) {
        delete inflight[k];
        var g = ghosts[k]; if (!g) return;
        if (results[k].ok) { delete ghosts[k]; if (g.root.parentNode) g.root.parentNode.removeChild(g.root); } else { g.root.classList.add('jh-host-failed'); g.root.classList.remove('jh-host-sent'); g.root.title = H.L['write.failed'] || ''; if (g.hides && block(g.hides)) block(g.hides).classList.remove('jh-host-hidden'); }
      });
      if (m.patch) {
        var fresh = {};
        m.patch.ops.forEach(function (op) { applyOp(op, fresh); });
        if (m.patch.notes != null) { var notes = notesEl(); if (notes) notes.remove(); main.appendChild(parse(m.patch.notes)); }
        if (m.patch.nav != null) { var nav = document.querySelector('.jh-doc-nav'), list = nav && nav.querySelector(':scope > .jh-nav-list'); if (list) list.remove(); if (nav) nav.appendChild(parse(m.patch.nav)); }
        if (m.patch.bar != null) { var bar = document.querySelector('.jh-doc-bar'); Array.prototype.slice.call(bar.children).forEach(function (c) { if (!c.classList.contains('jh-nav-toggle')) c.remove(); }); bar.appendChild(parse(m.patch.bar)); }
        document.title = parse(m.patch.title).textContent;
        document.documentElement.setAttribute('data-jh-store', parse(m.patch.store).textContent);
        Object.keys(fresh).forEach(function (id) { if (!fresh[id].isConnected) return; var b = make('div'); fresh[id].parentNode.insertBefore(b, fresh[id]); b.appendChild(fresh[id]); [window.JhDiagrams, window.JhPlay, window.JhCalc].forEach(function (x) { if (x && x.draw) x.draw(b); }); if (window.JhDoc && window.JhDoc.refresh) window.JhDoc.refresh(b); b.parentNode.insertBefore(fresh[id], b); b.remove(); });
        if (window.JhDoc && window.JhDoc.refresh) window.JhDoc.refresh();
      }
      if (d) {
        // 前の行が済んだので、その行を指していた場所を本当の場所にする
        var r = d.place.ref && results[d.place.ref];
        if (r) { d.place = r.ok ? (d.place.mode === 'next' ? r.next : r.after) || {} : placeAt(Infinity); d.shown = 0; }
        build(typed, at);
      } else H.restore(edit, field);
    });
    window.scrollTo(0, y);
    decorate();
    if (R) {
      (m.done || []).forEach(function (r) { if (r.ok && r.range) { var q = R.area; R.a = [q.y1, q.x1]; R.f = [q.y1 + r.range[0] - 1, q.x1 + r.range[1] - 1]; } });
      paintRange();
    }
    if (!pendingAny()) { var q = waiting; waiting = []; q.forEach(function (fn) { fn(results); }); }
    if (focus && !D && !H.cur()) { var f = field(focus); if (f) H.begin(f, focus.offset != null ? focus.offset : 'all'); }
    if (next && !D && !H.cur()) open(next, 'text', '');
    sync();
  }
  function showPreview(m) {
    if (!D || D.kind !== 'diagram') return;
    var v = D.root.firstChild; v.textContent = '';
    if (!m.html) return;
    v.appendChild(parse(m.html));
    if (window.JhDiagrams && window.JhDiagrams.draw) window.JhDiagrams.draw(v);
  }

  H.writer = {
    key: key, click: click, track: track, sync: sync, later: later, flush: flush, active: function () { return !!D; },
    draft: function () { return D && { el: D.el, kind: D.kind }; }, listing: function () { return !!pal; },
    has: function (t) { return !!(t && t.closest && t.closest('.jh-host-draftbox,.jh-host-starter,#jh-host-pal')); },
    flow: isFlow,
    ready: function () { decorate(); showStarter(); },
    off: function () { if (D) commitDraft(); clearRange(); showStarter(); },
    message: function (m) {
      if (m.type === 'patch') apply(m);
      else if (m.type === 'preview') showPreview(m);
      else if (m.type === 'begin') { var f = field({ doc: 'meta.title' }); if (f) H.begin(f, 'all'); }
      else return false;
      return true;
    }
  };
})();
