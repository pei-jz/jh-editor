# @jh/jhdoc-mcp

JH Doc の MCP サーバー。AI はデータ (YAML) だけを書き、ブロック id を指定して部分的に直し、
検証・描画・監査を道具で行う。HTML や CSS は書かせない。描画は `packages/jhdoc` のエンジンが行う。

## 起動

```powershell
node packages/jhdoc-mcp/server.mjs --root C:\path\to\workspace
```

`--root` (省略するとカレントフォルダ、環境変数 `JHDOC_ROOT` でも指定できる) の中の `.jhdoc.yaml` / `.jhdoc.json` だけを読み書きする。

Claude Code などの MCP クライアントの設定例 (`.mcp.json`):

```json
{
  "mcpServers": {
    "jhdoc": {
      "command": "node",
      "args": ["<jh-editor のパス>/packages/jhdoc-mcp/server.mjs", "--root", "<資料を置くフォルダ>"]
    }
  }
}
```

## 道具

| 道具 | 内容 |
|---|---|
| `get_guide` | 型の説明、書き方の規則、部品カタログ (使いどころ・避けること)。`parts` を渡すとその部品のスキーマと見本 |
| `create_doc` | 新しい文書の骨組みを作る (slides: 表紙と結び / document: 目次と章 1 つ) |
| `read_doc` | 文書の原文とブロックの木。`id` を渡すとそのブロックだけ |
| `patch_doc` | `set` / `set-doc` / `replace` / `insert` / `move` / `delete`。原文の該当範囲だけを差し替え、書き込む前に文書全体を検証する |
| `validate_doc` | 検証。誤りにはブロック id が付く |
| `render_doc` | HTML を書き出す。`pdf: true` で PDF も |
| `audit_doc` | ブラウザで開いて監査する (slides: はみ出し・重なりなど / document: 未記入・横スクロールなど)。指摘にはブロック id が付く |
| `screenshot_doc` | スクリーンショット (slides はスライドごと、document は画面の高さごと。`mobile: true` でスマホ幅) |

`audit_doc` / `screenshot_doc` / PDF は Chrome / Edge を使う (環境変数 `CHROME_PATH` で指定できる。見つからなければ playwright の同梱ブラウザ)。

まだ無い道具 (後の段階): `list_blueprints` (ひな形)、`diff_doc` (版の比較)、`create_theme` / `preview_themes` (自作テーマ)。
