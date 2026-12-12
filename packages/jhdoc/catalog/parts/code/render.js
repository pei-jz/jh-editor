// code 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// コード・コマンド・設定の中身。どれも同じ枠で、右上にコピーのボタンが付く。expect は、実行すると出るはずの結果。
// 本文は複数行のまま直せる欄 (data-jh-multi: エディタの表示で Enter は改行、Ctrl+Enter で確定)
const SHELLS = { powershell: 'PowerShell', cmd: 'コマンドプロンプト', bash: 'bash' };

export default function render(b, ctx) {
  const shell = SHELLS[b.lang];
  const code = b.code.replace(/\n$/, '');
  // コマンドの {{name}} は、読む人が入れた値に替わる。替わる所があるときは色分けをしない (印を壊さないため)
  const vars = !!shell && ctx.usesVars(code);
  const text = ctx.el('code', {
    class: ['jh-copy-src', !vars && 'hl', b.diff && 'is-diff'], field: 'code', 'data-jh-multi': '',
    'data-lang': b.lang && b.lang !== 'text' ? b.lang : null, 'data-diff': b.diff ? '' : null, 'data-emph': b.emph, 'data-mark': b.mark,
  }, vars ? ctx.plainWithVars(code) : ctx.text(code));
  return ctx.el('div', { root: true, class: 'jh-code' }, [
    ctx.el('div', { class: 'jh-copy-box' }, [
      ctx.el('div', { class: 'code-head' }, [
        b.title ? ctx.el('span', { class: 'code-title', field: 'title' }, ctx.text(b.title)) : null,
        shell ? ctx.el('span', { class: 'code-shell' }, shell) : null,
        ctx.el('button', { type: 'button', class: 'jh-copy' }, 'コピー'),
      ]),
      ctx.el('pre', { class: ['code', b.numbered && 'numbered', b.size === 'small' && 'is-sm'] }, text),
    ]),
    b.expect ? ctx.el('div', { class: 'code-out' }, [
      ctx.el('div', { class: 'code-out-label' }, '実行すると'),
      ctx.el('pre', { class: 'jh-expect-out', field: 'expect', 'data-jh-multi': '' }, ctx.plainWithVars(b.expect.replace(/\n$/, ''))),
      b.expectNote ? ctx.el('div', { class: 'jh-expect-note', field: 'expectNote' }, ctx.inline(b.expectNote)) : null,
    ]) : null,
  ]);
}
