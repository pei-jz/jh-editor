# TerminalManager.js — ターミナルエミュレータ

## 概要
xterm.jsを使用した統合ターミナルエミュレータです。RustバックエンドのPTY（擬似ターミナル）と接続します。

## ファイル情報
- **パス**: `src/modules/ui/TerminalManager.js`
- **依存**: `@xterm/xterm`, `@xterm/addon-fit`, `@tauri-apps/api/core`(invoke)

## クラス: `TerminalManager`

## 主要メソッド

| メソッド | 説明 |
|---------|------|
| `init()` | xterm初期化、PTY起動 |
| `toggle()` | ターミナルパネルの表示/非表示切替 |
| `clear()` | ターミナルクリア |
| `write(data)` | PTYにデータ書き込み |
| `resize(cols, rows)` | ターミナルサイズ変更 |
| `splitActive(dir)` | 今のターミナルの右（`row`）か下（`col`）に、新しいターミナルを開く |
| `showBeside(id, dir)` / `unsplit(id)` | 動いているターミナルを並べる / 分割から外す |
| `showAll(together)` | 動いている全部を並べる。`false` なら 1 つずつの表示に戻す |
| `applyTheme()` | 画面のテーマの色を渡す。背景を選んだターミナルには、その色に合わせた配色を使う |
| `fitShown()` | 画面に出ている全ターミナルを枠に合わせ、シェルに大きさを伝える |
| `destroy()` | PTY停止、xterm破棄 |

## 画面の分割

1 つのターミナルは必ず 1 つの「組」に入り、一覧で選ぶと、その組の全部が並んで表示される。
並びと比の計算は `src/modules/utils/TerminalGrid.js`（DOM に触らない木の操作）、配置と境目のドラッグは
`src/modules/ui/TerminalPanes.js`。ターミナルの要素は動かさず、置き場所だけを変えるので、出力は途切れない。

## ターミナルごとの背景

選んだ色はそのターミナル（`session.background`）だけのもので、閉じると消える。「新しく開く … にも使う」を
付けると、シェルごとに `localStorage` の `terminal_backgrounds` に残る。文字の色は背景の明るさから
`src/modules/utils/TerminalTheme.js` が決め、選ぶ画面は `src/modules/ui/TerminalBackground.js`。

## SSH 接続

接続先は `src/modules/utils/SshHosts.js` が `localStorage` の `ssh_hosts` に残す（パスワードは持たない）。メニューと画面は
`src/modules/ui/SshConnect.js`。接続のターミナルは `shellId` が `ssh:<id>` で、`spawn_pty` に `ssh` を渡す。
画面で入力したパスワードは `src/modules/utils/SshPassword.js` が、ssh がそのサーバーのパスワードを尋ねたときに 1 度だけ渡す。
引数の検査と組み立て、鍵ファイルの点検は `src-tauri/src/commands/ssh.rs`。

## 一覧の大きさ

隠す・大きさを変えるのは `src/modules/ui/TerminalListPane.js`。値は `localStorage` の `terminal_list`。

## 分岐ロジック

| 条件 | 処理 |
|------|------|
| PTY未起動 | 自動起動 |
| 分割中のターミナルが終了 | 残りが場所を分け合い、隣が選ばれる |
| SSH が切れた | 画面を残す。`Enter` でつなぎ直し、フォルダーの切り替えでは切らない |
| 上限（5 個）で分割 | 知らせるだけで何もしない |
| パネル非表示 | 表示に切替 |
| ウィンドウリサイズ | fit addonで自動リサイズ |
