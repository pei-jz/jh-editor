# J.H Editor

[English](README.md) | **日本語**

**Markdown を、落ち着いて読める場所。直したいところは、読んでいるその場で直せます。**

計画書、仕様書、調査メモ。手元に届く文書は、どんどん Markdown になっています。その多くは
Claude や Codex などの AI が書いたものです。J.H Editor は `.md` ファイルを、ソースとプレビューを
並べた画面ではなく、**仕上がった文書として**開きます。長い文書は、本のようにページをめくって読めます。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
    <img src="docs/images/hero-light.png" alt="ブックモードの J.H Editor。Markdown の計画書を 2 ページに組み、シーケンス図・表・数式を表示している" width="820">
  </picture>
</p>
<p align="center">
  <em>ブックモード（<code>Ctrl+Alt+B</code>）。スクリーンショットは GitHub のライト／ダーク設定に合わせて切り替わります。</em>
</p>

<p align="center">
  <a href="https://github.com/pei-jz/jh-editor/releases/latest"><b>Windows 版をダウンロード</b></a>
  &nbsp;·&nbsp; <a href="docs/FEATURES.ja.md">機能の一覧</a>
  &nbsp;·&nbsp; <a href="docs/DEVELOPMENT.ja.md">ソースからビルド</a>
</p>

Windows 10 / 11 向けの、無料でローカルファーストのエディターです。普段はテキストと Markdown を、
必要なときには CSV、Office のプレビュー、差分、Git を使えます。一日中開きっぱなしにしておく
エディターを目指していて、IDE になろうとはしていません。

---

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
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/welcome-dark.png">
    <img src="docs/images/welcome-light.png" alt="何も開いていないエディター。ショートカットの短い一覧と、テーマが描く掛軸" width="820">
  </picture>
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

AI 機能は既定でオフです。オンにすると [J.H AI Agent](https://github.com/pei-jz/jh-ai-agent) と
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
