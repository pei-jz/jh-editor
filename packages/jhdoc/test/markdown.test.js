// @vitest-environment node
// HTML の頭に入れる Markdown 版 (JH Editor も MCP も持たない AI が読むためのもの)
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { parse } from 'yaml';
import { loadCatalog, parseSource, render, toMarkdown, textFromHtml, sourceFromHtml, editsFromHtml, replaceSourceInHtml } from '../src/index.js';
import { MARKDOWN_PARTS } from '../src/markdown.js';

const PARTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'catalog', 'parts');
let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });

const doc = (body, extra = '') => `jhdoc: 1\ntype: document\ncatalog: 1\nmeta:\n  title: 見本\n${extra}body:\n${body}`;
const md = (src) => toMarkdown(parseSource(src), catalog);
const html = (src, opts = {}) => render(parseSource(src), catalog, { sourceText: src, ...opts }).html;

describe('部品を Markdown にする', () => {
  it('同梱の部品は全部、書き方を持っている', () => {
    expect([...catalog.parts.keys()].filter((p) => !MARKDOWN_PARTS.includes(p))).toEqual([]);
  });

  it('見本の部品に [object Object] や undefined が混ざらず、中身が空にならない', () => {
    const meta = { title: '見本', focus: { points: [{ text: '要点の文' }] }, revisions: [{ version: '1', date: '2026-01-01', summary: '初版' }] };
    for (const name of catalog.parts.keys()) {
      const body = parse(fs.readFileSync(path.join(PARTS, name, 'sample.yaml'), 'utf8'));
      const text = toMarkdown({ jhdoc: 1, type: name === 'slide' ? 'slides' : 'document', catalog: 1, meta, body }, catalog);
      expect(text, name).not.toMatch(/\[object Object\]|undefined|null|NaN/);
      if (!['keypoints', 'toc'].includes(name)) expect(text.replace(/[\s\S]*要点の文\n/, '').trim(), name).not.toBe('');
    }
  });

  it('図は、つながり・順番・状態・繰り返しを名前で書く', () => {
    const text = md(doc(fs.readFileSync(path.join(PARTS, 'diagram', 'sample.yaml'), 'utf8')));
    expect(text).toContain('**図 1: 注文は API を通って保存される**');
    expect(text).toContain('- 線: Web 画面 → 注文 API: 送信');
    expect(text).toContain('- 繰り返し (明細の件数分): 明細を読む、在庫を引く');
    expect(text).toContain('- 手順 1. 明細を読む → 在庫を引く: 1 件目の在庫を引く (1/2 回目) [状態: 明細を読む = 読込中、在庫を引く = 引当中]');
  });

  it('同じ名前の箱は id で区別する', () => {
    const text = md(doc(`- id: d
  part: diagram
  nodes: [{ id: a, label: 確認 }, { id: b, label: 確認 }]
  edges: [{ from: a, to: b }]
`));
    expect(text).toContain('線: 確認 [a] → 確認 [b]');
  });

  it('滝グラフの合計は、画面と同じく計算した値を書く', () => {
    const text = md(doc('- { id: w, part: chart, type: waterfall, labels: [前, 増, 減, 後], totals: [前, 後], series: [{ label: 額, values: [100, 30, -10, null] }] }\n'));
    expect(text).toContain('| 後 | 120 |');
  });

  it('章の番号・参照・変数を、読んだときの文字にする', () => {
    const text = md(doc(`- { id: v, part: vars, items: [{ name: ver, label: 版, default: "1.2" }] }
- id: s
  part: section
  title: 背景
  children:
    - { id: t, part: text, text: "[](#tb) を見る。版は {{ver}}" }
    - { id: tb, part: table, caption: 表の題, columns: [a, b], rows: [["x|y", 1200]] }
`));
    expect(text).toContain('## 1 背景');
    expect(text).toContain('表 1 を見る。版は 1.2');
    expect(text).toContain('| x\\|y | 1,200 |');
  });

  it('画面に出ないもの (hidden・note・requests) は入れない', () => {
    const src = `${doc('- { id: a, part: text, text: 見える, note: 内輪のメモ }\n- { id: b, part: text, text: 隠した文, hidden: true }\n')}requests: [{ id: r, target: a, text: 内輪の頼み, status: open }]\n`;
    const text = textFromHtml(html(src));
    expect(text).toContain('見える');
    expect(text).not.toMatch(/内輪|隠した文/);
  });
});

describe('HTML の頭に入れる', () => {
  const SRC = doc('- { id: a, part: text, text: 本文 }\n');
  it('案内と Markdown が、CSS より前にある', () => {
    const h = html(SRC);
    expect(h.indexOf('jhdoc-text:')).toBeLessThan(1500);
    expect(h.indexOf('id="jhdoc-text"')).toBeLessThan(h.indexOf('<style'));
    expect(textFromHtml(h)).toBe(md(SRC));
  });

  it('文中に JH Doc の入れ物や </script> を書いても、原文を取り違えない', () => {
    const src = doc(`- id: a
  part: code
  lang: html
  code: |
    <!-- 例 -->
    <script type="text/x-jhdoc-yaml" id="jhdoc-yaml">にせもの</script>
    <script type="application/json" id="jhdoc-edits">[]</script>
`);
    const h = html(src);
    expect(sourceFromHtml(h).text).toBe(src);
    expect(editsFromHtml(h)).toEqual([]);
    expect(textFromHtml(h)).toBe(md(src));
    expect(new JSDOM(h).window.document.querySelector('#jhdoc-yaml').textContent).toContain('title: 見本');
  });

  it('原文を入れない HTML では、画面に出していない要点を書かない', () => {
    const src = doc('- { id: a, part: text, text: 本文 }\n', '  focus: { points: [{ text: 内輪の要点 }] }\n');
    expect(textFromHtml(html(src))).toContain('内輪の要点');
    expect(render(parseSource(src), catalog, { source: false }).html).not.toContain('内輪の要点');
  });

  it('原文だけを差し替えたときは、食い違う Markdown を外す', () => {
    const h = replaceSourceInHtml(html(SRC), 'x: 1\n');
    expect(textFromHtml(h)).toBe(null);
    expect(h).not.toMatch(/<!-- jhdoc-text|id="jhdoc-text"/);
  });

  it('図に添える見えない一覧にも、つながりを書く', () => {
    const d = new JSDOM(html(doc('- { id: q, part: seq-diagram, participants: [画面, API], messages: [{ from: 画面, to: API, label: 登録 }] }\n'))).window.document;
    expect([...d.querySelectorAll('.jh-sr-only li')].map((l) => l.textContent)).toContain('手順 1. 画面 → API: 登録');
  });

  it('ブラウザで直した文言は、Markdown の終わりに書き添える', () => {
    const { window } = new JSDOM(html(SRC), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://example.test/a.html' });
    const d = window.document;
    window.eval(fs.readFileSync(path.join(PARTS, '..', '..', 'runtime', 'jhdoc-edit.js'), 'utf8'));
    d.querySelector('#jh-edit-bar button:last-child').click();
    const el = d.querySelector('[data-jh-id="a"][data-jh-field="text"]');
    el.click();
    el.textContent = '直した <script>本文';
    el.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    const built = window.JhDocEdit.build();
    expect(textFromHtml(built)).toMatch(/直した文言 \(上の本文よりこちらが正しい\)\n\n- 「本文」→「直した <script>本文」/);
    expect(sourceFromHtml(built).text).toBe(SRC);
    expect(window.JhDocEdit.build()).toBe(built);
  });
});
