// エンジンが動く場所 (Node / エディタの画面) ごとの読み込み口。
//
// 検証・描画・書き換えのモジュールは node:fs / node:path を直接使わず、ここで設定した環境を通す。
// Node では catalog.js が env-node.js を設定し、エディタの画面では web.js が env-web.js を設定する。
//
// 環境が持つもの:
//   path                 { join, resolve, dirname, basename, extname, isAbsolute }
//   pkgText(...parts)    パッケージの中のファイルの文字 (改行は LF)
//   pkgList(dir)         パッケージの中のフォルダのファイル名 (並べ替え済み)
//   pkgPath(...parts)    パッケージの中のファイルの、表示に使うパス
//   pkgVersion()         パッケージの版
//   exists(file)         文書の側のファイル (assets・自作テーマ・ひな形) があるか
//   readText(file)       同じく文字で読む (改行は LF)
//   readBase64(file)     同じく base64 で読む
//   listDir(dir)         同じくフォルダのファイル名 (並べ替え済み。フォルダがなければ [])
//   validators()         { outer, block, part(part) }: スキーマの検証関数 (ajv の形の誤りを errors に持つ)

let current = null;

export function setEnv(e) { current = e; }

export function env() {
  if (!current) throw new Error('JH Doc: 環境が設定されていません (loadCatalog を先に呼んでください)');
  return current;
}
