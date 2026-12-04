# @jh/jhdoc

JH Doc の描画エンジン。YAML のデータ (`.jhdoc.yaml`) を、決まった部品とテーマで、
そのままブラウザで開ける 1 ファイルの HTML にする。データには HTML / CSS / JS を書けない。

この段階で描画できるのは `type: slides` だけ。`document` 型は検証で「まだ描画できない」と返す。

## 使い方

```powershell
node packages/jhdoc/bin/jhdoc.mjs validate proposal.jhdoc.yaml
node packages/jhdoc/bin/jhdoc.mjs render proposal.jhdoc.yaml -o proposal.html
```

| オプション | 内容 |
|---|---|
| `-o <file>` | 出力先。省略すると入力と同じ名前の `.html` |
| `--no-source` | 元データ (`application/jhdoc+json`) を埋め込まない |
| `--brand <dir>` | 帯の中身 (`brand.json`: `name` / `label` / `logo`) のあるフォルダ |

終了コード: 0 = 成功、1 = 検証の誤り、2 = 使い方の誤り・読めないファイル。

```js
import { loadCatalog, loadFile, validate, render } from './packages/jhdoc/src/index.js';
const catalog = await loadCatalog();
const doc = loadFile('proposal.jhdoc.yaml');
const { errors, warnings } = validate(doc, catalog, { baseDir: '.' });
const { html } = render(doc, catalog, { baseDir: '.' });
```

## 構成

| 場所 | 中身 |
|---|---|
| `schema/jhdoc.schema.json` | 文書の外枠と、ブロックの共通キー |
| `catalog/catalog.json` | カタログの版・型ごとの規則・部品の一覧・図の部品が共有する実行部品 |
| `catalog/parts/<名前>/` | `part.json` (スキーマ・バリエーション・AI 向けの説明)、`render.js`、`style.css`、`sample.yaml` |
| `runtime/` | 出力に埋め込むエンジン (`engine.*`)、共通の見た目 (`base.css` `jhdoc.css`)、図の部品 (`diagrams.*`) |
| `themes/` | 同梱テーマ |
| `src/` | 読み込み・検証・インライン記法・描画 |

## 決まりごと

- 同じ入力からは同じ HTML ができる。描画に時刻・乱数・ロケールを使わない
- 部品の `render.js` は `ctx.el` / `ctx.text` / `ctx.inline` で作った値だけを返せる。渡した文字列はすべてエスケープされる
- 部品の CSS は色を直接書かず、テーマ変数だけを参照する (テストで検査する)
- 文書から変えられるのはテーマのトークンだけ。名前は `themes/default.css` の `:root` にある変数に限る

## 出どころ

`runtime/` の `engine.*` `components.js` `diagrams.*`、`runtime/base.css` と各部品の `style.css` の元、`themes/` は
[jh-presentation](https://github.com/pei-jz/jh-presentation) (MIT License, Copyright (c) 2026 pei-jz) から移したもの。
出力の HTML には、その MIT ライセンスの文面を入れている。
