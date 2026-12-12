// エディタの画面の環境。
//
// パッケージの中のファイルは、ビルドのときに vite-plugin.js が文字として埋め込んだもの (files) から読む。
// 文書の側のファイル (assets の画像・自作テーマ) は、画面では同期的に読めないので、描画の前に
// エディタが非同期で読んで store に入れておく (エンジンはそこからだけ読む)。
import { pathx } from './pathx.js';

/** パスを store の鍵にする (区切りを / に、Windows では大文字小文字を無視する) */
export const fileKey = (p) => pathx.resolve(p).toLowerCase();

/**
 * 文書の側のファイルの入れ物。
 * texts: 鍵 → 文字、bins: 鍵 → base64、dirs: 鍵 → ファイル名の一覧
 */
export function createFileStore() {
  const texts = new Map(), bins = new Map(), dirs = new Map();
  return {
    texts, bins, dirs,
    putText(p, text) { texts.set(fileKey(p), String(text).split('\r\n').join('\n')); },
    putBase64(p, b64) { bins.set(fileKey(p), b64); },
    putDir(p, names) { dirs.set(fileKey(p), [...names].sort()); },
    clear() { texts.clear(); bins.clear(); dirs.clear(); },
  };
}

/**
 * @param {{ files: Record<string,string>, validators: { outer, block, parts: Record<string,Function> }, store: ReturnType<typeof createFileStore> }} opts
 */
export function createWebEnv({ files, validators, store }) {
  const pkgKey = (parts) => parts.join('/');
  const pkgText = (...parts) => {
    const k = pkgKey(parts);
    if (!(k in files)) throw new Error(`JH Doc: パッケージのファイルがありません: ${k}`);
    return files[k];
  };
  const v = {
    outer: validators.outer,
    block: validators.block,
    part(p) {
      const f = validators.parts[p.name];
      if (!f) throw new Error(`JH Doc: 部品の検証関数がありません: ${p.name}`);
      return f;
    },
  };
  return {
    path: pathx,
    pkgText,
    // 詰めた CSS・JS は vite-plugin.js が前もって作る (min/ の下)
    pkgMin: (...parts) => pkgText('min', ...parts),
    pkgPath: (...parts) => `jhdoc:/${pkgKey(parts)}`,
    pkgList: (dir) => {
      const prefix = dir.replace(/\/+$/, '') + '/';
      return Object.keys(files).filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/')).map((k) => k.slice(prefix.length)).sort();
    },
    pkgVersion: () => JSON.parse(pkgText('package.json')).version,
    // 本文をブラウザで描く束 (vite-plugin.js が作って files に入れる)。エディタは仕組みを HTML に埋めるので、JSON から描く束だけを持つ
    clientBundle: (kind = 'json') => {
      if (kind !== 'json') throw new Error('JH Doc: エディタでは、原文の YAML だけの HTML (engine: shared) は書けません');
      return pkgText('client', 'jhdoc-client.js');
    },
    exists: (file) => store.texts.has(fileKey(file)) || store.bins.has(fileKey(file)),
    readText: (file) => {
      const t = store.texts.get(fileKey(file));
      if (t == null) throw new Error(`ファイルを読めません: ${pathx.basename(file)}`);
      return t;
    },
    readBase64: (file) => {
      const b = store.bins.get(fileKey(file));
      if (b == null) throw new Error(`ファイルを読めません: ${pathx.basename(file)}`);
      return b;
    },
    listDir: (dir) => store.dirs.get(fileKey(dir)) || [],
    validators: () => v,
  };
}
