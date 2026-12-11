// procedure 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
//   run: コピーできるコマンド (シェルの名前・コピー ボタン付き)。{{name}} は vars 部品の変数
//   expect: 実行予測結果 (折りたためる)。interactive: 手順ごとの「完了」と進み具合 (状態は読む人のブラウザにだけ残る)
const SHELLS = { powershell: 'PowerShell', cmd: 'コマンドプロンプト', bash: 'bash', sh: 'sh', text: '' };

export default function render(b, ctx) {
  const on = !!b.interactive;
  let total = 0;
  const command = (r, f, shell) => {
    const name = SHELLS[r.shell || shell || 'powershell'];
    return ctx.el('div', { class: ['jh-cmd-box', 'jh-copy-box'] }, [
      ctx.el('div', { class: 'jh-cmd-head' }, [
        name ? ctx.el('span', { class: 'jh-cmd-shell' }, name) : null,
        r.label ? ctx.el('span', { class: 'jh-cmd-title', field: f + '.label' }, ctx.text(r.label)) : null,
        ctx.el('button', { type: 'button', class: 'jh-copy' }, 'コピー'),
      ]),
      ctx.el('pre', { class: 'jh-cmd-code' }, ctx.el('code', { class: 'jh-copy-src', field: f + '.code', 'data-jh-multi': '' }, ctx.plainWithVars(String(r.code).replace(/\n$/, '')))),
    ]);
  };
  const steps = (items, base, prefix, start) => ctx.el('ol', { class: 'jh-proc-list' }, items.map((it, i) => {
    const no = prefix ? prefix + '-' + (i + 1) : String(start + i);
    const f = base + '.' + i;
    const leaf = on && !it.items; // 下位の手順がある手順は、下位が全部終わったら完了になる (自分では数えない)
    if (leaf) total++;
    const title = ctx.el('div', { class: 'jh-proc-title', field: f + '.title' }, ctx.inline(it.title)); // 題にも記法 (`code`・{{name}}) が効く
    return ctx.el('li', { class: 'jh-proc-step', 'data-jh-item': it.id, 'data-step-key': leaf ? (it.id || no) : null }, [
      ctx.el('div', { class: 'jh-proc-no' }, no),
      ctx.el('div', { class: 'jh-proc-content' }, [
        on ? ctx.el('div', { class: 'jh-proc-head' }, [
          leaf ? ctx.el('input', { type: 'checkbox', class: 'jh-proc-check', 'aria-label': '手順 ' + no + ' を完了にする' }) : null,
          title,
          ctx.el('button', { type: 'button', class: 'jh-proc-fold', 'aria-label': '開く・閉じる' }),
        ]) : title,
        it.body && ctx.el('div', { class: 'jh-proc-body', field: f + '.body' }, ctx.inline(it.body)),
        it.caution && ctx.el('div', { class: ['callout', 'is-warn', 'jh-proc-note'] }, [ctx.el('span', { class: 'jh-proc-tag' }, '注意'), ctx.el('span', { field: f + '.caution' }, ctx.inline(it.caution))]),
        it.image && ctx.el('img', { class: ['jh-proc-image', 'frame'], 'data-asset': it.image, alt: it.title }),
        it.run ? it.run.map((r, k) => command(r, f + '.run.' + k, b.shell)) : null,
        it.expect && ctx.el('details', { class: 'jh-expect', open: true }, [
          ctx.el('summary', {}, '実行予測結果'),
          ctx.el('pre', { class: 'jh-expect-out', field: f + '.expect', 'data-jh-multi': '' }, ctx.plainWithVars(String(it.expect).replace(/\n$/, ''))),
          it.expectNote && ctx.el('div', { class: 'jh-expect-note', field: f + '.expectNote' }, ctx.inline(it.expectNote)),
        ]),
        it.check && ctx.el('div', { class: ['callout', 'is-success', 'jh-proc-note'] }, [ctx.el('span', { class: 'jh-proc-tag' }, '確認'), ctx.el('span', { field: f + '.check' }, ctx.inline(it.check))]),
        on && !it.items ? ctx.el('div', { class: 'jh-proc-done-row' }, ctx.el('button', { type: 'button', class: 'jh-proc-done' }, '完了')) : null,
        it.items ? steps(it.items, f + '.items', no, 1) : null,
      ]),
    ]);
  }));
  const list = steps(b.items, 'items', '', b.start || 1);
  const bar = on ? ctx.el('div', { class: 'jh-proc-bar' }, [
    ctx.el('span', { class: 'jh-proc-bar-label' }, '進み具合'),
    ctx.el('span', { class: 'jh-proc-count' }, '0 / ' + total),
    ctx.el('span', { class: 'jh-proc-meter' }, ctx.el('i', {})),
    ctx.el('button', { type: 'button', class: 'jh-proc-next' }, '次の未完了へ'),
    ctx.el('button', { type: 'button', class: 'jh-proc-reset' }, 'チェックを消す'),
  ]) : null;
  return ctx.el('div', { root: true, class: ['jh-procedure', on && 'is-interactive'] }, [bar, list]);
}
