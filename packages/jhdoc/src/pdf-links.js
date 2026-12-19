// PDF の中のリンクを、ページから見た相対の場所に戻す。
//
// ブラウザは印刷のとき、相対リンク (別の資料への 02-spec.html など) を、開いていた HTML の場所を付けた
// file:///C:/Users/名前/... に変えて書く。渡した先では開けず、手元のフォルダの場所 (利用者の名前) も見えてしまう。
// リンクは PDF の中に圧縮されずに書かれているので、その文字だけを差し替える。PDF はバイトの位置で中身を
// 指しているため、短くなった分は空白で埋めて長さを変えない。アプリ側の同じ処理は src-tauri/src/commands/jhdoc.rs

/** file: の URL を、ページの URL から見た相対の場所にする */
export function relativeLink(url, pageUrl) {
  const [, path, tail] = /^([^?#]*)(.*)$/.exec(url);
  const to = path.split('/'), from = pageUrl.replace(/[?#].*$/, '').split('/');
  const name = to[to.length - 1];
  if (to.join('/') === from.join('/')) return tail.replace(/^\?[^#]*/, '') || '#';
  let i = 0;
  while (i < to.length - 1 && i < from.length - 1 && to[i] === from[i]) i++;
  const rel = '../'.repeat(from.length - 1 - i) + to.slice(i).join('/') + tail;
  // 別のドライブなど、相対で書けない所はファイル名だけにする
  return i < 4 && /^[a-z]:$/i.test(to[3] || '') ? name + tail : rel;
}

/** @param {Buffer} pdf @param {string} pageUrl 印刷したページの URL @returns {Buffer} */
export function relativizePdfLinks(pdf, pageUrl) {
  const s = pdf.toString('latin1');
  const out = s.replace(/(\/URI\s*\()(file:(?:\\[\s\S]|[^\\()])*)\)/gi, (all, head, raw) => {
    const url = raw.replace(/\\([\s\S])/g, '$1');
    const esc = (v) => v.replace(/[\\()]/g, '\\$&');
    let link = esc(relativeLink(url, pageUrl));
    if (link.length > raw.length) link = esc(url.slice(url.lastIndexOf('/') + 1));
    return `${head}${link})${' '.repeat(raw.length - link.length)}`;
  });
  return out === s ? pdf : Buffer.from(out, 'latin1');
}
