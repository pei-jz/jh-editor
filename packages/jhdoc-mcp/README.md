# @jh/jhdoc-mcp

JH Doc の MCP サーバー。AI はデータ (YAML) だけを書き、ブロック id を指定して部分的に直し、
検証・描画・監査を道具で行う。HTML や CSS は書かせない。描画は `packages/jhdoc` のエンジンが行う。

## 起動

インストーラ版とポータブル版には `jhdoc-mcp\jhdoc.exe` が入っている。Node は要らない。

```powershell
jhdoc.exe mcp --root C:\path\to\workspace
```

同じ exe が CLI も兼ねる (`jhdoc.exe render` など。[packages/jhdoc](../jhdoc/README.md))。作り方は [packages/jhdoc-exe](../jhdoc-exe/README.md)。
ソースからは `node packages/jhdoc-mcp/server.mjs --root <フォルダ>` で動かせる (開発用)。

作業フォルダは、MCP クライアントが roots を出していればその最初の `file:` フォルダ、出していなければ `--root` (省略するとカレントフォルダ、環境変数 `JHDOC_ROOT` でも指定できる)。
その中の `.jhdoc` / `.jhdoc.json` と、`themes/` (自作テーマ)・`blueprints/` (ひな形) だけを読み書きする。

Claude Code などの MCP クライアントの設定例 (`.mcp.json`):

```json
{
  "mcpServers": {
    "jhdoc": {
      "command": "<J.H Editor のフォルダ>/jhdoc-mcp/jhdoc.exe",
      "args": ["mcp", "--root", "<資料を置くフォルダ>"]
    }
  }
}
```

## 道具

| 道具 | 内容 |
|---|---|
| `get_guide` | 型の説明、書き方の規則、部品カタログ (使いどころ・避けること)、ひな形の一覧。`parts` でその部品のスキーマと見本、`blueprint` でそのひな形の規則 |
| `list_blueprints` | ひな形の一覧と、それぞれの構成・書き方の規則 |
| `create_doc` | 新しい文書を作る。`blueprint` でひな形から (placeholder 入り)、無ければ型の骨組み |
| `read_doc` | 文書の原文とブロックの木。`id` を渡すとそのブロックだけ |
| `patch_doc` | `set` / `set-doc` / `replace` / `insert` / `move` / `delete` / `bump` / `request` / `resolve-request` / `delete-request`。原文の該当範囲だけを差し替え、書き込む前に文書全体を検証する。final の文書は bump と一緒でなければ変えられない (頼みだけは変えられる) |
| `skim_doc` | 拾い読みで目に入る所 (題・要点・章の一言・図の題・囲み) だけを返す。重点が伝わるかと、重みの崩れ (文の壁・強調のしすぎなど) を確かめる |
| `validate_doc` | 検証。誤りにはブロック id が付く |
| `render_doc` | HTML を書き出す。`pdf: true` で PDF も。`compare` に前の版 (ファイルか `HEAD~1:path`) を渡すと変更点の表示を入れる |
| `diff_doc` | 2 つの版の差分 (追加・変更・削除・移動・文書の設定) と、改訂履歴の summary の下書き |
| `audit_doc` | ブラウザで開いて監査する (slides: はみ出し・重なりなど / document: 未記入・横スクロールなど)。指摘にはブロック id が付く |
| `screenshot_doc` | スクリーンショット (slides はスライドごと、document は画面の高さごと。`mobile: true` でスマホ幅) |
| `create_theme` | 自作テーマ (`themes/<id>.theme.yaml`) を作る。CSS は書けず、base・style・tokens・parts (部品ごとの既定) だけ |
| `create_part` | 自作部品 (`parts/<name>.part.yaml`) を作る。同梱の部品を並べた骨組みと、差し込む値だけ。文書からは `x-<name>` |
| `preview_themes` | 資料を複数のテーマで描き、並べた 1 枚の画像を返す |

`audit_doc` / `screenshot_doc` / PDF は Chrome / Edge を使う (環境変数 `CHROME_PATH` で指定できる)。

