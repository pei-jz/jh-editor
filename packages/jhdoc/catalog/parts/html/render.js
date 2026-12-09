// html 部品 (自由なブロック): 決まった部品でも Markdown でも書けない見た目を、HTML と CSS で書く。
// 中身はスクリプトの動かない枠 (iframe sandbox) の中に描く (ctx.sandbox)。外へは通信できず、テーマの色も届かない。
// 本文はまるごと 1 つの欄 (data-jh-multi): エディタではクリックすると原文に戻って直せる。
// caption を書くと「図 N」の題が付く。
export default function render(b, ctx) {
  return ctx.figure(
    ctx.el('div', { class: 'free-body', field: 'html', 'data-jh-multi': '', 'data-jh-free': '' },
      ctx.sandbox(b.html, { height: b.height, title: b.title || b.caption || 'HTML' })),
    { class: 'jh-free' },
  );
}
