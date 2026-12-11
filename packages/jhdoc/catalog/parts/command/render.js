// command 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// コマンドの文字には記法を効かせない ({{name}} の変数だけを置き換える)。コピーは runtime/interact.js
const SHELLS = { powershell: 'PowerShell', cmd: 'コマンドプロンプト', bash: 'bash', sh: 'sh', text: '' };

export default function render(b, ctx) {
  const name = SHELLS[b.shell || 'powershell'];
  return ctx.el('div', { root: true, class: 'jh-cmd' }, [
    ctx.el('div', { class: ['jh-cmd-box', 'jh-copy-box'] }, [
      ctx.el('div', { class: 'jh-cmd-head' }, [
        name ? ctx.el('span', { class: 'jh-cmd-shell' }, name) : null,
        b.title ? ctx.el('span', { class: 'jh-cmd-title', field: 'title' }, ctx.text(b.title)) : null,
        ctx.el('button', { type: 'button', class: 'jh-copy' }, 'コピー'),
      ]),
      ctx.el('pre', { class: 'jh-cmd-code' }, ctx.el('code', { class: 'jh-copy-src', field: 'code', 'data-jh-multi': '' }, ctx.plainWithVars(b.code.replace(/\n$/, '')))),
    ]),
    b.expect ? ctx.el('details', { class: 'jh-expect', open: b.expectOpen !== false }, [
      ctx.el('summary', {}, '実行予測結果'),
      ctx.el('pre', { class: 'jh-expect-out', field: 'expect', 'data-jh-multi': '' }, ctx.plainWithVars(b.expect.replace(/\n$/, ''))),
      b.expectNote ? ctx.el('div', { class: 'jh-expect-note', field: 'expectNote' }, ctx.inline(b.expectNote)) : null,
    ]) : null,
  ]);
}
