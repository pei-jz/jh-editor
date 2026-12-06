// node:path の代わり (エディタの画面で使う)。
// Windows のパス (C:\a\b) も / のパスも受け付け、結果は / でつなぐ。
// エンジンがパスを使うのは、ファイルの読み込みと文のなかのファイル名だけなので、それに足りるだけを持つ。

const norm = (p) => String(p).replace(/\\/g, '/');

export function isAbsolute(p) { return /^([a-zA-Z]:)?\//.test(norm(p)); }

function clean(p) {
  const s = norm(p);
  const m = /^([a-zA-Z]:)?(\/?)/.exec(s);
  const head = (m[1] || '') + (m[2] || '');
  const out = [];
  for (const seg of s.slice(head.length).split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!head) out.push('..'); continue; }
    out.push(seg);
  }
  return head + out.join('/') || (head ? head : '.');
}

export function join(...parts) { return clean(parts.filter((p) => p !== '').map(norm).join('/')); }

export function resolve(...parts) {
  let acc = '';
  for (const p of parts) {
    if (p == null || p === '') continue;
    acc = isAbsolute(p) ? norm(p) : (acc ? acc + '/' + norm(p) : norm(p));
  }
  return clean(acc || '.');
}

export function dirname(p) {
  const s = clean(p);
  const i = s.lastIndexOf('/');
  if (i < 0) return '.';
  if (i === 0) return '/';
  if (/^[a-zA-Z]:$/.test(s.slice(0, i))) return s.slice(0, i + 1);
  return s.slice(0, i);
}

export function basename(p) {
  const s = norm(p).replace(/\/+$/, '');
  return s.slice(s.lastIndexOf('/') + 1);
}

export function extname(p) {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(i) : '';
}

export const pathx = { join, resolve, dirname, basename, extname, isAbsolute };
