// @vitest-environment node
// JH Doc 描画エンジンのテスト: 決定性・検証の誤り・エスケープ・トークン・カタログの規則
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { loadCatalog, parseSource, LoadError, validate, render, ValidationError, checkTokens, inlineToHtml } from '../src/index.js';
import { partDataSchema } from '../src/catalog.js';
import { catalogDeck, catalogDocument, readSamples, FIXTURES } from './catalog-deck.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });

/** 最小の slides 文書。body のスライドの中身だけを差し替えて使う */
function deck(children, extra = {}) {
  return {
    jhdoc: 1, type: 'slides', catalog: 1,
    meta: { title: 'テスト' },
    body: [{ id: 's1', part: 'slide', title: '題', children }],
    ...extra,
  };
}
/** 最小の document 文書 */
function doc(body, extra = {}) {
  return { jhdoc: 1, type: 'document', catalog: 1, meta: { title: '文書' }, body, ...extra };
}
const codes = (doc, opts) => validate(doc, catalog, opts).errors.map((e) => e.code);
const errorsOf = (doc, opts) => validate(doc, catalog, opts).errors;
const html = (doc, opts) => render(doc, catalog, { baseDir: FIXTURES, ...opts }).html;

describe('決定性', () => {
  it('同じ入力からはバイト単位で同じ HTML ができる', () => {
    const doc = catalogDeck(catalog);
    const a = html(doc);
    const b = html(structuredClone(doc));
    expect(a).toBe(b);
    expect(a.length).toBeGreaterThan(10000);
  });

  it('YAML から読んだ見本 (scratch の sample と同じ形) も 2 回とも同じになる', () => {
    const src = `jhdoc: 1
type: slides
catalog: 1
meta: { title: 見本, date: 2026-12-04 }
theme: { base: corporate, tokens: { accent: "#1d4ed8" } }
body:
  - { id: cover, part: slide, layout: title, title: 表紙 }
  - id: arch
    part: slide
    title: 図
    children:
      - id: arch-diagram
        part: diagram
        nodes: [{ id: a, label: A }, { id: b, label: B }]
        edges: [{ from: a, to: b }]
`;
    expect(html(parseSource(src))).toBe(html(parseSource(src)));
  });

  it('出力に時刻や乱数に由来する値を入れない (generator は版だけ)', () => {
    const out = html(deck([{ id: 't', part: 'text', text: 'x' }]));
    expect(out).toMatch(/<meta name="generator" content="jhdoc-render \d+\.\d+\.\d+">/);
    expect(out).not.toMatch(/20\d\d-\d\d-\d\dT\d\d:/);
  });
});

describe('読み込み (YAML)', () => {
  const loadErr = (src) => { try { parseSource(src); } catch (e) { return e; } return null; };

  it('アンカーとエイリアスを拒否する', () => {
    const e = loadErr('a: &x 1\nb: *x\n');
    expect(e).toBeInstanceOf(LoadError);
    expect(e.errors.map((x) => x.code)).toEqual(['yaml-feature', 'yaml-feature']);
    expect(e.errors[0].line).toBe(1);
  });
  it('タグを拒否する', () => {
    expect(loadErr('a: !!str 1\n').errors[0].message).toMatch(/タグ/);
  });
  it('重複したキーを拒否する', () => {
    expect(loadErr('a: 1\na: 2\n').errors[0].code).toBe('syntax');
  });
  it('日付は文字のまま読む (YAML 1.2 の core スキーマ)', () => {
    expect(parseSource('d: 2026-12-04\n').d).toBe('2026-12-04');
  });
});

describe('検証の誤り', () => {
  it('正しい文書は誤りなし', () => {
    expect(errorsOf(deck([{ id: 'c', part: 'card', title: 'x', text: 'y' }]))).toEqual([]);
  });

  it('カタログにない部品', () => {
    const errs = errorsOf(deck([{ id: 'u', part: 'slider' }, { id: 'x', part: 'x-draft' }]));
    expect(errs.map((e) => [e.code, e.id])).toEqual([['unknown-part', 'u'], ['unknown-part', 'x']]);
  });

  it('部品のデータの余計なキー (書き間違い) をブロック id 付きで返す', () => {
    const errs = errorsOf(deck([{ id: 'c1', part: 'card', titel: 'x' }]));
    expect(errs).toHaveLength(1);
    expect(errs[0]).toMatchObject({ code: 'part-data', id: 'c1', part: 'card' });
    expect(errs[0].message).toMatch(/titel/);
  });

  it('文書の外枠の余計なキーと型の誤り', () => {
    const errs = errorsOf({ ...deck([]), extra: 1, meta: { title: 1 } });
    expect(errs.every((e) => e.code === 'schema')).toBe(true);
    expect(errs.map((e) => e.message).join('\n')).toMatch(/extra/);
    expect(errs.map((e) => e.message).join('\n')).toMatch(/\/meta\/title/);
  });

  it('ブロック id の重複', () => {
    const errs = errorsOf(deck([{ id: 'dup', part: 'text', text: 'a' }, { id: 'dup', part: 'text', text: 'b' }]));
    expect(errs.map((e) => e.code)).toEqual(['duplicate-id']);
    expect(errs[0].id).toBe('dup');
  });

  it('スロット (compare の before / after) の中の重複と共通キーも見る', () => {
    const errs = errorsOf(deck([{
      id: 'cmp', part: 'compare',
      before: [{ id: 's1', part: 'text', text: 'a' }],
      after: [{ id: 'BAD ID', part: 'text', text: 'b' }],
    }]));
    expect(errs.map((e) => e.code).sort()).toEqual(['duplicate-id', 'schema']);
  });

  it('壊れた #id 参照と、番号の付かないブロックへの番号の参照', () => {
    const errs = errorsOf(deck([
      { id: 't1', part: 'text', text: '[ここ](#missing) と [](#t2)' },
      { id: 't2', part: 'text', text: 'x' },
    ]));
    expect(errs.map((e) => [e.code, e.id])).toEqual([['broken-ref', 't1'], ['broken-ref', 't1']]);
    expect(errs[1].message).toMatch(/番号/);
  });

  it('caption の付いた図への番号の参照は通り、「図 n」に置き換わる', () => {
    const doc = deck([
      { id: 'ref', part: 'text', text: '[](#fig) を見る' },
      { id: 'fig', part: 'diagram', caption: '構成', nodes: [{ id: 'a' }] },
    ]);
    expect(errorsOf(doc)).toEqual([]);
    expect(html(doc)).toContain('<a href="#fig" class="jh-ref">図 1</a>');
  });

  it('assets にない名前と、ない画像ファイル', () => {
    expect(codes(deck([{ id: 'i', part: 'image', asset: 'nope', alt: 'x' }]))).toEqual(['asset']);
    const doc = deck([{ id: 'i', part: 'image', asset: 'logo', alt: 'x' }], { assets: { logo: 'missing.png' } });
    expect(codes(doc, { baseDir: FIXTURES })).toEqual(['asset']);
    expect(codes(deck([], { assets: { a: 'C:/abs.png' } }))).toEqual(['asset']);
  });

  it('型の規則: slides の最上位は slide だけ、slide は入れ子にできない', () => {
    const doc = deck([{ id: 'inner', part: 'slide', title: 'x' }]);
    doc.body.push({ id: 'top-text', part: 'text', text: 'x' });
    expect(errorsOf(doc).map((e) => [e.code, e.id])).toEqual([['placement', 'inner'], ['placement', 'top-text']]);
  });

  it('部品にないバリエーションと、子を持てない部品の children', () => {
    expect(codes(deck([{ id: 'c', part: 'card', variant: 'loud' }]))).toEqual(['variant']);
    expect(codes(deck([{ id: 't', part: 'text', text: 'x', children: [] }]))).toContain('children');
  });

  it('型の規則: slides では section / toc を使えず、document では slide を使えない。section は section の中にだけ入れ子にできる', () => {
    expect(codes(deck([{ id: 'sec', part: 'section', title: 'x' }]))).toContain('placement');
    expect(codes({ ...deck([]), type: 'document', body: [{ id: 's', part: 'slide', title: 'x' }] })).toEqual(['placement']);
    const nested = doc([{ id: 'c', part: 'card', children: [{ id: 'sec', part: 'section', title: 'x' }] }]);
    expect(errorsOf(nested).map((e) => [e.code, e.id])).toEqual([['placement', 'sec']]);
  });

  it('誤りがあれば render は ValidationError を投げる', () => {
    expect(() => html(deck([{ id: 'u', part: 'nope' }]))).toThrow(ValidationError);
  });
});

describe('エスケープ (データの HTML は HTML にならない)', () => {
  const evil = '<script>window.__pwned=1</script><img src=x onerror=alert(1)>';

  it('どの部品に書いても、<script> と on* 属性は文字のまま出る', () => {
    const doc = deck([
      { id: 't', part: 'text', text: evil },
      { id: 'c', part: 'card', title: 'a<b>', text: evil },
      { id: 'tb', part: 'table', columns: [evil], rows: [[evil]] },
      { id: 'l', part: 'list', items: [evil, { text: evil, items: [evil] }] },
      { id: 'cd', part: 'code', code: `</code></pre>${evil}` },
      { id: 'tl', part: 'timeline', items: [{ when: evil, label: evil, text: evil }] },
    ]);
    doc.body[0].notes = evil;
    doc.meta.title = evil;
    const out = html(doc);
    const dom = new JSDOM(out);
    const d = dom.window.document;
    // 出力の <script> はエンジン・元データ・ブランド・assets・頭の Markdown 版の 5 つだけ
    expect(d.querySelectorAll('script').length).toBe(5);
    expect(d.querySelectorAll('[onerror]').length).toBe(0);
    expect(d.querySelectorAll('.deck img').length).toBe(0);
    expect(d.querySelector('[data-jh-id="t"]').textContent).toBe(evil);
    expect(d.title).toBe(evil);
  });

  it('図の部品の JSON から </script> で抜け出せず、元のデータに戻せる', () => {
    const data = { nodes: [{ id: 'a', label: '</script><script>alert(1)</script>', text: '<b>太字にならない</b>\n2 行目' }] };
    const out = html(deck([{ id: 'd', part: 'diagram', ...data }]));
    const d = new JSDOM(out).window.document;
    const script = d.querySelector('.diagram > script[type="application/json"]');
    const parsed = JSON.parse(script.textContent);
    expect(parsed.nodes[0].label).toBe(data.nodes[0].label);
    expect(parsed.nodes[0].text).toBe(data.nodes[0].text); // 図の実行部品は、いつも文字として入れる
    expect(d.querySelectorAll('script').length).toBe(6);
  });

  it('元データの埋め込みも </script> で閉じられない', () => {
    const doc = deck([{ id: 't', part: 'text', text: '</script><!--' }]);
    const d = new JSDOM(html(doc)).window.document;
    expect(JSON.parse(d.getElementById('jhdoc-source').textContent)).toEqual(doc);
    expect(html(doc, { source: false })).not.toContain('jhdoc-source');
  });

  it('インライン記法: 使えるリンク先は http / https / #id だけ', () => {
    expect(inlineToHtml('[x](javascript:alert(1))')).not.toContain('<a');
    expect(inlineToHtml('[x](https://example.com/a)')).toContain('<a href="https://example.com/a"');
    expect(inlineToHtml('**a** *b* `<c>` [d]{.accent} [e]{.onclick}')).toBe(
      '<strong>a</strong> <em>b</em> <code>&lt;c&gt;</code> <span class="accent">d</span> [e]{.onclick}');
    expect(inlineToHtml('1 行目\n2 行目\n')).toBe('1 行目<br>2 行目');
    expect(inlineToHtml('\\*そのまま\\*')).toBe('*そのまま*');
  });

  it('field を付けた要素に data-jh-id / data-jh-field が付く', () => {
    const out = html(deck([{ id: 'c', part: 'card', title: 'T', text: 'B' }]));
    expect(out).toContain('<h3 data-jh-id="c" data-jh-field="title">T</h3>');
    expect(out).toMatch(/<div data-jh-id="c" data-jh-part="card" class="card">/);
  });
});

describe('トークン (CSS を差し込ませない)', () => {
  it.each([
    ['url(', { accent: 'url(https://x/y.png)' }],
    [';', { accent: '#fff; background: red' }],
    ['}', { accent: '#fff} body{display:none' }],
    ['フォントの ;', { 'font-heading': 'Meiryo; color: red' }],
    ['形の違う色', { accent: 'red' }],
  ])('%s を含む値を拒否する', (_, tokens) => {
    expect(checkTokens(tokens).errors).toHaveLength(1);
    expect(codes(deck([], { theme: { base: 'default', tokens } }))).toContain('token');
  });

  it('上書きできないトークン名を拒否する', () => {
    expect(checkTokens({ 'not-a-token': '#fff' }).errors[0]).toMatch(/上書きできない/);
  });

  it('正しい値は :root の変数として出る (font-body は font-sans に読み替える)', () => {
    const doc = deck([], { theme: { base: 'corporate', tokens: { accent: '#1d4ed8', 'font-body': '"BIZ UDPGothic", sans-serif', radius: '4px' } } });
    expect(errorsOf(doc)).toEqual([]);
    const out = html(doc);
    expect(out).toContain('--accent: #1d4ed8;');
    expect(out).toContain('--font-sans: "BIZ UDPGothic", sans-serif;');
    expect(out).toContain('--radius: 4px;');
  });

  it('ないテーマ', () => {
    expect(codes(deck([], { theme: { base: 'nope' } }))).toEqual(['theme']);
  });
});

describe('出力の中身', () => {
  it('使った部品の CSS と、図を使ったときだけ図の実行部品を入れる', () => {
    const plain = html(deck([{ id: 't', part: 'text', text: 'x' }]));
    expect(plain).not.toContain('/* part: card */');
    expect(plain).not.toContain('JhFigures');
    const withFig = html(deck([{ id: 'c', part: 'card' }, { id: 'd', part: 'chart', labels: ['a'], series: [{ values: [1] }] }]));
    expect(withFig).toContain('/* part: card */');
    expect(withFig).toContain('JhFigures');
  });

  it('ほかの部品の見た目を借りる (part.json の uses)。立体の図の仕組みは、使うブロックがあるときだけ入れる', () => {
    const rev = { ...doc([{ id: 'r', part: 'revision-history' }]), meta: { title: 't', version: '1.0', revisions: [{ version: '1.0', date: '2026-01-01', summary: 'x' }] } };
    expect(html(rev)).toContain('/* part: table */');
    const layers = { id: 'l', part: 'layers', layers: [{ label: 'a' }, { label: 'b' }] };
    expect(html(deck([layers]))).not.toContain('JhIso = {');
    expect(html(deck([{ ...layers, view: '3d' }]))).toContain('JhIso = {');
  });

  it('ステップは .step と data-step、発表者ノートは aside.notes になる', () => {
    const doc = deck([{ id: 'a', part: 'callout', step: 2, text: 'x' }]);
    doc.body[0].notes = '話す内容\n2 行目';
    const d = new JSDOM(html(doc)).window.document;
    const a = d.querySelector('[data-jh-id="a"]');
    expect(a.classList.contains('step')).toBe(true);
    expect(a.getAttribute('data-step')).toBe('2');
    expect(d.querySelector('aside.notes').innerHTML).toBe('話す内容<br>2 行目');
  });

  it('使った画像だけを data URI で埋め込む', () => {
    const doc = deck([{ id: 'i', part: 'image', asset: 'shot', alt: '画面' }], { assets: { shot: 'sample-screen.png' } });
    const d = new JSDOM(html(doc)).window.document;
    const assets = JSON.parse(d.getElementById('jh-assets').textContent);
    expect(Object.keys(assets)).toEqual(['shot']);
    expect(assets.shot.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('隠したブロックは出力に含めない', () => {
    expect(html(deck([{ id: 'h', part: 'text', text: '秘密の下書き', hidden: true }]))).not.toContain('data-jh-id="h"');
  });
});

describe('部品カタログの規則', () => {
  it('役割の重なる部品を持たない (なくした部品は、代わりの書き方を知らせる)', () => {
    expect([...catalog.parts.keys()].sort()).toEqual([
      'approval', 'attachment', 'calc', 'callout', 'card', 'chart', 'checklist', 'code', 'columns', 'compare', 'decision', 'diagram', 'er-diagram', 'flow', 'glossary', 'group', 'html', 'image', 'keypoints', 'layers', 'list',
      'markdown', 'math', 'more', 'pages', 'placeholder', 'procedure', 'quote', 'revision-history', 'scene', 'section', 'seq-diagram', 'slide', 'stats', 'swimlane', 'table', 'tabs', 'text', 'timeline', 'toc', 'tour', 'tree', 'vars',
    ]);
    expect(errorsOf(deck([{ id: 'x', part: 'deflist', items: [] }]))[0].message).toContain('代わりに 2 列の table');
    expect(errorsOf(deck([{ id: 'x', part: 'system-map' }]))[0].message).toContain('diagram');
  });

  it('説明は text、並べる項目の名前は label、題は title にそろえる', () => {
    const names = (schema, root, out = new Set(), depth = 0) => {
      const s = schema?.$ref ? root.$defs[schema.$ref.split('/').pop()] : schema;
      if (!s || depth > 8) return out;
      for (const [k, v] of Object.entries(s.properties || {})) { out.add(k); names(v, root, out, depth + 1); }
      for (const x of [s.items, ...(s.anyOf || [])]) if (x) names(x, root, out, depth + 1);
      return out;
    };
    for (const part of catalog.parts.values()) for (const k of ['desc', 'detail', 'body', 'md', 'term', 'what', 'help', 'data', 'shell']) expect([...names(part.schema, part.schema)], part.name).not.toContain(k);
  });

  it('どの部品も additionalProperties: false と、guide の use / avoid を持つ', () => {
    for (const part of catalog.parts.values()) {
      expect(part.schema.additionalProperties, part.name).toBe(false);
      expect(part.guide?.use, part.name).toBeTruthy();
      expect(part.guide?.avoid, part.name).toBeTruthy();
      // 共通キーと同じ名前を部品のデータに使わない
      for (const k of ['id', 'part', 'variant', 'step', 'hidden', 'note']) expect(Object.keys(partDataSchema(part).properties), part.name).not.toContain(k);
    }
  });

  it('部品の CSS は色を直接書かない (テーマ変数だけ)', () => {
    for (const part of catalog.parts.values()) {
      expect(part.css, part.name).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    }
  });

  it('どの部品の sample.yaml も、使える型 (slides / document) で検証を通る', () => {
    expect(errorsOf(catalogDeck(catalog), { baseDir: FIXTURES })).toEqual([]);
    expect(errorsOf(catalogDocument(catalog), { baseDir: FIXTURES })).toEqual([]);
    // どの部品もどちらかの見本に入っている
    const inDeck = JSON.stringify(catalogDeck(catalog)) + JSON.stringify(catalogDocument(catalog));
    for (const name of catalog.parts.keys()) expect(inDeck, name).toContain(`"part":"${name}"`);
    expect(readSamples(['card']).card.length).toBe(1);
  });

  it('部品の見本は 2 回描いても同じ (文書型も決定的)', () => {
    const d = catalogDocument(catalog);
    expect(html(d)).toBe(html(structuredClone(d)));
  });

  it('render.js は時刻・乱数を使わない', () => {
    for (const part of catalog.parts.values()) {
      const src = fs.readFileSync(path.join(part.dir, 'render.js'), 'utf8');
      expect(src, part.name).not.toMatch(/Date|Math\.random|performance\.now|toLocale/);
    }
  });
});

describe('改行', () => {
  it('同梱ファイルが CRLF でも出力は LF だけ (チェックアウトの設定で出力が変わらない)', () => {
    const out = html(deck([{ id: 't', part: 'text', text: 'x' }]));
    expect(out.includes(String.fromCharCode(13))).toBe(false);
  });
});
