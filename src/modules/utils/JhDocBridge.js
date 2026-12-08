/**
 * JhDocBridge.js — JH Doc のプレビュー (iframe) に足す、エディタとの連携のスクリプト。
 *
 * 書き出す HTML には入れない。エディタの中で表示するときだけ </body> の前に足す。
 * iframe は allow-scripts だけの sandbox で、やり取りは postMessage だけ (DeckView と同じ考え方)。
 *
 * プレビュー → エディタ:
 *   ready        { kind: 'document' | 'slides' }
 *   scroll       { y }                     文書の読んでいる位置 (描き直したあと戻すため)
 *   slide        { index }                 スライドの今の番号
 *   edit-start   { id, field, doc }        文字を直す枠を選んだ (エディタは edit-value で原文の値を返す)。
 *                                          doc はブロックの外の値 (表紙の meta.title・改訂履歴など) の場所
 *   edit-commit  { id, field, doc, value } 直した文字。data-jh-multi の枠 (コードの本文) は
 *                                          複数行のまま直し、Enter は改行、Ctrl+Enter で確定する
 *   reveal       { id }                    ダブルクリックしたブロック (ソースのその行へ)
 *   key          { key, ctrl, shift, alt } エディタに渡すキー (Ctrl+S・Ctrl+Z など)
 *   block-action { id, action, cell? }     ブロックの取っ手 (up / down / add / request / delete)。
 *                                          図・グラフ (labels の dataParts の部品) は data も (データを表で直す)。
 *                                          表は row-add / row-del / col-add / col-del も (cell: マウスを載せていたセルの欄)
 *                                          表紙の書かれていない値 (副題・文書番号・日付・作成者) は、表紙に
 *                                          マウスを載せると取っ手に出る。押すと空の枠を作って edit-start を送る
 * エディタ → プレビュー:
 *   edit         { on }                    文字を直すモードの切り替え
 *   edit-value   { id, field, doc, value, hint? } 枠の原文の値 (インライン記法のまま)。hint は空の枠に薄く出す文
 *   edit-refused { message }               直せない枠
 *   scroll-to    { y }
 *   goto         { index }                 スライド (エンジンの jhdeck の goto も送る)
 *   highlight    { id }                    ブロックを目立たせて、見える位置へ
 *   show-changes {}                        変更点の印と一覧を出す (前の版と比べて描いたとき)
 *   requests     { items: [{ target, n, text }] } 頼み (requests) の残っているブロックに印を付ける
 *   labels       { up, down, add, request, delete, ... } 取っ手のボタンの説明 (エディタの言語で)
 */

export const BRIDGE_TAG = 'jhdocHost';

const BRIDGE_SCRIPT = `<script>(function(){
if (window.parent === window) return;
var TAG = '${BRIDGE_TAG}';
function tell(m){ m[TAG] = 1; try { window.parent.postMessage(m, '*'); } catch (e) {} }
var root = document.documentElement;
var kind = document.querySelector('.deck') ? 'slides' : 'document';
var editOn = false, cur = null, pending = null, hoverEl = null, lastCell = null, barKind = '';
var L = { up: 'Up', down: 'Down', add: 'Add after', request: 'Ask AI', 'delete': 'Delete',
  'row-add': 'Add a row below', 'row-del': 'Delete this row', 'col-add': 'Add a column to the right', 'col-del': 'Delete this column',
  'cover-add': 'Add this to the cover', 'meta.subtitle': '+ Subtitle', 'meta.docNo': '+ Document number', 'meta.date': '+ Date', 'meta.author': '+ Author' };
// 表紙に足せる値 (エンジンの表紙の並び: 副題、文書番号・版・日付・作成者)
var COVER = ['meta.subtitle', 'meta.docNo', 'meta.date', 'meta.author'];
var FACTS = { 'meta.docNo': '文書番号', 'meta.date': '日付', 'meta.author': '作成者' };

var css = document.createElement('style');
css.textContent = [
  // 直せる文字は、マウスを載せたときだけ枠を出す (Markdown 表示と同じく、クリックで直す)
  'html.jh-host-edit [data-jh-field],html.jh-host-edit [data-jh-doc]{cursor:text}',
  'html.jh-host-edit [data-jh-field]:hover,html.jh-host-edit [data-jh-doc]:hover{outline:1px dashed rgba(37,99,235,.75);outline-offset:2px;background:rgba(37,99,235,.06)}',
  'html.jh-host-edit td[data-jh-field]:empty,html.jh-host-edit td[data-jh-doc]:empty{min-width:2em}',
  '[data-jh-host-editing]{outline:2px solid #2563eb !important;outline-offset:2px;background:rgba(255,255,255,.96) !important;color:#111 !important;white-space:pre-wrap !important;cursor:text;min-width:4em;display:inline-block}',
  '[data-jh-host-editing][data-jh-hint]:empty::before{content:attr(data-jh-hint);color:#888}',
  '.jh-host-flash{animation:jhHostFlash 1.6s ease-out}',
  '[data-jh-req]{outline:2px dashed rgba(217,119,6,.85) !important;outline-offset:4px}',
  '.jh-host-hover{box-shadow:0 0 0 1px rgba(37,99,235,.55)}',
  '#jh-host-bar{position:fixed;z-index:2147483646;display:none;gap:1px;padding:2px;border-radius:6px;background:#1f2937;box-shadow:0 2px 8px rgba(0,0,0,.25);font:13px/1 system-ui,sans-serif}',
  '#jh-host-bar button{all:unset;cursor:pointer;color:#e5e7eb;padding:5px 9px;border-radius:4px;white-space:nowrap}',
  '#jh-host-bar button:hover{background:#374151;color:#fff}',
  '#jh-host-bar .jh-host-part{color:#9ca3af;padding:4px 6px;font-family:ui-monospace,monospace;cursor:default}',
  '#jh-host-bar button[data-act=delete]{margin-left:14px}',
  '#jh-host-bar .jh-host-sep{width:1px;margin:3px 4px;background:#4b5563}',
  '#jh-host-bar button[data-act^=row],#jh-host-bar button[data-act^=col]{font-size:12px;color:#cbd5e1}',
  '#jh-host-bar button[data-act=delete]:hover{background:#b91c1c}',
  '@keyframes jhHostFlash{0%{box-shadow:0 0 0 3px rgba(37,99,235,.9)}100%{box-shadow:0 0 0 3px rgba(37,99,235,0)}}'
].join('\\n');
(document.head || root).appendChild(css);

function fieldEl(t){ return t && t.closest ? t.closest('[data-jh-field],[data-jh-doc]') : null; }
function where(el){ return { id: el.getAttribute('data-jh-id'), field: el.getAttribute('data-jh-field'), doc: el.getAttribute('data-jh-doc') }; }
function same(el, d){ var w = where(el); return w.id === (d.id == null ? null : d.id) && w.field === (d.field == null ? null : d.field) && w.doc === (d.doc == null ? null : d.doc); }

// ブロックの取っ手 (文字を直すモードで、マウスを載せたブロックの右上に出す)
var bar = document.createElement('div');
bar.id = 'jh-host-bar';
function coverMissing(){ return COVER.filter(function(p){ return !document.querySelector('.jh-cover [data-jh-doc="' + p + '"]'); }); }
function barButtons(kind){
  barKind = kind || '';
  bar.innerHTML = '';
  var tag = document.createElement('span'); tag.className = 'jh-host-part'; bar.appendChild(tag);
  if (barKind === 'cover') {
    coverMissing().forEach(function(p){
      var b = document.createElement('button');
      b.type = 'button'; b.setAttribute('data-act', 'cover-add'); b.setAttribute('data-path', p); b.textContent = L[p]; b.title = L['cover-add'];
      bar.appendChild(b);
    });
    return;
  }
  var list = [['up', '↑'], ['down', '↓'], ['add', '+'], ['request', 'AI']];
  // 表: マウスを載せているセルを基準に、行・列を足す・消す
  // 図・グラフ: データを表で直す枠を開く (どの部品かはエディタが dataParts で知らせる)
  if (barKind === 'data') list.push(['data', 'Data']);
  if (barKind === 'table') list = list.concat([['|'], ['row-add', 'Row+'], ['row-del', 'Row−'], ['col-add', 'Col+'], ['col-del', 'Col−']]);
  list.push(['delete', '×']);
  list.forEach(function(a){
    if (a[0] === '|') { var sep = document.createElement('span'); sep.className = 'jh-host-sep'; bar.appendChild(sep); return; }
    var b = document.createElement('button');
    b.type = 'button'; b.setAttribute('data-act', a[0]); b.textContent = L[a[0] + '.s'] || a[1]; b.title = L[a[0]];
    bar.appendChild(b);
  });
}
barButtons('');
function hideBar(){
  bar.style.display = 'none';
  if (hoverEl) hoverEl.classList.remove('jh-host-hover');
  hoverEl = null;
}
function showBar(el){
  if (hoverEl === el) return;
  if (hoverEl) hoverEl.classList.remove('jh-host-hover');
  hoverEl = el;
  lastCell = null;
  el.classList.add('jh-host-hover');
  if (!bar.parentNode) document.body.appendChild(bar);
  var part = el.getAttribute('data-jh-part') || '';
  var k = el.classList.contains('jh-cover') ? 'cover' : part === 'table' ? 'table'
    : (',' + (L.dataParts || '') + ',').indexOf(',' + part + ',') >= 0 ? 'data' : '';
  if (k !== barKind || k === 'cover') barButtons(k);
  if (k === 'cover' && bar.children.length < 2) { el.classList.remove('jh-host-hover'); bar.style.display = 'none'; return; }
  bar.firstChild.textContent = k === 'cover' ? 'meta' : part;
  bar.style.display = 'flex';
  var r = el.getBoundingClientRect(), w = bar.offsetWidth, h = bar.offsetHeight;
  var top = r.top - h - 2; if (top < 2) top = Math.max(2, r.top + 2);
  var left = Math.min(window.innerWidth - w - 4, Math.max(4, r.right - w));
  bar.style.top = top + 'px'; bar.style.left = left + 'px';
}
bar.addEventListener('mousedown', function(ev){ ev.preventDefault(); ev.stopPropagation(); }, true);
bar.addEventListener('click', function(ev){
  ev.preventDefault(); ev.stopPropagation();
  var b = ev.target.closest ? ev.target.closest('button[data-act]') : null;
  if (!b || !hoverEl) return;
  if (cur) commit();
  if (b.getAttribute('data-act') === 'cover-add') { coverAdd(b.getAttribute('data-path')); return; }
  tell({ type: 'block-action', id: hoverEl.getAttribute('data-jh-id'), action: b.getAttribute('data-act'), cell: lastCell });
}, true);
document.addEventListener('mousemove', function(ev){
  if (!editOn || cur) return;
  if (bar.contains(ev.target)) return;
  var el = blockEl(ev.target) || (ev.target.closest ? ev.target.closest('.jh-cover') : null);
  if (el) showBar(el);
  // 表のセル (rows.行.列 / columns.列) を覚えておく (取っ手の行・列のボタンの基準)
  var cell = ev.target.closest ? ev.target.closest('td[data-jh-field],th[data-jh-field]') : null;
  if (cell && hoverEl && hoverEl.contains(cell)) lastCell = cell.getAttribute('data-jh-field');
}, true);
document.addEventListener('mouseleave', function(){ if (!cur) hideBar(); });
window.addEventListener('scroll', function(){ if (hoverEl) hideBar(); }, { passive: true, capture: true });
function blockEl(t){ return t && t.closest ? t.closest('[data-jh-part]') : null; }

// 表紙に書かれていない値を足す: 表紙に空の枠を作り、そこで直し始める (確定するまで原文は変えない)
function coverAdd(path){
  var inner = document.querySelector('.jh-cover-inner');
  if (!inner) return;
  var el, temp;
  if (path === 'meta.subtitle') {
    el = temp = document.createElement('p'); el.className = 'jh-cover-subtitle';
    var title = inner.querySelector('.jh-cover-title');
    inner.insertBefore(el, title ? title.nextSibling : null);
  } else {
    var dl = inner.querySelector('dl.jh-cover-facts:not(.jh-cover-approvals)');
    var row = document.createElement('div'), dt = document.createElement('dt');
    dt.textContent = FACTS[path] || path;
    el = document.createElement('dd');
    row.appendChild(dt); row.appendChild(el);
    if (dl) { dl.appendChild(row); temp = row; }
    else {
      dl = temp = document.createElement('dl'); dl.className = 'jh-cover-facts'; dl.appendChild(row);
      var after = inner.querySelector('.jh-cover-subtitle') || inner.querySelector('.jh-cover-title');
      inner.insertBefore(dl, after ? after.nextSibling : null);
    }
  }
  el.setAttribute('data-jh-doc', path);
  el._jhTemp = temp;
  hideBar();
  pending = el;
  tell({ type: 'edit-start', id: null, field: null, doc: path });
}
function dropTemp(el){ if (el && el._jhTemp && el._jhTemp.parentNode) el._jhTemp.parentNode.removeChild(el._jhTemp); }

function start(el, value, hint){
  var w = where(el);
  cur = { el: el, html: el.innerHTML, value: value, id: w.id, field: w.field, doc: w.doc, multi: el.hasAttribute('data-jh-multi') };
  el.setAttribute('data-jh-host-editing', '');
  if (hint) el.setAttribute('data-jh-hint', hint);
  el.textContent = value;
  try { el.contentEditable = 'plaintext-only'; } catch (e) { el.contentEditable = 'true'; }
  if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
  el.focus();
  var r = document.createRange(); r.selectNodeContents(el);
  var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
}
function finish(restore){
  if (!cur) return;
  var c = cur; cur = null;
  c.el.removeAttribute('contenteditable');
  c.el.removeAttribute('data-jh-host-editing');
  c.el.removeAttribute('data-jh-hint');
  if (restore) c.el.innerHTML = c.html;
  if (restore) dropTemp(c.el);
}
function commit(){
  if (!cur) return;
  var c = cur;
  var value = (c.el.innerText || c.el.textContent || '').replace(/\\r\\n/g, '\\n').replace(/\\n+$/, '');
  if (value === c.value || value === String(c.value).replace(/\\n+$/, '')) { finish(true); return; }
  finish(false);
  tell({ type: 'edit-commit', id: c.id, field: c.field, doc: c.doc, value: value });
}

document.addEventListener('click', function(ev){
  if (!editOn) return;
  if (bar.contains(ev.target)) return;
  var el = fieldEl(ev.target);
  if (cur && el === cur.el) return;
  if (cur) commit();
  if (!el || !(el.getAttribute('data-jh-id') || el.getAttribute('data-jh-doc'))) return;
  ev.preventDefault(); ev.stopPropagation();
  pending = el;
  var w = where(el);
  tell({ type: 'edit-start', id: w.id, field: w.field, doc: w.doc });
}, true);

document.addEventListener('dblclick', function(ev){
  if (fieldEl(ev.target) && editOn) return;
  var el = blockEl(ev.target);
  if (el) tell({ type: 'reveal', id: el.getAttribute('data-jh-id') });
}, true);

document.addEventListener('focusout', function(ev){
  if (cur && ev.target === cur.el) commit();
}, true);

window.addEventListener('keydown', function(ev){
  var k = ev.key, mod = ev.ctrlKey || ev.metaKey;
  if (cur && ev.target === cur.el) {
    if (k === 'Enter' && cur.multi) {
      if (mod) { ev.preventDefault(); ev.stopPropagation(); commit(); return; }
      ev.preventDefault(); ev.stopPropagation(); document.execCommand('insertText', false, '\\n'); return;
    }
    if (k === 'Enter' && !ev.shiftKey && !mod) { ev.preventDefault(); ev.stopPropagation(); commit(); return; }
    if (k === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(true); return; }
    if (!mod) { ev.stopPropagation(); return; }
  }
  // エディタのキー: 保存・元に戻す・やり直す・表示の切り替え・文字を直すモード
  var pass = (mod && /^[szySZY]$/.test(k)) || (mod && ev.shiftKey && (k === 'E' || k === 'e'));
  if (!pass && !mod && !ev.altKey && (k === 'e' || k === 'E') && !cur) {
    var t = ev.target;
    if (!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) pass = true;
  }
  if (pass) {
    if (cur) commit();
    ev.preventDefault(); ev.stopPropagation();
    tell({ type: 'key', key: k, ctrl: mod, shift: ev.shiftKey, alt: ev.altKey });
  }
}, true);

var scrollTimer = null;
window.addEventListener('scroll', function(){
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(function(){ tell({ type: 'scroll', y: window.scrollY }); }, 120);
}, { passive: true });

window.addEventListener('message', function(ev){
  if (ev.source !== window.parent) return;
  var d = ev.data;
  if (d && d.jhdeck && d.type === 'state' && typeof d.index === 'number') return;
  if (!d || !d[TAG]) return;
  if (d.type === 'edit') {
    editOn = !!d.on;
    root.classList.toggle('jh-host-edit', editOn);
    if (!editOn && cur) commit();
    if (!editOn) hideBar();
  } else if (d.type === 'edit-value') {
    if (pending && same(pending, d)) start(pending, String(d.value), d.hint ? String(d.hint) : '');
    pending = null;
  } else if (d.type === 'edit-refused') {
    dropTemp(pending);
    pending = null;
  } else if (d.type === 'labels') {
    for (var k in d) if (k !== 'type' && k !== TAG && typeof d[k] === 'string') L[k] = d[k];
    barButtons(barKind);
  } else if (d.type === 'requests') {
    Array.prototype.forEach.call(document.querySelectorAll('[data-jh-req]'), function(e){
      e.removeAttribute('data-jh-req');
      if (e.hasAttribute('data-jh-req-title')) { e.removeAttribute('title'); e.removeAttribute('data-jh-req-title'); }
    });
    (d.items || []).forEach(function(q){
      var e = document.querySelector('[data-jh-part][data-jh-id="' + String(q.target).replace(/["\\\\]/g, '') + '"]');
      if (!e) return;
      e.setAttribute('data-jh-req', String(q.n));
      if (q.text && !e.hasAttribute('title')) { e.setAttribute('title', String(q.text)); e.setAttribute('data-jh-req-title', ''); }
    });
  } else if (d.type === 'show-changes') {
    var tg = document.querySelector('.jh-change-toggle');
    if (tg && tg.getAttribute('aria-pressed') !== 'true') tg.click();
  } else if (d.type === 'scroll-to') {
    window.scrollTo(0, d.y || 0);
  } else if (d.type === 'highlight') {
    var sel = '[data-jh-part][data-jh-id="' + String(d.id).replace(/["\\\\]/g, '') + '"]';
    var el = document.querySelector(sel);
    if (el) {
      if (kind === 'document') el.scrollIntoView({ block: 'center' });
      el.classList.remove('jh-host-flash'); void el.offsetWidth; el.classList.add('jh-host-flash');
    }
  }
});

// スライドの今の番号 (エンジンは親へ jhdeck の state を送る。ここでは表示の hash からも拾う)
window.addEventListener('hashchange', function(){
  var m = /^#(\\d+)/.exec(location.hash);
  if (m) tell({ type: 'slide', index: Number(m[1]) - 1 });
});

tell({ type: 'ready', kind: kind });
})();</script>`;

/**
 * プレビューに連携のスクリプトを足す (</body> の前、なければ末尾)。
 * slide を渡すと、スライドのエンジンが動く前に #番号 を入れておく
 * (描き直すたびに 1 枚目から送り直す動きが見えないように)
 */
export function withBridge(html, { slide = null } = {}) {
    let src = String(html == null ? '' : html);
    if (Number.isInteger(slide) && slide > 0) {
        // sandbox の中は origin が不透明で history.replaceState は拒まれるので、hash を直接入れる
        const pre = `<script>try{location.hash='#${slide + 1}'}catch(e){}</script>`;
        src = /<head[^>]*>/i.test(src) ? src.replace(/<head[^>]*>/i, (m) => m + pre) : pre + src;
    }
    const i = src.lastIndexOf('</body>');
    return i < 0 ? src + BRIDGE_SCRIPT : src.slice(0, i) + BRIDGE_SCRIPT + src.slice(i);
}
