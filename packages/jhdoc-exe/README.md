# jhdoc.exe

JH Doc の CLI (`packages/jhdoc`) と MCP サーバー (`packages/jhdoc-mcp`) を、Node を入れていない Windows の PC でも
動く 1 つの exe にしたもの。描画と MCP の道具は Node 版と同じ JS で、書き直していない。外側だけが Rust。

```powershell
npm run build:mcp        # target/jhdoc-mcp/jhdoc.exe
target\jhdoc-mcp\jhdoc.exe mcp --root C:\path\to\workspace
target\jhdoc-mcp\jhdoc.exe render proposal.jhdoc
```

要るもの: Node と npm の依存 (JS をまとめる esbuild)、Rust、Visual C++ のビルドツール。エディタ本体のビルドと同じ。

| 場所 | 役割 |
|---|---|
| `src/main.rs` | QuickJS (rquickjs) を 1 つのスレッドで動かし、標準入力の行・ブラウザからの文・タイマーを順に渡す |
| `src/host.rs` | JS に渡す機能: ファイル、環境変数、出力、git の起動、base64。`jhdoc:\` で始まる場所は exe に埋めたファイル |
| `src/browser.rs` | Edge / Chrome を起動し、DevTools のメッセージをパイプでやり取りする (ポートは開かない) |
| `js/` | Node の機能のうち使う分だけの代わり (`node:fs`・`node:path` など) と、入口の `main.js` |
| `build.rs` | `scripts/build-jhdoc-mcp.mjs` が用意したファイルを exe に埋める |

- エンジンが Node の機能を新しく使ったら、`js/` に同じものを足す。足りないと、束ねるときか `test/exe.test.js` で止まる
- `test/exe.test.js` は exe を組み立て、Node のない `PATH` で動かし、HTML が Node 版と 1 バイトも違わないことを確かめる (`npm test` の後半。これだけなら `npm run test:exe`)
- JS は exe の中にそのまま入っている。コードを隠すためのものではない
