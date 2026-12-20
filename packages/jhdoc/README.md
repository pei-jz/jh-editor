# @jh/jhdoc

JH Doc の描画エンジン。YAML のデータ (`.jhdoc`) を、決まった部品とテーマで、
そのままブラウザで開ける 1 ファイルの HTML にする。データには HTML / CSS / JS を書けない。

型は 2 つ。

| 型 | 出力 |
|---|---|
| `slides` | 1920x1080 のスライド。→ キーで送り、ステップ・発表者ノート (S)・一覧 (O)・目次 (T) が動く |
| `document` | 縦に読む文書。文書の頭、本文 1 段 + 追従する目次 (狭い画面ではボタンで開く)、目次の上の絞り込み、図の全画面、A4 縦の印刷 |

章 (`section`)・図・表・手順には番号が付き、文の中の `[](#id)` は「1.2 節」「図 3」「手順 2」に置き換わる。
`theme.style` のスタイルの選択肢 (見出し・カード・表・余白・角・表紙・章番号) は、どちらの型にも効く。幅 (`width`: narrow / normal / wide。どのテーマでも既定は wide) は document だけに効く: 文章は読みやすい幅 (wide で約 52 字、normal で約 46 字) のまま、表・図・段組みは広い幅を使う。
ブラウザでは `JhDoc.audit()` (document) / `Deck.audit()` (slides) で監査できる。

## 使い方

```powershell
node packages/jhdoc/bin/jhdoc.mjs validate proposal.jhdoc
node packages/jhdoc/bin/jhdoc.mjs render proposal.jhdoc -o proposal.html
```

配布版では `jhdoc.exe` (インストール先の `jhdoc-mcp\`) が同じ引数で動く。Node は要らない。

文書を作る・id を指定して書き換える (処理は MCP の `create_doc` / `patch_doc` と同じ `src/author.js`):

```powershell
jhdoc.exe create proposal.jhdoc --blueprint proposal --title 移行の提案 --point "4 月に移行すれば費用が 3 割減る"
jhdoc.exe patch proposal.jhdoc --ops ops.json
```

`ops.json` は操作の配列 (例 `[{ "op": "set", "id": "cover", "field": "title", "value": "新しい題" }]`)。`--ops -` で標準入力から読み、
`--dry-run` で書かずに結果の原文を出す。`create` の `--point` は 1〜3 回書く。ひな形を使わないときは `--type document` か `--type slides`。

`render` のオプション:

| オプション | 内容 |
|---|---|
| `-o <file>` | 出力先。省略すると入力と同じ名前の `.html` |
| `--no-source` | 原文と元データ (`text/x-jhdoc-yaml` / `application/jhdoc+json`) を埋め込まない (直せない HTML になる) |
| `--brand <dir>` | 帯の中身 (`brand.json`: `name` / `label` / `logo`) のあるフォルダ |
| `--no-minify` | 表示の仕組み (CSS・JS) の空白とコメントを残す (既定では詰めて小さくする) |
| `--draw client` | 本文を HTML に書かず、開いたときにブラウザが元データから描く (下の「データだけの HTML」) |
| `--engine shared` | 表示の仕組み (CSS・JS) を出力先の横の `jhdoc-engine/` に置き、HTML からは参照だけにする |

ブラウザを使う道具 (Chrome / Edge。環境変数 `CHROME_PATH` で指定できる):

```powershell
node packages/jhdoc/bin/jhdoc.mjs audit proposal.jhdoc
node packages/jhdoc/bin/jhdoc.mjs pdf proposal.jhdoc -o proposal.pdf
node packages/jhdoc/bin/jhdoc.mjs screenshot proposal.jhdoc --pages 1,3 --mobile
```

`audit` の指摘にはブロック id が付く。`pdf` は document を A4 縦 (印刷の CSS のとおり)、slides を 1 枚 1 ページで出す。

終了コード: 0 = 成功、1 = 検証の誤り・監査の指摘、2 = 使い方の誤り・読めないファイル。

```js
import { loadCatalog, loadFile, validate, render } from './packages/jhdoc/src/index.js';
const catalog = await loadCatalog();
const doc = loadFile('proposal.jhdoc');
const { errors, warnings } = validate(doc, catalog, { baseDir: '.' });
const { html } = render(doc, catalog, { baseDir: '.' });

// 部分的な書き換え (原文の該当範囲だけを差し替える。書き込む前に検証する)
import { patchSource } from './packages/jhdoc/src/patch.js';
const { text } = patchSource(src, [{ op: 'set', id: 'why-split', field: 'title', value: '新しい題' }], catalog);
```

AI からは MCP サーバー (`packages/jhdoc-mcp`) を通して使う。配布する `jhdoc.exe` は、このエンジンを Node の代わりに QuickJS で動かす (`packages/jhdoc-exe`)。
エンジンで新しく Node の機能を使うときは、`packages/jhdoc-exe/js/` にも同じものを足す。

## 部品の決まり

- 1 つの役割には 1 つの部品。見せ方の違いは部品を増やさず、`view` や `lang` などの値で分ける
  (箱と線の図は全部 `diagram`、層は `layers`、コマンドもコードも `code`、名前と値の組は 2 列の `table`)
- キーの名前はどの部品でも同じ意味で使う: 題は `title`、並べる項目の名前は `label`、説明は `text`。図のデータも包まず、ブロックに直接書く
- 図の説明は、どの図でも `steps: [{ on, text }]`。番号が付き、図の下に同じ番号の説明が並ぶ
- 繰り返しは、`diagram` では `groups` の `kind: loop`、`seq-diagram` では繰り返すメッセージの全部に同じ `loop` (条件) を書く。
  どちらも点線の枠と条件の札で描く。`diagram` の戻りの線は枠の内側を通る
- 順を追う図 (`diagram`・`swimlane` の `steps` が 2 つ以上、`seq-diagram`) には再生バーが付く。自分からは動き出さず、スライドでは → キーと同じ段を動かす。
  説明は今の番号の 1 つだけを見せ、「一覧」で全部並べる (印刷ではいつも全部)
- 状態の変化は `diagram` の `steps[].set` に、その時点で変わる箱だけを書く (`{ 箱の id: { state, tone } }`)。前の状態に重ねて計算するので、どの段へ飛んでも同じ見た目になる。
  紙には最後の状態の図と、「受付済 → 確定」の形の変化を出す
- MCP の `patch_doc` は、AI が書きがちな似た名前 (`desc`・`detail`・`name`・`data:` など) を決まった名前に直してから書く (`src/tidy.js`)
- `part.json` の `runtime` には、要るときだけ入れる実行部品を `{ "name": "iso", "when": { "view": "3d" } }` と書ける。
  `dataPanel: true` の部品は、エディタの「データ」で表の形で直せる。項目の取っ手 (足す・動かす) も残すなら `itemHandles: true` を添える

## 文書 (.jhdoc) と、書き出した HTML・PDF

正は `.jhdoc` (中身は YAML の文字。git で差分が読める)。人に渡すときは HTML か PDF に書き出す。
前の名前 `.jhdoc.yaml` / `.jhdoc.yml` / `.jhdoc.json` も、そのまま開けて保存できる。

| ファイル | 役割 |
|---|---|
| `report.jhdoc` | 正。JH Editor と MCP で直す |
| `report.html` | 人に渡す 1 ファイル。どのブラウザでも開ける。文字だけは、ブラウザの「直す」で直して保存できる |
| `report.pdf` | 印刷の形 (document は A4 縦、slides は 1 枚 1 ページ) |

書き出した HTML は、読むための Markdown 版を頭に、CSS をその次、データを本文の後、JS を一番下に置く。CSS と JS は詰めて入れる (esbuild。ない所では詰めずに入れる)。
中に次のものを埋める (`src/container.js`)。

| 中身 | 役割 |
|---|---|
| `meta[name=jhdoc-file]` | 元の文書のファイル名。「直す」を押した人に、どのファイルを JH Editor で開けばよいかを伝える |
| `script#jhdoc-text` (`text/markdown`) | 読むためだけの Markdown 版。JH Editor を持たない AI は、ここだけ読めばよい |
| `script#jhdoc-yaml` (`text/x-jhdoc-yaml`) | 書き出したときの原文の YAML。`render` の `sourceText` に原文を渡すと入る |
| `script#jhdoc-source` (`application/jhdoc+json`) | 原文を読んだデータ。ブラウザで直すときに、元の値を引く |
| `script#jhdoc-edits` | ブラウザで直した文言の記録 (`set` / `set-doc`) |

- HTML の頭 (CSS より前) には、読むためだけの Markdown 版 (`script#jhdoc-text`) と、そこを読めばよいという案内が入る。
  JH Editor も MCP も持たない AI に HTML を渡しても、図のつながり・手順・状態まで文章で読める (`src/markdown.js`。図の文は `src/figure-lines.js`)。
  画面に出ないもの (`hidden`・`note`・`requests`) は入れない。ブラウザで文言を直して保存すると、終わりに前後の文が書き添えられる。
  部品を足したら `src/markdown.js` に書き方を足す (抜けは `test/markdown.test.js` が見つける)
- エディタで書き出した HTML を開くと、横にある元の `.jhdoc` を開き、ブラウザで直した文言を取り込む (保存するまで書かない)。
  書き出したあとで文書の同じ所も変わっていたら、文書の方を残して知らせる。元の文書がなければ、HTML の中の原文から新しい `.jhdoc` を作る
- 文書を保存して HTML が古くなると、「書き出す」に印が付く。取り込んでいない直しのある HTML に書き出すときは、上書きの前に聞く
- PDF は、入っている Edge (なければ Chrome) を画面を出さずに動かして作る (`src-tauri/src/commands/jhdoc.rs`。CLI と MCP は `src/browser.js`)
- 原文は script の中に生のまま書く。`</`・`<!`・`<\` だけを `<\/`・`<\!`・`<\\` にして、行の形は変えない
- `loadFile` / `readDocText` と MCP の道具は `.html` も読める (直した記録を当てたもの)

## データだけの HTML (draw: client と engine: shared)

人に渡すときは既定の 1 ファイルを使う (描いた本文と表示の仕組みを全部含み、200〜300KB ほど)。
同じ所に HTML を何十も置いて公開するときなどは、次の 2 つの選択で HTML をデータだけに近づけられる。

| 選択 | HTML に入るもの | 使いどころ |
|---|---|---|
| 既定 (`draw: server`, `engine: inline`) | 原文・データ・描いた本文・CSS・JS | 1 ファイルで渡す |
| `draw: client` | 原文・データ・CSS・JS (本文は開いたときに描く) | 差分を原文の変化だけにしたい |
| `engine: shared` | 原文・データ・描いた本文 (CSS と JS は `jhdoc-engine/` を参照) | 同じフォルダの資料で仕組みを共有する |
| 両方 | 原文の YAML と 3KB ほどの枠だけ (読んだ JSON も入れない) | リポジトリに置く資料。差分は YAML の変わった行だけに出る |

- `draw: client` の HTML は、開くと `src/client.js` の束 (`src/body.js` と全部の部品の `render.js`) が本文を描き、そのあとで図などの実行部品が動く。
  描く処理はサーバーと同じコード (`renderBodyMarkup`) なので、描いた本文は同じになる (`test/client-draw.test.js`)
- 束は esbuild で作る (Node では `env-node.js` の `clientBundle`、エディタでは `vite-plugin.js` が作って渡す)。
  束は 2 種類: 読んだ JSON から描く小さい束 (1 ファイルのとき) と、原文の YAML も読める束 (`src/client-yaml.js`。
  YAML の読み込みが入って 100KB ほど大きいので、共有のファイルに入る `engine: shared` のときだけ使う)
- YAML だけの HTML では、束が YAML を読み、ブラウザで直した記録 (`jhdoc-edits`) を当てて描く。読んだ文書は
  `window.JhDocSource` に置き、ブラウザで直す仕組み (`jhdoc-edit.js`) はそこから元の値を引く。保存しても原文には触らず、直した記録だけを書く
- 前の版との比較 (`compare`) と自作部品 (`x-`) は束に入らないので、そのときはサーバーで描く (注意を返す)
- JavaScript が動かない環境では本文が出ない (`noscript` で知らせる)。印刷・PDF・監査はブラウザで開くので問題ない
- ブラウザで直して保存しても、本文は書き足さない (直した記録と、JSON があればその値だけが変わる)
- CLI は前の持ち方を引き継がない。描き直すときは `--draw client --engine shared` を毎回付ける
- `engine: shared` の `jhdoc-engine/` の名前は中身の hash。同じ版のエンジンなら、ほかの文書と同じファイルを使う
- MCP の `patch_doc` と `render_doc` (省略時) は、前の HTML と同じ持ち方で書く。エディタの「書き出す」は、いつも 1 ファイルの形で書く

## エディタ (jh-editor) の中で使う

jh-editor は `.jhdoc` を JH Doc View (`src/modules/views/JhDocView.js`) で開き、同じエンジンで描く。
画面の側では同期的にファイルを読めず、CSP で eval も使えないので、入口を分けている。

| 入口 | 使う場所 | ファイルの読み方 |
|---|---|---|
| `src/index.js` (`catalog.js`) | CLI・MCP・テスト | `src/env-node.js`: node:fs で読み、スキーマは ajv でその場で組み立てる |
| `src/web.js` | エディタの画面 | `src/env-web.js`: パッケージのファイルはビルドで埋め込んだもの、文書の画像・自作テーマは描く前にエディタが読んで渡す |

`vite-plugin.js` が 2 つの仮想モジュールを作る (`vite.config.js` と `vitest.config.js` で読み込む)。

- `virtual:jhdoc-bundle`: カタログ・実行部品・テーマ・スキーマ・ひな形の文字と、各部品の `render.js` / `check.js`
- `virtual:jhdoc-validators`: スキーマの検証関数 (ajv の standalone で前もって作ったコード。eval を使わない)

文書は、プレビューの中で続けて書ける (`src/modules/utils/JhDocWriter.frame.js` が枠の中の操作、`JhDocWrite.js` が書いた行を JH Doc の形にする):
空白を押すと書き始め、`# ` `- ` `1. ` `[] ` `> ` ` ``` ` は見出しや箇条書きになり、`/` か Ctrl+Space で部品を選ぶ。`#` の下の内容はその章に入り、id は自動で付く。
書くたびに原文の該当範囲を書き換え、変わったブロックだけを枠に差し込む (`JhDocPatch.js`)。実行部品が要る部品 (チェックリスト・タブなど) が入ったときだけ、書き終えてから枠を読み直す。
差し込みのために、プレビューの HTML には使っていない部品の見た目も入れる (`render` の `allParts`)。書き出す HTML には入らない。
表のセルのキーは Markdown 表示の表と同じ (Enter 下・Tab 右・Ctrl+方向 隣・Ctrl+; 右に列・Ctrl+Shift++ 上に行・Ctrl+- 行を消す・Ctrl+Shift+- 列を消す)。

エディタが文字を直す手がかりは、出力の HTML の印: ブロックの中の値は `data-jh-id` + `data-jh-field` (部品の `ctx.el` の `field`)、
ブロックの外の値 (文書の頭の題・副題・文書番号・日付・作成者、改訂履歴の日付・作成者・内容) は `data-jh-doc` (値の場所。`meta.revisions.0.summary` など)。
版 (`meta.version` と改訂履歴の版) は互いに揃える値なので印を付けない (bump で上げる)。

検証・描画・書き換えのモジュールは `src/env.js` の環境だけを通してファイルを読む (node:fs / node:path を直接使わない)。
どちらの入口でも同じ入力から同じ HTML ができることを、`tests/JhDocHost.test.js` で部品カタログの見本を使って確かめている。

## ひな形・版・変更点・自作テーマ

- **ひな形** (`blueprints/<id>.yaml`、仕様 15 章): design-doc / procedure / business-flow / checklist / explainer / architecture / review / proposal / progress-report。
  `{ id, label, type, style, use, rules, body }` で、body は placeholder 入りの骨組み。ワークスペースの `blueprints/` も読み、同じ id はそちらが優先する。
  `docFromBlueprint(bp, { title, ... })` で文書を作る (作った文書はひな形とつながりを持たない)
- **版を上げる** (仕様 16.1, 16.2): `patchSource` の `{ op: 'bump' }` は、ほかの操作のあとに meta.version を進め、status を draft に戻し、
  改訂履歴の先頭に 1 行足す (summary を省くと差分から下書きを作る)。final の文書の中身を変える patch は、bump を伴わなければ拒否する
- **変更点** (仕様 16.3): `diffDocs(前, 今, catalog)` はブロックを id で突き合わせ、追加・変更・削除を出す (並べ替えだけは変更にしない、文字は語単位)。
  `render(doc, catalog, { compare: 前の版 })` や CLI の `render --compare <ファイル | HEAD~1:path>` で、出力の右下に「変更点を表示」の切り替えが付き、
  追加は緑・変更は黄の線、削除は元の位置に取り消し線、目次の章にも印が出る (URL に `?changes` を付けると最初から表示)
- **自作テーマ** (`themes/<id>.theme.yaml`、仕様 6.2): `{ id, label, base, style, tokens, logo, assets }`。CSS は書けない。
  文書の `theme.base: <id>` で使い、style と tokens は 同梱テーマの既定 → 自作テーマ → 文書の指定 の順に重なる。
  CLI は文書のフォルダから上へたどった各フォルダの `themes/` を探す

## 見た目のカスタマイズ (3 層)

CSS と HTML は書けない。見た目は次の 3 つで変える。

| 層 | 書く場所 | 変えられるもの |
|---|---|---|
| トークン・スタイル | `theme.tokens` / `theme.style`、自作テーマ (`themes/<id>.theme.yaml`) | 色・フォント・長さ、見出し・カード・表・余白・角・表紙・章番号・幅 |
| 部品ごとの既定 | `theme.parts`、自作テーマの `parts` | 部品の `variant` と、スキーマで選択肢 (enum) か真偽 (boolean) のキー。文字の中身は既定にできない |
| 自作部品 | `parts/<名前>.part.yaml` (文書のフォルダから上へたどって探す) | 同梱の部品を並べた骨組みと、差し込む値。文書からは `part: x-<名前>` |

```yaml
# themes/acme.theme.yaml
id: acme
base: corporate
parts:
  card: { variant: accent }      # ブロックに variant を書けば、そちらが優先する
  callout: { variant: warn }
```

```yaml
# parts/decision.part.yaml
name: decision
label: 決定事項
use: 決めたことと理由を対で示す
params:
  what: { label: 決めたこと, required: true }
  why: { label: 理由 }
template:                        # 同梱の部品だけ。section / slide / toc / revision-history / placeholder と caption は使えない
  - { id: box, part: card, variant: accent, title: "{{what}}", body: "{{why}}" }
```

- 文書では `{ id: d1, part: x-decision, what: ..., why: ... }`。描くときに骨組みへ展開し、中のブロックの id は `d1--box` のように使う側の id を頭に付ける
- 値がまるごと `{{名前}}` の欄は、エディタの「文字を編集」でその値を直せる。文の一部に差し込んだ欄は直接は直さない
- 展開した骨組みも同梱の部品として検証する (card の題の長さなど)。部品の既定は描画と検証のときだけ当て、元データには書き込まない
- `validate` / `render` / `patchSource` の `partDirs` に parts/ のフォルダを渡す (CLI は文書から上へたどって探し、MCP は作業フォルダの `parts/`)

## 頼み (requests)

文書の最上位の `requests` は、人 (と AI) が残す直しの頼み。描画には出ず、書き出す HTML の元データ (JSON) からも外す。
埋め込む原文 (YAML) には残るので、HTML を渡すときは、頼みも中に入っていることに気を付ける。

```yaml
requests:
  - { id: req-1, target: scope-body, field: items.2.text, text: 対象外の行を注意書きにして, status: open }
```

- 残っている頼み (`status: open`) は検証の注意 (`request`) に出る。対象のブロックがなければ、それも注意に出る
- `patchSource` の `{ op: 'request', target, field?, text }` で足し (id は `req-N`)、`{ op: 'resolve-request', id, reply? }` で済みにし、`{ op: 'delete-request', id }` で消す
- final の文書でも、頼みだけは bump なしで変えられる
- エディタの JH Doc View では、「文字を編集」でブロックにマウスを載せて AI を押すと足せる。MCP の read_doc は残っている頼みを返す

## 構成

| 場所 | 中身 |
|---|---|
| `schema/jhdoc.schema.json` | 文書の外枠と、ブロックの共通キー |
| `catalog/catalog.json` | カタログの版・型ごとの規則・部品の一覧・図の部品が共有する実行部品 |
| `catalog/parts/<名前>/` | `part.json` (スキーマ・バリエーション・AI 向けの説明)、`render.js`、`style.css`、`sample.yaml`。図の部品は `check.js` (データの中の id の検査) も持つ |
| `runtime/` | 出力に埋め込む実行部品: スライドのエンジン (`engine.*`)、文書型 (`document.css` `jhdoc-doc.js`)、スタイルの選択肢 (`styles.css`)、共通の見た目 (`base.css` `jhdoc.css`)、図 (`diagrams.*` `swimlane.*`)、チェックリスト (`checklist.js`) |
| `themes/` | 同梱テーマ |
| `src/` | 読み込み・検証・番号・スタイルの選択肢・インライン記法・描画。`env*.js` は動く場所ごとのファイルの読み方 |
| `vite-plugin.js` | エディタに組み込むときの Vite のプラグイン (仮想モジュール) |

part.json の独自のキー: `topOnly` (最上位だけ)、`parents` (入れ子にできる親)、`slots` (子ブロックの配列を持つキー)、
`runtime` (使う実行部品)、`uses` (見た目を借りる部品)、`caption` (`figure` / `table` で番号付きの題)、`numberItems` (項目に番号を振る名前)。
動く部品 (`scene` / `tour` / `pages`) は、場面を全部 HTML に描いておき、`runtime/play.js` が 1 つずつ見せる。JS のない所と印刷では、場面が順に並ぶ。
試算 (`calc`) の式は `src/formula.js` が手順に直し、ブラウザの `runtime/calc.js` は手順を計算するだけ (`eval` は使わない)。
表のつながったセルは `rows` に印だけを書く: `"<"` は左のセルと、`"^"` は上のセルとつながる (`src/cells.js`)。
文の中の `^[注]` は番号になって文書の終わりに並び、`[x^2]{.math}` は MathML になる (`src/math.js`)。`~~文~~` は取り消し線。`***文***` は太字と斜体の両方。

スキーマの印: `x-jh-format: inline-markup` (インライン記法)、`x-jh-asset` (assets の名前)、`x-jh-id` (文書全体で一意な項目の id)、`x-jh-auto` (エディタが付ける id。「データ」の表では、ふだん隠す)。

## 決まりごと

- 同じ入力からは同じ HTML ができる。描画に時刻・乱数・ロケールを使わない
- 部品の `render.js` は `ctx.el` / `ctx.text` / `ctx.inline` で作った値だけを返せる。渡した文字列はすべてエスケープされる
- 部品の CSS は色を直接書かず、テーマ変数だけを参照する (テストで検査する)
- 文書から変えられるのはテーマのトークンだけ。名前は `themes/default.css` の `:root` にある変数に限る

## 出どころ

`runtime/` の `engine.*` `components.js` `diagrams.*`、`runtime/base.css` と各部品の `style.css` の元、`themes/` は
[jh-presentation](https://github.com/pei-jz/jh-presentation) (MIT License, Copyright (c) 2026 pei-jz) から移したもの。
出力の HTML には、その MIT ライセンスの文面を入れている。
移したものに加えた変更: `diagrams.js` は矢印のラベルに合わせて段の間隔を広げる、`engine.js` の監査は `.jh-sr-only` (図の文字の見えない一覧) を見ず、指摘にブロック id (`id`) を添える。`engine.js` / `engine.css` に目次 (左にスライドの題の一覧。T で開閉、URL に `?toc` で開いて始める、全画面で閉じる) を足した。`src/browser.js` は jh-presentation の `mcp/render.mjs` を移したもの。
