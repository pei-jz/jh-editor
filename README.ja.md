# J.H Editor

[English](README.md) | **日本語**

**資料の下書きは AI に。直すのは、その画面の上で。渡すときは 1 ファイルで。**

AI に設計書を頼むと、文字ばかりの Markdown か、あとから直しにくい HTML が返ってきます。
J.H Editor には、そのための形式 **JH Doc** があります。AI が書くのはデータだけで、図・表・グラフは
部品とテーマが描きます。気になる文字はクリックして直し、どのブラウザでも開ける 1 ファイルの HTML か、
PDF に書き出せます。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/jhdoc-dark.png">
    <img src="docs/images/jhdoc-light.png" alt="J.H Editor で開いた JH Doc の設計書。番号と再生ボタンの付いた流れの図と、状態の印が付いた表" width="820">
  </picture>
</p>
<p align="center">
  <em><code>.jhdoc</code> を開いたところ。このまま直せます。スクリーンショットは GitHub のライト／ダーク設定に合わせて切り替わります。</em>
</p>

<p align="center">
  <a href="https://github.com/pei-jz/jh-editor/releases/latest"><b>Windows 版をダウンロード</b></a>
  &nbsp;·&nbsp; <a href="docs/FEATURES.ja.md">機能の一覧</a>
  &nbsp;·&nbsp; <a href="docs/DEVELOPMENT.ja.md">ソースからビルド</a>
</p>

Windows 10 / 11 向けの、無料でローカルファーストのエディターです。Markdown を落ち着いて読む場所でもあり、
CSV、Office のプレビュー、差分、Git も使えます。一日中開きっぱなしにしておくエディターを目指していて、
IDE になろうとはしていません。

---

## AI の下書きを、渡せる資料にするまで

1. **AI に下書きを頼む** —— インストーラー版とポータブル版に、Claude Desktop・Claude Code・Codex から使える
   MCP サーバーが入っています。**設定 → エージェント**で作業フォルダーを選び、表示された設定文をコピーして
   登録します。ほかに入れるものはありません。
2. **画面の上で直す** —— 文字はクリックして書き直し、図のデータは表で直し、`/` で部品を足せます。
   大きな直しは、文字を選んで頼みを残しておけば、AI が MCP で読み、そのブロックだけを直せます。
3. **渡す** —— 1 ファイルの HTML か PDF に書き出します（PDF には Microsoft Edge か Google Chrome を使います）。
   元の `.jhdoc` は YAML のテキストなので、どこが変わったかを Git で確かめられます。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/jhdoc-edit-dark.png">
    <img src="docs/images/jhdoc-edit-light.png" alt="JH Doc の文字を選んだところ。すぐ上に、太字・斜体・色・リンクのバーと、AI に頼むボタンが出ている" width="820">
  </picture>
</p>

AI を使わずに、白紙やひな形から書き始めることもできます。詳しくは
[JH Doc](docs/FEATURES.ja.md#jh-doc) を見てください。

## Markdown を、仕上がった文書として読む

`.md` ファイルは、ソースとプレビューを並べた画面ではなく、仕上がった文書として開きます。
長い文書は、本のようにページをめくって読めます（`Ctrl+Alt+B`）。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
    <img src="docs/images/hero-light.png" alt="ブックモードの J.H Editor。Markdown の計画書を 2 ページに組み、シーケンス図・表・数式を表示している" width="820">
  </picture>
</p>

## 読んでいるその場で直す

ブロックで `Enter` を押すか、もう一度クリックすると、その段落がその場で Markdown のソースに戻ります。
外をクリックすれば、また表示に戻ります。触っていない部分は 1 バイトも変えずに書き戻すので、
コミットの差分には直したところだけが出ます。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/inline-dark.png">
    <img src="docs/images/inline-light.png" alt="描画された Markdown の段落が、その場でソースに戻り、文字を入力しているところ" width="820">
  </picture>
</p>

## 図の書き方を調べなくていい

図の種類を選んで、必要な書き方をクリックするだけ。Mermaid ヘルパーが書いてくれて、
結果もその場で描きます。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/mermaid-dark.png">
    <img src="docs/images/mermaid-light.png" alt="Mermaid ヘルパー。左に図の種類、中央にソースとライブプレビュー、右に構文の部品" width="820">
  </picture>
</p>

## Excel の設計書を、Excel を起動せずに

`Ctrl+Shift+R` でファイル名の一部（`*設計*.xlsx` でも）を打って `Enter`。ブックが読み取り専用で
一瞬で開き、列幅・セル結合・罫線もそのまま。方眼紙の設計書も方眼紙のまま見えます。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/office-dark.png">
    <img src="docs/images/office-light.png" alt="Excel の設計書を読み取り専用のプレビューで表示したところ。セル結合と罫線もそのまま" width="820">
  </picture>
</p>

## CSV は書いてあるとおりのまま

`.csv` は並べ替えや編集ができる表として開きます。日付がシリアル値に化けたり、先頭の 0 が
消えたりせず、Shift_JIS のファイルは Shift_JIS のまま保存されます。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/csv-dark.png">
    <img src="docs/images/csv-light.png" alt="Shift_JIS の CSV ファイルを表として開いたところ" width="820">
  </picture>
</p>

## 比較して、どちら向きにも反映

左だけ・右だけ・衝突の変更をそれぞれの色で示し、変更ごとに `←` / `→` で反映。どちら側も編集できます。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/diff-dark.png">
    <img src="docs/images/diff-light.png" alt="2 つの Java ファイルを並べた比較画面" width="820">
  </picture>
</p>

## 何も開いていないときは、静かに

<p align="center">
  <img src="docs/images/welcome.png" alt="何も開いていないエディター。ショートカットの短い一覧と、テーマが描く掛軸" width="820">
</p>

テーマは 8 種類で、それぞれにライトとダークがあります。既定の「掛軸」では、何も開いていない画面に
掛軸が掛かります。「紙」では、ブックモードが机の上の紙になります。

<p align="center">
  <img src="docs/images/themes.png" alt="同じ Java ファイルを、8 種類のテーマのライトとダークで表示したもの" width="820">
</p>

## ほかにも

- **検索** —— ファイル・タブ・コマンド・見出しを 1 つのパレットで。glob 付きの grep も
- **Git** —— ステージ、コミット、履歴グラフ、コンフリクトの 3-way マージ
- **PDF プレビュー** —— 仕様書をコードの横のタブで読める
- **巨大ファイル** —— 100 MB のログも固まらずに開く
- **文字コード** —— Shift_JIS や EUC-JP も自動判定。CRLF / LF が勝手に変わることはない
- **フォルダー一覧、ターミナル、画面の分割、セッションの復元** —— ほかは[機能の一覧](docs/FEATURES.ja.md)へ

エディターの中の AI 機能は既定でオフで、上の MCP サーバーを使うのにオンにする必要はありません。
オンにすると [J.H AI Agent](https://github.com/pei-jz/jh-ai-agent) と
連携します（[AI](docs/FEATURES.ja.md#aijh-ai-agent-との連携) を参照）。

---

## インストール

ビルドは [Releases ページ](https://github.com/pei-jz/jh-editor/releases/latest)で公開しています。
対象は Windows 10/11（x64）です。

### インストール時の警告について

このビルドは**コード署名されていません**。初回実行時に Windows が次のように表示します。

> **WindowsによってPCが保護されました**

**［詳細情報］→［実行］** で進めてください。

署名証明書は年額費用がかかるため、無料配布の本プロジェクトでは現時点で取得していません。
バイナリを信用したくない場合は、ソースからビルドしてお使いいただけます（下記参照）。

知っておいてほしいことが 2 つあります。

- **ダウンロードしたものの検証** —— 各リリースにインストーラーの SHA-256 を記載しています。
  `Get-FileHash <ファイル> -Algorithm SHA256` で照合できます。
- **更新は署名されています** —— 自動更新は OS のコード署名とは無関係の独自の署名機構を持ち、
  プロジェクトの鍵で署名されていない更新はインストールされません。コード署名をしないことと、
  更新経路の安全性は別です。

---

## ソースからビルドする

```sh
npm install
npm run tauri dev
```

必要なもの、テスト、アーキテクチャ、ソースの構成は
**[docs/DEVELOPMENT.ja.md](docs/DEVELOPMENT.ja.md)** にまとめています。

---

## ライセンス

MIT —— [LICENSE](LICENSE) を参照してください。
