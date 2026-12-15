/*!
 * チェックリスト (.jh-checklist.is-interactive) の操作
 *   - チェックの状態は、その人のブラウザ (localStorage) にだけ残す。キーは 文書番号 (なければ題) + 版 + 項目 id
 *     (版が上がるとキーが変わり、チェックは消える)
 *   - 「結果をコピー」で、チェックした結果を日時付きの文字にしてクリップボードへ入れる
 *   - 記録を共有する機能は持たない (サーバーが要るため)
 */
(function () {
  'use strict';

  // エディタの中の表示は閉じた枠で localStorage に触れない。エディタが覚える所 (JhDocHostStore) を渡してくる
  var store = window.JhDocHostStore || {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* 保存できない環境 (プライベートモードなど) */ } },
    remove: function (k) { try { window.localStorage.removeItem(k); } catch (e) { /* 同上 */ } },
  };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function now() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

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

  document.querySelectorAll('.jh-checklist.is-interactive').forEach(function (list) {
    var key = list.getAttribute('data-store-key') || '';
    var inputs = Array.prototype.slice.call(list.querySelectorAll('.jh-check-input'));
    var status = list.querySelector('.jh-check-status');

    function update(message) {
      var done = inputs.filter(function (i) { return i.checked; }).length;
      if (status) status.textContent = message || (done + ' / ' + inputs.length + ' 完了');
    }

    inputs.forEach(function (input) {
      var k = key + input.getAttribute('data-item');
      input.checked = store.get(k) === '1';
      input.addEventListener('change', function () {
        if (input.checked) store.set(k, '1'); else store.remove(k);
        update();
      });
    });

    var btn = list.querySelector('.jh-check-copy');
    if (btn) {
      btn.addEventListener('click', function () {
        var title = document.title;
        var version = (document.querySelector('.jh-doc-bar-version') || {}).textContent || '';
        var lines = ['チェックリストの結果: ' + title + (version ? ' (' + version + ')' : ''), now()];
        list.querySelectorAll('.jh-check-item').forEach(function (item) {
          var input = item.querySelector('.jh-check-input');
          var text = (item.querySelector('.jh-check-text') || item).textContent.replace(/\s+/g, ' ').trim();
          lines.push((input && input.checked ? '[x] ' : '[ ] ') + text);
        });
        copyText(lines.join('\n')).then(function () { update('コピーしました'); }, function () { update('コピーできませんでした'); });
        setTimeout(function () { update(); }, 2500);
      });
    }
    update();
  });
})();
