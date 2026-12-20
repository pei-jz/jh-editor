/**
 * JhDocSettings.frame.js — プレビューの中の「部品の設定」の枠。
 *
 * このファイルは import せず、文字として (?raw) プレビューの枠 (iframe) に入れる。中身はエディタがスキーマから作り
 * (JhDocPartSettings.js)、選ぶたびに今の値で送り直す。描き直しで枠を読み直したときも、同じ場所に開き直す。
 */
(function () {
  'use strict';
  var H = window.JhDocHostBridge;
  if (!H) return;
  var box = null, shown = null;

  var css = document.createElement('style');
  css.textContent = [
    '#jh-host-set{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;width:340px;max-width:calc(100vw - 8px);max-height:calc(100vh - 8px);overflow:auto;padding:6px;border-radius:8px;background:#1f2937;color:#e5e7eb;box-shadow:0 8px 24px rgba(0,0,0,.3);font:13px/1.3 system-ui,sans-serif}',
    '#jh-host-set .head{display:flex;align-items:center;padding:2px 4px 4px 6px;color:#9ca3af;font:11px ui-monospace,monospace}',
    '#jh-host-set .head span{flex:1}',
    '#jh-host-set .name{padding:6px 6px 4px;color:#9ca3af;font-size:12px}',
    '#jh-host-set .opts{display:flex;flex-wrap:wrap;gap:4px;padding:0 4px 6px}',
    '#jh-host-set button{all:unset;box-sizing:border-box;padding:5px 10px;border-radius:5px;background:#374151;cursor:pointer;white-space:nowrap}',
    '#jh-host-set .head button{padding:3px 8px;background:none;font:13px/1 system-ui,sans-serif}',
    '#jh-host-set button:hover{background:#4b5563;color:#fff}',
    '#jh-host-set button:focus-visible{outline:2px solid #60a5fa;outline-offset:1px}',
    '#jh-host-set button.is-on{background:#2563eb;color:#fff}',
    '@media print{#jh-host-set{display:none !important}}'
  ].join('\n');
  (document.head || document.documentElement).appendChild(css);

  function make(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  /** 自作部品の中のブロックは、使う側の自作部品の設定を開く (中のブロックは部品のファイルのもので、文書からは変えられない) */
  function owner(b) { var x = b.closest('[data-jh-part^="x-"][data-jh-id]'); return x || b; }
  function can(b) { return (',' + (H.L.settable || '') + ',').indexOf(',' + owner(b).getAttribute('data-jh-part') + ',') >= 0; }
  function open(b, x, y) { H.tell({ type: 'part-settings', id: owner(b).getAttribute('data-jh-id'), x: x, y: y }); }
  function close() {
    if (!shown) return false;
    shown = null; box.style.display = 'none';
    H.tell({ type: 'part-settings', id: null });
    return true;
  }
  function build() {
    box = make('div'); box.id = 'jh-host-set'; box.setAttribute('role', 'dialog');
    box.addEventListener('mousedown', function (ev) { ev.preventDefault(); ev.stopPropagation(); }, true);
    box.addEventListener('click', function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      var b = ev.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-close')) { close(); return; }
      if (b.classList.contains('is-on')) return;
      H.tell({ type: 'part-set', id: shown.id, key: b.getAttribute('data-key'), value: JSON.parse(b.getAttribute('data-value')) });
    }, true);
    document.body.appendChild(box);
  }
  function show(d) {
    if (!d.rows || !d.rows.length) { if (shown) { shown = null; box.style.display = 'none'; } return; }
    if (!box) build();
    var top = shown && shown.id === d.id ? box.scrollTop : 0;
    shown = d;
    box.textContent = ''; box.setAttribute('aria-label', H.L['m.settings'] || '');
    var head = make('div', 'head'), x = make('button', '', '×');
    head.appendChild(make('span', '', d.title)); x.type = 'button'; x.setAttribute('data-close', ''); x.title = H.L['set.close'] || ''; head.appendChild(x);
    box.appendChild(head);
    d.rows.forEach(function (r) {
      var opts = make('div', 'opts');
      opts.setAttribute('role', 'radiogroup'); opts.setAttribute('aria-label', r.name);
      box.appendChild(make('div', 'name', r.name));
      r.items.forEach(function (it) {
        var b = make('button', it.on ? 'is-on' : '', it.name);
        b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(!!it.on));
        b.setAttribute('data-key', r.key); b.setAttribute('data-value', JSON.stringify(it.value));
        opts.appendChild(b);
      });
      box.appendChild(opts);
    });
    box.style.display = 'block';
    H.place(box, Math.max(4, Math.min(d.x || 0, window.innerWidth - box.offsetWidth - 4)), Math.max(4, Math.min(d.y || 0, window.innerHeight - box.offsetHeight - 4)));
    box.scrollTop = top;
  }
  document.addEventListener('mousedown', function (ev) { if (shown && !box.contains(ev.target)) close(); }, true);

  H.settings = { can: can, open: open, show: show, close: close, active: function () { return !!shown; } };
})();
