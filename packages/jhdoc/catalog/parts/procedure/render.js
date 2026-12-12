// procedure 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
//   枠を使わず細い線で区切り、1 画面に多くの手順が入るようにする
//   run: コピーできるコマンド。{{name}} は vars 部品の変数。expect: 実行予測結果 (短ければ 1 行、長ければ折りたたむ)
//   interactive: 左の丸が「完了」。完了した手順は 1 行に畳まれる (状態は読む人のブラウザにだけ残る)
const SHELLS = { powershell: 'PowerShell', cmd: 'コマンドプロンプト', bash: 'bash', sh: 'sh', text: '' };
const LONG_EXPECT = 4; // この行数を超える実行予測結果は折りたたむ

export default function render(b, ctx) {
  const on = !!b.interactive;
  let total = 0;
  const command = (r, f) => {
    const shell = r.shell || b.shell || 'powershell';
    // シェルの名前は、いつもの PowerShell と違うときだけ出す
    const name = shell === 'powershell' && !b.shell && !r.shell ? '' : SHELLS[shell];
    return ctx.el('div', { class: ['jh-cmd-box', 'jh-copy-box'] }, [
      r.label ? ctx.el('span', { class: 'jh-cmd-title', field: f + '.label' }, ctx.text(r.label)) : null,
      ctx.el('pre', { class: 'jh-cmd-code' }, ctx.el('code', { class: 'jh-copy-src', field: f + '.code', 'data-jh-multi': '' }, ctx.plainWithVars(String(r.code).replace(/\n$/, '')))),
      name ? ctx.el('span', { class: 'jh-cmd-shell' }, name) : null,
      ctx.el('button', { type: 'button', class: 'jh-copy' }, 'コピー'),
    ]);
  };
  const note = (kind, tag, f, text) => ctx.el('div', { class: ['jh-proc-note', 'is-' + kind] }, [ctx.el('span', { class: 'jh-proc-tag' }, tag), ctx.el('span', { field: f }, ctx.inline(text))]);
  const expected = (it, f) => {
    const text = String(it.expect).replace(/\n$/, '');
    const out = ctx.el('pre', { class: 'jh-expect-out', field: f + '.expect', 'data-jh-multi': '' }, ctx.plainWithVars(text));
    const more = it.expectNote ? ctx.el('div', { class: 'jh-expect-note', field: f + '.expectNote' }, ctx.inline(it.expectNote)) : null;
    const lines = text.split('\n').length;
    return lines > LONG_EXPECT
      ? ctx.el('details', { class: 'jh-expect' }, [ctx.el('summary', {}, `予測 (${lines} 行)`), out, more])
      : ctx.el('div', { class: ['jh-expect', 'is-short'] }, [ctx.el('span', { class: 'jh-proc-tag' }, '予測'), ctx.el('div', {}, [out, more])]);
  };
  const steps = (items, base, prefix, start) => ctx.el('ol', { class: 'jh-proc-list' }, items.map((it, i) => {
    const no = prefix ? prefix + '-' + (i + 1) : String(start + i);
    const f = base + '.' + i;
    const leaf = on && !it.items; // 下位の手順がある手順は、下位が全部終わったら完了になる (自分では数えない)
    if (leaf) total++;
    const rest = [
      it.body && ctx.el('div', { class: 'jh-proc-body', field: f + '.body' }, ctx.inline(it.body)),
      it.caution && note('warn', '注意', f + '.caution', it.caution),
      it.image && ctx.el('img', { class: ['jh-proc-image', 'frame'], 'data-asset': it.image, alt: it.title }),
      it.run ? it.run.map((r, k) => command(r, f + '.run.' + k)) : null,
      it.expect ? expected(it, f) : null,
      it.check && note('check', '確認', f + '.check', it.check),
    ].filter(Boolean);
    return ctx.el('li', { class: 'jh-proc-step', 'data-jh-item': it.id, 'data-step-key': leaf ? (it.id || no) : null }, [
      on ? (leaf ? ctx.el('input', { type: 'checkbox', class: 'jh-proc-check', 'aria-label': '手順 ' + no + ' を完了にする' }) : ctx.el('span', { class: 'jh-proc-check-none' })) : null,
      ctx.el('div', { class: 'jh-proc-no' }, no),
      ctx.el('div', { class: 'jh-proc-content' }, [
        ctx.el('div', { class: 'jh-proc-head' }, [
          ctx.el('div', { class: 'jh-proc-title', field: f + '.title' }, ctx.inline(it.title)), // 題にも記法 (`code`・{{name}}) が効く
          leaf && rest.length ? ctx.el('button', { type: 'button', class: 'jh-proc-fold', 'aria-expanded': 'false' }, '中を見る') : null,
        ]),
        rest.length ? ctx.el('div', { class: 'jh-proc-rest' }, rest) : null,
        it.items ? steps(it.items, f + '.items', no, 1) : null,
      ]),
    ]);
  }));
  const list = steps(b.items, 'items', '', b.start || 1);
  // 文書に版の帯 (vars) があれば、進み具合は帯にまとめて出す (runtime/interact.js)
  const bar = on ? ctx.el('div', { class: 'jh-proc-bar' }, [
    ctx.el('span', {}, ['完了 ', ctx.el('span', { class: 'jh-proc-count' }, '0 / ' + total)]),
    ctx.el('span', { class: 'jh-proc-meter' }, ctx.el('i', {})),
    ctx.el('button', { type: 'button', class: 'jh-proc-reset' }, '印を消す'),
  ]) : null;
  return ctx.el('div', { root: true, class: ['jh-procedure', on && 'is-interactive'] }, [bar, list]);
}
