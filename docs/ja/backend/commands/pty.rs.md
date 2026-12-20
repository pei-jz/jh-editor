# commands/pty.rs — 擬似ターミナル

portable-ptyを使用した擬似ターミナルを提供するコマンド群です。

**パス**: `src-tauri/src/commands/pty.rs`

## コマンド一覧

| コマンド | 説明 |
|---------|------|
| `spawn_pty` | PTY起動。`ssh` を渡すとローカルのシェルの代わりに SSH で接続する |
| `stop_pty` | PTY停止 |
| `write_to_pty` | PTYに書き込み |
| `resize_pty` | PTYリサイズ |

## 状態
`PtyState { pty_master, pty_writer }` — Arc<Mutex>でスレッドセーフに管理

## 読み取り

読み取りの切れ目で分かれた文字は、残りのバイトが届くまで `take_text` が持ち越す。

## SSH (`commands/ssh.rs`)

| コマンド | 説明 |
|---------|------|
| `ssh_key_state` | 鍵ファイルを ssh が受け付けるか（`ok` / `missing` / `open` / `ppk` / `not-a-key`） |
| `ssh_key_protect` | 権限が広すぎる秘密鍵を、本人（Windows では SYSTEM と Administrators も）だけが開けるようにする |

`ssh_command` が接続先の値を検査し、OS の `ssh` の引数を組み立てる。踏み台と Session Manager は `ProxyCommand` で通す。
