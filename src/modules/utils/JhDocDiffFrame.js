/**
 * 見た目の差分 (views/JhDocDiff.js) で、描いた文書の枠の中に入れるスクリプト。
 *
 * 枠は sandbox で外から触れないので、印付け・位置合わせは中のこのスクリプトが行い、postMessage でやり取りする。
 * 文書の HTML は書き換えず、印は上に重ねた層に描く (文字の印は CSS Custom Highlight API)。
 *
 * 親 → 枠
 *   marks  { side, blocks: [{ no, id, doc, kind, figure }], texts: [{ key, id, doc, field, mode }] }
 *            mode 'words': 中の文字を返して、あとで ranges で範囲を受け取る / 'all': その欄 (で始まる欄) の全部に印
 *   ranges { list: [{ key, ranges: [[始め, 終わり], …] }] }
 *   show   { no, id, doc, fields, slide }   その場所へ移って光らせる
 *   align  { anchors: [{ id, top }] }       相手の枠と同じ場所が同じ高さに来るように動かす
 * 枠 → 親
 *   ready / texts { list: [{ key, text }] } / scroll { anchors } / pick { no } / key { key, alt, ctrl }
 */
export const DIFF_TAG = 'jhdocDiff';

const CSS = `
.jh-change-toggle,.jh-change-panel,#jh-edit-bar,.jh-doc-nav,.jh-nav-resizer,.jh-doc-bar,.jh-fig-full{display:none!important}
html[data-type="document"]{--bar-h:0px!important}
.jh-doc-layout{display:block!important;max-width:none!important;padding:0 18px 45vh 44px!important}
.jh-doc-main{max-width:none!important}
#jhd-layer{position:absolute;left:0;top:0;width:0;height:0;z-index:2147480000}
#jhd-layer.is-slides{position:fixed}
.jhd-mark{position:absolute;border:2px solid var(--jhd);border-radius:6px;pointer-events:none;opacity:.55}
.jhd-mark.is-on{opacity:1;box-shadow:0 0 0 4px color-mix(in srgb,var(--jhd) 25%,transparent)}
.jhd-no{position:absolute;min-width:22px;height:22px;padding:0 5px;border:0;border-radius:11px;font:700 12px/22px system-ui,sans-serif;text-align:center;color:#fff;background:var(--jhd);cursor:pointer;pointer-events:auto}
.jhd-added{--jhd:#15803d}.jhd-removed{--jhd:#c0262d}.jhd-changed,.jhd-meta{--jhd:#b45309}.jhd-moved{--jhd:#2563eb}
::highlight(jhd-ins){background-color:rgba(34,160,80,.28);color:inherit}
::highlight(jhd-del){background-color:rgba(214,50,60,.26);color:inherit}
.jhd-f-added :is(.dg-shape,.smap-box,.sl-shape){stroke:#15803d!important;stroke-width:3px!important}
.jhd-f-removed :is(.dg-shape,.smap-box,.sl-shape){stroke:#c0262d!important;stroke-width:3px!important;stroke-dasharray:5 3}
.jhd-f-changed :is(.dg-shape,.smap-box,.sl-shape){stroke:#b45309!important;stroke-width:3px!important}
.jhd-f-added.dg-edge>.dg-edge-line,.jhd-f-added.smap-edge>path{stroke:#15803d!important;stroke-width:3px!important}.jhd-f-removed.dg-edge>.dg-edge-line,.jhd-f-removed.smap-edge>path{stroke:#c0262d!important;stroke-width:3px!important}.jhd-f-changed.dg-edge>.dg-edge-line,.jhd-f-changed.smap-edge>path{stroke:#b45309!important;stroke-width:3px!important}
`;

/* 下のスクリプトは枠の中で動く。バッククォートの中なので、\\ は 2 つ書く */
const SCRIPT = `(function(){
'use strict';
var TAG = '${DIFF_TAG}', marks = [], side = 'right', current = null, quietUntil = 0, layer = null, sig = '';
function tell(m){ m[TAG] = true; try { window.parent.postMessage(m, '*'); } catch (e) {} }
function q(v){ return String(v).replace(/["\\\\\\\\]/g, '\\\\\\\\$&'); }
var slides = function(){ return !!document.querySelector('section.slide'); };
function blockEl(id){ return document.querySelector('[data-jh-part][data-jh-id="' + q(id) + '"]'); }
function boxOf(m){
  if (m.doc) return document.querySelector('[data-jh-doc="' + q(m.doc) + '"]');
  return m.id ? blockEl(m.id) : null;
}
function seen(el){ return !!el && el.getClientRects().length > 0; }
// 欄の要素。field で始まる欄 (行 → その行のセル) も含める
function fieldEls(t){
  if (t.doc) { var d = document.querySelector('[data-jh-doc="' + q(t.doc) + '"]'); return d ? [d] : []; }
  var all = document.querySelectorAll('[data-jh-field][data-jh-id="' + q(t.id) + '"]'), out = [];
  for (var i = 0; i < all.length; i++) {
    var f = all[i].getAttribute('data-jh-field');
    if (f === t.field || (t.mode === 'all' && f.indexOf(t.field + '.') === 0)) out.push(all[i]);
  }
  return out;
}
function textNodes(el){ var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), out = [], n; while ((n = w.nextNode())) out.push(n); return out; }
function rangesIn(el, list){
  var nodes = textNodes(el), out = [];
  list.forEach(function(r){
    var at = 0, range = document.createRange(), open = false;
    for (var i = 0; i < nodes.length; i++) {
      var len = nodes[i].data.length;
      if (!open && r[0] < at + len) { range.setStart(nodes[i], r[0] - at); open = true; }
      if (open && r[1] <= at + len) { range.setEnd(nodes[i], r[1] - at); out.push(range); return; }
      at += len;
    }
  });
  return out;
}
var lit = [], texts = {};
function paint(){
  if (!window.CSS || !CSS.highlights || typeof Highlight === 'undefined') return;
  var h = new Highlight();
  lit.forEach(function(r){ h.add(r); });
  CSS.highlights.set(side === 'left' ? 'jhd-del' : 'jhd-ins', h);
}
function figures(){
  marks.forEach(function(m){
    if (!m.figure) return;
    var root = blockEl(m.id); if (!root) return;
    Object.keys(m.figure.nodes).forEach(function(id){
      var list = root.querySelectorAll('.dg-node[data-id="' + q(id) + '"],.sl-node[data-id="' + q(id) + '"],.smap-node[data-node="' + q(id) + '"]');
      for (var i = 0; i < list.length; i++) list[i].classList.add('jhd-f-' + m.figure.nodes[id]);
    });
    Object.keys(m.figure.edges).forEach(function(n){
      var list = root.querySelectorAll('.dg-edge[data-idx="' + q(n) + '"],.smap-edge[data-edge="' + q(n) + '"]');
      for (var i = 0; i < list.length; i++) list[i].classList.add('jhd-f-' + m.figure.edges[n]);
    });
  });
}
// 印の層: 文書の大きさが変わる (図を押す・折りたたみを開く・画像が入る) たびに測り直す
function place(){
  if (!layer) return;
  var fixed = slides(), dx = fixed ? 0 : window.scrollX, dy = fixed ? 0 : window.scrollY, next = [], html = '';
  marks.forEach(function(m){
    var el = boxOf(m); if (!seen(el)) return;
    if (fixed) { var s = el.closest('section.slide'); if (s && !s.classList.contains('active')) return; }
    var r = el.getBoundingClientRect();
    next.push([m.no, m.kind, Math.round(r.left + dx), Math.round(r.top + dy), Math.round(r.width), Math.round(r.height), m.no === current]);
  });
  var s2 = JSON.stringify(next);
  if (s2 === sig) return;
  sig = s2;
  var used = [];
  next.forEach(function(n){
    var bx = Math.max(2, n[2] - 34), by = n[3] - 2;
    while (used.some(function(u){ return Math.abs(u[0] - bx) < 22 && Math.abs(u[1] - by) < 23; })) by += 24;
    used.push([bx, by]);
    html += '<div class="jhd-' + n[1] + '"><div class="jhd-mark' + (n[6] ? ' is-on' : '') + '" style="left:' + (n[2] - 6) + 'px;top:' + (n[3] - 4) + 'px;width:' + (n[4] + 12) + 'px;height:' + (n[5] + 8) + 'px"></div>' +
      '<button type="button" class="jhd-no" data-no="' + n[0] + '" style="left:' + bx + 'px;top:' + by + 'px">' + n[0] + '</button></div>';
  });
  layer.innerHTML = html;
}
// 相手の枠と高さを合わせる目印: 見えている所のブロックと、その上端
function anchors(){
  var out = [], all = document.querySelectorAll('[data-jh-part][data-jh-id]');
  for (var i = 0; i < all.length && out.length < 6; i++) {
    var r = all[i].getBoundingClientRect();
    if (r.height && r.bottom > 8 && (r.top > -40 || !all[i].querySelector('[data-jh-part][data-jh-id]'))) out.push({ id: all[i].getAttribute('data-jh-id'), top: r.top });
  }
  return out;
}
function openAround(el){ for (var d = el; d; d = d.parentElement) if (d.tagName === 'DETAILS') d.open = true; }
function toSlide(el){
  var s = el.closest('section.slide'); if (!s || !window.Deck) return;
  var i = Array.prototype.indexOf.call(document.querySelectorAll('section.slide'), s);
  if (i >= 0) window.Deck.goto(i, 999);
}
window.addEventListener('message', function(ev){
  var d = ev.data; if (ev.source !== window.parent || !d || !d[TAG]) return;
  if (d.type === 'marks') {
    side = d.side; marks = d.blocks; lit = []; texts = {}; sig = '';
    marks.forEach(function(m){ var el = boxOf(m); if (el) openAround(el); });
    var back = [];
    d.texts.forEach(function(t){
      var els = fieldEls(t);
      texts[t.key] = els[0] || null;
      if (t.mode === 'all') els.forEach(function(el){ var r = document.createRange(); r.selectNodeContents(el); lit.push(r); });
      else back.push({ key: t.key, text: els[0] ? textNodes(els[0]).map(function(n){ return n.data; }).join('') : null });
    });
    paint(); figures(); place();
    tell({ type: 'texts', list: back });
  } else if (d.type === 'ranges') {
    d.list.forEach(function(x){ if (texts[x.key]) lit = lit.concat(rangesIn(texts[x.key], x.ranges)); });
    paint();
  } else if (d.type === 'show') {
    current = d.no; sig = '';
    var el = d.id || d.doc ? boxOf(d) : null;
    if (el) {
      openAround(el);
      if (slides()) toSlide(el);
      else {
        var at = null;
        (d.fields || []).some(function(f){ var e = fieldEls({ id: d.id, field: f, mode: 'all' }).filter(seen)[0]; if (e) at = e; return !!e; });
        var r = el.getBoundingClientRect(), y = r.top - 60;
        if (at && at.getBoundingClientRect().bottom - r.top > window.innerHeight - 100) y = at.getBoundingClientRect().top - window.innerHeight * .35;
        if (d.quiet) quietUntil = Date.now() + 300;
        window.scrollBy(0, y);
      }
    }
    place(); setTimeout(place, 500); // スライドの切り替えの動きが終わった後にもう一度
  } else if (d.type === 'align') {
    if (slides()) return;
    quietUntil = Date.now() + 250;
    for (var i = 0; i < d.anchors.length; i++) {
      var a = blockEl(d.anchors[i].id);
      if (seen(a)) { window.scrollBy(0, a.getBoundingClientRect().top - d.anchors[i].top); break; }
    }
  }
});
var waiting = false;
window.addEventListener('scroll', function(){
  if (Date.now() < quietUntil || waiting) return;
  waiting = true;
  requestAnimationFrame(function(){ waiting = false; if (Date.now() >= quietUntil) tell({ type: 'scroll', anchors: anchors() }); });
}, { passive: true });
document.addEventListener('click', function(ev){
  var b = ev.target.closest && ev.target.closest('.jhd-no');
  if (b) { ev.preventDefault(); ev.stopPropagation(); tell({ type: 'pick', no: Number(b.getAttribute('data-no')) }); return; }
  // 変わったブロックの中を押したら、その変更を選ぶ (リンクや図の操作はそのまま)
  var el = ev.target.closest && ev.target.closest('[data-jh-part][data-jh-id]');
  for (; el; el = el.parentElement && el.parentElement.closest('[data-jh-part][data-jh-id]')) {
    var id = el.getAttribute('data-jh-id'), hit = marks.filter(function(m){ return m.id === id; })[0];
    if (hit) { tell({ type: 'pick', no: hit.no }); return; }
  }
}, true);
window.addEventListener('keydown', function(ev){
  if ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && (ev.altKey !== ev.ctrlKey)) {
    ev.preventDefault(); ev.stopImmediatePropagation();
    tell({ type: 'key', key: ev.key, alt: ev.altKey, ctrl: ev.ctrlKey });
  }
}, true);
function start(){
  layer = document.createElement('div');
  layer.id = 'jhd-layer';
  if (slides()) layer.className = 'is-slides';
  document.body.appendChild(layer);
  tell({ type: 'ready' });
  // 大きさが変わるたびに測り直す。スライドは枠の大きさに合わせて縮むので、枠の大きさが決まる前に描かれていたら知らせる
  var size = '';
  function tick(){
    var now = innerWidth + 'x' + innerHeight;
    if (now !== size) { size = now; window.dispatchEvent(new Event('resize')); }
    figures(); place();
  }
  function later(){ requestAnimationFrame(tick); setTimeout(tick, 450); } // 動きの終わった後にもう一度
  if (window.ResizeObserver) { var ro = new ResizeObserver(tick); ro.observe(document.documentElement); ro.observe(document.body); }
  ['click', 'keyup', 'deck:enter', 'deck:step'].forEach(function(n){ document.addEventListener(n, later, true); });
  document.addEventListener('toggle', later, true);
  tick();
  window.addEventListener('resize', place);
}
if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
})();`.replace(/\\\\/g, '\\');

/** 描いた文書の HTML に、差分の印を付けるスクリプトを足す */
export function withDiffFrame(html) {
    const src = String(html == null ? '' : html);
    // 見た目は先に効かせる: 図は描くときの幅で並べ方を決めるので、後から幅が変わると左右の図の向きがそろわない
    const styled = /<head[^>]*>/i.test(src) ? src.replace(/<head[^>]*>/i, (m) => `${m}<style>${CSS}</style>`) : `<style>${CSS}</style>${src}`;
    const add = `<script>${SCRIPT}</script>`;
    const i = styled.lastIndexOf('</body>');
    return i < 0 ? styled + add : styled.slice(0, i) + add + styled.slice(i);
}
