// @vitest-environment node
// 本文をブラウザで描く (draw: client): HTML にはデータだけを入れ、開いたときに束 (client.js) が描く。
// サーバーで描いた本文と、ブラウザで描いた本文は同じになる
import { describe, it, expect, beforeAll } from 'vitest';
import { JSDOM } from 'jsdom';
import { loadCatalog, parseSource, render, engineModeOf } from '../src/index.js';
import { env } from '../src/env.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });

const SRC = `jhdoc: 1
type: document
catalog: 1
meta: { title: ブラウザで描く, docNo: C-1, version: "1.0", status: draft }
theme:
  base: default
  parts:
    callout: { variant: warn }
body:
  - { id: toc, part: toc, depth: 2 }
  - id: s1
    part: section
    title: 章
    children:
      - { id: v, part: vars, items: [{ name: version, label: 版, default: 0.1.3 }] }
      - { id: t1, part: text, text: "版は {{version}}。**太字** と save_file" }
      - { id: c1, part: callout, text: 既定の variant が当たる }
      - id: p1
        part: procedure
        interactive: true
        items:
          - { id: a, title: 確かめる, run: [{ code: "git tag v{{version}}" }], expect: ok }
      - id: m
        part: system-map
        caption: 関連図
        data:
          nodes: [{ id: x, label: X, at: [0, 0] }, { id: y, label: Y, at: [1, 0] }]
          edges: [{ from: x, to: y, label: 呼ぶ }]
`;

/** HTML の本文 (データと script を除いた部分) */
function bodyMarkup(doc) {
  const b = doc.body.cloneNode(true);
  b.querySelectorAll('script, noscript').forEach((e) => e.remove());
  return b.innerHTML.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim();
}

describe('draw: client', () => {
  it('HTML には本文を書かず、置き場所とデータだけを入れる', () => {
    const server = render(parseSource(SRC), catalog).html;
    const client = render(parseSource(SRC), catalog, { draw: 'client', sourceText: SRC });
    expect(client.draw).toBe('client');
    expect(client.html).toContain('<div id="jh-client-root"></div>');
    expect(new JSDOM(client.html).window.document.querySelector('.jh-doc-main')).toBeNull(); // 描く前の HTML に本文はない
    expect(client.html).toContain('id="jhdoc-client"');
    // 1 ファイルのときは読んだ JSON も持つ (YAML を読む処理を HTML ごとに入れないため)
    expect(client.html).toContain('id="jhdoc-source"');
    // 使う部品の CSS はサーバーで描くときと同じだけ入る
    expect(client.html).toContain('/* part: system-map */');
    expect(new JSDOM(server).window.document.querySelector('.jh-doc-main')).not.toBeNull();
    expect(engineModeOf(client.html)).toEqual({ engine: 'inline', draw: 'client' });
    expect(engineModeOf(server).draw).toBe('server');
  });

  it('ブラウザの束が描く本文は、サーバーで描いた本文と同じ', () => {
    const doc = parseSource(SRC);
    const server = new JSDOM(render(doc, catalog).html).window.document;
    const html = render(doc, catalog, { draw: 'client', sourceText: SRC }).html;
    // 実行部品は動かさず、描く束だけを動かす (図などを描き足す前の本文で比べる)
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    dom.window.eval(env().clientBundle());
    const got = dom.window.document;
    expect(got.getElementById('jh-client-root')).toBeNull();
    expect(bodyMarkup(got)).toBe(bodyMarkup(server));
    // 部品の既定 (theme.parts) も当たっている
    expect(got.querySelector('[data-jh-id="c1"]').className).toContain('is-warn');
    expect(got.querySelector('[data-jh-id="t1"] .jh-var').textContent).toBe('0.1.3');
  });

  it('engine: shared では原文の YAML だけを持ち、ブラウザが YAML を読んで描く', () => {
    const doc = parseSource(SRC);
    const r = render(doc, catalog, { draw: 'client', engine: 'shared', sourceText: SRC });
    expect(r.html).toContain('id="jhdoc-yaml"');
    expect(r.html).not.toContain('id="jhdoc-source"');
    // HTML は原文と数 KB の枠だけ
    expect(r.html.length).toBeLessThan(SRC.length + 6000);
    const js = r.engineFiles.find((f) => f.name.endsWith('.js'));
    expect(js.name).toMatch(/jhdoc-doc-client-/);
    // 描く束 (共有のファイルの中、ほかの実行部品の前) だけを動かして比べる
    const dom = new JSDOM(r.html, { runScripts: 'outside-only' });
    dom.window.eval(env().clientBundle('yaml'));
    const server = new JSDOM(render(doc, catalog).html).window.document;
    expect(bodyMarkup(dom.window.document)).toBe(bodyMarkup(server));
  });

  it('YAML だけの HTML では、ブラウザで直した記録を YAML から読んだ文書に当てて描く', () => {
    const html = render(parseSource(SRC), catalog, { draw: 'client', engine: 'shared', sourceText: SRC }).html
      .replace('<script type="text/x-jhdoc-yaml"', `<script type="application/json" id="jhdoc-edits">${JSON.stringify([
        { op: 'set', id: 'c1', field: 'text', value: '直した' }, { op: 'set', id: 't1', field: 'text', value: '本文も直した' }])}</script>\n<script type="text/x-jhdoc-yaml"`);
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    dom.window.eval(env().clientBundle('yaml'));
    const d = dom.window.document;
    expect(d.querySelector('[data-jh-id="c1"]').textContent).toContain('直した');
    expect(d.querySelector('[data-jh-id="t1"]').textContent).toBe('本文も直した');
    // ブラウザで直す仕組みが元の値を引く文書 (YAML を読み、直した記録を当てたもの。部品の既定は当たっていない)
    const src = dom.window.JhDocSource.doc;
    expect(src.body[1].children[1].text).toBe('本文も直した');
    expect(src.body[1].children[2].variant).toBeUndefined();
  });

  it('スライドもブラウザで描ける', () => {
    const slides = parseSource(`jhdoc: 1
type: slides
catalog: 1
meta: { title: s }
body:
  - { id: s1, part: slide, layout: title, title: 表紙 }
  - { id: s2, part: slide, title: 二枚目, children: [{ id: t, part: text, text: 本文 }] }
`);
    const server = new JSDOM(render(slides, catalog).html).window.document;
    const dom = new JSDOM(render(slides, catalog, { draw: 'client' }).html, { runScripts: 'outside-only' });
    dom.window.eval(env().clientBundle());
    expect(bodyMarkup(dom.window.document)).toBe(bodyMarkup(server));
  });

  it('前の版との比較と、元データを埋めない出力はサーバーで描く', () => {
    const doc = parseSource(SRC);
    const r = render(doc, catalog, { draw: 'client', compare: doc });
    expect(r.draw).toBe('server');
    expect(r.warnings.some((w) => w.code === 'draw')).toBe(true);
    expect(() => render(doc, catalog, { draw: 'client', source: false })).toThrow(/元データ/);
  });
});
