# ビルドとアーキテクチャ

[English](DEVELOPMENT.md) · [README に戻る](../README.ja.md)

J.H Editor のビルド方法、全体の作り、ソースのどこに何があるかをまとめています。

## はじめかた

### 必要なもの

- [Node.js](https://nodejs.org/) v18 以上
- [Rust](https://rustup.rs/)（最新の stable）
- [Tauri CLI](https://tauri.app/start/) v2

> AI 機能には `@jh/ai-client` が必要です。これは `../jh-ai-agent/packages/jh-ai-client` から解決する
> 任意の依存パッケージです。AI 機能を含めるには、[jh-ai-agent](https://github.com/pei-jz/jh-ai-agent) を
> このリポジトリの隣にチェックアウトしてください。なくても `npm install`・`npm test`・ビルドは通り、
> AI をオフにした状態で動きます（AI のコマンドはその旨を表示します）。

```sh
npm install

# 開発（Tauri シェル + Vite HMR）
npm run tauri dev

# 本番ビルド
npm run tauri build
```

### テスト

```sh
# 単体テスト（vitest, jsdom）
npm test

# カバレッジ付き —— カバレッジ付きで実行したときに閾値を検査
npm run test:coverage
```

カバレッジの閾値（文・行・関数 90%、分岐 85%）は**ロジック**層（utils、`Store`、`Session`、`Panes`、
`ShortcutManager`、`PluginManager`）に適用され、`npm run test:coverage` で検査されます。
`npm test` はカバレッジの閾値なしで単体テストを実行します。Windows では最後に `jhdoc.exe` を組み立てて試すので
（`npm run test:exe`）、Rust のツールが要ります。ビューとエディターは実際のウィジェットで
動くため、`tests/e2e/` の Playwright テストで確認しています。こちらは普通のブラウザーで動く UI の配線
（設定・テーマの切り替え、新規ファイルとショートカットガイドのモーダル）を検証します。

### おすすめの開発環境

[VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)

---

## アーキテクチャ

```mermaid
graph TB
    subgraph Frontend ["フロントエンド — 素の ES Modules + CodeMirror 6"]
        App[App.js] --> Editor[Editor.js<br/>タブ・ペイン・ビューの振り分け]
        Editor --> Views[ビュー: CodeMirror / Markdown / Structure /<br/>CSV / Office / Deck / LargeFile / DirDiff]
        Editor --> Panes[Panes.js<br/>分割ペインの状態]
        Editor --> Session[Session.js<br/>タブ + 下書き]
        App --> Explorer[エクスプローラー + Git パネル]
        App --> Shortcuts[ShortcutManager<br/>スコープ対応]
        App --> AI[JhAiMcp<br/>MCP サーバー面]
    end

    subgraph Backend ["バックエンド — Rust / Tauri 2"]
        FS[fs · encoding · office]
        Search[search · grep]
        Git[git]
        Large[large_file<br/>mmap + ropey]
        Lsp[lsp ブリッジ]
        Pty[pty]
    end

    Frontend <-->|Tauri IPC| Backend
    AI <-->|WebSocket 上の MCP| Agent[J.H AI Agent サーバー]
```

### 設計方針

- **フロントエンドのフレームワークなし** —— 素の ES Modules と明示的な DOM 更新
- **シングルトンの状態** —— 小さな `Store.js`。ペインとセッションのロジックは DOM のコードに置かず、
  テストしやすい純粋なモジュール（`Panes.js`、`Session.js`）に分けている
- **I/O は Rust で** —— ファイルアクセス、文字コード判定、grep、Git、巨大ファイルの処理はすべて Rust 側
- **エディターは文脈の提供元であって、頭脳ではない** —— AI の能力は接続先のエージェントが持つ。
  エディターの役目は、文書を正確に渡し、AI による編集をすべて確認できるようにすること

---

## プロジェクト構成

```
jh-editor/
├── src/
│   ├── modules/
│   │   ├── ai/            # JhAiMcp（MCP サーバー面）、jhai-adapter、アクティビティドック
│   │   ├── core/          # App、Editor、Panes、Session、Store、Explorer、ショートカット
│   │   ├── editors/       # Csv、Merge（2-way）、Conflict（3-way）、Structure、Table、Compare、Vim
│   │   ├── lsp/           # LspClient、補完・ホバー・診断のウィジェット
│   │   ├── ui/            # モーダル、Git パネルと認証ダイアログ、検索、ターミナル、HTML プレビュー、Mermaid ヘルパー
│   │   ├── utils/         # パーサー、ハイライター、Markdown、VirtualScroll、FileSystem
│   │   ├── views/         # CodeMirror、Markdown、Structure、Csv、LargeFile、DirDiff、Office、Deck、GitCompare
│   │   └── workers/       # CSV・パーサー・フォーマッターの Web Worker
│   └── styles/            # テーマとコンポーネントの CSS
├── src-tauri/
│   └── src/commands/      # fs、search、git、large_file、office、lsp、parser、pty、app、window
├── docs/                  # モジュールごとのリファレンス（ja / en）
└── tests/                 # vitest の単体テスト + tests/e2e（Playwright）
```

---

## ドキュメント

ファイルごとのリファレンス（メソッドと分岐）は `docs/` に日本語と英語で置いています。

| モジュール | 日本語 | English |
|------------|--------|---------|
| Core | [docs/ja/core/](ja/core/README.md) | [docs/en/core/](en/core/README.md) |
| AI | [docs/ja/ai/](ja/ai/README.md) | [docs/en/ai/](en/ai/README.md) |
| Editors | [docs/ja/editors/](ja/editors/README.md) | [docs/en/editors/](en/editors/README.md) |
| UI | [docs/ja/ui/](ja/ui/README.md) | [docs/en/ui/](en/ui/README.md) |
| LSP | [docs/ja/lsp/](ja/lsp/README.md) | [docs/en/lsp/](en/lsp/README.md) |
| Utils | [docs/ja/utils/](ja/utils/README.md) | [docs/en/utils/](en/utils/README.md) |
| Views | [docs/ja/views/](ja/views/README.md) | [docs/en/views/](en/views/README.md) |
| Workers | [docs/ja/workers/](ja/workers/README.md) | [docs/en/workers/](en/workers/README.md) |
| Backend | [docs/ja/backend/](ja/backend/README.md) | [docs/en/backend/](en/backend/README.md) |

> これらのドキュメントはソースより遅れています。最近追加したモジュール —— `Panes.js`、`Session.js`、
> `HtmlPreview.js`、`DirDiffView.js`、`MermaidHelper.js`、`SearchResultsView.js` —— はまだ載っていません。

ビルドの作り方（バージョンの上げ方、リリースを署名しない理由、自動更新の配線）は
**[docs/RELEASE.md](RELEASE.md)** を、テーマの追加やテーマに従うコンポーネントの書き方は
**[docs/THEMING.md](THEMING.md)** を参照してください。

---

## 信頼できない文書の表示

ファイルを開くことは、その中身を実行してよいという同意ではありません。Markdown は生の HTML を許し、
`marked` はそれをそのまま通すため、文書のテキストから描画するものはすべて DOM に入る前に
`utils/SanitizeHtml.js` を通します。script タグ、イベントハンドラー属性、`javascript:` の URL は取り除き、
表、タスクリスト、コードのハイライト、画像、Mermaid のブロックは残します。Mermaid は
`securityLevel: 'strict'` で動くので、図の `click` 指示からページの処理を呼ぶことはできません。
AI タスクの結果も同じサニタイザーを通し、ファイル名やエラーメッセージは常にマークアップではなく
テキストとして挿入します。HTML ファイルはサンドボックス化した iframe でプレビューし、スクリプトは既定でオフです。

CSP は、文書の中の `https://` の画像だけを外から読むことを許します。スクリプト、フレーム、オブジェクトは
アプリの中のものに限ります。そのため、Web 上の画像を載せた文書を開くと、その画像のサーバーへ取りに行きます。

Git は引数の配列を受け取る `git_exec` 経由で実行します。WebView から任意のシェルコマンドを呼ぶ経路はありません。
