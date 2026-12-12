// seq-diagram 部品: データ → HTML。同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)
// HTML は ctx.el / ctx.text / ctx.inline などでだけ作る (文字列はすべてエスケープされる)
// 図は実行部品 (runtime) がデータから描く。ここでは入れ物とデータだけを出す
export default function render(b, ctx) {
  const d = ctx.fields();
  return ctx.figure(ctx.el('div', { class: 'seq-diagram' }, ctx.data(d)), { text: d });
}
