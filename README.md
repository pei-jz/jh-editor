# J.H Editor

**English** | [日本語](README.ja.md)

**A calm place to read Markdown — and fix it where you read it.**

Plans, specs, research notes: more and more of what lands on your desk is Markdown,
much of it written by Claude, Codex or another AI. J.H Editor opens a `.md` file as the
finished document, not as source beside a preview — and turns long ones into pages you
can turn, like a book.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
    <img src="docs/images/hero-light.png" alt="J.H Editor in Book mode: a Markdown plan laid out as two pages, with a sequence diagram, a table and math" width="820">
  </picture>
</p>
<p align="center">
  <em>Book mode (<code>Ctrl+Alt+B</code>). Screenshots follow GitHub's light / dark setting.</em>
</p>

<p align="center">
  <a href="https://github.com/pei-jz/jh-editor/releases/latest"><b>Download for Windows</b></a>
  &nbsp;·&nbsp; <a href="docs/FEATURES.md">All features</a>
  &nbsp;·&nbsp; <a href="docs/DEVELOPMENT.md">Build from source</a>
</p>

Free and local-first, for Windows 10 / 11. Plain text and Markdown by default, with
CSV, Office previews, diff and Git close at hand — the editor you leave open all day,
not an IDE.

---

## Fix it where you read it

Press `Enter` on a block, or click it a second time, and that paragraph turns back into
its Markdown source right where it stands. Click away and it is rendered again. Parts of
the file you did not touch are written back byte for byte, so the commit shows your
change and nothing else.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/inline-dark.png">
    <img src="docs/images/inline-light.png" alt="A paragraph of a rendered Markdown document turned back into its source in place, with a word being typed" width="820">
  </picture>
</p>

## Diagrams without looking up the syntax

Pick a diagram type and click the piece you need. The Mermaid helper writes it for you
and draws the result as you go.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/mermaid-dark.png">
    <img src="docs/images/mermaid-light.png" alt="The Mermaid helper: diagram types on the left, the source and a live preview in the middle, syntax snippets on the right" width="820">
  </picture>
</p>

## Excel design documents, without starting Excel

`Ctrl+Shift+R`, a few letters of the name (or `*設計*.xlsx`), `Enter`. The workbook
opens in milliseconds, read-only, with its column widths, merged cells and borders —
a 方眼紙 design document still looks like one.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/office-dark.png">
    <img src="docs/images/office-light.png" alt="An Excel design document shown in the read-only preview, merged cells and borders intact" width="820">
  </picture>
</p>

## A CSV stays the text it was

A `.csv` opens as a table you can sort and edit. No dates turned into serial numbers,
no leading zeros dropped, and a Shift_JIS file is saved as Shift_JIS.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/csv-dark.png">
    <img src="docs/images/csv-light.png" alt="A Shift_JIS CSV file opened as a spreadsheet grid" width="820">
  </picture>
</p>

## Compare, and take changes either way

Left-only, right-only and conflicting changes in their own colours, `←` / `→` per change,
and both sides editable.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/diff-dark.png">
    <img src="docs/images/diff-light.png" alt="Two Java files side by side in the merge view" width="820">
  </picture>
</p>

## Quiet when nothing is open

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/welcome-dark.png">
    <img src="docs/images/welcome-light.png" alt="The empty editor: a short list of shortcuts beside a hanging scroll drawn by the theme" width="820">
  </picture>
</p>

Eight themes, each with a light and a dark half. The default, Hanging Scroll, hangs a
scroll beside the empty editor; Paper lays Book mode on a desk.

<p align="center">
  <img src="docs/images/themes.png" alt="The same Java file in the light and dark halves of all eight themes" width="820">
</p>

## Also in the box

- **Search** — one palette for files, tabs, commands and headings; grep with globs
- **Git** — stage, commit, history graph, 3-way merge for conflicts
- **PDF preview** — read a spec in a tab beside the code
- **Huge files** — a 100 MB log opens without freezing
- **Encodings** — Shift_JIS, EUC-JP and the rest detected; CRLF / LF never changed behind your back
- **Folder list, terminal, split view, session restore** — and more in [the full feature list](docs/FEATURES.md)

AI is off by default. Turned on, it works with
[J.H AI Agent](https://github.com/pei-jz/jh-ai-agent) — see [AI](docs/FEATURES.md#ai-jh-ai-agent-integration).

---

## Installing

Builds are published on the [Releases page](https://github.com/pei-jz/jh-editor/releases/latest).
Windows 10/11 (x64).

### About the install warning

This build is **not code-signed**, so the first time you run the installer
Windows will show:

> **Windows protected your PC**

Choose **More info → Run anyway**.

A signing certificate is a recurring annual cost, and this is a free
project, so there is not one yet. If you would rather not trust a binary,
you can build from source — see below.

Two things worth knowing:

- **Verify what you downloaded.** Every release lists a SHA-256 for its
  installer. Check it with
  `Get-FileHash <file> -Algorithm SHA256`.
- **Updates are signed regardless.** The updater carries its own signature
  scheme, independent of OS code signing, and the app refuses any update
  that is not signed with the project's key. Skipping code signing does not
  make the update channel forgeable.

<details>
<summary>日本語</summary>

このビルドは**コード署名されていません**。初回実行時に Windows が
「WindowsによってPCが保護されました」と表示します。
**［詳細情報］→［実行］** で進めてください。

署名証明書は年額費用がかかるため、無料配布の本プロジェクトでは現時点で
取得していません。バイナリを信用したくない場合は、ソースからビルドして
お使いいただけます。

- **ダウンロードしたものの検証** —— 各リリースにインストーラの SHA-256 を
  記載しています。`Get-FileHash <ファイル> -Algorithm SHA256` で照合できます。
- **更新は署名されています** —— 自動更新は OS のコード署名とは無関係の
  独自の署名機構を持ち、プロジェクトの鍵で署名されていない更新は
  インストールされません。コード署名をしないことと、更新経路の安全性は別です。

</details>

---

## Building from source

```sh
npm install
npm run tauri dev
```

Prerequisites, tests, the architecture and the source layout are in
**[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)**.

---

## License

MIT — see [LICENSE](LICENSE).
